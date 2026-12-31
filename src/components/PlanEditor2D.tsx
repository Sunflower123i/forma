import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  DoorOpen,
  FlipHorizontal2,
  FlipVertical2,
  Grid3x3,
  Hand,
  Lock,
  Magnet,
  Maximize2,
  Moon,
  MousePointer2,
  PanelTopOpen,
  Plus,
  PlusSquare,
  Redo2,
  RotateCw,
  Ruler,
  Sofa,
  Square,
  Sun,
  Trash2,
  Undo2,
  Unlock,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  GRID_SPACING_OPTIONS,
  buildDefaultOpening,
  computeDoorSwingGeometry,
  computeResizedRect,
  findNearestWallAtPoint,
  getOpeningAxisSpan,
  getOpeningLimits,
  getRoomDimensionLimits,
  snapRoomMove,
  snapValue,
  validateMultiRoomMove,
  validateOpeningEdit,
  validateRoomRect,
  type Rect,
  type ResizeHandle,
  type SnapGuide,
} from '../engine/cad';
import { isFurnitureAllowedInRoom } from '../engine/spatial';
import { ROOM_META, formatArea, formatLength } from '../lib/units';
import { useHouseStore, type EditorTool } from '../store/useHouseStore';
import type { FurnitureItem, Opening, OpeningType, Room, RoomType, Side } from '../types/house';

interface DragState {
  kind: 'move' | 'move-multi' | 'resize' | 'pan' | 'op-move' | 'op-resize-start' | 'op-resize-end';
  roomId?: string;
  openingId?: string;
  handle?: ResizeHandle;
  startClientX: number;
  startClientY: number;
  startWorldX: number;
  startWorldY: number;
  origRoom?: Room;
  origOpening?: Opening;
  origPan?: { x: number; y: number };
  moved?: boolean;
}

interface RoomPreview {
  roomId: string;
  rect: Rect;
  ok: boolean;
  message?: string;
  suggestion?: string;
  conflictingRoomIds: string[];
  conflictingOpeningIds: string[];
  suggestedRect?: Rect;
  guides: SnapGuide[];
}

interface MultiPreview {
  nextRects: Record<string, Rect>;
  ok: boolean;
  message?: string;
  conflictingRoomIds: string[];
}

interface OpeningPreview {
  opening: Opening;
  ok: boolean;
  message?: string;
  conflictingOpeningIds: string[];
  conflictingRoomIds: string[];
}

const SCALE = 10;

const TOOL_TO_OPENING: Partial<Record<EditorTool, OpeningType>> = {
  add_door: 'door',
  add_window: 'window',
  add_sliding: 'sliding_door',
  add_arch: 'arch',
  add_shutter: 'shutter',
};

const HANDLE_CURSORS: Record<ResizeHandle, string> = {
  n: 'cursor-ns-resize',
  s: 'cursor-ns-resize',
  e: 'cursor-ew-resize',
  w: 'cursor-ew-resize',
  nw: 'cursor-nwse-resize',
  se: 'cursor-nwse-resize',
  ne: 'cursor-nesw-resize',
  sw: 'cursor-nesw-resize',
};

