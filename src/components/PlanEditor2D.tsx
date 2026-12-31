import React, { useMemo, useRef, useState } from 'react';
import {
  DoorOpen,
  Grid3x3,
  Maximize2,
  MousePointer2,
  Plus,
  PlusSquare,
  RotateCw,
  Ruler,
  Sofa,
  Square,
  Sun,
  Moon,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { cloneModel } from '../data/presets';
import { isFurnitureAllowedInRoom, resolveDisplacements, resolveSharedWallResize } from '../engine/spatial';
import { ROOM_META, formatArea, formatLength } from '../lib/units';
import { useHouseStore, type EditorTool } from '../store/useHouseStore';
import type { FurnitureItem, Room, RoomType, Side } from '../types/house';

interface DragState {
  kind: 'move' | 'resize-n' | 'resize-s' | 'resize-e' | 'resize-w' | 'pan';
  roomId?: string;
  startClientX: number;
  startClientY: number;
  startWorldX: number;
  startWorldY: number;
  origRoom?: Room;
  origPan?: { x: number; y: number };
  snapshot?: ReturnType<typeof cloneModel>;
}

const SCALE = 10;

export function PlanEditor2D() {
  const {
    model,
    geometry,
    activeLevelIndex,
    setActiveLevelIndex,
    selectedRoomId,
    selectRoom,
    editorTool,
    setEditorTool,
    planTheme,
    setPlanTheme,
    unit,
    snapEnabled,
    toggleSnap,
    showFurniture,
    toggleFurniture,
    showDimensions,
    toggleDimensions,
    updateRoom,
    rotateRoom,
    addRoom,
    deleteRoom,
    addOpening,
    addFloor,
    previewModel,
    pushHistorySnapshot,
  } = useHouseStore();

  const [zoom, setZoom] = useState(1.0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [drag, setDrag] = useState<DragState | null>(null);
  const [newRoomType, setNewRoomType] = useState<RoomType>('study');
  const svgRef = useRef<SVGSVGElement | null>(null);

  const levelGeom = geometry.levels[activeLevelIndex] ?? geometry.levels[0];
  const level = levelGeom.level;
  const isPaper = planTheme === 'paper';

  const padL = 78;
  const padT = 76;
  const padR = 54;
  const padB = 96; // room for CAD title block strip inside sheet
  const pw = model.plot.width * SCALE;
  const pd = model.plot.depth * SCALE;
  const vw = pw + padL + padR;
  const vh = pd + padT + padB;

  const selectedRoom = useMemo(
    () => level.rooms.find((r) => r.id === selectedRoomId) ?? null,
    [level.rooms, selectedRoomId]
  );

  // Derive real structural axis grid lines (deduplicated within 3.2 ft spacing)
  const { gridX, gridY, columns } = useMemo(() => {
    const cluster = (vals: number[]) => {
      const sorted = Array.from(new Set(vals.map((v) => Math.round(v * 2) / 2))).sort((a, b) => a - b);
      const out: number[] = [];
      for (const v of sorted) {
        if (out.length === 0 || v - out[out.length - 1] >= 4.2) out.push(v);
      }
      return out;
    };
    const xs = cluster(level.rooms.flatMap((r) => [r.x, r.x + r.width]));
    const ys = cluster(level.rooms.flatMap((r) => [r.y, r.y + r.depth]));

    // RCC structural column points where wall corners intersect grid lines
    const cols: Array<{ x: number; y: number }> = [];
    const seen = new Set<string>();
    for (const r of level.rooms) {
      if (r.openToSky) continue;
      for (const [cx, cy] of [
        [r.x, r.y],
        [r.x + r.width, r.y],
        [r.x, r.y + r.depth],
        [r.x + r.width, r.y + r.depth],
      ]) {
        const key = `${Math.round(cx)}:${Math.round(cy)}`;
        if (seen.has(key)) continue;
        const onGridX = xs.some((g) => Math.abs(g - cx) < 0.8);
        const onGridY = ys.some((g) => Math.abs(g - cy) < 0.8);
        if (onGridX && onGridY) {
          seen.add(key);
          cols.push({ x: cx, y: cy });
        }
      }
    }
    return { gridX: xs, gridY: ys, columns: cols };
  }, [level.rooms]);

  const snap = (v: number) => (snapEnabled ? Math.round(v * 2) / 2 : Math.round(v * 10) / 10);

  /** Exact screen -> SVG plot coordinate (feet) accounting for viewBox letterboxing, zoom, pan & DPR */
  const clientToPlotFeet = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { fx: 0, fy: 0 };
    const ctm = svg.getScreenCTM();
    if (ctm) {
      const pt = svg.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      const svgPt = pt.matrixTransform(ctm.inverse());
      return { fx: (svgPt.x - padL) / SCALE, fy: (svgPt.y - padT) / SCALE };
    }
    const rect = svg.getBoundingClientRect();
    return {
      fx: ((clientX - rect.left) * (vw / rect.width) - padL) / SCALE,
      fy: ((clientY - rect.top) * (vh / rect.height) - padT) / SCALE,
    };
  };

  const handlePointerDownRoom = (e: React.PointerEvent, room: Room) => {
    e.stopPropagation();
    const { fx, fy } = clientToPlotFeet(e.clientX, e.clientY);

    if (editorTool === 'add_door' || editorTool === 'add_window' || editorTool === 'add_sliding') {
      const dN = Math.abs(fy - room.y);
      const dS = Math.abs(room.y + room.depth - fy);
      const dW = Math.abs(fx - room.x);
      const dE = Math.abs(room.x + room.width - fx);
      const minD = Math.min(dN, dS, dW, dE);
      let side: Side = 'south';
      let offset = 0.5;
      if (minD === dN) { side = 'north'; offset = (fx - room.x) / room.width; }
      else if (minD === dS) { side = 'south'; offset = (fx - room.x) / room.width; }
      else if (minD === dW) { side = 'west'; offset = (fy - room.y) / room.depth; }
      else { side = 'east'; offset = (fy - room.y) / room.depth; }
      offset = Math.max(0.2, Math.min(0.8, offset));
      const opType = editorTool === 'add_door' ? 'door' : editorTool === 'add_window' ? 'window' : 'sliding_door';
      addOpening(room.id, side, opType, offset);
      return;
    }

    selectRoom(room.id);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    setDrag({
      kind: 'move',
      roomId: room.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startWorldX: fx,
      startWorldY: fy,
      origRoom: { ...room },
      snapshot: cloneModel(model),
    });
  };

  const handleResizeStart = (e: React.PointerEvent, room: Room, kind: 'resize-n' | 'resize-s' | 'resize-e' | 'resize-w') => {
    e.stopPropagation();
    selectRoom(room.id);
    const { fx, fy } = clientToPlotFeet(e.clientX, e.clientY);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    setDrag({
      kind,
      roomId: room.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startWorldX: fx,
      startWorldY: fy,
      origRoom: { ...room },
      snapshot: cloneModel(model),
    });
  };

  const handleCanvasDown = (e: React.PointerEvent) => {
    if (editorTool === 'add_room') {
      const { fx, fy } = clientToPlotFeet(e.clientX, e.clientY);
      const rx = snap(Math.max(1, Math.min(model.plot.width - 10, fx - 5)));
      const ry = snap(Math.max(1, Math.min(model.plot.depth - 10, fy - 4.5)));
      addRoom(newRoomType, ROOM_META[newRoomType].label, rx, ry, 10, 9);
      return;
    }
    selectRoom(null);
    setDrag({
      kind: 'pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startWorldX: 0,
      startWorldY: 0,
      origPan: { ...pan },
    });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    if (drag.kind === 'pan' && drag.origPan) {
      setPan({ x: drag.origPan.x + (e.clientX - drag.startClientX), y: drag.origPan.y + (e.clientY - drag.startClientY) });
      return;
    }
    if (!drag.roomId || !drag.origRoom) return;
    const { fx, fy } = clientToPlotFeet(e.clientX, e.clientY);
    const dx = fx - drag.startWorldX;
    const dy = fy - drag.startWorldY;
    const o = drag.origRoom;
    const others = level.rooms.filter((r) => r.id !== o.id);

    if (drag.kind === 'move') {
      const baseLvl = drag.snapshot?.levels[activeLevelIndex] ?? level;
      const movedRooms = baseLvl.rooms.map((r) =>
        r.id === o.id
          ? {
              ...r,
              x: Math.max(0, Math.min(model.plot.width - o.width, snap(o.x + dx))),
              y: Math.max(0, Math.min(model.plot.depth - o.depth, snap(o.y + dy))),
            }
          : { ...r }
      );
      const reflowed = resolveDisplacements({ ...baseLvl, rooms: movedRooms }, [o.id], model.plot.width, model.plot.depth, 16, model.setbacks);
      const nextModel = cloneModel(drag.snapshot ?? model);
      nextModel.levels[activeLevelIndex] = reflowed;
      previewModel(nextModel);
    } else if (drag.kind !== 'pan') {
      const baseLvl = drag.snapshot?.levels[activeLevelIndex] ?? level;
      const delta = drag.kind === 'resize-e' || drag.kind === 'resize-w' ? dx : dy;
      const nextLvl = resolveSharedWallResize(baseLvl, o.id, o, drag.kind, delta, model.plot.width, model.plot.depth, snap);
      const nextModel = cloneModel(drag.snapshot ?? model);
      nextModel.levels[activeLevelIndex] = nextLvl;
      previewModel(nextModel);
    }
  };

  const handlePointerUp = () => {
    if (drag && drag.kind !== 'pan' && drag.snapshot) pushHistorySnapshot(drag.snapshot);
    setDrag(null);
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.09 : 0.92;
    setZoom((z) => Math.max(0.45, Math.min(3.4, +(z * factor).toFixed(2))));
  };

  const ink = isPaper ? '#0f172a' : '#e2e8f0';
  const inkMid = isPaper ? '#334155' : '#94a3b8';
  const inkMute = isPaper ? '#64748b' : '#64748b';
  const lineHair = isPaper ? '#cbd5e1' : 'rgba(148,163,184,0.22)';
  const furnStroke = isPaper ? '#475569' : 'rgba(203,213,225,0.42)';
  const furnFill = isPaper ? 'rgba(15,23,42,0.03)' : 'rgba(255,255,255,0.035)';

  /** Detailed architectural CAD block symbols — strictly honors rotation around anchor center */
  const renderFurniture = (f: FurnitureItem, room: Room) => {
    if (!isFurnitureAllowedInRoom(f.type, room.type)) return null;
    const fw = Math.min(room.width - 0.6, f.width) * SCALE;
    const fd = Math.min(room.depth - 0.6, f.depth) * SCALE;
    const cx = (room.x + f.relX * room.width) * SCALE;
    const cy = (room.y + f.relY * room.depth) * SCALE;
    const fx = cx - fw / 2;
    const fy = cy - fd / 2;
    const rot = f.rotation ?? 0;

    const wrap = (node: React.ReactNode) => (
      <g key={f.id} transform={rot ? `rotate(${rot} ${cx} ${cy})` : undefined} pointerEvents="none">
        {node}
      </g>
    );

    if (f.type === 'l_sofa' || f.type === 'sofa') {
      const seatD = Math.min(fd, 24);
      return wrap(
        <g>
          <rect x={fx - 4} y={fy - 2} width={fw + 8} height={fd + 6} fill="none" stroke={lineHair} strokeWidth="0.6" strokeDasharray="3 2" />
          <rect x={fx} y={fy} width={fw} height={seatD} rx="2" fill={furnFill} stroke={furnStroke} strokeWidth="0.9" />
          <rect x={fx} y={fy} width={fw} height={6} fill={isPaper ? 'rgba(15,23,42,0.06)' : 'rgba(255,255,255,0.06)'} stroke={furnStroke} strokeWidth="0.7" />
          <line x1={fx + fw / 3} y1={fy + 6} x2={fx + fw / 3} y2={fy + seatD} stroke={furnStroke} strokeWidth="0.55" />
          <line x1={fx + (fw * 2) / 3} y1={fy + 6} x2={fx + (fw * 2) / 3} y2={fy + seatD} stroke={furnStroke} strokeWidth="0.55" />
          {f.type === 'l_sofa' && (
            <rect x={fx} y={fy + seatD} width={Math.min(24, fw * 0.34)} height={Math.max(0, fd - seatD)} rx="2" fill={furnFill} stroke={furnStroke} strokeWidth="0.9" />
          )}
        </g>
      );
    }

    if (f.type === 'bed_king' || f.type === 'bed_queen') {
      return wrap(
        <g>
          <rect x={fx - 10} y={fy + 2} width={8} height={8} fill={furnFill} stroke={furnStroke} strokeWidth="0.7" />
          <rect x={fx + fw + 2} y={fy + 2} width={8} height={8} fill={furnFill} stroke={furnStroke} strokeWidth="0.7" />
          <rect x={fx} y={fy} width={fw} height={fd} rx="1.5" fill={furnFill} stroke={furnStroke} strokeWidth="0.95" />
          <rect x={fx - 1} y={fy - 2.5} width={fw + 2} height={4} fill={isPaper ? '#334155' : '#94a3b8'} />
          <rect x={fx + 5} y={fy + 5} width={fw / 2 - 8} height={Math.min(13, fd * 0.2)} rx="2" fill="none" stroke={furnStroke} strokeWidth="0.7" />
          <rect x={fx + fw / 2 + 3} y={fy + 5} width={fw / 2 - 8} height={Math.min(13, fd * 0.2)} rx="2" fill="none" stroke={furnStroke} strokeWidth="0.7" />
          <path d={`M ${fx} ${fy + fd * 0.36} L ${fx + fw} ${fy + fd * 0.36} L ${fx + fw} ${fy + fd * 0.44} L ${fx + fw * 0.72} ${fy + fd * 0.36}`} fill="none" stroke={furnStroke} strokeWidth="0.65" />
        </g>
      );
    }

    if (f.type === 'dining_table') {
      const cols = Math.max(2, Math.floor(fw / 20));
      return wrap(
        <g>
          {Array.from({ length: cols }).map((_, i) => {
            const x = fx + (fw / cols) * (i + 0.5);
            return (
              <g key={i}>
                <rect x={x - 5.5} y={fy - 7} width={11} height={6} rx="1.5" fill="none" stroke={furnStroke} strokeWidth="0.7" />
                <rect x={x - 5.5} y={fy + fd + 1} width={11} height={6} rx="1.5" fill="none" stroke={furnStroke} strokeWidth="0.7" />
              </g>
            );
          })}
          <rect x={fx - 7} y={cy - 5.5} width={6} height={11} rx="1.5" fill="none" stroke={furnStroke} strokeWidth="0.7" />
          <rect x={fx + fw + 1} y={cy - 5.5} width={6} height={11} rx="1.5" fill="none" stroke={furnStroke} strokeWidth="0.7" />
          <rect x={fx} y={fy} width={fw} height={fd} rx="2" fill={furnFill} stroke={furnStroke} strokeWidth="0.95" />
        </g>
      );
    }

    if (f.type === 'kitchen_counter') {
      return wrap(
        <g>
          <rect x={fx} y={fy} width={fw} height={fd} fill={furnFill} stroke={furnStroke} strokeWidth="0.9" />
          <rect x={fx + 3} y={fy + fd * 0.2} width={Math.max(8, fw - 6)} height={Math.min(18, fd * 0.18)} rx="1" fill="none" stroke={furnStroke} strokeWidth="0.7" />
          <circle cx={cx} cy={fy + fd * 0.29} r="1.5" fill={furnStroke} />
          {fd > 34 && (
            <g>
              <rect x={fx + 3} y={fy + fd * 0.62} width={Math.max(10, fw - 6)} height={18} rx="1" fill="none" stroke={furnStroke} strokeWidth="0.7" />
              <circle cx={fx + fw * 0.32} cy={fy + fd * 0.62 + 5} r="2.6" fill="none" stroke={furnStroke} strokeWidth="0.65" />
              <circle cx={fx + fw * 0.68} cy={fy + fd * 0.62 + 5} r="2.6" fill="none" stroke={furnStroke} strokeWidth="0.65" />
              <circle cx={fx + fw * 0.32} cy={fy + fd * 0.62 + 13} r="2.6" fill="none" stroke={furnStroke} strokeWidth="0.65" />
              <circle cx={fx + fw * 0.68} cy={fy + fd * 0.62 + 13} r="2.2" fill="none" stroke={furnStroke} strokeWidth="0.65" />
            </g>
          )}
        </g>
      );
    }

    if (f.type === 'island') {
      return wrap(
        <g>
          <rect x={fx} y={fy} width={fw} height={fd} fill={furnFill} stroke={furnStroke} strokeWidth="0.9" />
          {[0.25, 0.5, 0.75].map((t) => (
            <circle key={t} cx={fx - 6} cy={fy + fd * t} r="3.8" fill="none" stroke={furnStroke} strokeWidth="0.65" />
          ))}
        </g>
      );
    }

    if (f.type === 'wc') {
      return wrap(
        <g>
          <rect x={fx + 1} y={fy} width={fw - 2} height={6} rx="1" fill={furnFill} stroke={furnStroke} strokeWidth="0.75" />
          <ellipse cx={cx} cy={fy + 13} rx={Math.max(4, fw * 0.38)} ry={6.5} fill={furnFill} stroke={furnStroke} strokeWidth="0.8" />
        </g>
      );
    }

    if (f.type === 'vanity') {
      return wrap(
        <g>
          <rect x={fx} y={fy} width={fw} height={fd} fill={furnFill} stroke={furnStroke} strokeWidth="0.8" />
          <ellipse cx={cx} cy={cy} rx={Math.max(3, fw * 0.32)} ry={Math.max(2.5, fd * 0.32)} fill="none" stroke={furnStroke} strokeWidth="0.65" />
          <circle cx={cx} cy={cy} r="1" fill={furnStroke} />
        </g>
      );
    }

    if (f.type === 'wardrobe') {
      return wrap(
        <g>
          <rect x={fx} y={fy} width={fw} height={fd} fill={furnFill} stroke={furnStroke} strokeWidth="0.85" />
          <line x1={fx} y1={fy} x2={fx + fw} y2={fy + fd} stroke={furnStroke} strokeWidth="0.5" strokeDasharray="3 2" />
          <line x1={fx + fw} y1={fy} x2={fx} y2={fy + fd} stroke={furnStroke} strokeWidth="0.5" strokeDasharray="3 2" />
        </g>
      );
    }

    if (f.type === 'stairs_mesh') {
      const steps = 11;
      return wrap(
        <g>
          <rect x={fx} y={fy} width={fw} height={fd} fill="none" stroke={furnStroke} strokeWidth="0.9" />
          {Array.from({ length: steps }).map((_, i) => (
            <line key={i} x1={fx} y1={fy + (fd / steps) * i} x2={fx + fw} y2={fy + (fd / steps) * i} stroke={furnStroke} strokeWidth="0.65" />
          ))}
          <line x1={cx} y1={fy + fd - 8} x2={cx} y2={fy + 9} stroke={ink} strokeWidth="0.9" />
          <polyline points={`${cx - 3.5},${fy + 13} ${cx},${fy + 8} ${cx + 3.5},${fy + 13}`} fill="none" stroke={ink} strokeWidth="0.9" />
          <text x={cx} y={fy + fd - 1.5} textAnchor="middle" fontSize="5.2" fontFamily="JetBrains Mono, monospace" fontWeight="600" fill={inkMid}>UP</text>
          <polyline
            points={`${fx},${cy + 2} ${cx - 6},${cy - 2} ${cx - 2},${cy - 5} ${cx + 3},${cy + 5} ${cx + 7},${cy + 1} ${fx + fw},${cy - 2}`}
            fill="none"
            stroke={inkMid}
            strokeWidth="0.75"
          />
        </g>
      );
    }

    if (f.type === 'plant') {
      const r = Math.min(fw, fd) * 0.45;
      return wrap(
        <g>
          <circle cx={cx} cy={cy} r={r} fill={isPaper ? 'rgba(71,105,86,0.14)' : 'rgba(74,120,92,0.18)'} stroke={isPaper ? '#476956' : '#6f9c82'} strokeWidth="0.8" />
          {[0, 60, 120, 180, 240, 300].map((deg) => {
            const rad = (deg * Math.PI) / 180;
            return (
              <line key={deg} x1={cx} y1={cy} x2={cx + Math.cos(rad) * r * 0.72} y2={cy + Math.sin(rad) * r * 0.72} stroke={isPaper ? '#476956' : '#6f9c82'} strokeWidth="0.55" />
            );
          })}
          <circle cx={cx} cy={cy} r={1.8} fill={isPaper ? '#476956' : '#6f9c82'} />
        </g>
      );
    }

    if (f.type === 'car') {
      return wrap(
        <g>
          <rect x={fx - 4} y={fy - 3} width={fw + 8} height={fd + 6} fill="none" stroke={lineHair} strokeWidth="0.7" strokeDasharray="4 3" />
          <rect x={fx} y={fy} width={fw} height={fd} rx="9" fill={furnFill} stroke={furnStroke} strokeWidth="1" />
          <rect x={fx + fw * 0.22} y={fy + 4} width={fw * 0.54} height={fd - 8} rx="5" fill="none" stroke={furnStroke} strokeWidth="0.75" />
          <line x1={fx + fw * 0.36} y1={fy + 4} x2={fx + fw * 0.36} y2={fy + fd - 4} stroke={furnStroke} strokeWidth="0.65" />
          <line x1={fx + fw * 0.64} y1={fy + 4} x2={fx + fw * 0.64} y2={fy + fd - 4} stroke={furnStroke} strokeWidth="0.65" />
        </g>
      );
    }

    return wrap(
      <rect x={fx} y={fy} width={fw} height={fd} rx="1.5" fill={furnFill} stroke={furnStroke} strokeWidth="0.85" />
    );
  };

  const tools: Array<{ id: EditorTool; label: string; icon: typeof MousePointer2 }> = [
    { id: 'select', label: 'Select', icon: MousePointer2 },
    { id: 'add_room', label: 'Room', icon: PlusSquare },
    { id: 'add_door', label: 'Door', icon: DoorOpen },
    { id: 'add_window', label: 'Window', icon: Square },
    { id: 'add_sliding', label: 'Glazing', icon: Maximize2 },
  ];

  const sheetBorder = isPaper ? '#0f172a' : 'rgba(148,163,184,0.35)';
  const wallExt = isPaper ? '#0f172a' : '#f1f5f9';
  const wallInt = isPaper ? '#334155' : '#94a3b8';
  const dimBlue = isPaper ? '#1e3a8a' : '#60a5fa';

  return (
    <div className={`relative flex flex-col h-full w-full overflow-hidden select-none ${isPaper ? 'drafting-bg-paper' : 'drafting-bg-dark'}`}>
      {/* Crisp Light Top Floor & View Bar */}
      <div className="h-10 shrink-0 border-b border-[#e5e5ea] bg-white px-3 flex items-center justify-between gap-2 z-10">
        <div className="flex items-center gap-1 bg-[#f2f2f5] p-0.5 rounded-lg border border-[#e5e5ea]">
          {model.levels.map((lvl, idx) => (
            <button
              key={lvl.id}
              onClick={() => setActiveLevelIndex(idx)}
              className={`px-2.5 py-0.5 rounded-md text-[11px] font-medium transition ${
                idx === activeLevelIndex ? 'bg-white text-[#1d1d1f] shadow-xs' : 'text-[#6e6e73] hover:text-[#1d1d1f]'
              }`}
            >
              {idx === 0 ? 'L1' : idx === 1 ? 'L2' : `L${idx + 1}`}
            </button>
          ))}
          <button onClick={addFloor} title="Add level" className="p-1 text-[#6e6e73] hover:text-[#1d1d1f] transition">
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        <span className="text-[11px] font-mono text-[#9a9aa0] hidden xl:inline">
          {level.name} · {formatArea(levelGeom.builtUpArea, unit)}
        </span>

        <div className="flex items-center gap-0.5">
          <button onClick={toggleDimensions} title="Dimensions & Grid" className={`p-1.5 rounded-md transition ${showDimensions ? 'bg-[#f2f2f5] text-[#1d1d1f]' : 'text-[#9a9aa0] hover:text-[#1d1d1f]'}`}>
            <Ruler className="w-3.5 h-3.5" />
          </button>
          <button onClick={toggleFurniture} title="Fixtures & Furniture" className={`p-1.5 rounded-md transition ${showFurniture ? 'bg-[#f2f2f5] text-[#1d1d1f]' : 'text-[#9a9aa0] hover:text-[#1d1d1f]'}`}>
            <Sofa className="w-3.5 h-3.5" />
          </button>
          <button onClick={toggleSnap} title="Snap 0.5 ft" className={`p-1.5 rounded-md transition ${snapEnabled ? 'bg-[#f2f2f5] text-[#1d1d1f]' : 'text-[#9a9aa0] hover:text-[#1d1d1f]'}`}>
            <Grid3x3 className="w-3.5 h-3.5" />
          </button>
          <div className="w-px h-4 bg-[#e5e5ea] mx-1" />
          <button onClick={() => setPlanTheme(isPaper ? 'dark' : 'paper')} title="Paper / Blueprint" className="p-1.5 rounded-md text-[#6e6e73] hover:text-[#1d1d1f] transition">
            {isPaper ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Full Construction Drawing Sheet */}
      <div
        className={`relative flex-1 overflow-hidden flex items-center justify-center ${
          editorTool === 'add_room' ? 'cursor-crosshair' : drag?.kind === 'pan' ? 'cursor-grabbing' : 'cursor-default'
        }`}
        onWheel={handleWheel}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${vw} ${vh}`}
          className="w-full h-full max-w-full max-h-full"
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
          onPointerDown={handleCanvasDown}
        >
          <defs>
            <pattern id="cad-tile-wet" width="8" height="8" patternUnits="userSpaceOnUse">
              <path d="M 8 0 L 0 0 0 8" fill="none" stroke={isPaper ? '#cbd5e1' : 'rgba(148,163,184,0.12)'} strokeWidth="0.6" />
            </pattern>
            <pattern id="cad-deck" width="6" height="6" patternUnits="userSpaceOnUse">
              <line x1="0" y1="0" x2="6" y2="0" stroke={isPaper ? '#cbd5e1' : 'rgba(148,163,184,0.12)'} strokeWidth="0.6" />
            </pattern>
            <pattern id="cad-hatch-wall" width="4" height="4" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
              <line x1="0" y1="0" x2="0" y2="4" stroke={isPaper ? '#ffffff' : '#0f172a'} strokeWidth="0.5" opacity="0.25" />
            </pattern>
            <filter id="sheet-elev" x="-5%" y="-5%" width="110%" height="110%">
              <feDropShadow dx="0" dy="10" stdDeviation="14" floodColor="#020617" floodOpacity={isPaper ? '0.14' : '0.45'} />
            </filter>
          </defs>

          {/* Outer Drawing Sheet Card */}
          <rect x="10" y="10" width={vw - 20} height={vh - 20} fill={isPaper ? '#ffffff' : '#121720'} stroke={sheetBorder} strokeWidth="1.4" filter="url(#sheet-elev)" />
          <rect x="15" y="15" width={vw - 30} height={vh - 30} fill="none" stroke={sheetBorder} strokeWidth="0.6" />

          <g transform={`translate(${padL}, ${padT})`}>
            {/* Structural Grid Lines & Axis Bubbles (A,B,C... / 1,2,3...) */}
            {showDimensions && (
              <g pointerEvents="none">
                {gridX.map((gx, i) => {
                  const lbl = String.fromCharCode(65 + i);
                  return (
                    <g key={`gx-${i}`}>
                      <line x1={gx * SCALE} y1={-38} x2={gx * SCALE} y2={pd + 14} stroke={lineHair} strokeWidth="0.65" strokeDasharray="8 3 1.5 3" />
                      <circle cx={gx * SCALE} cy={-46} r="7.5" fill={isPaper ? '#ffffff' : '#121720'} stroke={inkMute} strokeWidth="0.8" />
                      <text x={gx * SCALE} y={-43.5} textAnchor="middle" fontSize="7" fontFamily="JetBrains Mono, monospace" fontWeight="600" fill={inkMid}>{lbl}</text>
                    </g>
                  );
                })}
                {gridY.map((gy, i) => (
                  <g key={`gy-${i}`}>
                    <line x1={-40} y1={gy * SCALE} x2={pw + 14} y2={gy * SCALE} stroke={lineHair} strokeWidth="0.65" strokeDasharray="8 3 1.5 3" />
                    <circle cx={-48} cy={gy * SCALE} r="7.5" fill={isPaper ? '#ffffff' : '#121720'} stroke={inkMute} strokeWidth="0.8" />
                    <text x={-48} y={gy * SCALE + 2.5} textAnchor="middle" fontSize="7" fontFamily="JetBrains Mono, monospace" fontWeight="600" fill={inkMid}>{i + 1}</text>
                  </g>
                ))}
              </g>
            )}

            {/* Plot boundary & property line */}
            <rect x={0} y={0} width={pw} height={pd} fill={isPaper ? '#fcfcfd' : '#0f141d'} stroke={isPaper ? '#334155' : 'rgba(148,163,184,0.4)'} strokeWidth="1.2" strokeDasharray="12 3 2 3" />

            {/* Setback building line */}
            <rect
              x={model.setbacks.left * SCALE}
              y={model.setbacks.back * SCALE}
              width={Math.max(0, model.plot.width - model.setbacks.left - model.setbacks.right) * SCALE}
              height={Math.max(0, model.plot.depth - model.setbacks.front - model.setbacks.back) * SCALE}
              fill="none"
              stroke={dimBlue}
              strokeOpacity="0.45"
              strokeWidth="0.7"
              strokeDasharray="4 3"
            />

            {/* Rooms + Wet/Deck Tile Patterns */}
            {level.rooms.map((r) => {
              const meta = ROOM_META[r.type];
              const isSelected = r.id === selectedRoomId;
              const rx = r.x * SCALE;
              const ry = r.y * SCALE;
              const rw = r.width * SCALE;
              const rd = r.depth * SCALE;
              const hatch =
                r.type === 'bathroom' || r.type === 'utility' || r.type === 'kitchen'
                  ? 'url(#cad-tile-wet)'
                  : r.isBalcony || r.type === 'balcony' || r.type === 'terrace'
                  ? 'url(#cad-deck)'
                  : null;

              return (
                <g key={r.id}>
                  <rect
                    data-room-id={r.id}
                    x={rx}
                    y={ry}
                    width={rw}
                    height={rd}
                    fill={isPaper ? meta.colorPaper : meta.colorDark}
                    className="cursor-move"
                    onPointerDown={(e) => handlePointerDownRoom(e, r)}
                  />
                  {hatch && <rect x={rx} y={ry} width={rw} height={rd} fill={hatch} pointerEvents="none" />}
                  {r.openToSky && (
                    <g pointerEvents="none" opacity={0.55}>
                      <line x1={rx} y1={ry} x2={rx + rw} y2={ry + rd} stroke={inkMute} strokeWidth="0.6" strokeDasharray="4 3" />
                      <line x1={rx + rw} y1={ry} x2={rx} y2={ry + rd} stroke={inkMute} strokeWidth="0.6" strokeDasharray="4 3" />
                    </g>
                  )}
                  {isSelected && (
                    <rect x={rx} y={ry} width={rw} height={rd} fill="rgba(37,99,235,0.08)" stroke="#2563eb" strokeWidth={1.6} pointerEvents="none" />
                  )}
                </g>
              );
            })}

            {/* Furniture & Architectural Fixtures */}
            {showFurniture &&
              level.furniture.map((f) => {
                const room = level.rooms.find((r) => r.id === f.roomId);
                return room ? renderFurniture(f, room) : null;
              })}

            {/* Heavy Poché Architectural Walls */}
            {levelGeom.walls.map((w) => {
              const strokeW = Math.max(2.2, w.thickness * SCALE * (w.isParapet ? 0.45 : 0.96));
              return (
                <g key={w.id} pointerEvents="none">
                  <line
                    x1={w.x1 * SCALE}
                    y1={w.y1 * SCALE}
                    x2={w.x2 * SCALE}
                    y2={w.y2 * SCALE}
                    stroke={w.isExterior ? wallExt : wallInt}
                    strokeWidth={strokeW}
                    strokeLinecap="square"
                  />
                  {w.isExterior && !w.isParapet && (
                    <line x1={w.x1 * SCALE} y1={w.y1 * SCALE} x2={w.x2 * SCALE} y2={w.y2 * SCALE} stroke="url(#cad-hatch-wall)" strokeWidth={strokeW} strokeLinecap="square" />
                  )}
                  {/* Openings */}
                  {w.openings.map(({ opening: op, centerDist }) => {
                    const isH = w.orientation === 'horizontal';
                    const cx = isH ? (w.x1 + centerDist) * SCALE : w.x1 * SCALE;
                    const cy = isH ? w.y1 * SCALE : (w.y1 + centerDist) * SCALE;
                    const len = Math.min(op.width, w.length - 0.2) * SCALE;
                    const clear = isPaper ? '#ffffff' : '#0f141d';
                    const gCol = isPaper ? '#2563eb' : '#60a5fa';

                    if (op.type === 'window' || op.type === 'sliding_door') {
                      return isH ? (
                        <g key={op.id}>
                          <rect x={cx - len / 2} y={cy - strokeW / 2 - 0.5} width={len} height={strokeW + 1} fill={clear} />
                          <line x1={cx - len / 2} y1={cy - strokeW / 2} x2={cx + len / 2} y2={cy - strokeW / 2} stroke={wallExt} strokeWidth="0.7" />
                          <line x1={cx - len / 2} y1={cy + strokeW / 2} x2={cx + len / 2} y2={cy + strokeW / 2} stroke={wallExt} strokeWidth="0.7" />
                          <line x1={cx - len / 2} y1={cy - 1.1} x2={cx + len / 2} y2={cy - 1.1} stroke={gCol} strokeWidth="1" />
                          <line x1={cx - len / 2} y1={cy + 1.1} x2={cx + len / 2} y2={cy + 1.1} stroke={gCol} strokeWidth="1" />
                        </g>
                      ) : (
                        <g key={op.id}>
                          <rect x={cx - strokeW / 2 - 0.5} y={cy - len / 2} width={strokeW + 1} height={len} fill={clear} />
                          <line x1={cx - strokeW / 2} y1={cy - len / 2} x2={cx - strokeW / 2} y2={cy + len / 2} stroke={wallExt} strokeWidth="0.7" />
                          <line x1={cx + strokeW / 2} y1={cy - len / 2} x2={cx + strokeW / 2} y2={cy + len / 2} stroke={wallExt} strokeWidth="0.7" />
                          <line x1={cx - 1.1} y1={cy - len / 2} x2={cx - 1.1} y2={cy + len / 2} stroke={gCol} strokeWidth="1" />
                          <line x1={cx + 1.1} y1={cy - len / 2} x2={cx + 1.1} y2={cy + len / 2} stroke={gCol} strokeWidth="1" />
                        </g>
                      );
                    }
                    if (op.type === 'door') {
                      const rS = Math.min(24, len);
                      return isH ? (
                        <g key={op.id}>
                          <rect x={cx - len / 2} y={cy - strokeW / 2 - 0.5} width={len} height={strokeW + 1} fill={clear} />
                          <line x1={cx - len / 2} y1={cy} x2={cx - len / 2} y2={cy + rS} stroke={wallExt} strokeWidth="1.2" />
                          <path d={`M ${cx - len / 2} ${cy + rS} A ${rS} ${rS} 0 0 0 ${cx - len / 2 + rS} ${cy}`} fill="none" stroke={inkMute} strokeWidth="0.6" />
                        </g>
                      ) : (
                        <g key={op.id}>
                          <rect x={cx - strokeW / 2 - 0.5} y={cy - len / 2} width={strokeW + 1} height={len} fill={clear} />
                          <line x1={cx} y1={cy - len / 2} x2={cx + rS} y2={cy - len / 2} stroke={wallExt} strokeWidth="1.2" />
                          <path d={`M ${cx + rS} ${cy - len / 2} A ${rS} ${rS} 0 0 1 ${cx} ${cy - len / 2 + rS}`} fill="none" stroke={inkMute} strokeWidth="0.6" />
                        </g>
                      );
                    }
                    return isH ? (
                      <rect key={op.id} x={cx - len / 2} y={cy - strokeW / 2 - 0.5} width={len} height={strokeW + 1} fill={clear} />
                    ) : (
                      <rect key={op.id} x={cx - strokeW / 2 - 0.5} y={cy - len / 2} width={strokeW + 1} height={len} fill={clear} />
                    );
                  })}
                </g>
              );
            })}

            {/* Structural RCC Column Squares at Grid Intersections */}
            {columns.map((c, idx) => (
              <rect key={`col-${idx}`} x={c.x * SCALE - 4.2} y={c.y * SCALE - 4.2} width={8.4} height={8.4} fill={wallExt} stroke={isPaper ? '#0f172a' : '#020617'} strokeWidth="0.8" pointerEvents="none" />
            ))}

            {/* Clean Architectural Room Callouts */}
            {level.rooms.map((r) => {
              const cx = (r.x + r.width / 2) * SCALE;
              const cy = (r.y + r.depth / 2) * SCALE;
              const small = r.width < 6.5 || r.depth < 5.5;
              return (
                <g key={`lbl-${r.id}`} pointerEvents="none">
                  <rect
                    x={cx - (small ? 22 : 30)}
                    y={cy - (showDimensions ? 10 : 5)}
                    width={small ? 44 : 60}
                    height={showDimensions ? 21 : 10}
                    rx="1.5"
                    fill={isPaper ? 'rgba(255,255,255,0.82)' : 'rgba(15,20,29,0.78)'}
                  />
                  <text x={cx} y={cy - (showDimensions ? 2.5 : -2.5)} textAnchor="middle" fontSize={small ? 6.2 : 7} fontWeight="700" letterSpacing="0.5" fill={ink}>
                    {r.name.toUpperCase()}
                  </text>
                  {showDimensions && (
                    <text x={cx} y={cy + 7.5} textAnchor="middle" fontSize={small ? 5.6 : 6.4} fontFamily="JetBrains Mono, monospace" fill={inkMute}>
                      {formatLength(r.width, unit, 1)}×{formatLength(r.depth, unit, 1)}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Two-Tier Dimension Chains (Overall + Grid Bays) */}
            {showDimensions && (
              <g pointerEvents="none" fontFamily="JetBrains Mono, monospace" fill={inkMid}>
                {/* Outer overall width */}
                <line x1={0} y1={-24} x2={pw} y2={-24} stroke={inkMute} strokeWidth="0.7" />
                <line x1={-3} y1={-21} x2={3} y2={-27} stroke={ink} strokeWidth="1.2" />
                <line x1={pw - 3} y1={-21} x2={pw + 3} y2={-27} stroke={ink} strokeWidth="1.2" />
                <text x={pw / 2} y={-28} textAnchor="middle" fontSize="8" fontWeight="600">{formatLength(model.plot.width, unit, 1)}</text>

                {/* Inner bay-to-bay X chain */}
                {gridX.slice(0, -1).map((gx, i) => {
                  const nx = gridX[i + 1];
                  const mid = ((gx + nx) / 2) * SCALE;
                  return (
                    <g key={`dx-${i}`}>
                      <line x1={gx * SCALE} y1={-11} x2={nx * SCALE} y2={-11} stroke={dimBlue} strokeWidth="0.65" />
                      <line x1={gx * SCALE - 2} y1={-9} x2={gx * SCALE + 2} y2={-13} stroke={dimBlue} strokeWidth="1" />
                      <text x={mid} y={-14} textAnchor="middle" fontSize="6" fill={dimBlue}>{formatLength(nx - gx, unit, 1)}</text>
                    </g>
                  );
                })}

                {/* Outer overall depth */}
                <line x1={-24} y1={0} x2={-24} y2={pd} stroke={inkMute} strokeWidth="0.7" />
                <line x1={-27} y1={3} x2={-21} y2={-3} stroke={ink} strokeWidth="1.2" />
                <line x1={-27} y1={pd + 3} x2={-21} y2={pd - 3} stroke={ink} strokeWidth="1.2" />
                <g transform={`translate(-29, ${pd / 2}) rotate(-90)`}>
                  <text textAnchor="middle" fontSize="8" fontWeight="600">{formatLength(model.plot.depth, unit, 1)}</text>
                </g>

                {/* Inner bay-to-bay Y chain */}
                {gridY.slice(0, -1).map((gy, i) => {
                  const ny = gridY[i + 1];
                  const mid = ((gy + ny) / 2) * SCALE;
                  return (
                    <g key={`dy-${i}`}>
                      <line x1={-11} y1={gy * SCALE} x2={-11} y2={ny * SCALE} stroke={dimBlue} strokeWidth="0.65" />
                      <line x1={-13} y1={gy * SCALE + 2} x2={-9} y2={gy * SCALE - 2} stroke={dimBlue} strokeWidth="1" />
                      <g transform={`translate(-14, ${mid}) rotate(-90)`}>
                        <text textAnchor="middle" fontSize="6" fill={dimBlue}>{formatLength(ny - gy, unit, 1)}</text>
                      </g>
                    </g>
                  );
                })}
              </g>
            )}

            {/* Selected Room Resize Handles */}
            {selectedRoom && editorTool === 'select' && (
              <g>
                <rect data-resize="w" x={selectedRoom.x * SCALE - 4.5} y={(selectedRoom.y + selectedRoom.depth / 2) * SCALE - 12} width={9} height={24} rx={2.5} fill="#0071e3" stroke="#fff" strokeWidth={1.4} className="cursor-ew-resize" onPointerDown={(e) => handleResizeStart(e, selectedRoom, 'resize-w')} />
                <rect data-resize="e" x={(selectedRoom.x + selectedRoom.width) * SCALE - 4.5} y={(selectedRoom.y + selectedRoom.depth / 2) * SCALE - 12} width={9} height={24} rx={2.5} fill="#0071e3" stroke="#fff" strokeWidth={1.4} className="cursor-ew-resize" onPointerDown={(e) => handleResizeStart(e, selectedRoom, 'resize-e')} />
                <rect data-resize="n" x={(selectedRoom.x + selectedRoom.width / 2) * SCALE - 12} y={selectedRoom.y * SCALE - 4.5} width={24} height={9} rx={2.5} fill="#0071e3" stroke="#fff" strokeWidth={1.4} className="cursor-ns-resize" onPointerDown={(e) => handleResizeStart(e, selectedRoom, 'resize-n')} />
                <rect data-resize="s" x={(selectedRoom.x + selectedRoom.width / 2) * SCALE - 12} y={(selectedRoom.y + selectedRoom.depth) * SCALE - 4.5} width={24} height={9} rx={2.5} fill="#0071e3" stroke="#fff" strokeWidth={1.4} className="cursor-ns-resize" onPointerDown={(e) => handleResizeStart(e, selectedRoom, 'resize-s')} />
              </g>
            )}
          </g>

          {/* Engineering Title Block Strip at Bottom of Sheet */}
          <g transform={`translate(15, ${vh - 58})`} fontFamily="JetBrains Mono, monospace">
            <rect x="0" y="0" width={vw - 30} height="43" fill={isPaper ? '#f8fafc' : '#0d121a'} stroke={sheetBorder} strokeWidth="0.8" />
            <line x1={(vw - 30) * 0.48} y1="0" x2={(vw - 30) * 0.48} y2="43" stroke={sheetBorder} strokeWidth="0.6" />
            <line x1={(vw - 30) * 0.72} y1="0" x2={(vw - 30) * 0.72} y2="43" stroke={sheetBorder} strokeWidth="0.6" />
            <line x1={(vw - 30) * 0.88} y1="0" x2={(vw - 30) * 0.88} y2="43" stroke={sheetBorder} strokeWidth="0.6" />

            <text x="10" y="14" fontSize="6" fill={inkMute}>PROJECT</text>
            <text x="10" y="29" fontSize="9" fontWeight="700" fontFamily="Inter, sans-serif" fill={ink}>{model.name}</text>

            <text x={(vw - 30) * 0.48 + 8} y="14" fontSize="6" fill={inkMute}>FLOOR / AREA</text>
            <text x={(vw - 30) * 0.48 + 8} y="29" fontSize="7.5" fontWeight="600" fill={ink}>{level.name.toUpperCase()} · {formatArea(levelGeom.builtUpArea, unit)}</text>

            <text x={(vw - 30) * 0.72 + 8} y="14" fontSize="6" fill={inkMute}>FACING</text>
            <text x={(vw - 30) * 0.72 + 8} y="29" fontSize="7.5" fontWeight="600" fill={dimBlue}>{model.plot.roadSide.toUpperCase()}</text>

            <text x={(vw - 30) * 0.88 + 8} y="14" fontSize="6" fill={inkMute}>SHEET</text>
            <text x={(vw - 30) * 0.88 + 8} y="29" fontSize="9" fontWeight="700" fill={ink}>A-10{activeLevelIndex + 1}</text>

            {/* Graphic Scale Bar inside right corner of North area */}
            <g transform={`translate(${(vw - 30) * 0.36}, 26)`}>
              <rect x="0" y="0" width="20" height="3" fill={ink} />
              <rect x="20" y="0" width="20" height="3" fill="none" stroke={ink} strokeWidth="0.6" />
              <text x="0" y="-2" fontSize="4.8" fill={inkMute}>0</text>
              <text x="38" y="-2" fontSize="4.8" fill={inkMute}>4'</text>
            </g>
          </g>

          {/* Architectural North Arrow top-right corner of sheet */}
          <g transform={`translate(${vw - 36}, 38) rotate(${model.plot.northAngle})`}>
            <circle r="11" fill={isPaper ? '#fff' : '#121720'} stroke={inkMid} strokeWidth="0.8" />
            <polygon points="0,-8.5 2.5,2 0,0 -2.5,2" fill={ink} />
            <text y="-13" textAnchor="middle" fontSize="6" fontWeight="700" fill={ink}>N</text>
          </g>
        </svg>

        {/* Selected Room Inspector */}
        {selectedRoom && (
          <div className="absolute top-3 left-3 w-52 rounded-xl studio-glass p-3 space-y-2">
            <div className="flex items-center justify-between gap-1.5">
              <input value={selectedRoom.name} onChange={(e) => updateRoom(selectedRoom.id, { name: e.target.value })} className="bg-transparent text-[12px] font-semibold text-[#1d1d1f] outline-none border-b border-transparent focus:border-[#0071e3] w-full truncate" />
              <button onClick={() => rotateRoom(selectedRoom.id, 1)} title="Rotate room 90° around center" className="p-1 rounded-md text-[#6e6e73] hover:text-[#1d1d1f] hover:bg-[#f2f2f5]">
                <RotateCw className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => deleteRoom(selectedRoom.id)} title="Delete room" className="p-1 rounded-md text-[#9a9aa0] hover:text-rose-600 hover:bg-rose-50">
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
              <label className="flex flex-col gap-0.5 text-[#6e6e73]">
                Width (ft)
                <input type="number" step={0.5} min={4} value={selectedRoom.width} onChange={(e) => updateRoom(selectedRoom.id, { width: Number(e.target.value) || 4 })} className="bg-[#f5f5f7] border border-[#e5e5ea] rounded-md px-2 py-1 font-mono text-[#1d1d1f] outline-none focus:border-[#0071e3]" />
              </label>
              <label className="flex flex-col gap-0.5 text-[#6e6e73]">
                Depth (ft)
                <input type="number" step={0.5} min={4} value={selectedRoom.depth} onChange={(e) => updateRoom(selectedRoom.id, { depth: Number(e.target.value) || 4 })} className="bg-[#f5f5f7] border border-[#e5e5ea] rounded-md px-2 py-1 font-mono text-[#1d1d1f] outline-none focus:border-[#0071e3]" />
              </label>
            </div>
            <div className="flex justify-between text-[10.5px] font-mono text-[#6e6e73] pt-1 border-t border-[#efeff2]">
              <span>Area</span><span className="text-[#1d1d1f] font-medium">{formatArea(selectedRoom.width * selectedRoom.depth, unit)}</span>
            </div>
          </div>
        )}
      </div>

      {/* Crisp Light Bottom CAD Tool Strip */}
      <div className="h-10 shrink-0 border-t border-[#e5e5ea] bg-white px-3 flex items-center justify-between gap-2 z-10">
        <div className="flex items-center gap-0.5 overflow-x-auto no-scrollbar">
          {tools.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setEditorTool(id)}
              title={label}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium transition whitespace-nowrap ${
                editorTool === id ? 'bg-[#1d1d1f] text-white' : 'text-[#6e6e73] hover:text-[#1d1d1f] hover:bg-[#f2f2f5]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">{label}</span>
            </button>
          ))}
          {editorTool === 'add_room' && (
            <select value={newRoomType} onChange={(e) => setNewRoomType(e.target.value as RoomType)} className="ml-1 bg-[#f5f5f7] border border-[#e5e5ea] rounded-md px-2 py-1 text-[11px] text-[#1d1d1f] outline-none">
              {Object.entries(ROOM_META).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button onClick={() => setZoom((z) => Math.max(0.45, +(z - 0.15).toFixed(2)))} className="p-1 text-[#6e6e73] hover:text-[#1d1d1f]"><ZoomOut className="w-3.5 h-3.5" /></button>
          <span className="text-[10.5px] font-mono text-[#1d1d1f] w-9 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
          <button onClick={() => setZoom((z) => Math.min(3.4, +(z + 0.15).toFixed(2)))} className="p-1 text-[#6e6e73] hover:text-[#1d1d1f]"><ZoomIn className="w-3.5 h-3.5" /></button>
          <button onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }} className="px-1.5 py-0.5 text-[10px] font-mono text-[#6e6e73] hover:text-[#1d1d1f] rounded hover:bg-[#f2f2f5]">FIT</button>
        </div>
      </div>
    </div>
  );
}
