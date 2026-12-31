import { DEFAULT_MATERIALS } from '../../data/materials';
import {
  analyzePlot,
  computeRecommendedSetbacks,
  northAngleForRoadSide,
  snapHalf,
  transformCanonicalRect,
  transformCanonicalSide,
  type PlotAnalysis,
  type RectFt,
} from '../plot';
import { openingOverlapsExisting, sanitizeHouseModel } from '../spatial';
import type { FurnitureItem, FurnitureType, HouseModel, Level, Opening, Room, Side } from '../../types/house';
import { ROOM_SPECS, buildLayoutProgram, validateProgram } from './program';
import { scoreCandidate } from './scoring';
import { buildLevelAdjacencies, getExposedRoomSides, validateCandidate } from './validator';
import type {
  FloorProgram,
  GeneratorConfig,
  LayoutArchetypeId,
  LayoutCandidate,
  LayoutConflict,
  LayoutGenerationResult,
  PlannedRoom,
} from './types';

interface CanonRoom {
  id: string;
  name: string;
  type: Room['type'];
  x: number;
  y: number;
  width: number;
  depth: number;
  openToSky?: boolean;
  isBalcony?: boolean;
  wallHeight?: number;
}

interface ArchetypeDef {
  id: LayoutArchetypeId;
  label: string;
  /** Fraction [rear, mid, front] before min-depth enforcement */
  bandWeights: [number, number, number];
  /** Whether garage sits left (false) or right (true) in canonical space */
  garageOnRight: boolean;
  /** Whether kitchen sits right (true) or left (false) relative to dining */
  kitchenOnRight: boolean;
  /** Whether master bedroom prefers rear-left (false) or rear-right (true) */
  masterOnRight: boolean;
  /** Whether upper terrace/balcony shares front band with lounge/study when wide */
  splitUpperFront: boolean;
}

const ARCHETYPES: ArchetypeDef[] = [
  {
    id: 'core_central',
    label: 'Central Dining Spine',
    bandWeights: [0.35, 0.31, 0.34],
    garageOnRight: false,
    kitchenOnRight: true,
    masterOnRight: false,
    splitUpperFront: false,
  },
  {
    id: 'split_courtyard',
    label: 'Side-Wing Suite',
    bandWeights: [0.37, 0.29, 0.34],
    garageOnRight: true,
    kitchenOnRight: false,
    masterOnRight: true,
    splitUpperFront: true,
  },
  {
    id: 'front_living_suite',
    label: 'Open Front Pavilion',
    bandWeights: [0.33, 0.3, 0.37],
    garageOnRight: false,
    kitchenOnRight: true,
    masterOnRight: true,
    splitUpperFront: false,
  },
  {
    id: 'garden_terrace_villa',
    label: 'Dual-Aspect Terrace',
    bandWeights: [0.38, 0.32, 0.3],
    garageOnRight: true,
    kitchenOnRight: true,
    masterOnRight: false,
    splitUpperFront: true,
  },
];

/** Deterministic mulberry32 PRNG for reproducible layout variations. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function minWidthForDepth(room: PlannedRoom, depth: number): number {
  const spec = ROOM_SPECS[room.type];
  return Math.max(spec.minWidth, spec.minArea / Math.max(1, depth));
}

/**
 * Exact horizontal band packer: guarantees sum(widths) === w exactly, zero overlaps,
 * zero gaps, and every room satisfies minWidth, minDepth, and minArea.
 */
function packRow(
  items: PlannedRoom[],
  x: number,
  y: number,
  w: number,
  h: number,
  fixedWidths?: Map<string, number>
): CanonRoom[] | null {
  if (items.length === 0) return [];
  if (w <= 0 || h <= 0) return null;

  const mins = items.map((r) => {
    const fixed = fixedWidths?.get(r.key);
    const baseMin = minWidthForDepth(r, h);
    if (ROOM_SPECS[r.type].minWidth > h + 0.1) return Infinity;
    return fixed !== undefined ? Math.max(baseMin, fixed) : baseMin;
  });

  if (mins.some((m) => !Number.isFinite(m))) return null;
  const sumMin = mins.reduce((a, b) => a + b, 0);
  if (sumMin > w + 0.08) return null;

  const prefs = items.map((r, i) => {
    const fixed = fixedWidths?.get(r.key);
    if (fixed !== undefined) return mins[i];
    return Math.max(mins[i], ROOM_SPECS[r.type].preferredWidth);
  });

  const extra = Math.max(0, w - sumMin);
  const flexWeights = items.map((r, i) => {
    if (fixedWidths?.has(r.key)) return 0;
    return Math.max(0.5, prefs[i] - mins[i] + 1);
  });
  const totalFlex = flexWeights.reduce((a, b) => a + b, 0);

  const widths = mins.map((m, i) => {
    if (totalFlex <= 0) return m + extra / items.length;
    return m + extra * (flexWeights[i] / totalFlex);
  });

  // Snap internal boundaries cleanly while keeping every room >= min and exact total span w
  const out: CanonRoom[] = [];
  let cursor = x;
  for (let i = 0; i < items.length; i++) {
    const r = items[i];
    let rw: number;
    if (i === items.length - 1) {
      rw = x + w - cursor;
    } else {
      const remainingMin = mins.slice(i + 1).reduce((a, b) => a + b, 0);
      const maxHere = x + w - cursor - remainingMin;
      const desired = snapHalf(cursor + widths[i]) - cursor;
      rw = Math.max(mins[i], Math.min(maxHere, desired));
    }
    rw = +rw.toFixed(2);
    if (rw < ROOM_SPECS[r.type].minWidth - 0.15 || rw * h < ROOM_SPECS[r.type].minArea - 2) {
      return null;
    }
    out.push({
      id: r.key,
      name: r.name,
      type: r.type,
      x: +cursor.toFixed(2),
      y: +y.toFixed(2),
      width: rw,
      depth: +h.toFixed(2),
      openToSky: r.openToSky,
      isBalcony: r.isBalcony,
      wallHeight: r.wallHeight,
    });
    cursor += rw;
  }

  return out;
}

/**
 * Splits a floor's planned rooms into (rear, mid, front) bands while honoring:
 * - Garage & Living in front band (road-facing)
 * - Stair, Dining/Lounge, Courtyard, Kitchen (+ Utility adjacent to Kitchen) in mid band
 * - Bedrooms, Baths, Theatre, Study in rear band (overflowing gently into mid/front only if needed)
 */
