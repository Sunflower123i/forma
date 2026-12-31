import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Camera, Footprints, Home, Layers, Sun } from 'lucide-react';
import { getMaterial } from '../data/materials';
import { isFurnitureAllowedInRoom, rectsOverlap } from '../engine/spatial';
import { useHouseStore } from '../store/useHouseStore';
import type { DerivedWall, FurnitureItem, RenderMode, Room } from '../types/house';
import { IsometricFallback3D } from './IsometricFallback3D';
import { getProceduralTexture } from './textures3d';

const WIRE_WALL_MAT = new THREE.LineBasicMaterial({ color: '#cbd5e1', transparent: true, opacity: 0.92 });
const WIRE_GLASS_MAT = new THREE.LineBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.9 });
const WIRE_SLAB_MAT = new THREE.LineBasicMaterial({ color: '#64748b', transparent: true, opacity: 0.7 });
const SHARED_WIRE_MATS = new Set<THREE.Material>([WIRE_WALL_MAT, WIRE_GLASS_MAT, WIRE_SLAB_MAT]);

const INTER_FLOOR_STEP = 0.9;
const GROUND_FLOOR_SLAB_THICK = 0.75;
const UPPER_FLOOR_SLAB_THICK = 0.35;
const CEILING_SLAB_THICK = 0.42;
const CEILING_TRIM_THICK = INTER_FLOOR_STEP - UPPER_FLOOR_SLAB_THICK - CEILING_SLAB_THICK; // 0.13 ft
const ROOF_SOFFIT_THICK = 0.08;
const ROOF_SLAB_THICK = 0.76;
const ROOF_CAP_THICK = 0.16;
const ROOF_TOTAL_TOP = ROOF_SOFFIT_THICK + ROOF_SLAB_THICK + ROOF_CAP_THICK; // 1.00 ft

/**
 * Disposes all dynamically allocated geometries (incl. EdgesGeometry) and materials
 * inside a group. Skips module-level shared wireframe materials and never disposes
 * textures cached in textures3d.ts.
 */
function disposeGroupContents(group: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();

  group.traverse((obj) => {
    const renderable = obj as THREE.Mesh | THREE.LineSegments;
    if (renderable.geometry instanceof THREE.BufferGeometry) {
      geometries.add(renderable.geometry);
    }
    const mat = renderable.material;
    if (Array.isArray(mat)) {
      for (const m of mat) {
        if (m instanceof THREE.Material && !SHARED_WIRE_MATS.has(m)) materials.add(m);
      }
    } else if (mat instanceof THREE.Material && !SHARED_WIRE_MATS.has(mat)) {
      materials.add(mat);
    }
  });

  for (const geo of geometries) geo.dispose();
  for (const mat of materials) mat.dispose();
  group.clear();
}

interface SlabRect {
  x: number;
  z: number;
  w: number;
  d: number;
}

/**
 * Computes a disjoint rectilinear union of enclosed room footprints expanded by `overhang`,
 * excluding any open-to-sky courtyard voids. Eliminates coplanar slab overlaps (Z-fighting)
 * while preserving exterior eaves and courtyard cutouts.
 */
function mergeSlabRects(rooms: Room[], voids: Room[], overhang: number): SlabRect[] {
  if (rooms.length === 0) return [];
  const included = rooms.map((r) => ({
    x1: r.x - overhang,
    y1: r.y - overhang,
    x2: r.x + r.width + overhang,
    y2: r.y + r.depth + overhang,
  }));
  const excluded = voids.map((r) => ({
    x1: r.x,
    y1: r.y,
    x2: r.x + r.width,
    y2: r.y + r.depth,
  }));

  const uniqueSorted = (vals: number[]) => {
    const sorted = vals.sort((a, b) => a - b);
    const out: number[] = [];
    for (const v of sorted) {
      if (out.length === 0 || v - out[out.length - 1] > 0.001) out.push(v);
    }
    return out;
  };

  const xs = uniqueSorted([...included.flatMap((r) => [r.x1, r.x2]), ...excluded.flatMap((r) => [r.x1, r.x2])]);
  const ys = uniqueSorted([...included.flatMap((r) => [r.y1, r.y2]), ...excluded.flatMap((r) => [r.y1, r.y2])]);

  type Strip = { x1: number; y1: number; x2: number; y2: number };
  const active = new Map<string, Strip>();
  const finished: Strip[] = [];

  for (let iy = 0; iy < ys.length - 1; iy++) {
    const y1 = ys[iy];
    const y2 = ys[iy + 1];
    if (y2 - y1 <= 0.01) continue;
    const my = (y1 + y2) / 2;

    const rowStrips: Array<{ x1: number; x2: number }> = [];
    let runStart: number | null = null;
    let runEnd = 0;

    for (let ix = 0; ix < xs.length - 1; ix++) {
      const x1 = xs[ix];
      const x2 = xs[ix + 1];
      if (x2 - x1 <= 0.01) continue;
      const mx = (x1 + x2) / 2;
      const isFilled =
        included.some((rc) => mx > rc.x1 && mx < rc.x2 && my > rc.y1 && my < rc.y2) &&
        !excluded.some((rc) => mx > rc.x1 && mx < rc.x2 && my > rc.y1 && my < rc.y2);

      if (isFilled) {
        if (runStart === null) runStart = x1;
        runEnd = x2;
      } else if (runStart !== null) {
        rowStrips.push({ x1: runStart, x2: runEnd });
        runStart = null;
      }
    }
    if (runStart !== null) rowStrips.push({ x1: runStart, x2: runEnd });

    const nextActive = new Map<string, Strip>();
    for (const seg of rowStrips) {
      const key = `${seg.x1.toFixed(3)}:${seg.x2.toFixed(3)}`;
      const prev = active.get(key);
      if (prev) {
        prev.y2 = y2;
        nextActive.set(key, prev);
        active.delete(key);
      } else {
        nextActive.set(key, { x1: seg.x1, y1, x2: seg.x2, y2 });
      }
    }
    for (const done of active.values()) finished.push(done);
    active.clear();
    for (const [k, v] of nextActive) active.set(k, v);
  }
  for (const done of active.values()) finished.push(done);

  return finished.map((s) => ({ x: s.x1, z: s.y1, w: s.x2 - s.x1, d: s.y2 - s.y1 }));
}