export function PlanEditor2D() {
  const {
    model,
    geometry,
    past,
    future,
    activeLevelIndex,
    setActiveLevelIndex,
    selectedRoomId,
    selectedRoomIds,
    selectedOpeningId,
    toggleSelectRoom,
    selectOpening,
    clearSelection,
    editorTool,
    setEditorTool,
    planTheme,
    setPlanTheme,
    unit,
    snapEnabled,
    toggleSnap,
    gridSpacing,
    setGridSpacing,
    snapToRooms,
    toggleSnapToRooms,
    syncStairs,
    toggleSyncStairs,
    showFurniture,
    toggleFurniture,
    showDimensions,
    toggleDimensions,
    editorFeedback,
    clearEditorFeedback,
    setEditorFeedback,
    undo,
    redo,
    updateRoom,
    tryUpdateRoomRect,
    tryMoveSelectedRooms,
    applySuggestedEdit,
    toggleRoomLock,
    setRoomsLocked,
    rotateRoom,
    addRoom,
    deleteRoom,
    tryDeleteSelection,
    tryAddOpening,
    tryUpdateOpening,
    flipOpeningSwing,
    deleteOpening,
    addFloor,
  } = useHouseStore();

  const [zoom, setZoom] = useState(1.0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [drag, setDrag] = useState<DragState | null>(null);
  const [roomPreview, setRoomPreview] = useState<RoomPreview | null>(null);
  const [multiPreview, setMultiPreview] = useState<MultiPreview | null>(null);
  const [opPreview, setOpPreview] = useState<OpeningPreview | null>(null);
  const [hoverOpening, setHoverOpening] = useState<OpeningPreview | null>(null);
  const [newRoomType, setNewRoomType] = useState<RoomType>('study');
  const svgRef = useRef<SVGSVGElement | null>(null);

  const levelGeom = geometry.levels[activeLevelIndex] ?? geometry.levels[0];
  const level = levelGeom.level;
  const isPaper = planTheme === 'paper';

  const padL = 78;
  const padT = 76;
  const padR = 54;
  const padB = 96;
  const pw = model.plot.width * SCALE;
  const pd = model.plot.depth * SCALE;
  const vw = pw + padL + padR;
  const vh = pd + padT + padB;

  const selectedRoom = useMemo(
    () => (selectedRoomIds.length === 1 ? level.rooms.find((r) => r.id === selectedRoomId) ?? null : null),
    [level.rooms, selectedRoomId, selectedRoomIds.length]
  );

  const selectedRooms = useMemo(
    () => level.rooms.filter((r) => selectedRoomIds.includes(r.id)),
    [level.rooms, selectedRoomIds]
  );

  const selectedOpening = useMemo(
    () => level.openings.find((o) => o.id === selectedOpeningId) ?? null,
    [level.openings, selectedOpeningId]
  );

  const selectedOpeningHost = useMemo(
    () => (selectedOpening ? level.rooms.find((r) => r.id === selectedOpening.roomId) ?? null : null),
    [level.rooms, selectedOpening]
  );

  const selectedRoomLimits = useMemo(
    () => (selectedRoom ? getRoomDimensionLimits(selectedRoom.type, model) : null),
    [selectedRoom, model]
  );

  // Active conflict highlights (from live drag preview or last rejected edit)
  const conflictRoomIds = useMemo(() => {
    const ids = new Set<string>();
    if (roomPreview && !roomPreview.ok) roomPreview.conflictingRoomIds.forEach((id) => ids.add(id));
    if (multiPreview && !multiPreview.ok) multiPreview.conflictingRoomIds.forEach((id) => ids.add(id));
    if (opPreview && !opPreview.ok) opPreview.conflictingRoomIds.forEach((id) => ids.add(id));
    if (hoverOpening && !hoverOpening.ok) hoverOpening.conflictingRoomIds.forEach((id) => ids.add(id));
    if (editorFeedback?.severity === 'error') editorFeedback.conflictingRoomIds.forEach((id) => ids.add(id));
    return ids;
  }, [roomPreview, multiPreview, opPreview, hoverOpening, editorFeedback]);

  const conflictOpeningIds = useMemo(() => {
    const ids = new Set<string>();
    if (roomPreview && !roomPreview.ok) roomPreview.conflictingOpeningIds.forEach((id) => ids.add(id));
    if (opPreview && !opPreview.ok) opPreview.conflictingOpeningIds.forEach((id) => ids.add(id));
    if (hoverOpening && !hoverOpening.ok) hoverOpening.conflictingOpeningIds.forEach((id) => ids.add(id));
    if (editorFeedback?.severity === 'error') editorFeedback.conflictingOpeningIds.forEach((id) => ids.add(id));
    return ids;
  }, [roomPreview, opPreview, hoverOpening, editorFeedback]);

  // Escape key cancels active operation cleanly without corrupting HouseModel or history
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (drag || roomPreview || multiPreview || opPreview) {
          e.preventDefault();
          e.stopPropagation();
          setDrag(null);
          setRoomPreview(null);
          setMultiPreview(null);
          setOpPreview(null);
        } else if (hoverOpening) {
          setHoverOpening(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [drag, roomPreview, multiPreview, opPreview, hoverOpening]);

  // Clear hover preview when switching tools
  useEffect(() => {
    if (!TOOL_TO_OPENING[editorTool]) setHoverOpening(null);
  }, [editorTool]);

  // Structural axis grid lines & RCC columns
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

  const snapCfg = useMemo(
    () => ({ enabled: snapEnabled, gridSpacing, snapToRooms }),
    [snapEnabled, gridSpacing, snapToRooms]
  );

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

    if (editorTool === 'pan') {
      setDrag({
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startWorldX: 0,
        startWorldY: 0,
        origPan: { ...pan },
      });
      return;
    }

    const opTool = TOOL_TO_OPENING[editorTool];
    if (opTool) {
      const near = findNearestWallAtPoint(level, fx, fy, 8);
      if (near) {
        tryAddOpening(near.room.id, near.side, opTool, near.offset);
      }
      return;
    }

    if (e.shiftKey) {
      toggleSelectRoom(room.id, true);
      return;
    }

    const isPartOfMulti = selectedRoomIds.length > 1 && selectedRoomIds.includes(room.id);
    if (!isPartOfMulti) {
      toggleSelectRoom(room.id, false);
    }
    clearEditorFeedback();

    if (room.locked && !isPartOfMulti) {
      setEditorFeedback({
        severity: 'error',
        message: `${room.name} is locked. Unlock it to move or resize.`,
        suggestion: 'Click the lock button or press L.',
        conflictingRoomIds: [room.id],
        conflictingOpeningIds: [],
      });
      return;
    }

    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    setDrag({
      kind: isPartOfMulti ? 'move-multi' : 'move',
      roomId: room.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startWorldX: fx,
      startWorldY: fy,
      origRoom: { ...room },
      moved: false,
    });
  };

  const handleResizeStart = (e: React.PointerEvent, room: Room, handle: ResizeHandle) => {
    e.stopPropagation();
    if (room.locked) {
      setEditorFeedback({
        severity: 'error',
        message: `${room.name} is locked. Unlock it before resizing.`,
        conflictingRoomIds: [room.id],
        conflictingOpeningIds: [],
      });
      return;
    }
    clearEditorFeedback();
    const { fx, fy } = clientToPlotFeet(e.clientX, e.clientY);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    setDrag({
      kind: 'resize',
      roomId: room.id,
      handle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startWorldX: fx,
      startWorldY: fy,
      origRoom: { ...room },
      moved: false,
    });
  };

  const handleOpeningPointerDown = (
    e: React.PointerEvent,
    op: Opening,
    kind: 'op-move' | 'op-resize-start' | 'op-resize-end' = 'op-move'
  ) => {
    e.stopPropagation();
    if (editorTool === 'pan' || TOOL_TO_OPENING[editorTool]) return;
    selectOpening(op.id);
    clearEditorFeedback();
    const { fx, fy } = clientToPlotFeet(e.clientX, e.clientY);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    setDrag({
      kind,
      openingId: op.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startWorldX: fx,
      startWorldY: fy,
      origOpening: { ...op },
      moved: false,
    });
  };

  const handleCanvasDown = (e: React.PointerEvent) => {
    const { fx, fy } = clientToPlotFeet(e.clientX, e.clientY);

    if (editorTool === 'add_room') {
      const rx = snapValue(Math.max(model.setbacks.left, Math.min(model.plot.width - model.setbacks.right - 10, fx - 5)), gridSpacing, snapEnabled);
      const ry = snapValue(Math.max(model.setbacks.back, Math.min(model.plot.depth - model.setbacks.front - 9, fy - 4.5)), gridSpacing, snapEnabled);
      addRoom(newRoomType, ROOM_META[newRoomType].label, rx, ry, 10, 9);
      return;
    }

    const opTool = TOOL_TO_OPENING[editorTool];
    if (opTool) {
      const near = findNearestWallAtPoint(level, fx, fy, 2.2);
      if (near) {
        tryAddOpening(near.room.id, near.side, opTool, near.offset);
      }
      return;
    }

    if (editorTool === 'select') {
      clearSelection();
    }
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
    const { fx, fy } = clientToPlotFeet(e.clientX, e.clientY);

    // Live hover preview when placing a door/window/sliding/arch
    const opTool = TOOL_TO_OPENING[editorTool];
    if (!drag && opTool) {
      const near = findNearestWallAtPoint(level, fx, fy, 2.4);
      if (near) {
        const draft = buildDefaultOpening('preview', near.room, near.side, opTool, near.offset);
        const check = validateOpeningEdit(level, {
          roomId: draft.roomId,
          side: draft.side,
          type: draft.type,
          offset: draft.offset,
          width: draft.width,
          height: draft.height,
          sillHeight: draft.sillHeight,
          swing: draft.swing,
        });
        setHoverOpening({
          opening: draft,
          ok: check.ok,
          message: check.errors[0]?.message,
          conflictingOpeningIds: check.conflictingOpeningIds,
          conflictingRoomIds: check.conflictingRoomIds,
        });
      } else {
        setHoverOpening(null);
      }
      return;
    }

    if (!drag) return;

    if (drag.kind === 'pan' && drag.origPan) {
      setPan({ x: drag.origPan.x + (e.clientX - drag.startClientX), y: drag.origPan.y + (e.clientY - drag.startClientY) });
      return;
    }

    const dx = fx - drag.startWorldX;
    const dy = fy - drag.startWorldY;
    const hasMoved = Math.abs(dx) > 0.08 || Math.abs(dy) > 0.08;

    if (drag.kind === 'move' && drag.origRoom && drag.roomId) {
      const snapped = snapRoomMove(drag.origRoom, dx, dy, level.rooms, [drag.roomId], model, snapCfg);
      const val = validateRoomRect(model, activeLevelIndex, drag.roomId, snapped.rect, { syncStairs });
      if (hasMoved || drag.moved) setDrag({ ...drag, moved: true });
      setRoomPreview({
        roomId: drag.roomId,
        rect: val.rect,
        ok: val.ok,
        message: val.errors[0]?.message,
        suggestion: val.errors[0]?.suggestion,
        conflictingRoomIds: val.conflictingRoomIds,
        conflictingOpeningIds: val.errors[0]?.conflictingOpeningIds ?? [],
        suggestedRect: val.suggestedRect,
        guides: snapped.guides,
      });
      return;
    }

    if (drag.kind === 'move-multi') {
      const sdx = snapValue(dx, gridSpacing, snapEnabled);
      const sdy = snapValue(dy, gridSpacing, snapEnabled);
      const res = validateMultiRoomMove(model, activeLevelIndex, selectedRoomIds, sdx, sdy);
      if (hasMoved || drag.moved) setDrag({ ...drag, moved: true });
      setMultiPreview({
        nextRects: res.nextRects,
        ok: res.ok,
        message: res.errors[0]?.message,
        conflictingRoomIds: res.conflictingRoomIds,
      });
      return;
    }

    if (drag.kind === 'resize' && drag.origRoom && drag.roomId && drag.handle) {
      const resized = computeResizedRect(drag.origRoom, drag.handle, dx, dy, level.rooms, drag.roomId, model, snapCfg);
      const val = validateRoomRect(model, activeLevelIndex, drag.roomId, resized.rect, { syncStairs });
      if (hasMoved || drag.moved) setDrag({ ...drag, moved: true });
      setRoomPreview({
        roomId: drag.roomId,
        rect: val.rect,
        ok: val.ok,
        message: val.errors[0]?.message,
        suggestion: val.errors[0]?.suggestion,
        conflictingRoomIds: val.conflictingRoomIds,
        conflictingOpeningIds: val.errors[0]?.conflictingOpeningIds ?? [],
        suggestedRect: val.suggestedRect,
        guides: resized.guides,
      });
      return;
    }

    if ((drag.kind === 'op-move' || drag.kind === 'op-resize-start' || drag.kind === 'op-resize-end') && drag.origOpening) {
      const orig = drag.origOpening;
      const room = level.rooms.find((r) => r.id === orig.roomId);
      if (!room) return;
      const horiz = orig.side === 'north' || orig.side === 'south';
      const edgeStart = horiz ? room.x : room.y;
      const edgeLen = horiz ? room.width : room.depth;
      const limits = getOpeningLimits(orig.type);
      const origSpan = getOpeningAxisSpan(orig, room);
      const step = snapEnabled ? Math.min(gridSpacing, 0.5) : 0.1;

      let nextStart = origSpan.start;
      let nextEnd = origSpan.end;
      const deltaAxis = horiz ? dx : dy;

      if (drag.kind === 'op-move') {
        const rawCenter = snapValue(origSpan.center + deltaAxis - edgeStart, step, snapEnabled) + edgeStart;
        nextStart = rawCenter - orig.width / 2;
        nextEnd = rawCenter + orig.width / 2;
      } else if (drag.kind === 'op-resize-start') {
        const rawStart = snapValue(origSpan.start + deltaAxis - edgeStart, step, snapEnabled) + edgeStart;
        nextStart = Math.max(edgeStart + 0.25, Math.min(origSpan.end - limits.min, rawStart));
        nextEnd = origSpan.end;
        if (nextEnd - nextStart > limits.max) nextStart = nextEnd - limits.max;
      } else {
        const rawEnd = snapValue(origSpan.end + deltaAxis - edgeStart, step, snapEnabled) + edgeStart;
        nextEnd = Math.min(edgeStart + edgeLen - 0.25, Math.max(origSpan.start + limits.min, rawEnd));
        nextStart = origSpan.start;
        if (nextEnd - nextStart > limits.max) nextEnd = nextStart + limits.max;
      }

      const nextW = +(nextEnd - nextStart).toFixed(2);
      const nextOff = +(((nextStart + nextEnd) / 2 - edgeStart) / edgeLen).toFixed(3);
      const candidate: Opening = { ...orig, offset: nextOff, width: nextW };
      const check = validateOpeningEdit(level, candidate);
      if (hasMoved || drag.moved) setDrag({ ...drag, moved: true });
      setOpPreview({
        opening: candidate,
        ok: check.ok,
        message: check.errors[0]?.message,
        conflictingOpeningIds: check.conflictingOpeningIds,
        conflictingRoomIds: check.conflictingRoomIds,
      });
    }
  };

  const handlePointerUp = () => {
    if (!drag) return;

    if ((drag.kind === 'move' || drag.kind === 'resize') && roomPreview && drag.moved) {
      if (roomPreview.ok) {
        tryUpdateRoomRect(roomPreview.roomId, roomPreview.rect);
      } else {
        setEditorFeedback({
          severity: 'error',
          message: roomPreview.message ?? 'Invalid position rejected.',
          suggestion: roomPreview.suggestion,
          conflictingRoomIds: roomPreview.conflictingRoomIds,
          conflictingOpeningIds: roomPreview.conflictingOpeningIds,
          targetRoomId: roomPreview.roomId,
          suggestedRect: roomPreview.suggestedRect,
        });
      }
    } else if (drag.kind === 'move-multi' && multiPreview && drag.moved && drag.origRoom) {
      const sampleId = Object.keys(multiPreview.nextRects)[0];
      const origSample = level.rooms.find((r) => r.id === sampleId);
      if (sampleId && origSample) {
        const nr = multiPreview.nextRects[sampleId];
        tryMoveSelectedRooms(+(nr.x - origSample.x).toFixed(2), +(nr.y - origSample.y).toFixed(2));
      }
    } else if (
      (drag.kind === 'op-move' || drag.kind === 'op-resize-start' || drag.kind === 'op-resize-end') &&
      opPreview &&
      drag.moved
    ) {
      tryUpdateOpening(
        opPreview.opening.id,
        { offset: opPreview.opening.offset, width: opPreview.opening.width },
        true
      );
    }

    setDrag(null);
    setRoomPreview(null);
    setMultiPreview(null);
    setOpPreview(null);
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
  const sheetBorder = isPaper ? '#0f172a' : 'rgba(148,163,184,0.35)';
  const wallExt = isPaper ? '#0f172a' : '#f1f5f9';
  const wallInt = isPaper ? '#334155' : '#94a3b8';
  const dimBlue = isPaper ? '#1e3a8a' : '#60a5fa';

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

    return wrap(<rect x={fx} y={fy} width={fw} height={fd} rx="1.5" fill={furnFill} stroke={furnStroke} strokeWidth="0.85" />);
  };

  const renderOpeningPreviewGhost = (preview: OpeningPreview) => {
    const room = level.rooms.find((r) => r.id === preview.opening.roomId);
    if (!room) return null;
    const sp = getOpeningAxisSpan(preview.opening, room);
    const isH = sp.orientation === 'horizontal';
    const cx = isH ? sp.center * SCALE : sp.coord * SCALE;
    const cy = isH ? sp.coord * SCALE : sp.center * SCALE;
    const len = preview.opening.width * SCALE;
    const color = preview.ok ? '#16a34a' : '#dc2626';
    const distFromStart = sp.start - sp.edgeStart;

    return (
      <g pointerEvents="none">
        {isH ? (
          <rect x={cx - len / 2} y={cy - 6} width={len} height={12} rx="2" fill={color} fillOpacity="0.24" stroke={color} strokeWidth="1.6" strokeDasharray={preview.ok ? undefined : '3 2'} />
        ) : (
          <rect x={cx - 6} y={cy - len / 2} width={12} height={len} rx="2" fill={color} fillOpacity="0.24" stroke={color} strokeWidth="1.6" strokeDasharray={preview.ok ? undefined : '3 2'} />
        )}
        <g transform={`translate(${cx}, ${cy - 14})`}>
          <rect x={-42} y={-10} width={84} height={15} rx="3" fill={preview.ok ? '#14532d' : '#7f1d1d'} fillOpacity="0.92" />
          <text textAnchor="middle" y="0.5" fontSize="5.8" fontFamily="JetBrains Mono, monospace" fill="#fff" fontWeight="600">
            {preview.ok
              ? `${preview.opening.width}' · ${formatLength(distFromStart, unit, 1)}`
              : 'INVALID'}
          </text>
        </g>
      </g>
    );
  };

  const tools: Array<{ id: EditorTool; label: string; icon: typeof MousePointer2 }> = [
    { id: 'select', label: 'Select', icon: MousePointer2 },
    { id: 'pan', label: 'Pan', icon: Hand },
    { id: 'add_room', label: 'Room', icon: PlusSquare },
    { id: 'add_door', label: 'Door', icon: DoorOpen },
    { id: 'add_window', label: 'Window', icon: Square },
    { id: 'add_sliding', label: 'Glazing', icon: Maximize2 },
    { id: 'add_arch', label: 'Arch', icon: PanelTopOpen },
  ];

  // Grid line visual spacing (clamped so 0.25 ft stays crisp and not muddy)
  const gridStepPx = Math.max(2.5, gridSpacing * SCALE);
  const majorStepPx = Math.max(SCALE * 2, gridStepPx * 4);

  const selectedRoomIsStair = selectedRoom?.type === 'staircase' && model.levels.length > 1;
  const selectedOpeningSpan =
    selectedOpening && selectedOpeningHost ? getOpeningAxisSpan(selectedOpening, selectedOpeningHost) : null;

  return (
    <div className={`relative flex flex-col h-full w-full overflow-hidden select-none ${isPaper ? 'drafting-bg-paper' : 'drafting-bg-dark'}`}>
      {/* Top CAD Toolbar */}
      <div className="h-10 shrink-0 border-b border-[#e5e5ea] bg-white px-3 flex items-center justify-between gap-2 z-10">
        <div className="flex items-center gap-1.5 min-w-0">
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

          <div className="flex items-center gap-0.5 border-l border-[#e5e5ea] pl-1.5">
            <button
              onClick={undo}
              disabled={past.length === 0}
              title={`Undo (Ctrl+Z)${past.length ? ` · ${past.length}` : ''}`}
              className="p-1.5 rounded-md text-[#6e6e73] hover:text-[#1d1d1f] hover:bg-[#f2f2f5] disabled:opacity-30 disabled:hover:bg-transparent transition"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={redo}
              disabled={future.length === 0}
              title={`Redo (Ctrl+Shift+Z)${future.length ? ` · ${future.length}` : ''}`}
              className="p-1.5 rounded-md text-[#6e6e73] hover:text-[#1d1d1f] hover:bg-[#f2f2f5] disabled:opacity-30 disabled:hover:bg-transparent transition"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <span className="text-[11px] font-mono text-[#9a9aa0] hidden 2xl:inline truncate">
          {level.name} · {formatArea(levelGeom.builtUpArea, unit)}
        </span>

        <div className="flex items-center gap-0.5">
          <button onClick={toggleDimensions} title="Dimensions & Grid" className={`p-1.5 rounded-md transition ${showDimensions ? 'bg-[#f2f2f5] text-[#1d1d1f]' : 'text-[#9a9aa0] hover:text-[#1d1d1f]'}`}>
            <Ruler className="w-3.5 h-3.5" />
          </button>
          <button onClick={toggleFurniture} title="Fixtures & Furniture" className={`p-1.5 rounded-md transition ${showFurniture ? 'bg-[#f2f2f5] text-[#1d1d1f]' : 'text-[#9a9aa0] hover:text-[#1d1d1f]'}`}>
            <Sofa className="w-3.5 h-3.5" />
          </button>
          <button onClick={toggleSnapToRooms} title="Snap to adjacent walls" className={`p-1.5 rounded-md transition ${snapToRooms ? 'bg-[#f2f2f5] text-[#1d1d1f]' : 'text-[#9a9aa0] hover:text-[#1d1d1f]'}`}>
            <Magnet className="w-3.5 h-3.5" />
          </button>
          <button onClick={toggleSnap} title="Toggle grid snap" className={`p-1.5 rounded-md transition ${snapEnabled ? 'bg-[#f2f2f5] text-[#1d1d1f]' : 'text-[#9a9aa0] hover:text-[#1d1d1f]'}`}>
            <Grid3x3 className="w-3.5 h-3.5" />
          </button>
          <select
            aria-label="Grid spacing"
            value={gridSpacing}
            onChange={(e) => setGridSpacing(Number(e.target.value))}
            title="Grid snap spacing (feet)"
            className="h-6 bg-[#f5f5f7] border border-[#e5e5ea] rounded-md px-1 text-[10px] font-mono text-[#1d1d1f] outline-none"
          >
            {GRID_SPACING_OPTIONS.map((g) => (
              <option key={g} value={g}>
                {g}'
              </option>
            ))}
          </select>
          <div className="w-px h-4 bg-[#e5e5ea] mx-1" />
          <button onClick={() => setPlanTheme(isPaper ? 'dark' : 'paper')} title="Paper / Blueprint" className="p-1.5 rounded-md text-[#6e6e73] hover:text-[#1d1d1f] transition">
            {isPaper ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Construction Drawing Canvas */}
      <div
        className={`relative flex-1 overflow-hidden flex items-center justify-center ${
          editorTool === 'add_room' || TOOL_TO_OPENING[editorTool]
            ? 'cursor-crosshair'
            : editorTool === 'pan' || drag?.kind === 'pan'
            ? 'cursor-grabbing'
            : 'cursor-default'
        }`}
        onWheel={handleWheel}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          if (drag) handlePointerUp();
          setHoverOpening(null);
        }}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${vw} ${vh}`}
          className="w-full h-full max-w-full max-h-full"
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
          onPointerDown={handleCanvasDown}
        >
          <defs>
            <pattern id="cad-snap-grid" width={gridStepPx} height={gridStepPx} patternUnits="userSpaceOnUse">
              <path
                d={`M ${gridStepPx} 0 L 0 0 0 ${gridStepPx}`}
                fill="none"
                stroke={isPaper ? '#e2e8f0' : 'rgba(148,163,184,0.11)'}
                strokeWidth="0.45"
              />
            </pattern>
            <pattern id="cad-major-grid" width={majorStepPx} height={majorStepPx} patternUnits="userSpaceOnUse">
              <path
                d={`M ${majorStepPx} 0 L 0 0 0 ${majorStepPx}`}
                fill="none"
                stroke={isPaper ? '#cbd5e1' : 'rgba(148,163,184,0.20)'}
                strokeWidth="0.65"
              />
            </pattern>
            <pattern id="cad-tile-wet" width="8" height="8" patternUnits="userSpaceOnUse">
              <path d="M 8 0 L 0 0 0 8" fill="none" stroke={isPaper ? '#cbd5e1' : 'rgba(148,163,184,0.12)'} strokeWidth="0.6" />
            </pattern>
            <pattern id="cad-deck" width="6" height="6" patternUnits="userSpaceOnUse">
              <line x1="0" y1="0" x2="6" y2="0" stroke={isPaper ? '#cbd5e1' : 'rgba(148,163,184,0.12)'} strokeWidth="0.6" />
            </pattern>
            <pattern id="cad-hatch-wall" width="4" height="4" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
              <line x1="0" y1="0" x2="0" y2="4" stroke={isPaper ? '#ffffff' : '#0f172a'} strokeWidth="0.5" opacity="0.25" />
            </pattern>
            <pattern id="cad-hatch-invalid" width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
              <line x1="0" y1="0" x2="0" y2="6" stroke="#dc2626" strokeWidth="1.2" opacity="0.35" />
            </pattern>
            <filter id="sheet-elev" x="-5%" y="-5%" width="110%" height="110%">
              <feDropShadow dx="0" dy="10" stdDeviation="14" floodColor="#020617" floodOpacity={isPaper ? '0.14' : '0.45'} />
            </filter>
          </defs>

          {/* Outer Drawing Sheet */}
          <rect x="10" y="10" width={vw - 20} height={vh - 20} fill={isPaper ? '#ffffff' : '#121720'} stroke={sheetBorder} strokeWidth="1.4" filter="url(#sheet-elev)" />
          <rect x="15" y="15" width={vw - 30} height={vh - 30} fill="none" stroke={sheetBorder} strokeWidth="0.6" />

          <g transform={`translate(${padL}, ${padT})`}>
            {/* Structural Grid Lines & Axis Bubbles */}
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

            {/* Plot boundary + visible CAD snap grid */}
            <rect x={0} y={0} width={pw} height={pd} fill={isPaper ? '#fcfcfd' : '#0f141d'} stroke={isPaper ? '#334155' : 'rgba(148,163,184,0.4)'} strokeWidth="1.2" strokeDasharray="12 3 2 3" />
            {showDimensions && (
              <g pointerEvents="none">
                {gridSpacing >= 0.5 && <rect x={0} y={0} width={pw} height={pd} fill="url(#cad-snap-grid)" />}
                <rect x={0} y={0} width={pw} height={pd} fill="url(#cad-major-grid)" />
              </g>
            )}

            {/* Buildable setback envelope */}
            <rect
              x={model.setbacks.left * SCALE}
              y={model.setbacks.back * SCALE}
              width={Math.max(0, model.plot.width - model.setbacks.left - model.setbacks.right) * SCALE}
              height={Math.max(0, model.plot.depth - model.setbacks.front - model.setbacks.back) * SCALE}
              fill="none"
              stroke={dimBlue}
              strokeOpacity="0.5"
              strokeWidth="0.8"
              strokeDasharray="4 3"
              pointerEvents="none"
            />

            {/* Rooms */}
            {level.rooms.map((r) => {
              const meta = ROOM_META[r.type];
              const isSelected = selectedRoomIds.includes(r.id);
              const isConflict = conflictRoomIds.has(r.id);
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
                    className={editorTool === 'select' ? (r.locked ? 'cursor-not-allowed' : 'cursor-move') : undefined}
                    onPointerDown={(e) => handlePointerDownRoom(e, r)}
                  />
                  {hatch && <rect x={rx} y={ry} width={rw} height={rd} fill={hatch} pointerEvents="none" />}
                  {r.openToSky && (
                    <g pointerEvents="none" opacity={0.55}>
                      <line x1={rx} y1={ry} x2={rx + rw} y2={ry + rd} stroke={inkMute} strokeWidth="0.6" strokeDasharray="4 3" />
                      <line x1={rx + rw} y1={ry} x2={rx} y2={ry + rd} stroke={inkMute} strokeWidth="0.6" strokeDasharray="4 3" />
                    </g>
                  )}
                  {isConflict && (
                    <g pointerEvents="none">
                      <rect x={rx} y={ry} width={rw} height={rd} fill="rgba(220,38,38,0.14)" stroke="#dc2626" strokeWidth={1.6} />
                      <rect x={rx} y={ry} width={rw} height={rd} fill="url(#cad-hatch-invalid)" />
                    </g>
                  )}
                  {isSelected && !isConflict && (
                    <rect
                      x={rx}
                      y={ry}
                      width={rw}
                      height={rd}
                      fill={r.locked ? 'rgba(217,119,6,0.09)' : 'rgba(37,99,235,0.09)'}
                      stroke={r.locked ? '#d97706' : '#2563eb'}
                      strokeWidth={1.6}
                      strokeDasharray={r.locked ? '5 3' : undefined}
                      pointerEvents="none"
                    />
                  )}
                  {r.locked && (
                    <g transform={`translate(${rx + rw - 11}, ${ry + 11})`} pointerEvents="none">
                      <circle r="6" fill={isPaper ? '#fef3c7' : '#78350f'} stroke="#d97706" strokeWidth="0.9" />
                      <rect x="-2.4" y="-0.6" width="4.8" height="3.6" rx="0.6" fill="#d97706" />
                      <path d="M -1.5 -0.6 L -1.5 -2 A 1.5 1.5 0 0 1 1.5 -2 L 1.5 -0.6" fill="none" stroke="#d97706" strokeWidth="0.85" />
                    </g>
                  )}
                </g>
              );
            })}

            {/* Furniture & Fixtures */}
            {showFurniture &&
              level.furniture.map((f) => {
                const room = level.rooms.find((r) => r.id === f.roomId);
                return room ? renderFurniture(f, room) : null;
              })}

            {/* Derived Architectural Walls & Interactive Openings */}
            {levelGeom.walls.map((w) => {
              const strokeW = Math.max(2.2, w.thickness * SCALE * (w.isParapet ? 0.45 : 0.96));
              return (
                <g key={w.id}>
                  <line
                    x1={w.x1 * SCALE}
                    y1={w.y1 * SCALE}
                    x2={w.x2 * SCALE}
                    y2={w.y2 * SCALE}
                    stroke={w.isExterior ? wallExt : wallInt}
                    strokeWidth={strokeW}
                    strokeLinecap="square"
                    pointerEvents="none"
                  />
                  {w.isExterior && !w.isParapet && (
                    <line x1={w.x1 * SCALE} y1={w.y1 * SCALE} x2={w.x2 * SCALE} y2={w.y2 * SCALE} stroke="url(#cad-hatch-wall)" strokeWidth={strokeW} strokeLinecap="square" pointerEvents="none" />
                  )}

                  {w.openings.map(({ opening: op, centerDist }) => {
                    const isH = w.orientation === 'horizontal';
                    const cx = isH ? (w.x1 + centerDist) * SCALE : w.x1 * SCALE;
                    const cy = isH ? w.y1 * SCALE : (w.y1 + centerDist) * SCALE;
                    const len = Math.min(op.width, w.length - 0.2) * SCALE;
                    const isSelOp = op.id === selectedOpeningId;
                    const isBadOp = conflictOpeningIds.has(op.id);
                    const clear = isPaper ? '#ffffff' : '#0f141d';
                    const gCol = isBadOp ? '#dc2626' : isSelOp ? '#ea580c' : isPaper ? '#2563eb' : '#60a5fa';
                    const dCol = isBadOp ? '#dc2626' : isSelOp ? '#ea580c' : wallExt;

                    return (
                      <g
                        key={op.id}
                        data-opening-id={op.id}
                        className={editorTool === 'select' ? 'cursor-pointer' : undefined}
                        onPointerDown={(e) => handleOpeningPointerDown(e, op, 'op-move')}
                      >
                        {/* Generous hit target */}
                        {isH ? (
                          <rect x={cx - len / 2 - 2} y={cy - 8} width={len + 4} height={16} fill="transparent" />
                        ) : (
                          <rect x={cx - 8} y={cy - len / 2 - 2} width={16} height={len + 4} fill="transparent" />
                        )}

                        {(op.type === 'window' || op.type === 'sliding_door') &&
                          (isH ? (
                            <g pointerEvents="none">
                              <rect x={cx - len / 2} y={cy - strokeW / 2 - 0.5} width={len} height={strokeW + 1} fill={clear} />
                              <line x1={cx - len / 2} y1={cy - strokeW / 2} x2={cx + len / 2} y2={cy - strokeW / 2} stroke={dCol} strokeWidth={isSelOp ? 1.2 : 0.7} />
                              <line x1={cx - len / 2} y1={cy + strokeW / 2} x2={cx + len / 2} y2={cy + strokeW / 2} stroke={dCol} strokeWidth={isSelOp ? 1.2 : 0.7} />
                              <line x1={cx - len / 2} y1={cy - 1.1} x2={cx + len / 2} y2={cy - 1.1} stroke={gCol} strokeWidth={isSelOp ? 1.6 : 1} />
                              <line x1={cx - len / 2} y1={cy + 1.1} x2={cx + len / 2} y2={cy + 1.1} stroke={gCol} strokeWidth={isSelOp ? 1.6 : 1} />
                            </g>
                          ) : (
                            <g pointerEvents="none">
                              <rect x={cx - strokeW / 2 - 0.5} y={cy - len / 2} width={strokeW + 1} height={len} fill={clear} />
                              <line x1={cx - strokeW / 2} y1={cy - len / 2} x2={cx - strokeW / 2} y2={cy + len / 2} stroke={dCol} strokeWidth={isSelOp ? 1.2 : 0.7} />
                              <line x1={cx + strokeW / 2} y1={cy - len / 2} x2={cx + strokeW / 2} y2={cy + len / 2} stroke={dCol} strokeWidth={isSelOp ? 1.2 : 0.7} />
                              <line x1={cx - 1.1} y1={cy - len / 2} x2={cx - 1.1} y2={cy + len / 2} stroke={gCol} strokeWidth={isSelOp ? 1.6 : 1} />
                              <line x1={cx + 1.1} y1={cy - len / 2} x2={cx + 1.1} y2={cy + len / 2} stroke={gCol} strokeWidth={isSelOp ? 1.6 : 1} />
                            </g>
                          ))}

                        {op.type === 'door' &&
                          (() => {
                            const sg = computeDoorSwingGeometry(cx, cy, len, w.orientation, op.swing ?? 'in-left');
                            return (
                              <g pointerEvents="none">
                                {isH ? (
                                  <rect x={cx - len / 2} y={cy - strokeW / 2 - 0.5} width={len} height={strokeW + 1} fill={clear} />
                                ) : (
                                  <rect x={cx - strokeW / 2 - 0.5} y={cy - len / 2} width={strokeW + 1} height={len} fill={clear} />
                                )}
                                <line x1={sg.hx} y1={sg.hy} x2={sg.lx} y2={sg.ly} stroke={dCol} strokeWidth={isSelOp ? 1.8 : 1.25} />
                                <path d={sg.arcPath} fill="none" stroke={isSelOp || isBadOp ? gCol : inkMute} strokeWidth={isSelOp ? 0.95 : 0.6} />
                              </g>
                            );
                          })()}

                        {op.type === 'arch' &&
                          (isH ? (
                            <g pointerEvents="none">
                              <rect x={cx - len / 2} y={cy - strokeW / 2 - 0.5} width={len} height={strokeW + 1} fill={clear} />
                              <line x1={cx - len / 2} y1={cy - strokeW / 2} x2={cx + len / 2} y2={cy - strokeW / 2} stroke={gCol} strokeWidth="0.7" strokeDasharray="3 2" />
                              <line x1={cx - len / 2} y1={cy + strokeW / 2} x2={cx + len / 2} y2={cy + strokeW / 2} stroke={gCol} strokeWidth="0.7" strokeDasharray="3 2" />
                            </g>
                          ) : (
                            <g pointerEvents="none">
                              <rect x={cx - strokeW / 2 - 0.5} y={cy - len / 2} width={strokeW + 1} height={len} fill={clear} />
                              <line x1={cx - strokeW / 2} y1={cy - len / 2} x2={cx - strokeW / 2} y2={cy + len / 2} stroke={gCol} strokeWidth="0.7" strokeDasharray="3 2" />
                              <line x1={cx + strokeW / 2} y1={cy - len / 2} x2={cx + strokeW / 2} y2={cy + len / 2} stroke={gCol} strokeWidth="0.7" strokeDasharray="3 2" />
                            </g>
                          ))}

                        {op.type === 'shutter' &&
                          (isH ? (
                            <g pointerEvents="none">
                              <rect x={cx - len / 2} y={cy - strokeW / 2 - 0.5} width={len} height={strokeW + 1} fill={clear} />
                              <line x1={cx - len / 2} y1={cy - strokeW / 2 - 1} x2={cx - len / 2} y2={cy + strokeW / 2 + 1} stroke={dCol} strokeWidth="1.8" />
                              <line x1={cx + len / 2} y1={cy - strokeW / 2 - 1} x2={cx + len / 2} y2={cy + strokeW / 2 + 1} stroke={dCol} strokeWidth="1.8" />
                              <line x1={cx - len / 2} y1={cy} x2={cx + len / 2} y2={cy} stroke={isSelOp || isBadOp ? gCol : '#475569'} strokeWidth="2.2" strokeDasharray="2.5 1.5" />
                              <rect x={cx - len / 2 + 1} y={cy - strokeW / 2 - 2.2} width={Math.max(2, len - 2)} height={2.2} fill="none" stroke={dCol} strokeWidth="0.7" />
                            </g>
                          ) : (
                            <g pointerEvents="none">
                              <rect x={cx - strokeW / 2 - 0.5} y={cy - len / 2} width={strokeW + 1} height={len} fill={clear} />
                              <line x1={cx - strokeW / 2 - 1} y1={cy - len / 2} x2={cx + strokeW / 2 + 1} y2={cy - len / 2} stroke={dCol} strokeWidth="1.8" />
                              <line x1={cx - strokeW / 2 - 1} y1={cy + len / 2} x2={cx + strokeW / 2 + 1} y2={cy + len / 2} stroke={dCol} strokeWidth="1.8" />
                              <line x1={cx} y1={cy - len / 2} x2={cx} y2={cy + len / 2} stroke={isSelOp || isBadOp ? gCol : '#475569'} strokeWidth="2.2" strokeDasharray="2.5 1.5" />
                              <rect x={cx - strokeW / 2 - 2.2} y={cy - len / 2 + 1} width={2.2} height={Math.max(2, len - 2)} fill="none" stroke={dCol} strokeWidth="0.7" />
                            </g>
                          ))}

                        {/* Opening selection outline & resize handles */}
                        {isSelOp && !opPreview && (
                          <g>
                            <circle
                              data-opening-resize="start"
                              cx={isH ? cx - len / 2 : cx}
                              cy={isH ? cy : cy - len / 2}
                              r="4.2"
                              fill="#ea580c"
                              stroke="#fff"
                              strokeWidth="1.2"
                              className={isH ? 'cursor-ew-resize' : 'cursor-ns-resize'}
                              onPointerDown={(e) => handleOpeningPointerDown(e, op, 'op-resize-start')}
                            />
                            <circle
                              data-opening-resize="end"
                              cx={isH ? cx + len / 2 : cx}
                              cy={isH ? cy : cy + len / 2}
                              r="4.2"
                              fill="#ea580c"
                              stroke="#fff"
                              strokeWidth="1.2"
                              className={isH ? 'cursor-ew-resize' : 'cursor-ns-resize'}
                              onPointerDown={(e) => handleOpeningPointerDown(e, op, 'op-resize-end')}
                            />
                            <g transform={`translate(${cx}, ${cy - 13})`} pointerEvents="none">
                              <rect x={-28} y={-8} width={56} height={12} rx="2.5" fill="#ea580c" />
                              <text textAnchor="middle" y="0.5" fontSize="5.4" fontFamily="JetBrains Mono, monospace" fontWeight="600" fill="#fff">
                                {formatLength(op.width, unit, 1)}×{formatLength(op.height, unit, 1)}
                              </text>
                            </g>
                          </g>
                        )}
                      </g>
                    );
                  })}
                </g>
              );
            })}

            {/* RCC Columns */}
            {columns.map((c, idx) => (
              <rect key={`col-${idx}`} x={c.x * SCALE - 4.2} y={c.y * SCALE - 4.2} width={8.4} height={8.4} fill={wallExt} stroke={isPaper ? '#0f172a' : '#020617'} strokeWidth="0.8" pointerEvents="none" />
            ))}

            {/* Room Labels, Dimensions & Area */}
            {level.rooms.map((r) => {
              const cx = (r.x + r.width / 2) * SCALE;
              const cy = (r.y + r.depth / 2) * SCALE;
              const small = r.width < 6.5 || r.depth < 5.5;
              const isSelected = selectedRoomIds.includes(r.id);
              return (
                <g key={`lbl-${r.id}`} pointerEvents="none">
                  <rect
                    x={cx - (small ? 24 : 33)}
                    y={cy - (showDimensions ? 13 : 5)}
                    width={small ? 48 : 66}
                    height={showDimensions ? (small ? 22 : 28) : 10}
                    rx="1.5"
                    fill={isPaper ? 'rgba(255,255,255,0.86)' : 'rgba(15,20,29,0.82)'}
                  />
                  <text x={cx} y={cy - (showDimensions ? 4.5 : -2.5)} textAnchor="middle" fontSize={small ? 6.0 : 6.8} fontWeight="700" letterSpacing="0.45" fill={isSelected ? (r.locked ? '#b45309' : '#1d4ed8') : ink}>
                    {r.name.toUpperCase()}
                  </text>
                  {showDimensions && (
                    <>
                      <text x={cx} y={cy + 4.5} textAnchor="middle" fontSize={small ? 5.3 : 6.0} fontFamily="JetBrains Mono, monospace" fill={inkMid}>
                        {formatLength(r.width, unit, 1)}×{formatLength(r.depth, unit, 1)}
                      </text>
                      {!small && (
                        <text x={cx} y={cy + 12} textAnchor="middle" fontSize="5.2" fontFamily="JetBrains Mono, monospace" fill={inkMute}>
                          {formatArea(r.width * r.depth, unit)}
                        </text>
                      )}
                    </>
                  )}
                </g>
              );
            })}

            {/* Two-Tier Dimension Chains */}
            {showDimensions && (
              <g pointerEvents="none" fontFamily="JetBrains Mono, monospace" fill={inkMid}>
                <line x1={0} y1={-24} x2={pw} y2={-24} stroke={inkMute} strokeWidth="0.7" />
                <line x1={-3} y1={-21} x2={3} y2={-27} stroke={ink} strokeWidth="1.2" />
                <line x1={pw - 3} y1={-21} x2={pw + 3} y2={-27} stroke={ink} strokeWidth="1.2" />
                <text x={pw / 2} y={-28} textAnchor="middle" fontSize="8" fontWeight="600">{formatLength(model.plot.width, unit, 1)}</text>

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

                <line x1={-24} y1={0} x2={-24} y2={pd} stroke={inkMute} strokeWidth="0.7" />
                <line x1={-27} y1={3} x2={-21} y2={-3} stroke={ink} strokeWidth="1.2" />
                <line x1={-27} y1={pd + 3} x2={-21} y2={pd - 3} stroke={ink} strokeWidth="1.2" />
                <g transform={`translate(-29, ${pd / 2}) rotate(-90)`}>
                  <text textAnchor="middle" fontSize="8" fontWeight="600">{formatLength(model.plot.depth, unit, 1)}</text>
                </g>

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

            {/* Live Snap Alignment Guides */}
            {roomPreview?.guides.map((g, i) =>
              g.orientation === 'x' ? (
                <line
                  key={`guide-${i}`}
                  x1={g.pos * SCALE}
                  y1={-6}
                  x2={g.pos * SCALE}
                  y2={pd + 6}
                  stroke="#0284c7"
                  strokeWidth="0.9"
                  strokeDasharray="4 2"
                  pointerEvents="none"
                />
              ) : (
                <line
                  key={`guide-${i}`}
                  x1={-6}
                  y1={g.pos * SCALE}
                  x2={pw + 6}
                  y2={g.pos * SCALE}
                  stroke="#0284c7"
                  strokeWidth="0.9"
                  strokeDasharray="4 2"
                  pointerEvents="none"
                />
              )
            )}

            {/* Live Single-Room Drag / Resize Ghost Preview */}
            {roomPreview && (
              <g pointerEvents="none">
                <rect
                  x={roomPreview.rect.x * SCALE}
                  y={roomPreview.rect.y * SCALE}
                  width={roomPreview.rect.width * SCALE}
                  height={roomPreview.rect.depth * SCALE}
                  fill={roomPreview.ok ? 'rgba(37,99,235,0.16)' : 'rgba(220,38,38,0.16)'}
                  stroke={roomPreview.ok ? '#2563eb' : '#dc2626'}
                  strokeWidth={2}
                  strokeDasharray={roomPreview.ok ? '5 3' : '4 2'}
                />
                {/* Live dimension & area callout badge */}
                <g
                  transform={`translate(${(roomPreview.rect.x + roomPreview.rect.width / 2) * SCALE}, ${
                    Math.max(12, roomPreview.rect.y * SCALE - 12)
                  })`}
                >
                  <rect x={-52} y={-10} width={104} height={15} rx="3" fill={roomPreview.ok ? '#1e3a8a' : '#991b1b'} fillOpacity="0.95" />
                  <text textAnchor="middle" y="0.5" fontSize="6" fontFamily="JetBrains Mono, monospace" fontWeight="600" fill="#fff">
                    {formatLength(roomPreview.rect.width, unit, 1)}×{formatLength(roomPreview.rect.depth, unit, 1)} · {formatArea(roomPreview.rect.width * roomPreview.rect.depth, unit)}
                  </text>
                </g>
              </g>
            )}

            {/* Live Multi-Room Move Ghost Preview */}
            {multiPreview &&
              Object.entries(multiPreview.nextRects).map(([id, nr]) => (
                <rect
                  key={`mp-${id}`}
                  x={nr.x * SCALE}
                  y={nr.y * SCALE}
                  width={nr.width * SCALE}
                  height={nr.depth * SCALE}
                  fill={multiPreview.ok ? 'rgba(37,99,235,0.14)' : 'rgba(220,38,38,0.14)'}
                  stroke={multiPreview.ok ? '#2563eb' : '#dc2626'}
                  strokeWidth={1.6}
                  strokeDasharray="4 2"
                  pointerEvents="none"
                />
              ))}

            {/* Opening Hover & Drag Ghost Preview */}
            {hoverOpening && renderOpeningPreviewGhost(hoverOpening)}
            {opPreview && renderOpeningPreviewGhost(opPreview)}

            {/* 8 Resize Handles (4 edges + 4 corners) for Selected Unlocked Room */}
            {selectedRoom && !selectedRoom.locked && editorTool === 'select' && !roomPreview && (
              <g>
                {/* Edge handles */}
                {(['n', 's', 'e', 'w'] as ResizeHandle[]).map((h) => {
                  const isH = h === 'n' || h === 's';
                  const cx =
                    h === 'w'
                      ? selectedRoom.x * SCALE
                      : h === 'e'
                      ? (selectedRoom.x + selectedRoom.width) * SCALE
                      : (selectedRoom.x + selectedRoom.width / 2) * SCALE;
                  const cy =
                    h === 'n'
                      ? selectedRoom.y * SCALE
                      : h === 's'
                      ? (selectedRoom.y + selectedRoom.depth) * SCALE
                      : (selectedRoom.y + selectedRoom.depth / 2) * SCALE;
                  return (
                    <rect
                      key={h}
                      data-resize={h}
                      x={cx - (isH ? 11 : 4.2)}
                      y={cy - (isH ? 4.2 : 11)}
                      width={isH ? 22 : 8.4}
                      height={isH ? 8.4 : 22}
                      rx={2.5}
                      fill="#0071e3"
                      stroke="#fff"
                      strokeWidth={1.3}
                      className={HANDLE_CURSORS[h]}
                      onPointerDown={(e) => handleResizeStart(e, selectedRoom, h)}
                    />
                  );
                })}
                {/* Corner handles */}
                {(['nw', 'ne', 'sw', 'se'] as ResizeHandle[]).map((h) => {
                  const cx = h.includes('w') ? selectedRoom.x * SCALE : (selectedRoom.x + selectedRoom.width) * SCALE;
                  const cy = h.includes('n') ? selectedRoom.y * SCALE : (selectedRoom.y + selectedRoom.depth) * SCALE;
                  return (
                    <rect
                      key={h}
                      data-resize={h}
                      x={cx - 4.5}
                      y={cy - 4.5}
                      width={9}
                      height={9}
                      rx={2}
                      fill="#ffffff"
                      stroke="#0071e3"
                      strokeWidth={1.8}
                      className={HANDLE_CURSORS[h]}
                      onPointerDown={(e) => handleResizeStart(e, selectedRoom, h)}
                    />
                  );
                })}
              </g>
            )}
          </g>

          {/* Engineering Title Block */}
          <g transform={`translate(15, ${vh - 58})`} fontFamily="JetBrains Mono, monospace">
            <rect x="0" y="0" width={vw - 30} height="43" fill={isPaper ? '#f8fafc' : '#0d121a'} stroke={sheetBorder} strokeWidth="0.8" />
            <line x1={(vw - 30) * 0.48} y1="0" x2={(vw - 30) * 0.48} y2="43" stroke={sheetBorder} strokeWidth="0.6" />
            <line x1={(vw - 30) * 0.72} y1="0" x2={(vw - 30) * 0.72} y2="43" stroke={sheetBorder} strokeWidth="0.6" />
            <line x1={(vw - 30) * 0.88} y1="0" x2={(vw - 30) * 0.88} y2="43" stroke={sheetBorder} strokeWidth="0.6" />

            <text x="10" y="14" fontSize="6" fill={inkMute}>PROJECT</text>
            <text x="10" y="29" fontSize="9" fontWeight="700" fontFamily="Inter, sans-serif" fill={ink}>{model.name}</text>

            <text x={(vw - 30) * 0.48 + 8} y="14" fontSize="6" fill={inkMute}>FLOOR / AREA</text>
            <text x={(vw - 30) * 0.48 + 8} y="29" fontSize="7.5" fontWeight="600" fill={ink}>{level.name.toUpperCase()} · {formatArea(levelGeom.builtUpArea, unit)}</text>

            <text x={(vw - 30) * 0.72 + 8} y="14" fontSize="6" fill={inkMute}>GRID / FACING</text>
            <text x={(vw - 30) * 0.72 + 8} y="29" fontSize="7.5" fontWeight="600" fill={dimBlue}>{gridSpacing}' · {model.plot.roadSide.toUpperCase()}</text>

            <text x={(vw - 30) * 0.88 + 8} y="14" fontSize="6" fill={inkMute}>SHEET</text>
            <text x={(vw - 30) * 0.88 + 8} y="29" fontSize="9" fontWeight="700" fill={ink}>A-10{activeLevelIndex + 1}</text>

            <g transform={`translate(${(vw - 30) * 0.36}, 26)`}>
              <rect x="0" y="0" width="20" height="3" fill={ink} />
              <rect x="20" y="0" width="20" height="3" fill="none" stroke={ink} strokeWidth="0.6" />
              <text x="0" y="-2" fontSize="4.8" fill={inkMute}>0</text>
              <text x="38" y="-2" fontSize="4.8" fill={inkMute}>4'</text>
            </g>
          </g>

          {/* North Arrow */}
          <g transform={`translate(${vw - 36}, 38) rotate(${model.plot.northAngle})`}>
            <circle r="11" fill={isPaper ? '#fff' : '#121720'} stroke={inkMid} strokeWidth="0.8" />
            <polygon points="0,-8.5 2.5,2 0,0 -2.5,2" fill={ink} />
            <text y="-13" textAnchor="middle" fontSize="6" fontWeight="700" fill={ink}>N</text>
          </g>
        </svg>

        {/* Single-Room Property Panel */}
        {selectedRoom && selectedRoomLimits && (
          <div className="absolute top-3 left-3 w-60 rounded-xl studio-glass p-3 space-y-2.5 max-h-[calc(100%-24px)] overflow-y-auto">
            <div className="flex items-center justify-between gap-1">
              <input
                value={selectedRoom.name}
                onChange={(e) => updateRoom(selectedRoom.id, { name: e.target.value })}
                className="bg-transparent text-[12px] font-semibold text-[#1d1d1f] outline-none border-b border-transparent focus:border-[#0071e3] w-full truncate"
              />
              <button
                onClick={() => toggleRoomLock(selectedRoom.id)}
                title={selectedRoom.locked ? 'Unlock room (L)' : 'Lock room (L)'}
                className={`p-1 rounded-md transition ${selectedRoom.locked ? 'bg-amber-100 text-amber-700' : 'text-[#6e6e73] hover:text-[#1d1d1f] hover:bg-[#f2f2f5]'}`}
              >
                {selectedRoom.locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
              </button>
              <button
                onClick={() => rotateRoom(selectedRoom.id, 1)}
                disabled={selectedRoom.locked}
                title="Rotate room 90° (R)"
                className="p-1 rounded-md text-[#6e6e73] hover:text-[#1d1d1f] hover:bg-[#f2f2f5] disabled:opacity-35"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => deleteRoom(selectedRoom.id)}
                disabled={selectedRoom.locked}
                title="Delete room (Del)"
                className="p-1 rounded-md text-[#9a9aa0] hover:text-rose-600 hover:bg-rose-50 disabled:opacity-35"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
              <label className="flex flex-col gap-0.5 text-[#6e6e73]">
                Width (ft)
                <input
                  type="number"
                  step={gridSpacing}
                  disabled={selectedRoom.locked}
                  value={selectedRoom.width}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) tryUpdateRoomRect(selectedRoom.id, { ...selectedRoom, width: v });
                  }}
                  className="bg-[#f5f5f7] border border-[#e5e5ea] rounded-md px-2 py-1 font-mono text-[#1d1d1f] outline-none focus:border-[#0071e3] disabled:opacity-50"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[#6e6e73]">
                Depth (ft)
                <input
                  type="number"
                  step={gridSpacing}
                  disabled={selectedRoom.locked}
                  value={selectedRoom.depth}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) tryUpdateRoomRect(selectedRoom.id, { ...selectedRoom, depth: v });
                  }}
                  className="bg-[#f5f5f7] border border-[#e5e5ea] rounded-md px-2 py-1 font-mono text-[#1d1d1f] outline-none focus:border-[#0071e3] disabled:opacity-50"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[#6e6e73]">
                X (ft)
                <input
                  type="number"
                  step={gridSpacing}
                  disabled={selectedRoom.locked}
                  value={selectedRoom.x}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) tryUpdateRoomRect(selectedRoom.id, { ...selectedRoom, x: v });
                  }}
                  className="bg-[#f5f5f7] border border-[#e5e5ea] rounded-md px-2 py-1 font-mono text-[#1d1d1f] outline-none focus:border-[#0071e3] disabled:opacity-50"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[#6e6e73]">
                Y (ft)
                <input
                  type="number"
                  step={gridSpacing}
                  disabled={selectedRoom.locked}
                  value={selectedRoom.y}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) tryUpdateRoomRect(selectedRoom.id, { ...selectedRoom, y: v });
                  }}
                  className="bg-[#f5f5f7] border border-[#e5e5ea] rounded-md px-2 py-1 font-mono text-[#1d1d1f] outline-none focus:border-[#0071e3] disabled:opacity-50"
                />
              </label>
            </div>

            <div className="flex justify-between text-[10.5px] font-mono text-[#6e6e73] pt-1 border-t border-[#efeff2]">
              <span>Area</span>
              <span className="text-[#1d1d1f] font-medium">{formatArea(selectedRoom.width * selectedRoom.depth, unit)}</span>
            </div>
            <div className="flex justify-between text-[9.5px] font-mono text-[#8e8e93]">
              <span>Min {selectedRoomLimits.minWidth}'×{selectedRoomLimits.minDepth}'</span>
              <span>Max {Math.round(selectedRoomLimits.maxWidth)}'×{Math.round(selectedRoomLimits.maxDepth)}'</span>
            </div>

            {selectedRoomIsStair && (
              <label className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#efeff2] text-[10.5px] text-[#1d1d1f] cursor-pointer">
                <span>Sync stairs all floors</span>
                <input
                  type="checkbox"
                  checked={syncStairs}
                  onChange={toggleSyncStairs}
                  className="accent-[#0071e3]"
                />
              </label>
            )}

            {/* Openings summary on this room */}
            {!selectedRoom.openToSky && !selectedRoom.isBalcony && (
              <div className="pt-1.5 border-t border-[#efeff2] space-y-1.5">
                <div className="text-[9.5px] uppercase tracking-wider font-semibold text-[#8e8e93]">
                  Openings ({level.openings.filter((o) => o.roomId === selectedRoom.id).length})
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {(['door', 'window', 'sliding_door', 'shutter'] as OpeningType[]).map((ot) => (
                    <button
                      key={ot}
                      onClick={() =>
                        setEditorTool(
                          ot === 'door'
                            ? 'add_door'
                            : ot === 'window'
                            ? 'add_window'
                            : ot === 'sliding_door'
                            ? 'add_sliding'
                            : 'add_shutter'
                        )
                      }
                      className="text-[9.5px] font-medium py-1 rounded-md bg-[#f5f5f7] hover:bg-[#e5e5ea] text-[#1d1d1f] transition"
                    >
                      + {ot === 'sliding_door' ? 'Slide' : ot === 'shutter' ? 'Shutter' : ot[0].toUpperCase() + ot.slice(1)}
                    </button>
                  ))}
                </div>
                <div className="space-y-1 max-h-28 overflow-y-auto">
                  {level.openings
                    .filter((o) => o.roomId === selectedRoom.id)
                    .map((op) => (
                      <button
                        key={op.id}
                        onClick={() => selectOpening(op.id)}
                        className="w-full flex items-center justify-between px-2 py-1 rounded-md bg-[#f8f8fa] hover:bg-[#eef2ff] text-[10px] font-mono text-[#1d1d1f] transition"
                      >
                        <span className="capitalize">{op.type.replace('_', ' ')} ({op.side[0].toUpperCase()})</span>
                        <span className="text-[#6e6e73]">{op.width}'×{op.height}'</span>
                      </button>
                    ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Multi-Selection Panel */}
        {selectedRooms.length > 1 && (
          <div className="absolute top-3 left-3 w-56 rounded-xl studio-glass p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold text-[#1d1d1f]">{selectedRooms.length} rooms selected</span>
              <button onClick={clearSelection} className="p-1 text-[#6e6e73] hover:text-[#1d1d1f]">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="text-[10.5px] font-mono text-[#6e6e73]">
              Combined: {formatArea(selectedRooms.reduce((s, r) => s + r.width * r.depth, 0), unit)}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                onClick={() => setRoomsLocked(selectedRoomIds, true)}
                className="flex items-center justify-center gap-1 py-1.5 rounded-lg bg-[#f5f5f7] hover:bg-[#e5e5ea] text-[10.5px] font-medium text-[#1d1d1f]"
              >
                <Lock className="w-3 h-3" /> Lock
              </button>
              <button
                onClick={() => setRoomsLocked(selectedRoomIds, false)}
                className="flex items-center justify-center gap-1 py-1.5 rounded-lg bg-[#f5f5f7] hover:bg-[#e5e5ea] text-[10.5px] font-medium text-[#1d1d1f]"
              >
                <Unlock className="w-3 h-3" /> Unlock
              </button>
            </div>
            <button
              onClick={tryDeleteSelection}
              className="w-full flex items-center justify-center gap-1 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-[10.5px] font-medium text-rose-700"
            >
              <Trash2 className="w-3 h-3" /> Delete selected
            </button>
          </div>
        )}

        {/* Selected Opening Property Panel */}
        {selectedOpening && selectedOpeningHost && selectedOpeningSpan && (
          <div className="absolute top-3 left-3 w-60 rounded-xl studio-glass p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-1">
              <div className="min-w-0">
                <div className="text-[12px] font-semibold text-[#1d1d1f] capitalize truncate">
                  {selectedOpening.type.replace('_', ' ')}
                </div>
                <div className="text-[10px] font-mono text-[#6e6e73] truncate">
                  {selectedOpeningHost.name} · {selectedOpening.side.toUpperCase()} wall
                </div>
              </div>
              <button
                onClick={() => deleteOpening(selectedOpening.id)}
                title="Delete opening (Del)"
                className="p-1 rounded-md text-[#9a9aa0] hover:text-rose-600 hover:bg-rose-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <label className="flex flex-col gap-0.5 text-[10.5px] text-[#6e6e73]">
              Type
              <select
                value={selectedOpening.type}
                onChange={(e) => {
                  const nextType = e.target.value as OpeningType;
                  const lim = getOpeningLimits(nextType);
                  tryUpdateOpening(selectedOpening.id, {
                    type: nextType,
                    width: Math.max(lim.min, Math.min(lim.max, selectedOpening.width)),
                    height: lim.defaultH,
                    sillHeight: lim.defaultSill,
                  });
                }}
                className="bg-[#f5f5f7] border border-[#e5e5ea] rounded-md px-2 py-1 text-[11px] text-[#1d1d1f] outline-none focus:border-[#0071e3]"
              >
                <option value="door">Door</option>
                <option value="window">Window</option>
                <option value="sliding_door">Sliding Door</option>
                <option value="arch">Arch Opening</option>
                <option value="shutter">Roller Shutter</option>
              </select>
            </label>

            <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
              <label className="flex flex-col gap-0.5 text-[#6e6e73]">
                Width (ft)
                <input
                  type="number"
                  step={0.25}
                  value={selectedOpening.width}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) tryUpdateOpening(selectedOpening.id, { width: v });
                  }}
                  className="bg-[#f5f5f7] border border-[#e5e5ea] rounded-md px-2 py-1 font-mono text-[#1d1d1f] outline-none focus:border-[#0071e3]"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[#6e6e73]">
                Height (ft)
                <input
                  type="number"
                  step={0.5}
                  value={selectedOpening.height}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) tryUpdateOpening(selectedOpening.id, { height: v });
                  }}
                  className="bg-[#f5f5f7] border border-[#e5e5ea] rounded-md px-2 py-1 font-mono text-[#1d1d1f] outline-none focus:border-[#0071e3]"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[#6e6e73]">
                Sill (ft)
                <input
                  type="number"
                  step={0.25}
                  value={selectedOpening.sillHeight}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) tryUpdateOpening(selectedOpening.id, { sillHeight: v });
                  }}
                  className="bg-[#f5f5f7] border border-[#e5e5ea] rounded-md px-2 py-1 font-mono text-[#1d1d1f] outline-none focus:border-[#0071e3]"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[#6e6e73]">
                Offset (%)
                <input
                  type="number"
                  step={5}
                  min={5}
                  max={95}
                  value={Math.round(selectedOpening.offset * 100)}
                  onChange={(e) => {
                    const v = Number(e.target.value) / 100;
                    if (Number.isFinite(v)) tryUpdateOpening(selectedOpening.id, { offset: +v.toFixed(3) });
                  }}
                  className="bg-[#f5f5f7] border border-[#e5e5ea] rounded-md px-2 py-1 font-mono text-[#1d1d1f] outline-none focus:border-[#0071e3]"
                />
              </label>
            </div>

            {selectedOpening.type === 'door' && (
              <div className="pt-1.5 border-t border-[#efeff2] space-y-1">
                <div className="flex justify-between text-[9.5px] font-mono text-[#8e8e93]">
                  <span>SWING</span>
                  <span className="uppercase text-[#1d1d1f]">{selectedOpening.swing ?? 'in-left'}</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    onClick={() => flipOpeningSwing(selectedOpening.id, 'hinge')}
                    className="flex items-center justify-center gap-1 py-1 rounded-md bg-[#f5f5f7] hover:bg-[#e5e5ea] text-[10.5px] font-medium text-[#1d1d1f]"
                  >
                    <FlipHorizontal2 className="w-3 h-3" /> Hinge
                  </button>
                  <button
                    onClick={() => flipOpeningSwing(selectedOpening.id, 'side')}
                    className="flex items-center justify-center gap-1 py-1 rounded-md bg-[#f5f5f7] hover:bg-[#e5e5ea] text-[10.5px] font-medium text-[#1d1d1f]"
                  >
                    <FlipVertical2 className="w-3 h-3" /> In / Out
                  </button>
                </div>
              </div>
            )}

            <div className="text-[9.5px] font-mono text-[#8e8e93] pt-1 border-t border-[#efeff2] flex justify-between">
              <span>From corner: {formatLength(selectedOpeningSpan.start - selectedOpeningSpan.edgeStart, unit, 1)}</span>
              <span>Wall: {formatLength(selectedOpeningSpan.edgeLen, unit, 1)}</span>
            </div>
          </div>
        )}

        {/* Live Invalid Drag Tooltip */}
        {(roomPreview && !roomPreview.ok && roomPreview.message) ||
        (multiPreview && !multiPreview.ok && multiPreview.message) ||
        (opPreview && !opPreview.ok && opPreview.message) ||
        (hoverOpening && !hoverOpening.ok && hoverOpening.message) ? (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 max-w-md px-3 py-1.5 rounded-lg bg-rose-700/95 text-white text-[11px] font-medium flex items-center gap-2 shadow-lg pointer-events-none">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              {roomPreview?.message || multiPreview?.message || opPreview?.message || hoverOpening?.message}
            </span>
          </div>
        ) : null}

        {/* Post-Edit Rejection / Warning Feedback Banner with Suggested Alternative */}
        {!drag && editorFeedback && (
          <div
            className={`absolute bottom-3 left-1/2 -translate-x-1/2 max-w-lg rounded-xl px-3 py-2 flex items-center gap-2.5 shadow-lg border text-[11px] z-20 ${
              editorFeedback.severity === 'error'
                ? 'bg-rose-50/95 border-rose-200 text-rose-900'
                : 'bg-amber-50/95 border-amber-200 text-amber-900'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <div className="min-w-0">
              <div className="font-medium leading-tight">{editorFeedback.message}</div>
              {editorFeedback.suggestion && (
                <div className="text-[10px] opacity-80 leading-tight mt-0.5">{editorFeedback.suggestion}</div>
              )}
            </div>
            {editorFeedback.suggestedRect && editorFeedback.targetRoomId && (
              <button
                onClick={applySuggestedEdit}
                className="shrink-0 flex items-center gap-1 px-2 py-1 rounded-lg bg-[#1d1d1f] text-white text-[10px] font-medium hover:bg-black transition"
              >
                <Check className="w-3 h-3" /> Snap valid
              </button>
            )}
            <button onClick={clearEditorFeedback} className="shrink-0 p-0.5 opacity-60 hover:opacity-100">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Bottom CAD Tool Strip */}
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