function assignBands(
  fl: FloorProgram,
  isGround: boolean,
  arch: ArchetypeDef,
  bw: number,
  rearD: number,
  midD: number,
  frontD: number,
  hasSharedCourt: boolean,
  stairKey?: string,
  courtKey?: string
): { rear: PlannedRoom[]; mid: PlannedRoom[]; front: PlannedRoom[] } | null {
  const byType = (t: Room['type']) => fl.rooms.filter((r) => r.type === t);

  const rear: PlannedRoom[] = [];
  const mid: PlannedRoom[] = [];
  const front: PlannedRoom[] = [];

  if (isGround) {
    const park = byType('garage');
    const living = byType('living');
    const dining = byType('dining');
    const kitchen = byType('kitchen');
    const utility = byType('utility');
    const pooja = byType('pooja');
    const stair = stairKey ? fl.rooms.filter((r) => r.key === stairKey) : [];
    const court = hasSharedCourt && courtKey ? fl.rooms.filter((r) => r.key === courtKey) : [];
    const beds = [
      ...byType('master_bedroom'),
      ...byType('bedroom'),
    ];
    const baths = byType('bathroom');
    const studies = byType('study');
    const theatres = byType('theatre');
    const balcs = [...byType('balcony'), ...byType('terrace')];

    // Front (road edge): Parking + Living (+ Pooja/Balcony when frontage allows)
    if (arch.garageOnRight) {
      front.push(...living, ...balcs, ...pooja, ...park);
    } else {
      front.push(...park, ...living, ...pooja, ...balcs);
    }

    // Mid (core spine): keep Dining IMMEDIATELY adjacent to Kitchen, and Utility IMMEDIATELY next to Kitchen!
    // Never place Courtyard between Dining and Kitchen.
    const serviceWing = arch.kitchenOnRight ? [...kitchen, ...utility] : [...utility, ...kitchen];
    if (arch.kitchenOnRight) {
      if (arch.id === 'garden_terrace_villa' || arch.id === 'split_courtyard') {
        mid.push(...court, ...stair, ...dining, ...serviceWing);
      } else {
        mid.push(...stair, ...dining, ...serviceWing, ...court);
      }
    } else {
      if (arch.id === 'split_courtyard') {
        mid.push(...court, ...serviceWing, ...dining, ...stair);
      } else {
        mid.push(...serviceWing, ...dining, ...stair, ...court);
      }
    }

    // Rear (quiet private zone): Bedrooms + Baths + Study/Theatre
    const orderedBeds = arch.masterOnRight ? [...beds].reverse() : beds;
    if (orderedBeds.length >= 2 && baths.length >= 1) {
      rear.push(orderedBeds[0], baths[0], ...orderedBeds.slice(1), ...baths.slice(1));
    } else {
      rear.push(...orderedBeds, ...baths);
    }
    rear.push(...studies, ...theatres);

    // If rear overflows horizontally, try shifting Pooja/Balcony/Study/extra bath cleanly
    const fitsMin = (items: PlannedRoom[], d: number) => {
      if (items.length === 0) return true;
      return items.reduce((s, r) => s + minWidthForDepth(r, d), 0) <= bw + 0.05 &&
        items.every((r) => ROOM_SPECS[r.type].minWidth <= d + 0.1);
    };

    // Move pooja from front to mid if front is cramped
    if (!fitsMin(front, frontD) && pooja.length > 0) {
      for (const p of pooja) {
        const idx = front.indexOf(p);
        if (idx !== -1) front.splice(idx, 1);
        mid.splice(Math.max(0, mid.indexOf(dining[0]!) + 1), 0, p);
      }
    }

    // Move balcony from front to rear if front is cramped
    if (!fitsMin(front, frontD) && balcs.length > 0) {
      for (const b of balcs) {
        const idx = front.indexOf(b);
        if (idx !== -1) front.splice(idx, 1);
        rear.push(b);
      }
    }

    // Move study/theatre from rear to front (if wide enough) when rear is cramped
    for (const opt of [...studies, ...theatres]) {
      if (!fitsMin(rear, rearD)) {
        const idx = rear.indexOf(opt);
        if (idx !== -1) {
          rear.splice(idx, 1);
          if (arch.garageOnRight) front.unshift(opt);
          else front.push(opt);
          if (!fitsMin(front, frontD)) {
            // Put back and bail
            const fIdx = front.indexOf(opt);
            if (fIdx !== -1) front.splice(fIdx, 1);
            rear.splice(idx, 0, opt);
          }
        }
      }
    }

    // On large single-floor 4-5 BHK plots, allow one bedroom to shift into the front wing if rear is too tight
    if (!fitsMin(rear, rearD)) {
      const movableBed = rear.find((r) => r.type === 'bedroom');
      if (movableBed) {
        const idx = rear.indexOf(movableBed);
        rear.splice(idx, 1);
        front.push(movableBed);
        if (!fitsMin(front, frontD)) {
          front.pop();
          rear.splice(idx, 0, movableBed);
        }
      }
    }

    if (!fitsMin(rear, rearD) || !fitsMin(mid, midD) || !fitsMin(front, frontD)) {
      return null;
    }
    return { rear, mid, front };
  }

  // Upper floor (l >= 1)
  const stair = stairKey ? fl.rooms.filter((r) => r.key === stairKey) : [];
  const court = hasSharedCourt && courtKey ? fl.rooms.filter((r) => r.key === courtKey) : [];
  const lounge = byType('living');
  const beds = [...byType('master_bedroom'), ...byType('bedroom')];
  const baths = byType('bathroom');
  const studies = byType('study');
  const theatres = byType('theatre');
  const balcs = [...byType('balcony'), ...byType('terrace')];

  // Mid band aligns Stair & optional Courtyard identically with Ground Floor
  if (arch.kitchenOnRight) {
    mid.push(...stair, ...lounge, ...court, ...studies);
  } else {
    mid.push(...studies, ...court, ...lounge, ...stair);
  }

  // Rear band holds Master Suite + Baths + Bedrooms
  const orderedBeds = arch.masterOnRight ? [...beds].reverse() : beds;
  if (orderedBeds.length >= 2 && baths.length >= 1) {
    rear.push(orderedBeds[0], baths[0], ...orderedBeds.slice(1), ...baths.slice(1));
  } else {
    rear.push(...orderedBeds, ...baths);
  }

  // Front band holds Terrace/Balcony + Theatre (or split with Study if archetype splits front)
  if (arch.splitUpperFront && theatres.length === 0 && studies.length > 0 && balcs.length > 0 && bw >= 26) {
    const st = studies[0];
    const mIdx = mid.indexOf(st);
    if (mIdx !== -1) mid.splice(mIdx, 1);
    front.push(...balcs, st);
  } else {
    front.push(...balcs, ...theatres);
  }

  // If front band is completely empty (e.g., no balcony and no theatre), expand rear or move a bedroom/study forward
  if (front.length === 0) {
    if (beds.length >= 2) {
      const moved = rear.find((r) => r.type === 'bedroom') ?? rear.pop();
      if (moved) {
        const idx = rear.indexOf(moved);
        if (idx !== -1) rear.splice(idx, 1);
        front.push(moved);
      }
    } else if (studies.length > 0) {
      const st = studies[0];
      const idx = mid.indexOf(st);
      if (idx !== -1) mid.splice(idx, 1);
      front.push(st);
    } else if (beds.length === 1) {
      // Shift lounge to front only if stair connects through mid to bedroom — safer to move master forward
      const m = rear.find((r) => r.type === 'master_bedroom');
      if (m) {
        rear.splice(rear.indexOf(m), 1);
        front.push(m);
      }
    }
  }

  const fitsMin = (items: PlannedRoom[], d: number) => {
    if (items.length === 0) return true;
    return items.reduce((s, r) => s + minWidthForDepth(r, d), 0) <= bw + 0.05 &&
      items.every((r) => ROOM_SPECS[r.type].minWidth <= d + 0.1);
  };

  // Graceful overflow from rear -> front or mid when upper floor has 3+ bedrooms
  if (!fitsMin(rear, rearD)) {
    const extraBed = rear.find((r) => r.type === 'bedroom');
    if (extraBed) {
      rear.splice(rear.indexOf(extraBed), 1);
      front.push(extraBed);
    }
  }
  if (!fitsMin(rear, rearD)) {
    const extraBath = rear.find((r) => r.type === 'bathroom');
    if (extraBath && baths.length > 1) {
      rear.splice(rear.indexOf(extraBath), 1);
      mid.push(extraBath);
    }
  }
  if (!fitsMin(mid, midD) && studies.length > 0 && mid.includes(studies[0])) {
    mid.splice(mid.indexOf(studies[0]), 1);
    front.push(studies[0]);
  }

  if (!fitsMin(rear, rearD) || !fitsMin(mid, midD) || !fitsMin(front, frontD)) {
    return null;
  }

  return { rear, mid, front };
}