function makePBR(
  specId: string,
  category: 'exteriorWall' | 'interiorWall' | 'roof' | 'flooring' | 'woodAccent' | 'glazing' | 'deck',
  mode: RenderMode,
  doubleSided = false
): THREE.MeshStandardMaterial {
  const spec = getMaterial(specId, category);
  if (mode === 'wireframe') {
    // Invisible depth-occluding fill paired with crisp EdgesGeometry in addBox (zero diagonal triangles!)
    return new THREE.MeshBasicMaterial({
      color: category === 'glazing' ? '#0ea5e9' : '#0b111c',
      transparent: true,
      opacity: category === 'glazing' ? 0.14 : 0.72,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
      side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    }) as unknown as THREE.MeshStandardMaterial;
  }
  if (mode === 'clay') {
    return new THREE.MeshStandardMaterial({
      color: category === 'glazing' ? '#cbd5e1' : category === 'woodAccent' ? '#cfd4da' : '#e9edf2',
      roughness: category === 'glazing' ? 0.14 : 0.88,
      metalness: category === 'glazing' ? 0.15 : 0.0,
      transparent: category === 'glazing',
      opacity: category === 'glazing' ? 0.38 : 1,
      side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    });
  }
  if (category === 'glazing') {
    return new THREE.MeshStandardMaterial({
      color: '#5d8ca8',
      roughness: 0.05,
      metalness: 0.42,
      transparent: true,
      opacity: 0.48,
      envMapIntensity: 1.5,
      side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    });
  }
  const map = getProceduralTexture(spec);
  const params: THREE.MeshStandardMaterialParameters = {
    color: map ? '#ffffff' : spec.color,
    roughness: spec.roughness,
    metalness: spec.metalness,
    envMapIntensity: category === 'flooring' ? 0.85 : 0.52,
    side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  };
  if (map) params.map = map;
  return new THREE.MeshStandardMaterial(params);
}

function addBox(
  parent: THREE.Object3D,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  mat: THREE.Material,
  castShadow = true,
  receiveShadow = true,
  wireMode = false,
  wireMat: THREE.LineBasicMaterial = WIRE_WALL_MAT
) {
  if (w <= 0.02 || h <= 0.02 || d <= 0.02) return;
  const geom = new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(geom, mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = !wireMode && castShadow;
  mesh.receiveShadow = !wireMode && receiveShadow;
  parent.add(mesh);

  if (wireMode) {
    // True CAD orthogonal box edges — zero diagonal triangle artifacts!
    const edges = new THREE.EdgesGeometry(geom);
    const lines = new THREE.LineSegments(edges, wireMat);
    lines.position.set(x, y, z);
    parent.add(lines);
  }
  return mesh;
}

function addArchitecturalTree(
  parent: THREE.Object3D,
  x: number,
  z: number,
  scale: number,
  trunkMat: THREE.Material,
  leafDarkMat: THREE.Material,
  leafLightMat: THREE.Material
) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const trunkH = 5.6 * scale;
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16 * scale, 0.3 * scale, trunkH, 10), trunkMat);
  trunk.position.y = trunkH / 2;
  trunk.castShadow = true;
  g.add(trunk);

  const clusters: Array<[number, number, number, number, boolean]> = [
    [0, trunkH + 1.8 * scale, 0, 2.2 * scale, true],
    [-1.4 * scale, trunkH + 1.0 * scale, 0.85 * scale, 1.55 * scale, false],
    [1.45 * scale, trunkH + 1.15 * scale, -0.7 * scale, 1.65 * scale, false],
    [0.55 * scale, trunkH + 2.45 * scale, 0.9 * scale, 1.35 * scale, true],
    [-0.85 * scale, trunkH + 2.0 * scale, -1.05 * scale, 1.4 * scale, true],
    [0.2 * scale, trunkH + 0.8 * scale, -1.2 * scale, 1.25 * scale, false],
  ];
  for (const [cx, cy, cz, r, isLight] of clusters) {
    const geo = new THREE.IcosahedronGeometry(r, 1);
    const mesh = new THREE.Mesh(geo, isLight ? leafLightMat : leafDarkMat);
    mesh.scale.set(1.12, 0.85, 1.06);
    mesh.position.set(cx, cy, cz);
    mesh.rotation.set(cx * 0.4, cz * 0.7, cy * 0.2);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
  }
  parent.add(g);
}

/** Realistic rooftop solar PV rack (tilted monocrystalline glass modules) */
function addSolarArray(parent: THREE.Object3D, x: number, y: number, z: number, rows: number, cols: number) {
  const frameMat = new THREE.MeshStandardMaterial({ color: '#94a3b8', metalness: 0.75, roughness: 0.25 });
  const cellMat = new THREE.MeshStandardMaterial({ color: '#0f1f3d', metalness: 0.6, roughness: 0.14 });
  const group = new THREE.Group();
  group.position.set(x, y, z);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const panel = new THREE.Group();
      panel.position.set((c - (cols - 1) / 2) * 3.8, 0.85, (r - (rows - 1) / 2) * 3.2);
      panel.rotation.x = 0.28; // ~16° tilt toward sun
      addBox(panel, 3.4, 0.1, 2.2, 0, 0, 0, frameMat, true, false);
      addBox(panel, 3.16, 0.12, 1.96, 0, 0.02, 0, cellMat, false, false);
      group.add(panel);
      // Aluminum support struts
      addBox(group, 0.12, 0.85, 0.12, (c - (cols - 1) / 2) * 3.8 - 1.2, 0.42, (r - (rows - 1) / 2) * 3.2 + 0.5, frameMat, false, false);
      addBox(group, 0.12, 0.85, 0.12, (c - (cols - 1) / 2) * 3.8 + 1.2, 0.42, (r - (rows - 1) / 2) * 3.2 + 0.5, frameMat, false, false);
    }
  }
  parent.add(group);
}