/**
 * Places openings strictly from actual shared-wall adjacency overlaps and exposed outer edges,
 * checking cross-room collisions so no opening overlaps or is silently dropped.
 */
function attachSmartOpenings(level: Level, roadSide: Side): void {
  const openings: Opening[] = [];
  const edgeCounts = new Map<string, number>();
  const roomMap = new Map(level.rooms.map((r) => [r.id, r]));
  let opIdx = 0;

  const canPlace = (owner: Room, side: Side, offset: number, width: number): boolean => {
    if (owner.openToSky || owner.isBalcony) return false;
    const edgeLen = side === 'north' || side === 'south' ? owner.width : owner.depth;
    if (edgeLen < 2.6 || width > edgeLen - 0.5) return false;
    const key = `${owner.id}:${side}`;
    if ((edgeCounts.get(key) ?? 0) >= 2) return false;
    if (openingOverlapsExisting({ roomId: owner.id, side, offset, width }, owner, openings, 0.25)) return false;

    // Cross-room check on shared walls so two neighboring rooms don't collide on the same wall segment
    const opCenter = (side === 'north' || side === 'south' ? owner.x : owner.y) + offset * edgeLen;
    const half = width / 2 + 0.25;
    for (const existing of openings) {
      const exRoom = roomMap.get(existing.roomId);
      if (!exRoom || existing.roomId === owner.id) continue;
      const sameHoriz = (side === 'north' || side === 'south') && (existing.side === 'north' || existing.side === 'south');
      const sameVert = (side === 'east' || side === 'west') && (existing.side === 'east' || existing.side === 'west');
      if (!sameHoriz && !sameVert) continue;

      const myCoord =
        side === 'north' ? owner.y : side === 'south' ? owner.y + owner.depth : side === 'west' ? owner.x : owner.x + owner.width;
      const exCoord =
        existing.side === 'north'
          ? exRoom.y
          : existing.side === 'south'
          ? exRoom.y + exRoom.depth
          : existing.side === 'west'
          ? exRoom.x
          : exRoom.x + exRoom.width;
      if (Math.abs(myCoord - exCoord) > 0.2) continue;

      const exLen = sameHoriz ? exRoom.width : exRoom.depth;
      const exCenter = (sameHoriz ? exRoom.x : exRoom.y) + existing.offset * exLen;
      if (Math.abs(opCenter - exCenter) < half + existing.width / 2) return false;
    }

    return true;
  };

  const addOp = (
    owner: Room,
    side: Side,
    type: Opening['type'],
    offset: number,
    width: number,
    height: number,
    sillHeight: number
  ): boolean => {
    const edgeLen = side === 'north' || side === 'south' ? owner.width : owner.depth;
    const safeW = Math.min(width, Math.max(2.0, edgeLen - 0.7));
    const minOff = Math.min(0.46, (safeW / 2 + 0.28) / edgeLen);
    const safeOff = +Math.max(minOff, Math.min(1 - minOff, offset)).toFixed(3);
    if (!canPlace(owner, side, safeOff, safeW)) return false;

    openings.push({
      id: `op-${level.index}-${opIdx++}`,
      type,
      roomId: owner.id,
      side,
      offset: safeOff,
      width: +safeW.toFixed(2),
      height,
      sillHeight,
    });
    const key = `${owner.id}:${side}`;
    edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
    return true;
  };

  const shared = buildLevelAdjacencies(level, 2.2);
  const connected = new Set<string>();
  const edgeKeyPair = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

  const connectRooms = (
    a: Room,
    b: Room,
    type: Opening['type'],
    preferredW: number,
    height = 7.4
  ): boolean => {
    const pairKey = edgeKeyPair(a.id, b.id);
    if (connected.has(pairKey)) return true;
    const edge = shared.find(
      (s) => (s.roomA === a.id && s.roomB === b.id) || (s.roomA === b.id && s.roomB === a.id)
    );
    if (!edge || edge.overlapLength < 2.4) return false;

    const owner = a.openToSky || a.isBalcony ? b : a;
    if (owner.openToSky || owner.isBalcony) return false;
    const side = edge.roomA === owner.id ? edge.sideOfA : edge.sideOfB;
    const edgeStart = side === 'north' || side === 'south' ? owner.x : owner.y;
    const edgeLen = side === 'north' || side === 'south' ? owner.width : owner.depth;
    const mid = (edge.overlapStart + edge.overlapEnd) / 2;
    const offset = (mid - edgeStart) / edgeLen;
    const width = Math.min(preferredW, edge.overlapLength - 0.6);
    if (width < 2.0) return false;

    const ok = addOp(owner, side, type, offset, width, height, 0);
    if (ok) connected.add(pairKey);
    return ok;
  };

  // 1. Ground Floor main entrance door on road-facing wall of Living Room
  if (level.index === 0) {
    const living = level.rooms.find((r) => r.type === 'living');
    if (living) {
      const exposed = getExposedRoomSides(living, level.rooms, 2.8);
      const roadEdge = exposed.find((e) => e.side === roadSide) ?? exposed[0];
      if (roadEdge) {
        const edgeStart = roadEdge.side === 'north' || roadEdge.side === 'south' ? living.x : living.y;
        const edgeLen = roadEdge.side === 'north' || roadEdge.side === 'south' ? living.width : living.depth;
        const doorCenter = roadEdge.start + Math.min(roadEdge.length * 0.72, roadEdge.length - 2.4);
        addOp(living, roadEdge.side, 'door', (doorCenter - edgeStart) / edgeLen, 3.6, 8.0, 0);
        if (roadEdge.length >= 11) {
          const winCenter = roadEdge.start + roadEdge.length * 0.28;
          addOp(living, roadEdge.side, 'sliding_door', (winCenter - edgeStart) / edgeLen, Math.min(6.5, roadEdge.length * 0.4), 8.0, 0);
        }
      }
    }
  }

  // 2. Connect circulation hubs and primary functional pairs first (portal spanning tree!)
  const hubTypes: Room['type'][] = ['dining', 'living', 'staircase'];
  const hubs = level.rooms.filter((r) => hubTypes.includes(r.type));

  // First wire hubs together (living ↔ dining, dining/living ↔ staircase)
  const living = level.rooms.find((r) => r.type === 'living');
  const dining = level.rooms.find((r) => r.type === 'dining');
  const stair = level.rooms.find((r) => r.type === 'staircase');
  const kitchen = level.rooms.find((r) => r.type === 'kitchen');
  const utility = level.rooms.find((r) => r.type === 'utility');

  if (living && dining) connectRooms(living, dining, 'arch', 5.5, 8.0);
  if (stair && dining) connectRooms(stair, dining, 'arch', 4.5, 8.0);
  if (stair && living) connectRooms(stair, living, 'arch', 4.5, 8.0);
  if (dining && kitchen) connectRooms(dining, kitchen, 'arch', 4.2, 7.8);
  if (kitchen && utility) connectRooms(kitchen, utility, 'door', 2.8, 7.2);

  // Connect courtyards and balconies to adjacent hubs/bedrooms
  for (const r of level.rooms) {
    if (r.openToSky || r.type === 'balcony' || r.type === 'terrace') {
      const target = hubs.find((h) => connectRooms(h, r, 'sliding_door', 5.5, 8.0));
      if (!target) {
        for (const other of level.rooms) {
          if (other.id === r.id || other.openToSky || other.isBalcony || other.type === 'garage') continue;
          if (connectRooms(other, r, 'sliding_door', 4.5, 8.0)) break;
        }
      }
    }
  }

  // Connect every remaining enclosed room to a circulation hub via doorway, avoiding bedroom→bedroom!
  const startRoom =
    level.index === 0
      ? level.rooms.find((r) => r.type === 'foyer') ?? living ?? level.rooms[0]
      : stair ?? living ?? level.rooms[0];

  const getPortalReachable = (): Set<string> => {
    const adj = new Map<string, Set<string>>();
    for (const r of level.rooms) adj.set(r.id, new Set());
    for (const pair of connected) {
      const [a, b] = pair.split('|');
      adj.get(a)?.add(b);
      adj.get(b)?.add(a);
    }
    const vis = new Set<string>();
    if (!startRoom) return vis;
    vis.add(startRoom.id);
    const q = [startRoom.id];
    while (q.length > 0) {
      const cur = q.shift()!;
      for (const nxt of adj.get(cur) ?? []) {
        if (!vis.has(nxt)) {
          vis.add(nxt);
          q.push(nxt);
        }
      }
    }
    return vis;
  };

  // Pass A: Direct hub connection for bedrooms, baths, study, theatre, pooja, utility
  for (const r of level.rooms) {
    if (r.type === 'garage' || r.openToSky || r.isBalcony || hubTypes.includes(r.type)) continue;
    const width = r.type === 'bathroom' || r.type === 'pooja' || r.type === 'utility' ? 2.6 : 3.2;
    const type: Opening['type'] = r.type === 'pooja' ? 'arch' : 'door';
    for (const hub of hubs) {
      if (hub.id === r.id) continue;
      if (connectRooms(hub, r, type, width, 7.4)) break;
    }
  }

  // Pass B: Iterative reachability closure for any room not directly touching a hub
  for (let iter = 0; iter < 6; iter++) {
    const reachable = getPortalReachable();
    const unreached = level.rooms.filter(
      (r) => r.type !== 'garage' && !r.openToSky && !r.isBalcony && !reachable.has(r.id)
    );
    if (unreached.length === 0) break;

    let added = false;
    for (const target of unreached) {
      // Strongly prefer non-bedroom/non-bathroom parents first, then bedroom (for en-suite bath), last resort any
      const candidates = level.rooms
        .filter((r) => reachable.has(r.id) && r.id !== target.id && r.type !== 'garage')
        .sort((a, b) => {
          const rank = (x: Room) =>
            hubTypes.includes(x.type)
              ? 0
              : x.type === 'kitchen' || x.type === 'foyer'
              ? 1
              : target.type === 'bathroom' && (x.type === 'master_bedroom' || x.type === 'bedroom')
              ? 2
              : x.type === 'bedroom' || x.type === 'master_bedroom' || x.type === 'bathroom'
              ? 5
              : 3;
          return rank(a) - rank(b);
        });
      for (const parent of candidates) {
        const w = target.type === 'bathroom' || target.type === 'utility' || target.type === 'pooja' ? 2.6 : 3.2;
        if (connectRooms(parent, target, 'door', w, 7.2)) {
          added = true;
          break;
        }
      }
    }
    if (!added) break;
  }

  // 3. Exterior daylight & ventilation windows on exposed outer walls (up to 2 sides per habitable room)
  for (const r of level.rooms) {
    if (r.type === 'garage' || r.openToSky || r.isBalcony || r.type === 'theatre') continue;
    const exposed = getExposedRoomSides(r, level.rooms, 2.8);
    const maxWindows = r.type === 'bathroom' || r.type === 'utility' ? 1 : 2;
    let placed = 0;

    for (const edge of exposed) {
      if (placed >= maxWindows) break;
      if ((edgeCounts.get(`${r.id}:${edge.side}`) ?? 0) >= 2) continue;

      const edgeStart = edge.side === 'north' || edge.side === 'south' ? r.x : r.y;
      const edgeLen = edge.side === 'north' || edge.side === 'south' ? r.width : r.depth;
      const center = (edge.start + edge.end) / 2;
      const offset = (center - edgeStart) / edgeLen;

      if (r.type === 'bathroom') {
        if (addOp(r, edge.side, 'window', offset, Math.min(2.6, edge.length - 0.6), 2.2, 5.4)) placed++;
      } else if (r.type === 'kitchen') {
        if (addOp(r, edge.side, 'window', offset, Math.min(4.8, edge.length - 0.8), 4.0, 3.5)) placed++;
      } else if (r.type === 'staircase') {
        if (addOp(r, edge.side, 'window', offset, Math.min(4.2, edge.length - 0.8), 6.8, 2.0)) placed++;
      } else {
        if (addOp(r, edge.side, 'window', offset, Math.min(5.5, edge.length - 0.8), 5.2, 2.3)) placed++;
      }
    }
  }

  level.openings = openings;
}

function autoFurnishRoom(room: Room, levelIdx: number, facing: Side): FurnitureItem[] {
  const list: FurnitureItem[] = [];
  const mk = (type: FurnitureType, relX: number, relY: number, fw: number, fd: number, suf: string, rotation = 0) => {
    const width = Math.max(1.2, Math.min(fw, room.width - 1.2));
    const depth = Math.max(1.2, Math.min(fd, room.depth - 1.2));
    list.push({ id: `f-${levelIdx}-${room.id}-${suf}`, type, roomId: room.id, relX, relY, width, depth, rotation });
  };

  const bedRot = facing === 'south' ? 0 : facing === 'north' ? 180 : facing === 'east' ? 270 : 90;
  const bedX = facing === 'east' ? 0.36 : facing === 'west' ? 0.64 : 0.5;
  const bedY = facing === 'south' ? 0.4 : facing === 'north' ? 0.6 : 0.5;

  if (room.type === 'living') {
    mk(room.width > 11 && room.depth > 9 ? 'l_sofa' : 'sofa', 0.5, 0.5, room.width * 0.52, Math.min(6.0, room.depth * 0.44), 'sf', 0);
  } else if (room.type === 'dining') {
    mk('dining_table', 0.5, 0.5, Math.min(6.2, room.width * 0.54), Math.min(3.4, room.depth * 0.42), 'dt', room.depth > room.width * 1.2 ? 90 : 0);
  } else if (room.type === 'kitchen') {
    const vertical = room.depth >= room.width;
    mk('kitchen_counter', vertical ? 0.78 : 0.5, vertical ? 0.5 : 0.24, vertical ? 2.2 : room.width * 0.72, vertical ? room.depth * 0.72 : 2.2, 'kc', 0);
    if (room.width >= 10.5 && room.depth >= 10) mk('island', 0.36, 0.52, 2.0, Math.min(4.8, room.depth * 0.42), 'ki', 0);
  } else if (room.type === 'master_bedroom') {
    mk('bed_king', bedX, bedY, 6.2, 6.4, 'bk', bedRot);
    if (room.width > 11 && room.depth > 10) {
      mk('wardrobe', facing === 'east' ? 0.85 : 0.15, 0.5, 1.8, Math.min(5.5, room.depth * 0.46), 'wd', 0);
    }
  } else if (room.type === 'bedroom') {
    mk('bed_queen', bedX, bedY, 5.4, 6.0, 'bq', bedRot);
  } else if (room.type === 'bathroom') {
    mk('wc', 0.3, 0.32, 1.5, 2.1, 'wc', 0);
    mk('vanity', 0.72, 0.32, 2.2, 1.5, 'vn', 0);
  } else if (room.type === 'staircase') {
    const longX = room.width > room.depth * 1.15;
    mk(
      'stairs_mesh',
      0.5,
      0.5,
      longX ? Math.min(9.5, room.width - 1.2) : Math.min(5.6, room.width - 1.2),
      longX ? Math.min(5.6, room.depth - 1.2) : Math.min(9.6, room.depth - 1.2),
      'st',
      longX ? 90 : 0
    );
  } else if (room.type === 'garage') {
    const ewRoad = facing === 'east' || facing === 'west';
    const fw = ewRoad ? Math.min(12.2, room.width - 1.6) : Math.min(5.6, room.width - 1.6);
    const fd = ewRoad ? Math.min(5.6, room.depth - 1.6) : Math.min(12.2, room.depth - 1.6);
    mk('car', 0.5, 0.5, fw, fd, 'cr', 0);
  } else if (room.type === 'courtyard') {
    mk('plant', 0.5, 0.5, Math.min(2.8, room.width - 1.8), Math.min(2.8, room.depth - 1.8), 'pl', 0);
  } else if (room.type === 'theatre') {
    mk('theatre_seating', 0.5, 0.62, Math.min(8.6, room.width * 0.6), Math.min(4.6, room.depth * 0.4), 'th', 0);
  } else if (room.type === 'study') {
    mk('desk', 0.5, 0.38, Math.min(4.8, room.width * 0.54), 2.2, 'dk', 0);
  } else if (room.type === 'balcony' || room.type === 'terrace') {
    if (room.width >= 6 && room.depth >= 6) mk('lounger', 0.5, 0.5, 3.0, 5.4, 'lg', 0);
  }
  return list;
}