function addWallWithOpenings(
  group: THREE.Group,
  wall: DerivedWall,
  baseY: number,
  wallMat: THREE.Material,
  trimMat: THREE.Material,
  glassMat: THREE.Material,
  woodMat: THREE.Material,
  curtainMat: THREE.Material,
  wireMode = false
) {
  const isH = wall.orientation === 'horizontal';
  const len = wall.length;
  const t = Math.max(0.42, wall.thickness);
  const H = wall.height;

  const placeSeg = (s0: number, s1: number, y0: number, y1: number, mat: THREE.Material, thick = t, offsetNormal = 0, edgeMat: THREE.LineBasicMaterial = WIRE_WALL_MAT) => {
    const segLen = s1 - s0;
    const segH = y1 - y0;
    if (segLen < 0.06 || segH < 0.06) return;
    const midS = (s0 + s1) / 2;
    const midY = baseY + (y0 + y1) / 2;
    if (isH) addBox(group, segLen, segH, thick, wall.x1 + midS, midY, wall.y1 + offsetNormal, mat, true, true, wireMode, edgeMat);
    else addBox(group, thick, segH, segLen, wall.x1 + offsetNormal, midY, wall.y1 + midS, mat, true, true, wireMode, edgeMat);
  };

  if (wall.isParapet && wall.openings.length === 0) {
    placeSeg(0, len, 0, Math.min(0.9, H), wallMat, t * 0.9);
    placeSeg(0, len, Math.min(0.9, H), Math.min(1.06, H), trimMat, t * 0.36);
    if (H > 1.25) {
      placeSeg(0, len, 1.06, H - 0.14, glassMat, 0.06);
      placeSeg(0, len, H - 0.14, H + 0.02, woodMat, 0.24);
    }
    return;
  }

  const sorted = [...wall.openings]
    .map((o) => {
      const ow = Math.min(o.opening.width, len - 0.25);
      const start = Math.max(0.08, Math.min(len - ow - 0.08, o.centerDist - ow / 2));
      const end = start + ow;
      const sill = Math.min(H - 0.6, Math.max(0, o.opening.sillHeight));
      const top = Math.min(H - 0.45, sill + o.opening.height);
      return { op: o.opening, start, end, sill, top };
    })
    .sort((a, b) => a.start - b.start);

  let cursor = 0;
  for (const item of sorted) {
    if (item.start > cursor) placeSeg(cursor, item.start, 0, H, wallMat);
    if (item.sill > 0.05) placeSeg(item.start, item.end, 0, item.sill, wallMat);
    if (item.top < H - 0.05) placeSeg(item.start, item.end, item.top, H, wallMat);

    if (item.op.type === 'window' || item.op.type === 'sliding_door') {
      const fThick = t * 0.68;
      // Window sill projecting drip ledge on exterior
      if (wall.isExterior && item.sill > 0.2) {
        placeSeg(item.start - 0.08, item.end + 0.08, item.sill - 0.06, item.sill + 0.08, trimMat, t + 0.22);
      }
      // Dark anodized aluminum outer frame
      placeSeg(item.start, item.end, item.sill, item.sill + 0.14, trimMat, fThick);
      placeSeg(item.start, item.end, item.top - 0.14, item.top, trimMat, fThick);
      placeSeg(item.start, item.start + 0.14, item.sill, item.top, trimMat, fThick);
      placeSeg(item.end - 0.14, item.end, item.sill, item.top, trimMat, fThick);
      // Mullions
      const wSpan = item.end - item.start;
      if (wSpan > 3.8) {
        const count = wSpan > 7.5 ? 3 : 2;
        for (let k = 1; k < count; k++) {
          const sx = item.start + (wSpan / count) * k;
          placeSeg(sx - 0.055, sx + 0.055, item.sill, item.top, trimMat, fThick * 0.72);
        }
      }
      placeSeg(item.start + 0.12, item.end - 0.12, item.sill + 0.12, item.top - 0.12, glassMat, 0.05, 0, WIRE_GLASS_MAT);
      if (!wireMode && wall.isExterior && item.op.type === 'window') {
        placeSeg(item.start + 0.2, item.start + Math.min(1.2, wSpan * 0.2), item.sill + 0.14, item.top - 0.14, curtainMat, 0.05, 0.16);
      }
    } else if (item.op.type === 'door') {
      placeSeg(item.start, item.start + 0.15, 0, item.top, trimMat, t * 0.92);
      placeSeg(item.end - 0.15, item.end, 0, item.top, trimMat, t * 0.92);
      placeSeg(item.start, item.end, item.top - 0.15, item.top, trimMat, t * 0.92);
      // Respect canonical swing side & hinge direction (keeps closed door visually flush with jamb & ajar slightly when set)
      const [inOut, hinge] = (item.op.swing ?? 'in-left').split('-') as ['in' | 'out', 'left' | 'right'];
      const leafOffset = inOut === 'in' ? t * 0.14 : -t * 0.14;
      const knobStart = hinge === 'left' ? item.end - 0.42 : item.start + 0.28;
      placeSeg(item.start + 0.16, item.end - 0.16, 0.04, item.top - 0.15, woodMat, 0.22, leafOffset);
      if (!wireMode) {
        placeSeg(knobStart, knobStart + 0.14, 3.0, 3.25, trimMat, 0.36, leafOffset);
      }
    } else if (item.op.type === 'shutter') {
      // Side guide rails and top roller hood box
      placeSeg(item.start, item.start + 0.18, 0, item.top, trimMat, t * 0.96);
      placeSeg(item.end - 0.18, item.end, 0, item.top, trimMat, t * 0.96);
      const hoodBottom = Math.max(item.sill + 1.0, item.top - 0.72);
      placeSeg(item.start, item.end, hoodBottom, item.top + 0.12, trimMat, t + 0.32);
      // Slatted metallic roller shutter curtain (partially rolled down so shop interior remains visible)
      const curtainBottom = item.sill + Math.max(1.5, (hoodBottom - item.sill) * 0.38);
      const slatStep = 0.42;
      for (let sy = curtainBottom; sy < hoodBottom - 0.08; sy += slatStep) {
        const syTop = Math.min(hoodBottom, sy + slatStep * 0.78);
        placeSeg(item.start + 0.16, item.end - 0.16, sy, syTop, trimMat, 0.16);
      }
    }
    cursor = Math.max(cursor, item.end);
  }
  if (cursor < len) placeSeg(cursor, len, 0, H, wallMat);
}