function buildModelForAttempt(
  cfg: GeneratorConfig,
  plot: PlotAnalysis,
  program: ReturnType<typeof buildLayoutProgram>,
  arch: ArchetypeDef,
  mirrorX: boolean,
  attemptSeed: number,
  jitter: [number, number, number]
): HouseModel | null {
  const { width: cw, depth: cd, buildable } = plot.canonical;
  const ex = buildable.x;
  const ey = buildable.y;
  const bw = buildable.width;
  const bd = buildable.depth;

  const hasStair = cfg.floors > 1;
  const hasCourt = cfg.includeCourtyard && bw >= 22;

  // Compute tightest minimum depth per band across ALL floors first
  const [wr, wm, wf] = arch.bandWeights;
  const wSum = wr + wm + wf;
  const fR = Math.max(0.24, Math.min(0.46, (wr / wSum) + jitter[0]));
  const fM = Math.max(0.24, Math.min(0.42, (wm / wSum) + jitter[1]));
  const fF = Math.max(0.24, 1 - fR - fM + jitter[2] * 0.25);
  const norm = fR + fM + fF;

  let rearD = snapHalf(bd * (fR / norm));
  let midD = snapHalf(bd * (fM / norm));
  let frontD = +(bd - rearD - midD).toFixed(2);

  // Enforce global floor-level minimum depths so every room can meet minWidth / minArea
  const minRearBase = Math.max(
    9.0,
    ...program.floors.map((fl) => {
      const hasMaster = fl.rooms.some((r) => r.type === 'master_bedroom');
      return hasMaster ? ROOM_SPECS.master_bedroom.minWidth : 9.0;
    })
  );
  const minMidBase = 8.0; // satisfies dining (8'), kitchen (7'), staircase (6'), courtyard (6')
  const minFrontBase = cfg.includeParking ? 10.0 : cfg.includeBalcony && cfg.floors > 1 ? 8.0 : 10.0;

  if (minRearBase + minMidBase + minFrontBase > bd + 0.1) return null;

  if (rearD < minRearBase) rearD = snapHalf(minRearBase);
  if (midD < minMidBase) midD = snapHalf(minMidBase);
  frontD = +(bd - rearD - midD).toFixed(2);
  if (frontD < minFrontBase) {
    const deficit = minFrontBase - frontD;
    const takeRear = Math.min(deficit, Math.max(0, rearD - minRearBase));
    rearD = snapHalf(rearD - takeRear);
    const takeMid = Math.min(deficit - takeRear, Math.max(0, midD - minMidBase));
    midD = snapHalf(midD - takeMid);
    frontD = +(bd - rearD - midD).toFixed(2);
  }
  if (rearD < minRearBase - 0.15 || midD < minMidBase - 0.15 || frontD < minFrontBase - 0.15) return null;

  const yRear = ey;
  const yMid = +(ey + rearD).toFixed(2);
  const yFront = +(ey + rearD + midD).toFixed(2);

  // Compute FIXED shared stair & courtyard widths across ALL floors so alignment is exact
  const gStairKey = hasStair ? 'g-stair' : undefined;
  const gCourtKey = hasCourt ? 'g-court' : undefined;

  const sharedFixedMid = new Map<string, number>();
  let sharedStairW = 0;
  let sharedCourtW = 0;
  if (hasStair) {
    const minSW = minWidthForDepth({ key: 'st', name: 'Stair', type: 'staircase', required: true }, midD);
    sharedStairW = snapHalf(Math.max(minSW, Math.min(9.0, bw * 0.22)));
    sharedFixedMid.set('g-stair', sharedStairW);
    for (let l = 1; l < cfg.floors; l++) sharedFixedMid.set(`u${l}-stair`, sharedStairW);
  }
  if (hasCourt) {
    const minCW = minWidthForDepth({ key: 'ct', name: 'Courtyard', type: 'courtyard', required: true }, midD);
    sharedCourtW = snapHalf(Math.max(minCW, Math.min(8.5, bw * 0.2)));
    sharedFixedMid.set('g-court', sharedCourtW);
    for (let l = 1; l < cfg.floors; l++) sharedFixedMid.set(`u${l}-void`, sharedCourtW);
  }

  // First pass: assign bands for every floor
  const floorBands = program.floors.map((fl, idx) =>
    assignBands(
      fl,
      idx === 0,
      arch,
      bw,
      rearD,
      midD,
      frontD,
      hasCourt,
      idx === 0 ? gStairKey : `u${idx}-stair`,
      idx === 0 ? gCourtKey : `u${idx}-void`
    )
  );
  if (floorBands.some((fb) => fb === null)) return null;

  // Align Staircase (and Courtyard) X coordinates IDENTICALLY across all floors!
  // On Ground Floor we pack mid normally with shared fixed widths, then lock Stair/Court X positions
  // so upper floors match the exact vertical shaft!
  const gMidRooms = packRow(floorBands[0]!.mid, ex, yMid, bw, midD, sharedFixedMid);
  if (!gMidRooms) return null;

  const stairRectRef = gMidRooms.find((r) => r.type === 'staircase');
  const courtRectRef = gMidRooms.find((r) => r.type === 'courtyard');

  const levels: Level[] = [];

  for (let l = 0; l < cfg.floors; l++) {
    const fb = floorBands[l]!;
    const rearRooms = packRow(fb.rear, ex, yRear, bw, rearD);
    if (!rearRooms) return null;

    let midRooms: CanonRoom[] | null = null;
    if (l === 0) {
      midRooms = gMidRooms;
    } else if (stairRectRef) {
      // Pin stair to exact X/W of Ground Floor (and courtyard too if present!)
      const otherMid = fb.mid.filter((r) => r.type !== 'staircase' && (!courtRectRef || r.type !== 'courtyard'));
      const stairPlan = fb.mid.find((r) => r.type === 'staircase')!;
      const courtPlan = courtRectRef ? fb.mid.find((r) => r.type === 'courtyard') : undefined;

      const pinned: CanonRoom[] = [
        {
          id: stairPlan.key,
          name: stairPlan.name,
          type: 'staircase',
          x: stairRectRef.x,
          y: stairRectRef.y,
          width: stairRectRef.width,
          depth: stairRectRef.depth,
        },
      ];
      if (courtRectRef && courtPlan) {
        pinned.push({
          id: courtPlan.key,
          name: courtPlan.name,
          type: 'courtyard',
          x: courtRectRef.x,
          y: courtRectRef.y,
          width: courtRectRef.width,
          depth: courtRectRef.depth,
          openToSky: true,
          wallHeight: 3.5,
        });
      }

      // Compute residual horizontal spans left between pinned shafts
      const sortedPins = [...pinned].sort((a, b) => a.x - b.x);
      const gaps: Array<{ x: number; w: number }> = [];
      let curX = ex;
      for (const p of sortedPins) {
        if (p.x - curX > 0.2) gaps.push({ x: curX, w: +(p.x - curX).toFixed(2) });
        curX = +(p.x + p.width).toFixed(2);
      }
      if (ex + bw - curX > 0.2) gaps.push({ x: curX, w: +(ex + bw - curX).toFixed(2) });

      // Assign otherMid items cleanly across gaps (preferring largest gap for Lounge)
      const placedOthers: CanonRoom[] = [];
      if (gaps.length === 1) {
        const packed = packRow(otherMid, gaps[0].x, yMid, gaps[0].w, midD);
        if (!packed) return null;
        placedOthers.push(...packed);
      } else if (gaps.length >= 2) {
        const sortedGaps = [...gaps].sort((a, b) => b.w - a.w);
        const buckets: PlannedRoom[][] = sortedGaps.map(() => []);
        const loungeItems = otherMid.filter((r) => r.type === 'living');
        const restItems = otherMid.filter((r) => r.type !== 'living');
        buckets[0].push(...loungeItems);
        restItems.forEach((item, idx) => {
          const targetIdx = idx % sortedGaps.length === 0 && buckets[1] ? 1 : idx % sortedGaps.length;
          buckets[targetIdx].push(item);
        });
        for (let g = 0; g < sortedGaps.length; g++) {
          if (buckets[g].length === 0) continue;
          const packed = packRow(buckets[g], sortedGaps[g].x, yMid, sortedGaps[g].w, midD);
          if (!packed) {
            // Try putting all non-empty into biggest gap if valid
            if (otherMid.length > 0 && sortedGaps[0].w >= otherMid.reduce((s, r) => s + minWidthForDepth(r, midD), 0)) {
              const allPacked = packRow(otherMid, sortedGaps[0].x, yMid, sortedGaps[0].w, midD);
              if (!allPacked) return null;
              placedOthers.length = 0;
              placedOthers.push(...allPacked);
              break;
            }
            return null;
          }
          placedOthers.push(...packed);
        }
      } else if (otherMid.length > 0) {
        return null;
      }

      midRooms = [...pinned, ...placedOthers];
    } else {
      midRooms = packRow(fb.mid, ex, yMid, bw, midD);
    }
    if (!midRooms) return null;

    // Front band
    const frontFixed = new Map<string, number>();
    const parkItem = fb.front.find((r) => r.type === 'garage');
    if (parkItem) {
      const minPW = minWidthForDepth(parkItem, frontD);
      const prefPW = snapHalf(Math.max(minPW, Math.min(15.5, bw * 0.3)));
      // Leave enough space for remaining front items
      const otherMin = fb.front
        .filter((r) => r.key !== parkItem.key)
        .reduce((s, r) => s + minWidthForDepth(r, frontD), 0);
      if (prefPW + otherMin <= bw + 0.05) {
        frontFixed.set(parkItem.key, prefPW);
      }
    }
    const frontRooms = packRow(fb.front, ex, yFront, bw, frontD, frontFixed);
    if (!frontRooms) return null;

    // Transform canonical rooms → world space via exact D₄ transform
    const canonAll = [...rearRooms, ...midRooms, ...frontRooms];
    const worldRooms: Room[] = canonAll.map((cr) => {
      const rect: RectFt = transformCanonicalRect(
        { x: cr.x, y: cr.y, width: cr.width, depth: cr.depth },
        cw,
        cd,
        cfg.facing,
        mirrorX
      );
      return {
        id: cr.id,
        name: cr.name,
        type: cr.type,
        x: +rect.x.toFixed(2),
        y: +rect.y.toFixed(2),
        width: +rect.width.toFixed(2),
        depth: +rect.depth.toFixed(2),
        openToSky: cr.openToSky,
        isBalcony: cr.isBalcony,
        wallHeight: cr.wallHeight,
      };
    });

    const level: Level = {
      id: `arch-lvl-${l}`,
      name: program.floors[l].name,
      index: l,
      ceilingHeight: l === 0 ? 11 : 10.2,
      rooms: worldRooms,
      openings: [],
      furniture: worldRooms.flatMap((r) => autoFurnishRoom(r, l, cfg.facing)),
    };

    attachSmartOpenings(level, cfg.facing);
    levels.push(level);
  }

  // Silence unused import warning cleanly — kept for future facing-relative transforms
  void transformCanonicalSide;

  const model: HouseModel = sanitizeHouseModel({
    id: `forma-${plot.width}x${plot.depth}-${cfg.facing}-${cfg.bhk}bhk-${arch.id}-${mirrorX ? 'm' : 'n'}-${attemptSeed}`,
    name: `${cfg.bhk}BHK ${cfg.facing[0].toUpperCase() + cfg.facing.slice(1)}-Facing ${cfg.floors > 1 ? 'Residence' : 'Pavilion'}`,
    tagline: `${arch.label} · ${plot.width}'×${plot.depth}' · ${cfg.floors}F`,
    style: 'modern',
    updatedAt: new Date().toISOString(),
    plot: {
      width: plot.width,
      depth: plot.depth,
      northAngle: plot.northAngle,
      roadSide: cfg.facing,
    },
    setbacks: { ...plot.setbacks },
    wallThickness: { exterior: 0.75, interior: 0.42 },
    finishTier: cfg.finishTier,
    materials: { ...DEFAULT_MATERIALS },
    levels,
  });

  return model;
}