function addFurniture3D(
  parent: THREE.Group,
  f: FurnitureItem,
  room: Room,
  baseY: number,
  woodMat: THREE.Material,
  darkMat: THREE.Material,
  fabricMat: THREE.Material,
  whiteMat: THREE.Material,
  leafMat: THREE.Material
) {
  if (!isFurnitureAllowedInRoom(f.type, room.type)) return;
  const rx = room.x + f.relX * room.width;
  const rz = room.y + f.relY * room.depth;
  const w = Math.min(room.width - 0.8, f.width);
  const d = Math.min(room.depth - 0.8, f.depth);

  // Local group anchored at exact furniture center so rotation NEVER drifts!
  const group = new THREE.Group();
  group.position.set(rx, baseY, rz);
  group.rotation.y = -((f.rotation ?? 0) * Math.PI) / 180;
  parent.add(group);
  const x = 0;
  const z = 0;
  baseY = 0;

  if (f.type === 'sofa' || f.type === 'l_sofa') {
    addBox(group, w, 1.25, Math.min(d, 2.8), x, baseY + 0.63, z, fabricMat);
    addBox(group, w, 1.25, 0.55, x, baseY + 1.68, z - Math.min(d, 2.8) / 2 + 0.28, fabricMat);
    if (f.type === 'l_sofa') addBox(group, 2.5, 1.25, d, x - w / 2 + 1.25, baseY + 0.63, z + 0.4, fabricMat);
  } else if (f.type === 'bed_king' || f.type === 'bed_queen') {
    addBox(group, w, 1.05, d, x, baseY + 0.53, z, woodMat);
    addBox(group, w * 0.94, 0.75, d * 0.9, x, baseY + 1.3, z, whiteMat);
    addBox(group, w * 1.02, 3.2, 0.35, x, baseY + 1.6, z - d / 2 + 0.18, fabricMat);
  } else if (f.type === 'dining_table') {
    addBox(group, w, 0.2, d, x, baseY + 2.45, z, woodMat);
    addBox(group, 0.45, 2.35, d * 0.62, x - w * 0.32, baseY + 1.18, z, darkMat);
    addBox(group, 0.45, 2.35, d * 0.62, x + w * 0.32, baseY + 1.18, z, darkMat);
  } else if (f.type === 'kitchen_counter' || f.type === 'island') {
    addBox(group, w, 2.8, d, x, baseY + 1.4, z, darkMat);
    addBox(group, w + 0.2, 0.16, d + 0.2, x, baseY + 2.88, z, whiteMat);
  } else if (f.type === 'car') {
    const bodyMat = new THREE.MeshStandardMaterial({ color: '#c4cbd4', metalness: 0.72, roughness: 0.24 });
    const glassTopMat = new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.85, roughness: 0.12 });
    const tireMat = new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.92, metalness: 0.05 });
    const rimMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', metalness: 0.8, roughness: 0.2 });
    const headMat = new THREE.MeshStandardMaterial({ color: '#fef9c3', emissive: '#fef08a', emissiveIntensity: 0.4 });
    const tailMat = new THREE.MeshStandardMaterial({ color: '#ef4444', emissive: '#dc2626', emissiveIntensity: 0.35 });
    const isLongZ = d > w;
    const len = Math.min(isLongZ ? d * 0.84 : w * 0.84, 13.5);
    const wid = Math.min(isLongZ ? w * 0.72 : d * 0.72, 6.0);
    if (len < 4 || wid < 3) return;
    const carG = new THREE.Group();
    if (isLongZ) carG.rotation.y = Math.PI / 2;
    group.add(carG);
    // Lower body chassis
    addBox(carG, len, 1.55, wid, 0, baseY + 1.45, 0, bodyMat);
    // Greenhouse cabin + sloped roofline
    addBox(carG, len * 0.56, 1.25, wid * 0.86, -len * 0.04, baseY + 2.75, 0, glassTopMat);
    addBox(carG, len * 0.46, 0.18, wid * 0.84, -len * 0.05, baseY + 3.4, 0, bodyMat);
    // Headlights & taillights
    addBox(carG, 0.12, 0.34, wid * 0.22, len * 0.5, baseY + 1.55, -wid * 0.32, headMat, false, false);
    addBox(carG, 0.12, 0.34, wid * 0.22, len * 0.5, baseY + 1.55, wid * 0.32, headMat, false, false);
    addBox(carG, 0.12, 0.28, wid * 0.24, -len * 0.5, baseY + 1.62, -wid * 0.3, tailMat, false, false);
    addBox(carG, 0.12, 0.28, wid * 0.24, -len * 0.5, baseY + 1.62, wid * 0.3, tailMat, false, false);
    // 4 wheels with tires & alloy hubs
    for (const wx of [-len * 0.31, len * 0.31]) {
      for (const wz of [-wid * 0.49, wid * 0.49]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.55, 16), tireMat);
        wheel.rotation.x = Math.PI / 2;
        wheel.position.set(wx, baseY + 0.95, wz);
        wheel.castShadow = true;
        carG.add(wheel);
        const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.54, 0.58, 12), rimMat);
        rim.rotation.x = Math.PI / 2;
        rim.position.set(wx, baseY + 0.95, wz);
        carG.add(rim);
      }
    }
  } else if (f.type === 'stairs_mesh') {
    const steps = 12;
    for (let i = 0; i < steps; i++) {
      addBox(group, w, 0.28, (d / steps) * 0.88, x, baseY + i * (10 / steps) + 0.28, z - d / 2 + i * (d / steps) + d / steps / 2, woodMat);
    }
  } else if (f.type === 'plant') {
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 0.9, 1.2, 16), darkMat);
    pot.position.set(x, baseY + 0.6, z);
    pot.castShadow = true;
    group.add(pot);
    addArchitecturalTree(group, x, z, 0.48, woodMat, leafMat, leafMat);
  } else if (f.type === 'theatre_seating') {
    addBox(group, w, 1.7, 2.2, x, baseY + 0.85, z - 1.2, darkMat);
    addBox(group, w, 2.0, 2.2, x, baseY + 1.25, z + 1.4, darkMat);
    addBox(group, w * 0.92, 4.6, 0.15, x, baseY + 4.3, -d / 2 - 0.8, new THREE.MeshStandardMaterial({ color: '#0f172a', emissive: '#1d4ed8', emissiveIntensity: 0.3, roughness: 0.25 }));
  }
}