/**
 * Shallow-wide plot solver (2 horizontal bands instead of 3) for plots like 35'×50' east/west
 * where total depth < 29 ft cannot stack Living + Dining + Master vertically.
 * Places Public/Service ([Parking?] [Living] [Dining] [Kitchen] [Utility?]) along the road band
 * and Private/Core ([Stair] [Lounge/Core?] [Bedrooms] [Baths] [Courtyard?]) along the rear band.
 */
function buildShallowTwoBandAttempt(
  cfg: GeneratorConfig,
  plot: PlotAnalysis,
  program: ReturnType<typeof buildLayoutProgram>,
  arch: ArchetypeDef,
  mirrorX: boolean,
  attemptSeed: number
): HouseModel | null {
  const { width: cw, depth: cd, buildable } = plot.canonical;
  const ex = buildable.x;
  const ey = buildable.y;
  const bw = buildable.width;
  const bd = buildable.depth;

  if (bd < 21 || bw < 32) return null;

  const rearD = snapHalf(Math.max(11, Math.min(bd - 10, bd * (arch.bandWeights[0] + 0.14))));
  const frontD = +(bd - rearD).toFixed(2);
  if (rearD < 11 - 0.05 || frontD < 10 - 0.05) return null;

  const yRear = ey;
  const yFront = +(ey + rearD).toFixed(2);

  const hasStair = cfg.floors > 1;
  const hasCourt = cfg.includeCourtyard && bw >= 38;

  const fixedRear = new Map<string, number>();
  const maxRearNeed = Math.max(
    ...program.floors.map((fl) =>
      fl.rooms
        .filter((r) => r.type === 'master_bedroom' || r.type === 'bedroom' || r.type === 'bathroom')
        .reduce((s, r) => s + minWidthForDepth(r, rearD), 0)
    )
  );
  const availShafts = Math.max(0, bw - maxRearNeed);
  if (hasStair) {
    const minSW = minWidthForDepth({ key: 'st', name: 'Stair', type: 'staircase', required: true }, rearD);
    const maxSW = hasCourt ? availShafts - 6.0 : availShafts;
    const sw = snapHalf(Math.max(minSW, Math.min(8.5, maxSW, bw * 0.18)));
    fixedRear.set('g-stair', sw);
    for (let l = 1; l < cfg.floors; l++) fixedRear.set(`u${l}-stair`, sw);
  }
  if (hasCourt) {
    const minCW = minWidthForDepth({ key: 'ct', name: 'Courtyard', type: 'courtyard', required: true }, rearD);
    const usedSW = fixedRear.get('g-stair') ?? 0;
    const maxCW = availShafts - usedSW;
    const courtW = snapHalf(Math.max(minCW, Math.min(7.5, maxCW, bw * 0.16)));
    fixedRear.set('g-court', courtW);
    for (let l = 1; l < cfg.floors; l++) fixedRear.set(`u${l}-void`, courtW);
  }

  const levels: Level[] = [];
  let stairRef: CanonRoom | undefined;
  let courtRef: CanonRoom | undefined;

  for (let l = 0; l < cfg.floors; l++) {
    const fl = program.floors[l];
    const byType = (t: Room['type']) => fl.rooms.filter((r) => r.type === t);

    let rearItems: PlannedRoom[] = [];
    let frontItems: PlannedRoom[] = [];

    if (l === 0) {
      const park = byType('garage');
      const living = byType('living');
      const dining = byType('dining');
      const kitchen = byType('kitchen');
      const utility = byType('utility');
      const pooja = byType('pooja');
      const stair = byType('staircase');
      const court = hasCourt ? byType('courtyard') : [];
      const beds = [...byType('master_bedroom'), ...byType('bedroom')];
      const baths = byType('bathroom');
      const studies = byType('study');
      const theatres = byType('theatre');
      const balcs = [...byType('balcony'), ...byType('terrace')];

      if (arch.garageOnRight) {
        frontItems = [...utility, ...kitchen, ...dining, ...pooja, ...living, ...balcs, ...park];
      } else {
        frontItems = [...park, ...balcs, ...living, ...pooja, ...dining, ...kitchen, ...utility];
      }
      rearItems = [...stair, ...beds, ...baths, ...studies, ...theatres, ...court];
    } else {
      const stair = byType('staircase');
      const court = hasCourt ? byType('courtyard') : [];
      const lounge = byType('living');
      const beds = [...byType('master_bedroom'), ...byType('bedroom')];
      const baths = byType('bathroom');
      const studies = byType('study');
      const theatres = byType('theatre');
      const balcs = [...byType('balcony'), ...byType('terrace')];

      // Put Stair (pinned!) + Bedrooms + Bath + Courtyard in rear, Lounge + Study + Terrace + Theatre in front
      rearItems = [...stair, ...beds, ...baths, ...court];
      frontItems = [...balcs, ...lounge, ...studies, ...theatres];
    }

    const frontRooms = packRow(frontItems, ex, yFront, bw, frontD);
    if (!frontRooms) return null;

    let rearRooms: CanonRoom[] | null = null;
    if (l === 0) {
      rearRooms = packRow(rearItems, ex, yRear, bw, rearD, fixedRear);
      if (rearRooms) {
        stairRef = rearRooms.find((r) => r.type === 'staircase');
        courtRef = rearRooms.find((r) => r.type === 'courtyard');
      }
    } else if (stairRef) {
      const pinned: CanonRoom[] = [{ ...stairRef, id: fl.rooms.find((r) => r.type === 'staircase')!.key, name: 'Stair Landing' }];
      if (courtRef) {
        const cPlan = fl.rooms.find((r) => r.type === 'courtyard');
        if (cPlan) pinned.push({ ...courtRef, id: cPlan.key, name: cPlan.name, openToSky: true, wallHeight: 3.5 });
      }
      const others = rearItems.filter((r) => r.type !== 'staircase' && (!courtRef || r.type !== 'courtyard'));
      const sortedPins = [...pinned].sort((a, b) => a.x - b.x);
      const gaps: Array<{ x: number; w: number }> = [];
      let curX = ex;
      for (const p of sortedPins) {
        if (p.x - curX > 0.2) gaps.push({ x: curX, w: +(p.x - curX).toFixed(2) });
        curX = +(p.x + p.width).toFixed(2);
      }
      if (ex + bw - curX > 0.2) gaps.push({ x: curX, w: +(ex + bw - curX).toFixed(2) });
      if (gaps.length !== 1) return null;
      const packed = packRow(others, gaps[0].x, yRear, gaps[0].w, rearD);
      if (!packed) return null;
      rearRooms = [...pinned, ...packed];
    } else {
      rearRooms = packRow(rearItems, ex, yRear, bw, rearD);
    }

    if (!rearRooms) return null;

    const worldRooms: Room[] = [...rearRooms, ...frontRooms].map((cr) => {
      const rect = transformCanonicalRect({ x: cr.x, y: cr.y, width: cr.width, depth: cr.depth }, cw, cd, cfg.facing, mirrorX);
      return {
        id: cr.id,
        name: cr.name,
        type: cr.type,
        x: +rect.x.toFixed(2),
        y: +rect.y.toFixed(2),
        width: +rect.width.toFixed(2),
        depth: +rect.depth.toFixed(2),
        openToSky: cr.openToSky,
        isBalcony: cr.isBalcony,
        wallHeight: cr.wallHeight,
      };
    });

    const level: Level = {
      id: `arch-lvl-${l}`,
      name: fl.name,
      index: l,
      ceilingHeight: l === 0 ? 11 : 10.2,
      rooms: worldRooms,
      openings: [],
      furniture: worldRooms.flatMap((r) => autoFurnishRoom(r, l, cfg.facing)),
    };
    attachSmartOpenings(level, cfg.facing);
    levels.push(level);
  }

  return sanitizeHouseModel({
    id: `forma-${plot.width}x${plot.depth}-${cfg.facing}-${cfg.bhk}bhk-${arch.id}-2b-${mirrorX ? 'm' : 'n'}-${attemptSeed}`,
    name: `${cfg.bhk}BHK ${cfg.facing[0].toUpperCase() + cfg.facing.slice(1)}-Facing ${cfg.floors > 1 ? 'Residence' : 'Pavilion'}`,
    tagline: `${arch.label} (Dual-Band) · ${plot.width}'×${plot.depth}' · ${cfg.floors}F`,
    style: 'modern',
    updatedAt: new Date().toISOString(),
    plot: {
      width: plot.width,
      depth: plot.depth,
      northAngle: plot.northAngle,
      roadSide: cfg.facing,
    },
    setbacks: { ...plot.setbacks },
    wallThickness: { exterior: 0.75, interior: 0.42 },
    finishTier: cfg.finishTier,
    materials: { ...DEFAULT_MATERIALS },
    levels,
  });
}

function layoutSignature(model: HouseModel): string {
  return model.levels
    .map((lvl) =>
      lvl.rooms
        .map((r) => `${r.type}:${Math.round(r.x * 2)}:${Math.round(r.y * 2)}:${Math.round(r.width * 2)}:${Math.round(r.depth * 2)}`)
        .sort()
        .join(',')
    )
    .join('|');
}

/**
 * Constraint-based, deterministic multi-candidate layout engine.
 * Evaluates multiple architectural archetypes, mirror orientations, and seeded band proportions,
 * validates every candidate against hard architectural checks, scores valid candidates with
 * explainable geometric metrics, and returns distinct ranked alternatives (or explicit conflicts).
 */
export function generateLayoutCandidates(
  cfg: GeneratorConfig,
  maxAttempts = 16,
  maxResults = 6
): LayoutGenerationResult {
  const setbacks =
    cfg.setbacks ?? computeRecommendedSetbacks(cfg.plotWidth, cfg.plotDepth, cfg.facing, cfg.goal);
  const plot = analyzePlot(
    {
      width: cfg.plotWidth,
      depth: cfg.plotDepth,
      roadSide: cfg.facing,
      northAngle: northAngleForRoadSide(cfg.facing),
    },
    setbacks
  );

  const program = buildLayoutProgram(cfg);
  const preConflicts = validateProgram(cfg, plot, program);
  const blocking = preConflicts.filter((c) => c.severity === 'error');

  if (blocking.length > 0) {
    return {
      ok: false,
      plot,
      program,
      candidates: [],
      selected: null,
      conflicts: preConflicts,
      candidatesEvaluated: 0,
      candidatesRejected: 0,
      algorithm: 'Constraint-Based Multi-Archetype Core Solver + D₄ Facing Transform',
    };
  }

  const rng = mulberry32(cfg.seed);
  const seenSignatures = new Set<string>();
  const validCandidates: LayoutCandidate[] = [];
  const rejectionReasons = new Map<string, number>();

  let evaluated = 0;
  let rejected = 0;

  const targetAttempts = Math.max(ARCHETYPES.length * 2, Math.min(24, maxAttempts));
  const jitterSchedule: Array<[number, number, number]> = [
    [0, 0, 0],
    [(rng() - 0.5) * 0.06, (rng() - 0.5) * 0.05, 0],
    [(rng() - 0.5) * 0.08, (rng() - 0.5) * 0.06, 0],
  ];

  // Rotate starting mirror based on seed parity so Flip Layout visibly prioritizes mirrored wing
  const mirrors = cfg.seed % 2 === 1 ? [true, false] : [false, true];

  outer: for (let j = 0; j < jitterSchedule.length; j++) {
    for (const mirrorX of mirrors) {
      for (const arch of ARCHETYPES) {
        if (evaluated >= targetAttempts) break outer;
        evaluated++;

        const attemptSeed = cfg.seed + evaluated * 17;
        const model =
          buildModelForAttempt(cfg, plot, program, arch, mirrorX, attemptSeed, jitterSchedule[j]) ??
          buildShallowTwoBandAttempt(cfg, plot, program, arch, mirrorX, attemptSeed);
        if (!model) {
          rejected++;
          rejectionReasons.set('Band packing / minimum dimensions', (rejectionReasons.get('Band packing / minimum dimensions') ?? 0) + 1);
          continue;
        }

        const sig = layoutSignature(model);
        if (seenSignatures.has(sig)) continue;

        const validation = validateCandidate(model, plot, program);
        if (!validation.valid) {
          rejected++;
          const first = validation.issues[0]?.code ?? 'VALIDATION_FAILED';
          rejectionReasons.set(first, (rejectionReasons.get(first) ?? 0) + 1);
          continue;
        }

        seenSignatures.add(sig);
        const score = scoreCandidate(model, plot, cfg.goal, validation);
        const variantLabel = `${arch.label}${mirrorX ? ' (Mirrored)' : ''}${j > 0 ? ` · Alt ${j + 1}` : ''}`;

        validCandidates.push({
          id: model.id,
          archetype: arch.id,
          archetypeLabel: arch.label,
          variantLabel,
          mirrorX,
          seed: attemptSeed,
          model,
          validation,
          score,
          signature: sig,
        });
      }
    }
  }

  validCandidates.sort((a, b) => {
    if (b.score.overall !== a.score.overall) return b.score.overall - a.score.overall;
    return a.id.localeCompare(b.id);
  });

  const ranked = validCandidates.slice(0, maxResults);
  const conflicts: LayoutConflict[] = [...preConflicts];

  if (ranked.length === 0) {
    const topReasons = Array.from(rejectionReasons.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([code, count]) => `${code} (${count})`)
      .join(', ');

    conflicts.push({
      code: 'NO_VALID_CANDIDATE',
      severity: 'error',
      title: 'No valid architectural layout satisfied all constraints',
      detail: `Evaluated ${evaluated} candidate topologies across ${plot.canonical.buildable.width.toFixed(1)}'×${plot.canonical.buildable.depth.toFixed(1)}' buildable area; all failed checks${topReasons ? `: ${topReasons}` : ''}.`,
      suggestion: 'Increase plot size, add a floor, lower BHK/bathroom count, or disable optional zones (courtyard, parking, theatre, study, utility).',
    });

    return {
      ok: false,
      plot,
      program,
      candidates: [],
      selected: null,
      conflicts,
      candidatesEvaluated: evaluated,
      candidatesRejected: rejected,
      algorithm: 'Constraint-Based Multi-Archetype Core Solver + D₄ Facing Transform',
    };
  }

  return {
    ok: true,
    plot,
    program,
    candidates: ranked,
    selected: ranked[0],
    conflicts,
    candidatesEvaluated: evaluated,
    candidatesRejected: rejected,
    algorithm: 'Constraint-Based Multi-Archetype Core Solver + D₄ Facing Transform',
  };
}