export function HouseViewer3D() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const modelGroupRef = useRef<THREE.Group | null>(null);
  const sunLightRef = useRef<THREE.DirectionalLight | null>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight | null>(null);
  const skyUniformsRef = useRef<{ top: { value: THREE.Color }; bottom: { value: THREE.Color } } | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const skyMeshRef = useRef<THREE.Mesh | null>(null);
  const groundMeshRef = useRef<THREE.Mesh | null>(null);
  const interiorLightsRef = useRef<THREE.PointLight[]>([]);
  const sunHourRef = useRef<number>(15.25);
  const [webglFailed, setWebglFailed] = useState(false);

  const {
    model,
    geometry,
    renderMode,
    setRenderMode,
    showRoof,
    toggleRoof,
    isolateFloor,
    toggleIsolateFloor,
    activeLevelIndex,
    sunHour,
    setSunHour,
    walkthrough,
    toggleWalkthrough,
    showFurniture,
  } = useHouseStore();
  sunHourRef.current = sunHour;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog('#dfe6ee', 230, 480);
    sceneRef.current = scene;

    // Corporate daylight sky dome gradient (clean architectural steel-blue to horizon pearl)
    const skyUniforms = {
      top: { value: new THREE.Color('#6f96c2') },
      bottom: { value: new THREE.Color('#e8edf2') },
    };
    skyUniformsRef.current = skyUniforms;
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(310, 32, 20),
      new THREE.ShaderMaterial({
        uniforms: skyUniforms,
        side: THREE.BackSide,
        depthWrite: false,
        vertexShader: `varying vec3 vWorld; void main(){ vec4 p = modelMatrix * vec4(position,1.0); vWorld = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }`,
        fragmentShader: `uniform vec3 top; uniform vec3 bottom; varying vec3 vWorld; void main(){ float h = clamp(normalize(vWorld).y * 1.35, 0.0, 1.0); gl_FragColor = vec4(mix(bottom, top, pow(h, 0.62)), 1.0); }`,
      })
    );
    skyMeshRef.current = sky;
    scene.add(sky);

    const camera = new THREE.PerspectiveCamera(36, Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight), 0.5, 650);
    camera.position.set(100, 42, 118);
    cameraRef.current = camera;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'default', failIfMajorPerformanceCaveat: false });
    } catch {
      setWebglFailed(true);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    container.appendChild(renderer.domElement);

    let pmrem: THREE.PMREMGenerator | null = null;
    let envTex: THREE.Texture | null = null;
    try {
      pmrem = new THREE.PMREMGenerator(renderer);
      envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTex;
    } catch {
      // Direct + hemisphere fallback
    }

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.minDistance = 12;
    controls.maxDistance = 240;
    controls.target.set(0, 9, 0);
    controlsRef.current = controls;

    const hemi = new THREE.HemisphereLight('#d6e6f7', '#8b959e', 0.98);
    scene.add(hemi);
    hemiLightRef.current = hemi;

    const sun = new THREE.DirectionalLight('#fff6e8', 2.75);
    sun.position.set(66, 62, 54);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 2048;
    sun.shadow.mapSize.height = 2048;
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 260;
    const sc = 82;
    sun.shadow.camera.left = -sc;
    sun.shadow.camera.right = sc;
    sun.shadow.camera.top = sc;
    sun.shadow.camera.bottom = -sc;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    scene.add(sun);
    sunLightRef.current = sun;

    const bounce = new THREE.DirectionalLight('#bfd6f0', 0.48);
    bounce.position.set(-60, 26, -55);
    scene.add(bounce);

    // Wide urban ground plane
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(300, 64),
      new THREE.MeshStandardMaterial({ color: '#cfd5dc', roughness: 0.96, metalness: 0 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.36;
    ground.receiveShadow = true;
    groundMeshRef.current = ground;
    scene.add(ground);

    const group = new THREE.Group();
    scene.add(group);
    modelGroupRef.current = group;

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const ro = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      interiorLightsRef.current = [];
      disposeGroupContents(group);
      sky.geometry.dispose();
      (sky.material as THREE.Material).dispose();
      ground.geometry.dispose();
      (ground.material as THREE.Material).dispose();
      controls.dispose();
      envTex?.dispose();
      pmrem?.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement);
    };
  }, []);

  // Corporate sun + sky dome sync (daylight blue, golden hour amber, architectural dusk navy)
  useEffect(() => {
    const sun = sunLightRef.current;
    const hemi = hemiLightRef.current;
    const sky = skyUniformsRef.current;
    const scene = sceneRef.current;
    if (!sun || !hemi || !sky || !scene) return;

    const t = (sunHour - 6) / 14;
    const elevation = Math.max(0.1, Math.sin(t * Math.PI)) * Math.PI * 0.41;
    const azimuth = ((t - 0.45) * Math.PI * 1.15) + (model.plot.northAngle * Math.PI) / 180;
    const radius = 104;

    sun.position.set(
      Math.cos(elevation) * Math.sin(azimuth) * radius,
      Math.sin(elevation) * radius,
      Math.cos(elevation) * Math.cos(azimuth) * radius
    );

    const isDusk = sunHour >= 18.6 || sunHour <= 6.2;
    const isGolden = (sunHour >= 16.5 && sunHour < 18.6) || (sunHour > 6.2 && sunHour <= 8.0);

    const wireMode = renderMode === 'wireframe';
    if (wireMode) {
      scene.background = new THREE.Color('#0b111c');
      scene.fog = null;
      for (const light of interiorLightsRef.current) light.intensity = 0;
      return;
    }

    const glowIntensity = sunHour >= 17.8 ? 26 : 0;
    for (const light of interiorLightsRef.current) light.intensity = glowIntensity;

    if (isDusk) {
      sun.intensity = 0.55;
      sun.color.set('#7fa2db');
      hemi.intensity = 0.38;
      sky.top.value.set('#0c172a');
      sky.bottom.value.set('#1e2f47');
      scene.fog = new THREE.Fog('#18263b', 210, 420);
    } else if (isGolden) {
      sun.intensity = 2.85;
      sun.color.set('#ffdda8');
      hemi.intensity = 0.82;
      sky.top.value.set('#557aa8');
      sky.bottom.value.set('#ebe0d1');
      scene.fog = new THREE.Fog('#e3dacb', 230, 460);
    } else {
      sun.intensity = 2.75;
      sun.color.set('#fff9f0');
      hemi.intensity = 1.02;
      sky.top.value.set('#6e95c0');
      sky.bottom.value.set('#e8edf2');
      scene.fog = new THREE.Fog('#dfe6ee', 230, 480);
    }
  }, [sunHour, model.plot.northAngle, renderMode]);

  useEffect(() => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    if (walkthrough) {
      cam.position.set(10, 5.8, model.plot.depth * 0.72);
      ctrl.target.set(0, 6.0, -6);
      ctrl.minDistance = 2;
    } else {
      cam.position.set(model.plot.width * 2.45, 42, model.plot.depth * 1.95);
      ctrl.target.set(0, 8.5, 0);
      ctrl.minDistance = 14;
    }
    ctrl.update();
  }, [walkthrough, model.plot.width, model.plot.depth]);

  // Rebuild house + urban site context
  useEffect(() => {
    const group = modelGroupRef.current;
    const scene = sceneRef.current;
    if (!group || !scene) return;
    interiorLightsRef.current = [];
    disposeGroupContents(group);

    const wireMode = renderMode === 'wireframe';
    if (skyMeshRef.current) skyMeshRef.current.visible = !wireMode;
    if (groundMeshRef.current) groundMeshRef.current.visible = !wireMode;
    if (wireMode) {
      scene.background = new THREE.Color('#0b111c');
      scene.fog = null;
    } else {
      scene.background = null;
    }

    const pw = model.plot.width;
    const pd = model.plot.depth;
    const offsetGroup = new THREE.Group();
    offsetGroup.position.set(-pw / 2, 0, -pd / 2);
    group.add(offsetGroup);

    const extWallMat = makePBR(model.materials.exteriorWall, 'exteriorWall', renderMode);
    const intWallMat = makePBR(model.materials.interiorWall, 'interiorWall', renderMode);
    const roofMat = makePBR(model.materials.roof, 'roof', renderMode);
    const flrMat = makePBR(model.materials.flooring, 'flooring', renderMode);
    const woodMat = makePBR(model.materials.woodAccent, 'woodAccent', renderMode);
    const glassMat = makePBR(model.materials.glazing, 'glazing', renderMode, true);
    const deckMat = makePBR(model.materials.deck, 'deck', renderMode);
    const trimMat = new THREE.MeshStandardMaterial({ color: '#1e2430', roughness: 0.34, metalness: 0.65 });
    const stonePlinthMat = new THREE.MeshStandardMaterial({ color: renderMode === 'clay' ? '#d5dbe2' : '#c0c4ca', roughness: 0.84, metalness: 0.02 });
    const lawnMat = new THREE.MeshStandardMaterial({ color: renderMode === 'clay' ? '#dde2e8' : '#657a5b', roughness: 0.96, metalness: 0 });
    const leafDarkMat = new THREE.MeshStandardMaterial({ color: renderMode === 'clay' ? '#c8cfd6' : '#445942', roughness: 0.92, metalness: 0 });
    const leafLightMat = new THREE.MeshStandardMaterial({ color: renderMode === 'clay' ? '#d7dde3' : '#5e7657', roughness: 0.9, metalness: 0 });
    const fabricMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.92, metalness: 0 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: '#f1f4f8', roughness: 0.72, metalness: 0.02 });
    const curtainMat = new THREE.MeshStandardMaterial({ color: '#e9ecef', roughness: 0.95, transparent: true, opacity: 0.72 });
    const waterMat = new THREE.MeshStandardMaterial({ color: '#3b7ea1', roughness: 0.07, metalness: 0.38, transparent: true, opacity: 0.88 });
    const asphaltMat = new THREE.MeshStandardMaterial({ color: '#373e48', roughness: 0.94, metalness: 0.02 });
    const contextMat = new THREE.MeshStandardMaterial({ color: '#dce2e8', roughness: 0.86, transparent: true, opacity: 0.62 });

    // Site lawn & paved property pad (hidden in pure CAD wireframe mode)
    if (!wireMode) {
      addBox(offsetGroup, pw + 18, 0.35, pd + 18, pw / 2, -0.18, pd / 2, lawnMat, false, true);
      addBox(offsetGroup, pw, 0.22, pd, pw / 2, 0.11, pd / 2, stonePlinthMat, false, true);
    } else {
      // Crisp plot property boundary rectangle in wireframe mode
      addBox(offsetGroup, pw, 0.08, pd, pw / 2, 0.04, pd / 2, new THREE.MeshBasicMaterial({ visible: false }), false, false, true, WIRE_SLAB_MAT);
    }

    // Real Asphalt Access Road + Curb + Center Markings along chosen `roadSide`!
    const roadSide = model.plot.roadSide;
    const roadW = 18;
    const dashMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.7 });
    if (!wireMode) {
      if (roadSide === 'south' || roadSide === 'north') {
        const rz = roadSide === 'south' ? pd + roadW / 2 + 4 : -roadW / 2 - 4;
        const curbZ = roadSide === 'south' ? pd + 3.6 : -3.6;
        addBox(offsetGroup, pw + 90, 0.16, roadW, pw / 2, -0.12, rz, asphaltMat, false, true);
        addBox(offsetGroup, pw + 90, 0.32, 3.6, pw / 2, 0.0, curbZ, whiteMat, false, true);
        for (let dx = -30; dx <= pw + 30; dx += 11) {
          addBox(offsetGroup, 5.5, 0.06, 0.35, dx, -0.02, rz, dashMat, false, false);
        }
      } else {
        const rx = roadSide === 'east' ? pw + roadW / 2 + 4 : -roadW / 2 - 4;
        const curbX = roadSide === 'east' ? pw + 3.6 : -3.6;
        addBox(offsetGroup, roadW, 0.16, pd + 90, rx, -0.12, pd / 2, asphaltMat, false, true);
        addBox(offsetGroup, 3.6, 0.32, pd + 90, curbX, 0.0, pd / 2, whiteMat, false, true);
        for (let dz = -30; dz <= pd + 30; dz += 11) {
          addBox(offsetGroup, 0.35, 0.06, 5.5, rx, -0.02, dz, dashMat, false, false);
        }
      }
    }

    // Strict exterior-only collision guard: NEVER place pool/hedge/trees inside ANY ground-floor room!
    const gRooms = geometry.levels[0]?.level.rooms ?? [];
    const isClearOutside = (rx: number, rz: number, rw: number, rd: number) =>
      !gRooms.some((r) => rectsOverlap({ x: rx - rw / 2, y: rz - rd / 2, width: rw, depth: rd }, r, -0.25));

    // Concrete driveway apron connecting road straight into Car Parking bay!
    const garageRoom = gRooms.find((r) => r.type === 'garage');
    if (garageRoom && !wireMode) {
      if (roadSide === 'east') {
        const len = Math.max(2, pw + 4 - (garageRoom.x + garageRoom.width));
        addBox(offsetGroup, len, 0.24, garageRoom.depth - 0.8, garageRoom.x + garageRoom.width + len / 2, 0.12, garageRoom.y + garageRoom.depth / 2, stonePlinthMat, false, true);
      } else if (roadSide === 'west') {
        const len = Math.max(2, garageRoom.x + 4);
        addBox(offsetGroup, len, 0.24, garageRoom.depth - 0.8, garageRoom.x - len / 2, 0.12, garageRoom.y + garageRoom.depth / 2, stonePlinthMat, false, true);
      } else if (roadSide === 'south') {
        const len = Math.max(2, pd + 4 - (garageRoom.y + garageRoom.depth));
        addBox(offsetGroup, garageRoom.width - 0.8, 0.24, len, garageRoom.x + garageRoom.width / 2, 0.12, garageRoom.y + garageRoom.depth + len / 2, stonePlinthMat, false, true);
      } else {
        const len = Math.max(2, garageRoom.y + 4);
        addBox(offsetGroup, garageRoom.width - 0.8, 0.24, len, garageRoom.x + garageRoom.width / 2, 0.12, garageRoom.y - len / 2, stonePlinthMat, false, true);
      }
    }

    // Subtle Autodesk-style ghosted neighboring context massing blocks
    if (!wireMode) {
      addBox(offsetGroup, 26, 18, 30, -32, 9, pd * 0.45, contextMat, false, true);
      addBox(offsetGroup, 24, 14, 28, pw + 30, 7, pd * 0.35, contextMat, false, true);
      addBox(offsetGroup, 34, 16, 22, pw * 0.5, 8, -30, contextMat, false, true);

      // Reflecting pool & hedge ONLY when completely outside ground-floor rooms & driveway
      const poolW = Math.min(12, pw * 0.3);
      const poolD = 3.2;
      const poolX = pw * 0.28;
      const poolZ = pd - 2.2;
      if (model.setbacks.front >= 4.5 && roadSide === 'south' && isClearOutside(poolX, poolZ, poolW, poolD)) {
        addBox(offsetGroup, poolW, 0.2, poolD, poolX, 0.25, poolZ, whiteMat, false, true);
        addBox(offsetGroup, poolW - 0.8, 0.08, poolD - 0.7, poolX, 0.33, poolZ, waterMat, false, true);
      }

      const hedgeSpots: Array<[number, number, number, number]> = [
        [-4, 4, 3.5, 3.5],
        [pw + 4, pd * 0.3, 3.5, 3.5],
        [pw + 4, pd - 6, 3.5, 3.5],
        [-3.2, pd - 5, 3.5, 3.5],
      ];
      for (const [tx, tz, tw, td] of hedgeSpots) {
        if (isClearOutside(tx, tz, tw, td)) {
          addArchitecturalTree(offsetGroup, tx, tz, 0.96, woodMat, leafDarkMat, leafLightMat);
        }
      }
    }

    let currentElevation = GROUND_FLOOR_SLAB_THICK;

    const gBbox = geometry.levels[0]?.bbox;
    if (gBbox) {
      const gw = gBbox.maxX - gBbox.minX + 1.2;
      const gd = gBbox.maxY - gBbox.minY + 1.2;
      addBox(offsetGroup, gw, 0.55, gd, gBbox.minX + (gBbox.maxX - gBbox.minX) / 2, 0.45, gBbox.minY + (gBbox.maxY - gBbox.minY) / 2, stonePlinthMat);
      addBox(offsetGroup, gw - 0.6, 0.24, gd - 0.6, gBbox.minX + (gBbox.maxX - gBbox.minX) / 2, 0.16, gBbox.minY + (gBbox.maxY - gBbox.minY) / 2, trimMat);
    }

    const wireWallFillMat = wireMode
      ? new THREE.MeshBasicMaterial({
          color: '#0e1726',
          transparent: true,
          opacity: 0.72,
          polygonOffset: true,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 1,
        })
      : null;
    const wireRoofFillMat = wireMode
      ? new THREE.MeshBasicMaterial({
          color: '#0e1726',
          transparent: true,
          opacity: 0.55,
          polygonOffset: true,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 1,
        })
      : null;

    geometry.levels.forEach((lg, idx) => {
      if (isolateFloor && idx !== activeLevelIndex) {
        currentElevation += lg.level.ceilingHeight + INTER_FLOOR_STEP;
        return;
      }

      const lvl = lg.level;
      const slabThick = idx === 0 ? GROUND_FLOOR_SLAB_THICK : UPPER_FLOOR_SLAB_THICK;

      for (const r of lvl.rooms) {
        if (r.openToSky && idx > 0) continue;
        const mat = wireWallFillMat
          ? wireWallFillMat
          : r.isBalcony || r.type === 'balcony' || r.type === 'terrace' || r.type === 'courtyard'
          ? r.openToSky ? lawnMat : deckMat
          : r.type === 'garage' ? stonePlinthMat : flrMat;
        addBox(offsetGroup, r.width, slabThick, r.depth, r.x + r.width / 2, currentElevation - slabThick / 2, r.y + r.depth / 2, mat, true, true, wireMode, WIRE_SLAB_MAT);

        if (!wireMode && idx === 0 && (r.type === 'living' || r.type === 'dining' || r.type === 'foyer')) {
          const glow = new THREE.PointLight('#ffd89c', sunHourRef.current >= 17.8 ? 26 : 0, 36, 2);
          glow.position.set(r.x + r.width / 2, currentElevation + lvl.ceilingHeight * 0.72, r.y + r.depth / 2);
          offsetGroup.add(glow);
          interiorLightsRef.current.push(glow);
        }
      }

      for (const w of lg.walls) {
        const gMat = wireWallFillMat
          ? wireWallFillMat
          : w.isExterior ? extWallMat : intWallMat;
        const frameMat = wireWallFillMat ?? trimMat;
        addWallWithOpenings(offsetGroup, w, currentElevation, gMat, frameMat, glassMat, wireWallFillMat ?? woodMat, curtainMat, wireMode);
      }

    // Projecting corporate concrete canopy on Ground Floor road side
      if (idx === 0 && renderMode !== 'wireframe') {
        const cx = (lg.bbox.minX + lg.bbox.maxX) / 2;
        const cz = roadSide === 'north' ? lg.bbox.minY - 2.6 : lg.bbox.maxY + 2.6;
        if (roadSide === 'south' || roadSide === 'north') {
          addBox(offsetGroup, 11, 0.36, 4.6, cx, currentElevation + 8.6, cz, trimMat);
          addBox(offsetGroup, 10.6, 0.14, 4.2, cx, currentElevation + 8.4, cz, woodMat, false, true);
          addBox(offsetGroup, 0.24, 8.6, 0.24, cx - 4.8, currentElevation + 4.3, cz + (roadSide === 'south' ? 1.8 : -1.8), trimMat);
          addBox(offsetGroup, 0.24, 8.6, 0.24, cx + 4.8, currentElevation + 4.3, cz + (roadSide === 'south' ? 1.8 : -1.8), trimMat);
        } else {
          const rx = roadSide === 'east' ? lg.bbox.maxX + 2.2 : lg.bbox.minX - 2.2;
          const rcz = (lg.bbox.minY + lg.bbox.maxY) / 2;
          addBox(offsetGroup, 4.4, 0.36, 11, rx, currentElevation + 8.6, rcz, trimMat);
          addBox(offsetGroup, 4.0, 0.14, 10.6, rx, currentElevation + 8.4, rcz, woodMat, false, true);
          addBox(offsetGroup, 0.24, 8.6, 0.24, rx + (roadSide === 'east' ? 1.7 : -1.7), currentElevation + 4.3, rcz - 4.8, trimMat);
          addBox(offsetGroup, 0.24, 8.6, 0.24, rx + (roadSide === 'east' ? 1.7 : -1.7), currentElevation + 4.3, rcz + 4.8, trimMat);
        }
      }

      // Vertical architectural louver screen on upper level
      if (idx >= 1 && renderMode !== 'wireframe') {
        const louverX = lg.bbox.maxX + 0.32;
        const startZ = lg.bbox.minY + 1.5;
        for (let z = startZ; z < startZ + 10; z += 0.92) {
          addBox(offsetGroup, 0.4, lvl.ceilingHeight * 0.94, 0.14, louverX, currentElevation + lvl.ceilingHeight * 0.47, z, woodMat);
        }
      }

      if (showFurniture && renderMode !== 'wireframe') {
        for (const f of lvl.furniture) {
          const room = lvl.rooms.find((r) => r.id === f.roomId);
          if (room) addFurniture3D(offsetGroup, f, room, currentElevation, woodMat, trimMat, fabricMat, whiteMat, leafDarkMat);
        }
      }

      // Slab / Fascia / Rooftop Parapet Wall + Solar PV Array + Courtyard Skylight
      const isTop = idx === geometry.levels.length - 1;
      if (showRoof || !isTop) {
        const roofY = currentElevation + lvl.ceilingHeight;
        const enclosedRooms = lvl.rooms.filter((r) => !r.isBalcony && r.type !== 'balcony' && r.type !== 'terrace' && !r.openToSky);
        const voidRooms = lvl.rooms.filter((r) => r.openToSky);
        const overhang = isTop ? 1.25 : 0.4;

        // Disjoint rectilinear union prevents adjacent room slabs from overlapping (Z-fighting)
        const slabRects = mergeSlabRects(enclosedRooms, voidRooms, overhang);
        const capRects = mergeSlabRects(enclosedRooms, voidRooms, overhang + 0.08);
        const mainSlabFill = wireRoofFillMat ?? (isTop ? extWallMat : stonePlinthMat);

        if (isTop) {
          if (!wireMode) {
            for (const sr of slabRects) {
              addBox(offsetGroup, sr.w, ROOF_SOFFIT_THICK, sr.d, sr.x + sr.w / 2, roofY + ROOF_SOFFIT_THICK / 2, sr.z + sr.d / 2, woodMat, false, true);
            }
          }
          const slabBaseY = wireMode ? roofY : roofY + ROOF_SOFFIT_THICK;
          for (const sr of slabRects) {
            addBox(offsetGroup, sr.w, ROOF_SLAB_THICK, sr.d, sr.x + sr.w / 2, slabBaseY + ROOF_SLAB_THICK / 2, sr.z + sr.d / 2, mainSlabFill, true, true, wireMode, WIRE_SLAB_MAT);
          }
          if (!wireMode) {
            const capBaseY = roofY + ROOF_SOFFIT_THICK + ROOF_SLAB_THICK;
            for (const cr of capRects) {
              addBox(offsetGroup, cr.w, ROOF_CAP_THICK, cr.d, cr.x + cr.w / 2, capBaseY + ROOF_CAP_THICK / 2, cr.z + cr.d / 2, roofMat, true, true);
            }
          }
        } else {
          // Intermediate ceiling slab [roofY, roofY + 0.42] + trim band [roofY + 0.42, roofY + 0.55]
          // leaves exact room for next floor's finish slab [roofY + 0.55, roofY + 0.90]
          for (const sr of slabRects) {
            addBox(offsetGroup, sr.w, CEILING_SLAB_THICK, sr.d, sr.x + sr.w / 2, roofY + CEILING_SLAB_THICK / 2, sr.z + sr.d / 2, mainSlabFill, true, true, wireMode, WIRE_SLAB_MAT);
          }
          if (!wireMode) {
            const trimBaseY = roofY + CEILING_SLAB_THICK;
            for (const cr of capRects) {
              addBox(offsetGroup, cr.w, CEILING_TRIM_THICK, cr.d, cr.x + cr.w / 2, trimBaseY + CEILING_TRIM_THICK / 2, cr.z + cr.d / 2, trimMat, true, true);
            }
          }
        }

        if (isTop && !wireMode) {
          for (const r of voidRooms) {
            // Skylight glass curb frame over courtyard void
            addBox(offsetGroup, r.width + 0.6, 0.4, r.depth + 0.6, r.x + r.width / 2, roofY + 0.6, r.y + r.depth / 2, trimMat);
            addBox(offsetGroup, r.width - 0.1, 0.12, r.depth - 0.1, r.x + r.width / 2, roofY + 0.85, r.y + r.depth / 2, glassMat);
          }

          // Crisp rooftop perimeter parapet wall (non-overlapping corners) + tilted solar PV array
          const b = lg.bbox;
          const pH = 2.1;
          const pT = 0.45;
          const parapetBaseY = roofY + ROOF_TOTAL_TOP;
          const northZ = b.minY - 0.9;
          const southZ = b.maxY + 0.9;
          const westX = b.minX - 0.9;
          const eastX = b.maxX + 0.9;
          const nsLen = eastX - westX + pT;
          const ewLen = Math.max(0.1, southZ - northZ - pT);
          addBox(offsetGroup, nsLen, pH, pT, (westX + eastX) / 2, parapetBaseY + pH / 2, northZ, extWallMat);
          addBox(offsetGroup, nsLen, pH, pT, (westX + eastX) / 2, parapetBaseY + pH / 2, southZ, extWallMat);
          addBox(offsetGroup, pT, pH, ewLen, westX, parapetBaseY + pH / 2, (northZ + southZ) / 2, extWallMat);
          addBox(offsetGroup, pT, pH, ewLen, eastX, parapetBaseY + pH / 2, (northZ + southZ) / 2, extWallMat);
          // Slim anodized coping cap along parapet top
          addBox(offsetGroup, nsLen + 0.2, 0.18, 0.65, (westX + eastX) / 2, parapetBaseY + pH + 0.09, northZ, trimMat);
          addBox(offsetGroup, nsLen + 0.2, 0.18, 0.65, (westX + eastX) / 2, parapetBaseY + pH + 0.09, southZ, trimMat);

          // Rooftop monocrystalline solar array
          if (b.maxX - b.minX > 16 && b.maxY - b.minY > 18) {
            addSolarArray(offsetGroup, b.minX + 8.5, parapetBaseY, b.minY + 7.5, 2, 3);
          }
        }
      }

      currentElevation += lvl.ceilingHeight + INTER_FLOOR_STEP;
    });

    // Dispose any local materials allocated for this rebuild that were not attached to any mesh
    // (e.g., waterMat on non-south roads or PBR materials in wireframe mode).
    const attachedMats = new Set<THREE.Material>();
    group.traverse((obj) => {
      const m = (obj as THREE.Mesh | THREE.LineSegments).material;
      if (Array.isArray(m)) m.forEach((item) => attachedMats.add(item));
      else if (m instanceof THREE.Material) attachedMats.add(m);
    });
    const localMats: Array<THREE.Material | null> = [
      extWallMat, intWallMat, roofMat, flrMat, woodMat, glassMat, deckMat,
      trimMat, stonePlinthMat, lawnMat, leafDarkMat, leafLightMat, fabricMat,
      whiteMat, curtainMat, waterMat, asphaltMat, contextMat, dashMat,
      wireWallFillMat, wireRoofFillMat,
    ];
    for (const mat of localMats) {
      if (mat && !attachedMats.has(mat)) mat.dispose();
    }
  }, [model, geometry, renderMode, showRoof, isolateFloor, activeLevelIndex, showFurniture]);

  const setCameraPreset = (preset: 'hero' | 'front' | 'side' | 'plan') => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    if (preset === 'hero') cam.position.set(model.plot.width * 2.45, 42, model.plot.depth * 1.95);
    if (preset === 'front') cam.position.set(0, 16, model.plot.depth * 2.1);
    if (preset === 'side') cam.position.set(model.plot.width * 2.6, 18, 4);
    if (preset === 'plan') cam.position.set(0, 138, 2);
    ctrl.target.set(0, 8.5, 0);
    ctrl.update();
  };

  if (webglFailed) {
    return <IsometricFallback3D reason="webgl" />;
  }

  return (
    <div className={`relative h-full w-full overflow-hidden ${renderMode === 'wireframe' ? 'bg-[#0b111c]' : 'bg-[#dfe6ee]'}`}>
      <div ref={containerRef} className="w-full h-full" />

      {/* Top-left render mode (Apple frosted light pill) */}
      <div className="absolute top-3 left-3 flex items-center gap-0.5 rounded-xl studio-glass p-1">
        {(['realistic', 'clay', 'wireframe'] as RenderMode[]).map((m) => (
          <button
            key={m}
            onClick={() => setRenderMode(m)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium capitalize transition ${
              renderMode === m ? 'bg-[#1d1d1f] text-white' : 'text-[#6e6e73] hover:text-[#1d1d1f]'
            }`}
          >
            {m}
          </button>
        ))}
      </div>

      {/* Top-right view controls */}
      <div className="absolute top-3 right-3 flex items-center gap-0.5 rounded-xl studio-glass p-1">
        <button onClick={toggleRoof} title="Roof / Cutaway" className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium transition ${showRoof ? 'bg-[#1d1d1f] text-white' : 'text-[#6e6e73] hover:text-[#1d1d1f]'}`}>
          <Home className="w-3 h-3" /><span className="hidden xl:inline">{showRoof ? 'Roof' : 'Open'}</span>
        </button>
        <button onClick={toggleIsolateFloor} title="Isolate Floor" className={`p-1.5 rounded-lg transition ${isolateFloor ? 'bg-[#1d1d1f] text-white' : 'text-[#6e6e73] hover:text-[#1d1d1f]'}`}>
          <Layers className="w-3 h-3" />
        </button>
        <button onClick={toggleWalkthrough} title="Eye-Level" className={`p-1.5 rounded-lg transition ${walkthrough ? 'bg-[#1d1d1f] text-white' : 'text-[#6e6e73] hover:text-[#1d1d1f]'}`}>
          <Footprints className="w-3 h-3" />
        </button>
      </div>

      {/* Bottom lighting + cameras */}
      <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2 pointer-events-none flex-wrap">
        <div className="flex items-center gap-2 rounded-xl studio-glass px-3 py-1.5 pointer-events-auto">
          <Sun className="w-3.5 h-3.5 text-[#1d1d1f] shrink-0" />
          <input type="range" min={6} max={20} step={0.25} value={sunHour} onChange={(e) => setSunHour(Number(e.target.value))} className="w-20 sm:w-24" />
          <span className="text-[10.5px] font-mono text-[#1d1d1f] tabular-nums w-10">
            {String(Math.floor(sunHour)).padStart(2, '0')}:{sunHour % 1 === 0 ? '00' : String(Math.round((sunHour % 1) * 60)).padStart(2, '0')}
          </span>
        </div>

        <div className="flex items-center gap-0.5 rounded-xl studio-glass p-1 pointer-events-auto">
          <Camera className="w-3 h-3 text-[#6e6e73] ml-1.5 mr-1" />
          {(['hero', 'front', 'side', 'plan'] as const).map((p) => (
            <button key={p} onClick={() => setCameraPreset(p)} className="px-2 py-1 rounded-lg text-[10px] font-mono uppercase text-[#6e6e73] hover:text-[#1d1d1f] hover:bg-black/[0.05] transition">
              {p}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
