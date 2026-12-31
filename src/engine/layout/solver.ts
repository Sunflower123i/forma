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
import { ROOM_SPECS, buildLayoutProgram, isCommercialConfig, validateProgram } from './program';
import { scoreCandidate } from './scoring';
import { buildTypologyPlan, type PlanningStrategyId } from './typology';
import { buildLevelAdjacencies, getExposedRoomSides, validateCandidate } from './validator';
import type {
  FloorProgram,
  GeneratorConfig,
  LayoutArchetypeId,
  LayoutCandidate,
  LayoutConflict,
  LayoutGenerationResult,
  LayoutProgram,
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

function maxRoomDims(type: Room['type'], scale = 1): { maxW: number; maxD: number; maxArea: number } {
  const spec = ROOM_SPECS[type];
  const prefArea = spec.preferredWidth * spec.preferredDepth * scale * scale;
  if (type === 'bathroom' || type === 'utility' || type === 'pooja' || type === 'walk_in') {
    return {
      maxW: snapHalf(Math.max(spec.minWidth, spec.preferredWidth * scale * 1.45)),
      maxD: snapHalf(Math.max(spec.minWidth, spec.preferredDepth * scale * 1.35)),
      maxArea: prefArea * 1.75,
    };
  }
  if (type === 'bedroom') {
    return {
      maxW: snapHalf(Math.max(spec.preferredWidth * scale * 1.6, 17.5)),
      maxD: snapHalf(Math.max(spec.preferredDepth * scale * 1.35, 16.0)),
      maxArea: prefArea * 2.25,
    };
  }
  if (type === 'master_bedroom') {
    const cappedScale = Math.min(1.12, scale);
    return {
      maxW: snapHalf(Math.max(spec.preferredWidth * cappedScale * 1.55, 20.5)),
      maxD: snapHalf(Math.max(spec.preferredDepth * cappedScale * 1.25, 16.5)),
      maxArea: prefArea * 2.1,
    };
  }
  if (type === 'study') {
    return {
      maxW: snapHalf(Math.max(spec.preferredWidth * scale * 1.5, 13.5)),
      maxD: snapHalf(Math.max(spec.preferredDepth * scale * 1.5, 13.5)),
      maxArea: prefArea * 2.0,
    };
  }
  if (type === 'kitchen') {
    return {
      maxW: snapHalf(Math.max(spec.preferredWidth * scale * 1.6, 16.0)),
      maxD: snapHalf(Math.max(spec.preferredDepth * scale * 1.35, 13.5)),
      maxArea: prefArea * 2.0,
    };
  }
  return { maxW: Infinity, maxD: Infinity, maxArea: Infinity };
}

/**
 * Room-proportion-aware horizontal band packer: satisfies minWidth/minArea, caps service &
 * secondary room widths/depths from ROOM_SPECS so rooms never inherit excessive band depth,
 * and anchors capped-depth rooms to the adjacent circulation edge.
 */
function packRow(
  items: PlannedRoom[],
  x: number,
  y: number,
  w: number,
  h: number,
  fixedWidths?: Map<string, number>,
  preferredRoomSizes?: GeneratorConfig['preferredRoomSizes'],
  roomScaleFactors?: GeneratorConfig['roomScaleFactors'],
  anchorY: 'top' | 'bottom' = 'top',
  options?: { allowWidthVoid?: boolean; capHabitableDepth?: boolean }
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

  const isServiceCompact = (t: Room['type']) =>
    t === 'bathroom' || t === 'utility' || t === 'pooja' || t === 'walk_in';

  const allowWidthVoid = options?.allowWidthVoid ?? false;
  const capHabitableDepth = options?.capHabitableDepth ?? true;
  const canCapHabitableW = allowWidthVoid && (!fixedWidths || fixedWidths.size === 0);

  const maxWs = items.map((r, i) => {
    const fixed = fixedWidths?.get(r.key);
    if (fixed !== undefined) return mins[i];
    const scale = roomScaleFactors?.[r.type] ?? 1;
    const { maxW } = maxRoomDims(r.type, scale);
    // Keep solo bathroom/service bounded when trailing void is safe
    if (r.type === 'bathroom' && r.name === 'Service WC' && items.length === 1) return Math.max(mins[i], 8.5);
    if (!isServiceCompact(r.type) && !canCapHabitableW) return Infinity;
    if (!allowWidthVoid && i === items.length - 1 && !isServiceCompact(r.type)) return Infinity;
    return Number.isFinite(maxW) ? Math.max(mins[i], maxW) : Infinity;
  });

  const prefs = items.map((r, i) => {
    const fixed = fixedWidths?.get(r.key);
    if (fixed !== undefined) return mins[i];
    const customW = preferredRoomSizes?.[r.type]?.width;
    const scale = roomScaleFactors?.[r.type] ?? 1;
    const basePref = customW && Number.isFinite(customW) ? customW : ROOM_SPECS[r.type].preferredWidth * scale;
    return Math.min(maxWs[i], Math.max(mins[i], basePref));
  });

  const hasNonService = items.some((r) => !isServiceCompact(r.type) && !fixedWidths?.has(r.key));

  // Distribute extra width with maxW caps, spilling excess to uncapped habitable rooms
  const widths = [...mins];
  let remainingExtra = Math.max(0, w - sumMin);
  const capped = items.map((_, i) => fixedWidths?.has(items[i].key) || widths[i] >= maxWs[i] - 0.01);
  for (let pass = 0; pass < 3 && remainingExtra > 0.05; pass++) {
    const weights = items.map((r, i) => {
      if (capped[i]) return 0;
      if (hasNonService && isServiceCompact(r.type)) return 0.05;
      return Math.max(0.5, prefs[i] - mins[i] + 1);
    });
    const totalW = weights.reduce((a, b) => a + b, 0);
    if (totalW <= 0) break;
    let nextExtra = 0;
    for (let i = 0; i < items.length; i++) {
      if (capped[i]) continue;
      const add = remainingExtra * (weights[i] / totalW);
      if (widths[i] + add > maxWs[i]) {
        nextExtra += widths[i] + add - maxWs[i];
        widths[i] = maxWs[i];
        capped[i] = true;
      } else {
        widths[i] += add;
      }
    }
    remainingExtra = nextExtra;
  }

  const out: CanonRoom[] = [];
  let cursor = x;
  for (let i = 0; i < items.length; i++) {
    const r = items[i];
    const spec = ROOM_SPECS[r.type];
    const scale = roomScaleFactors?.[r.type] ?? 1;
    const { maxD, maxArea } = maxRoomDims(r.type, scale);
    let rw: number;
    if (i === items.length - 1) {
      const remSpan = x + w - cursor;
      const shouldCapLast =
        allowWidthVoid ||
        (items.length === 1 && isServiceCompact(r.type) && r.name !== 'Service WC') ||
        (items.length === 1 && (r.type === 'bedroom' || r.type === 'master_bedroom') && remSpan > 22);
      rw = shouldCapLast && Number.isFinite(maxWs[i])
        ? Math.min(remSpan, Math.max(mins[i], snapHalf(maxWs[i])))
        : remSpan;
    } else {
      const remainingMin = mins.slice(i + 1).reduce((a, b) => a + b, 0);
      const maxHere = Math.min(maxWs[i], x + w - cursor - remainingMin);
      const desired = snapHalf(cursor + widths[i]) - cursor;
      rw = Math.max(mins[i], Math.min(maxHere, desired));
    }
    rw = +rw.toFixed(2);

    // Cap depth for service and secondary rooms so they never inherit excessive band depth
    let rd = +h.toFixed(2);
    const shouldCapDepth = isServiceCompact(r.type) || (capHabitableDepth && Number.isFinite(maxD));
    if (shouldCapDepth) {
      const aspectCapD = isServiceCompact(r.type) ? rw * Math.min(spec.maxAspect * 0.9, 2.0) : Infinity;
      const areaCapD = Number.isFinite(maxArea) ? maxArea / Math.max(1, rw) : Infinity;
      const capD = Math.min(maxD, aspectCapD, areaCapD);
      if (rd > capD + 0.1) {
        const areaFloorD = spec.minArea / Math.max(1, rw) + 0.4;
        rd = +Math.min(h, Math.max(spec.minWidth, areaFloorD, snapHalf(capD))).toFixed(2);
      }
    }
    if (rw < spec.minWidth - 0.15 || rd < spec.minWidth - 0.15 || rw * rd < spec.minArea - 2) {
      return null;
    }
    const ry = anchorY === 'bottom' ? +(y + h - rd).toFixed(2) : +y.toFixed(2);
    out.push({
      id: r.key,
      name: r.name,
      type: r.type,
      x: +cursor.toFixed(2),
      y: ry,
      width: rw,
      depth: rd,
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
  courtKey?: string,
  strategy: PlanningStrategyId = 'central_spine'
): { rear: PlannedRoom[]; mid: PlannedRoom[]; front: PlannedRoom[] } | null {
  const byType = (t: Room['type']) => fl.rooms.filter((r) => r.type === t);

  const rear: PlannedRoom[] = [];
  const mid: PlannedRoom[] = [];
  const front: PlannedRoom[] = [];

  const isPrimaryResidential = isGround || fl.rooms.some((r) => r.type === 'kitchen');
  if (isPrimaryResidential) {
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

    // Mid (core spine): vary staircase placement by planning strategy (side-wall spine vs central spine)
    const serviceWing = arch.kitchenOnRight ? [...kitchen, ...utility] : [...utility, ...kitchen];
    if (strategy === 'side_stair_open' || strategy === 'linear_narrow') {
      if (arch.kitchenOnRight) {
        mid.push(...stair, ...dining, ...serviceWing, ...court);
      } else {
        mid.push(...serviceWing, ...dining, ...court, ...stair);
      }
    } else if (arch.kitchenOnRight) {
      if (arch.id === 'garden_terrace_villa' || arch.id === 'split_courtyard') {
        mid.push(...court, ...dining, ...stair, ...serviceWing);
      } else {
        mid.push(...dining, ...stair, ...serviceWing, ...court);
      }
    } else {
      if (arch.id === 'split_courtyard') {
        mid.push(...court, ...serviceWing, ...stair, ...dining);
      } else {
        mid.push(...serviceWing, ...stair, ...dining, ...court);
      }
    }

    // Rear (quiet private zone): place a bath on the kitchen wing so bedrooms stay directly over Dining/Stair
    const orderedBeds = arch.masterOnRight ? [...beds].reverse() : beds;
    if (orderedBeds.length >= 2 && baths.length >= 1 && kitchen.length > 0) {
      if (arch.kitchenOnRight) {
        rear.push(orderedBeds[0], ...orderedBeds.slice(1), baths[0], ...baths.slice(1));
      } else {
        rear.push(baths[0], orderedBeds[0], ...orderedBeds.slice(1), ...baths.slice(1));
      }
    } else if (orderedBeds.length >= 2 && baths.length >= 1) {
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

    // Move extra bathroom from rear to mid if rear is cramped (common on 3BHK+3Bath single residential floor)
    if (!fitsMin(rear, rearD) && baths.length > 1) {
      const extraBath = baths[baths.length - 1];
      const idx = rear.indexOf(extraBath);
      if (idx !== -1) {
        rear.splice(idx, 1);
        mid.push(extraBath);
        if (!fitsMin(mid, midD)) {
          mid.pop();
          rear.splice(idx, 0, extraBath);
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
        if (baths.length >= 2) {
          const extraBath = rear.find((r) => r.type === 'bathroom');
          if (extraBath) {
            rear.splice(rear.indexOf(extraBath), 1);
            front.push(extraBath);
          }
        }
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
function attachSmartOpenings(
  level: Level,
  roadSide: Side,
  cfg?: GeneratorConfig,
  program?: ReturnType<typeof buildLayoutProgram>
): void {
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
    // Multi-unit rental: never connect rooms belonging to different units
    if (program?.isRentalMultiUnit) {
      const uA = a.name.match(/^Unit (\d+)/)?.[1];
      const uB = b.name.match(/^Unit (\d+)/)?.[1];
      if (uA && uB && uA !== uB) return false;
    }
    const edge = shared.find(
      (s) => (s.roomA === a.id && s.roomB === b.id) || (s.roomA === b.id && s.roomB === a.id)
    );
    if (!edge || edge.overlapLength < 2.4) return false;

    const sideA = edge.roomA === a.id ? edge.sideOfA : edge.sideOfB;
    const aLen = sideA === 'north' || sideA === 'south' ? a.width : a.depth;
    const owner = a.openToSky || a.isBalcony || (a.type === 'staircase' && b.type !== 'staircase' && aLen < 7.0) ? b : a;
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

  const isCommercialGround = level.index === 0 && level.rooms.some((r) => r.type === 'shop');

  // 1. Ground Floor road-facing entrances (commercial shutters + independent lobby door, or residential living entrance)
  if (level.index === 0) {
    if (isCommercialGround) {
      const requireShutters = cfg?.hasShutters !== false;
      for (const shop of level.rooms.filter((r) => r.type === 'shop')) {
        const exposed = getExposedRoomSides(shop, level.rooms, 2.8);
        const roadEdge = exposed.find((e) => e.side === roadSide);
        if (roadEdge) {
          const edgeStart = roadEdge.side === 'north' || roadEdge.side === 'south' ? shop.x : shop.y;
          const edgeLen = roadEdge.side === 'north' || roadEdge.side === 'south' ? shop.width : shop.depth;
          const center = (roadEdge.start + roadEdge.end) / 2;
          const opType: Opening['type'] = requireShutters ? 'shutter' : 'sliding_door';
          const targetW = requireShutters
            ? Math.min(12.0, Math.max(6.0, roadEdge.length - 1.2))
            : Math.min(6.5, Math.max(4.0, roadEdge.length - 1.2));
          addOp(shop, roadEdge.side, opType, (center - edgeStart) / edgeLen, targetW, 8.5, 0);
        }
      }
      const foyer = level.rooms.find((r) => r.type === 'foyer');
      if (foyer) {
        const exposed = getExposedRoomSides(foyer, level.rooms, 2.8);
        const roadEdge = exposed.find((e) => e.side === roadSide) ?? exposed[0];
        if (roadEdge) {
          const edgeStart = roadEdge.side === 'north' || roadEdge.side === 'south' ? foyer.x : foyer.y;
          const edgeLen = roadEdge.side === 'north' || roadEdge.side === 'south' ? foyer.width : foyer.depth;
          const center = (roadEdge.start + roadEdge.end) / 2;
          addOp(foyer, roadEdge.side, 'door', (center - edgeStart) / edgeLen, Math.min(3.8, roadEdge.length - 0.8), 8.0, 0);
        }
        // Corner plot: add secondary flank-road entrance on foyer if exposed on a flank street
        if (cfg?.plotCondition === 'corner') {
          const flanks: Side[] = roadSide === 'north' || roadSide === 'south' ? ['east', 'west'] : ['north', 'south'];
          const flankEdge = exposed.find((e) => flanks.includes(e.side) && e.length >= 3.4);
          if (flankEdge) {
            const edgeStart = flankEdge.side === 'north' || flankEdge.side === 'south' ? foyer.x : foyer.y;
            const edgeLen = flankEdge.side === 'north' || flankEdge.side === 'south' ? foyer.width : foyer.depth;
            const center = (flankEdge.start + flankEdge.end) / 2;
            addOp(foyer, flankEdge.side, 'door', (center - edgeStart) / edgeLen, Math.min(3.6, flankEdge.length - 0.8), 8.0, 0);
          }
        }
      }
      // Corner plot: activate secondary flank frontage on corner shop if no flank door was placed on foyer
      if (cfg?.plotCondition === 'corner') {
        const flanks: Side[] = roadSide === 'north' || roadSide === 'south' ? ['east', 'west'] : ['north', 'south'];
        for (const shop of level.rooms.filter((r) => r.type === 'shop')) {
          const exposed = getExposedRoomSides(shop, level.rooms, 4.0);
          const flankEdge = exposed.find((e) => flanks.includes(e.side));
          if (flankEdge) {
            const edgeStart = flankEdge.side === 'north' || flankEdge.side === 'south' ? shop.x : shop.y;
            const edgeLen = flankEdge.side === 'north' || flankEdge.side === 'south' ? shop.width : shop.depth;
            const center = (flankEdge.start + flankEdge.end) / 2;
            addOp(shop, flankEdge.side, 'sliding_door', (center - edgeStart) / edgeLen, Math.min(6.0, flankEdge.length - 1.2), 8.0, 0);
            break;
          }
        }
      }
    } else {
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
      // Corner plot (non-commercial): add secondary flank-road entrance on an exposed public/service room
      if (cfg?.plotCondition === 'corner') {
        const flanks: Side[] = roadSide === 'north' || roadSide === 'south' ? ['east', 'west'] : ['north', 'south'];
        const candidates = level.rooms
          .filter((r) => ['foyer', 'living', 'dining', 'staircase', 'utility', 'kitchen'].includes(r.type))
          .sort((a, b) => {
            const rank = (t: Room['type']) => (t === 'foyer' ? 0 : t === 'living' ? 1 : t === 'dining' ? 2 : t === 'staircase' ? 3 : 4);
            return rank(a.type) - rank(b.type);
          });
        for (const r of candidates) {
          const exposed = getExposedRoomSides(r, level.rooms, 3.4);
          const flankEdge = exposed.find((e) => flanks.includes(e.side));
          if (flankEdge) {
            const edgeStart = flankEdge.side === 'north' || flankEdge.side === 'south' ? r.x : r.y;
            const edgeLen = flankEdge.side === 'north' || flankEdge.side === 'south' ? r.width : r.depth;
            const center = (flankEdge.start + flankEdge.end) / 2;
            addOp(r, flankEdge.side, 'door', (center - edgeStart) / edgeLen, Math.min(3.4, flankEdge.length - 0.8), 8.0, 0);
            break;
          }
        }
      }
    }
  }

  // 2. Connect circulation hubs and primary functional pairs first (portal spanning tree!)
  const hubTypes: Room['type'][] = isCommercialGround ? ['foyer', 'staircase'] : ['dining', 'living', 'staircase'];
  const hubs = level.rooms.filter((r) => hubTypes.includes(r.type));

  // First wire hubs together (living ↔ dining, dining/living ↔ staircase, or foyer ↔ staircase on commercial ground)
  const foyer = level.rooms.find((r) => r.type === 'foyer');
  const living = level.rooms.find((r) => r.type === 'living');
  const dining = level.rooms.find((r) => r.type === 'dining');
  const stair = level.rooms.find((r) => r.type === 'staircase');
  const kitchen = level.rooms.find((r) => r.type === 'kitchen');
  const utility = level.rooms.find((r) => r.type === 'utility');

  if (program?.isRentalMultiUnit) {
    const hub = stair ?? foyer;
    for (const unitLiving of level.rooms.filter((r) => r.type === 'living')) {
      const unitPrefix = unitLiving.name.match(/^(Unit \d+)\s/)?.[1];
      if (hub) connectRooms(unitLiving, hub, 'door', 3.4, 7.6);
      for (const rm of level.rooms) {
        if (rm.id === unitLiving.id || rm.type === 'garage') continue;
        if (unitPrefix && !rm.name.startsWith(`${unitPrefix} `)) continue;
        if (rm.type === 'kitchen') connectRooms(unitLiving, rm, 'arch', 3.6, 7.6);
        else if (rm.type === 'bedroom' || rm.type === 'bathroom') connectRooms(unitLiving, rm, 'door', rm.type === 'bathroom' ? 2.6 : 3.2, 7.4);
      }
      // Fallback: if bathroom didn't touch unitLiving directly, connect via unit bedroom
      const unitBath = level.rooms.find((r) => r.type === 'bathroom' && (!unitPrefix || r.name.startsWith(`${unitPrefix} `)));
      const unitBed = level.rooms.find((r) => r.type === 'bedroom' && (!unitPrefix || r.name.startsWith(`${unitPrefix} `)));
      if (unitBath && unitBed && !connected.has(edgeKeyPair(unitLiving.id, unitBath.id))) {
        connectRooms(unitBed, unitBath, 'door', 2.6, 7.2);
      }
    }
  } else {
    if (foyer && stair) connectRooms(foyer, stair, 'door', 3.6, 7.6);
    if (isCommercialGround && !foyer && stair) {
      for (const s of level.rooms.filter((r) => r.type === 'shop')) {
        if (connectRooms(s, stair, 'door', 3.2, 7.4)) break;
      }
    }
    if (living && dining) connectRooms(living, dining, 'arch', 5.5, 8.0);
    if (stair && dining) connectRooms(stair, dining, 'arch', 4.5, 8.0);
    if (stair && living) connectRooms(stair, living, 'arch', 4.5, 8.0);
    if (dining && kitchen) connectRooms(dining, kitchen, 'arch', 4.2, 7.8);
    if (kitchen && utility) connectRooms(kitchen, utility, 'door', 2.8, 7.2);
  }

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

  // Pass A: Direct hub connection for bedrooms, baths, study, theatre, pooja, utility (never connect commercial shops to residential lobby/stair)
  for (const r of level.rooms) {
      if (r.type === 'garage' || r.openToSky || r.isBalcony || hubTypes.includes(r.type)) continue;
      if (isCommercialGround && r.type === 'shop') continue;
      if (program?.isRentalMultiUnit && r.type !== 'living') {
        const uR = r.name.match(/^Unit (\d+)/)?.[1];
        if (uR) continue;
      }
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
      (r) =>
        r.type !== 'garage' &&
        !r.openToSky &&
        !r.isBalcony &&
        !(isCommercialGround && r.type === 'shop') &&
        !reachable.has(r.id)
    );
    if (unreached.length === 0) break;

    let added = false;
    for (const target of unreached) {
      // Strongly prefer non-bedroom/non-bathroom parents first, then bedroom (for en-suite bath), last resort any
      const candidates = level.rooms
        .filter((r) => reachable.has(r.id) && r.id !== target.id && r.type !== 'garage')
        .sort((a, b) => {
          const rank = (x: Room) => {
            if (x.openToSky) return 9; // Never route enclosed rooms through open-to-sky courtyard voids when indoor paths exist
            if (target.type === 'bathroom') {
              if (x.type === 'master_bedroom' || x.type === 'bedroom') return 0;
              if (hubTypes.includes(x.type)) return 1;
              if (x.type === 'kitchen') return 8; // Avoid opening bathrooms directly into kitchens
              return x.type === 'bathroom' ? 7 : 2;
            }
            return hubTypes.includes(x.type)
              ? 0
              : x.type === 'kitchen' || x.type === 'foyer'
              ? 1
              : x.type === 'bedroom' || x.type === 'master_bedroom' || x.type === 'bathroom'
              ? 5
              : 3;
          };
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
      if (isCommercialGround && (r.type === 'shop' || r.type === 'foyer') && edge.side === roadSide) continue;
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

function autoFurnishRoom(room: Room, levelIdx: number, facing: Side, roomDoors: Opening[] = []): FurnitureItem[] {
  const list: FurnitureItem[] = [];
  const mk = (type: FurnitureType, relX: number, relY: number, fw: number, fd: number, suf: string, rotation = 0) => {
    const width = Math.max(1.2, Math.min(fw, room.width - 1.2));
    const depth = Math.max(1.2, Math.min(fd, room.depth - 1.2));
    list.push({ id: `f-${levelIdx}-${room.id}-${suf}`, type, roomId: room.id, relX, relY, width, depth, rotation });
  };

  const doorSides = new Set(roomDoors.map((o) => o.side));
  // Shift focal furniture slightly away from door walls to keep entry paths clear
  const shiftX = doorSides.has('west') && !doorSides.has('east') ? 0.08 : doorSides.has('east') && !doorSides.has('west') ? -0.08 : 0;
  const shiftY = doorSides.has('north') && !doorSides.has('south') ? 0.08 : doorSides.has('south') && !doorSides.has('north') ? -0.08 : 0;

  const bedRot = facing === 'south' ? 0 : facing === 'north' ? 180 : facing === 'east' ? 270 : 90;
  const bedX = Math.max(0.32, Math.min(0.68, (facing === 'east' ? 0.36 : facing === 'west' ? 0.64 : 0.5) + shiftX));
  const bedY = Math.max(0.32, Math.min(0.68, (facing === 'south' ? 0.42 : facing === 'north' ? 0.58 : 0.5) + shiftY));

  if (room.type === 'living') {
    mk(
      room.width > 11 && room.depth > 9 ? 'l_sofa' : 'sofa',
      +(0.5 + shiftX * 0.6).toFixed(2),
      +(0.5 + shiftY * 0.6).toFixed(2),
      room.width * 0.5,
      Math.min(6.0, room.depth * 0.42),
      'sf',
      0
    );
  } else if (room.type === 'dining') {
    mk(
      'dining_table',
      +(0.5 + shiftX * 0.5).toFixed(2),
      +(0.5 + shiftY * 0.5).toFixed(2),
      Math.min(6.2, room.width * 0.52),
      Math.min(3.4, room.depth * 0.4),
      'dt',
      room.depth > room.width * 1.2 ? 90 : 0
    );
  } else if (room.type === 'kitchen') {
    const vertical = room.depth >= room.width;
    // Place counter along a wall without a doorway
    const counterOnRight = !doorSides.has('east') || doorSides.has('west');
    const counterOnTop = !doorSides.has('north') || doorSides.has('south');
    mk(
      'kitchen_counter',
      vertical ? (counterOnRight ? 0.8 : 0.2) : 0.5,
      vertical ? 0.5 : (counterOnTop ? 0.22 : 0.78),
      vertical ? 2.2 : room.width * 0.7,
      vertical ? room.depth * 0.7 : 2.2,
      'kc',
      0
    );
    // Only add an island when >= 3.2' aisle clearance exists on both sides
    if (room.width >= 11.5 && room.depth >= 11.0) {
      mk('island', vertical ? (counterOnRight ? 0.36 : 0.64) : 0.5, 0.52, 2.0, Math.min(4.6, room.depth * 0.4), 'ki', 0);
    }
  } else if (room.type === 'master_bedroom') {
    mk('bed_king', bedX, bedY, 6.2, 6.4, 'bk', bedRot);
    if (room.width > 11 && room.depth > 10) {
      const wdLeft = !doorSides.has('west') && (doorSides.has('east') || facing !== 'east');
      mk('wardrobe', wdLeft ? 0.14 : 0.86, 0.5, 1.8, Math.min(5.5, room.depth * 0.44), 'wd', 0);
    }
  } else if (room.type === 'bedroom') {
    mk('bed_queen', bedX, bedY, 5.4, 6.0, 'bq', bedRot);
  } else if (room.type === 'bathroom') {
    // Keep WC and vanity on the wall opposite the doorway so swing & entry stay unobstructed
    const doorNorth = doorSides.has('north') && !doorSides.has('south');
    const fixY = doorNorth ? 0.72 : 0.28;
    const vanityW = room.width <= 5.0 ? 1.8 : 2.2;
    mk('wc', 0.28, fixY, 1.5, 2.0, 'wc', 0);
    mk('vanity', 0.74, fixY, vanityW, 1.4, 'vn', 0);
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

function furnishLevel(level: Level, levelIdx: number, facing: Side): void {
  level.furniture = level.rooms.flatMap((r) => {
    const roomDoors = level.openings.filter(
      (o) => o.roomId === r.id && (o.type === 'door' || o.type === 'sliding_door' || o.type === 'arch')
    );
    return autoFurnishRoom(r, levelIdx, facing, roomDoors);
  });
}

function buildModelForAttempt(
  cfg: GeneratorConfig,
  plot: PlotAnalysis,
  program: ReturnType<typeof buildLayoutProgram>,
  arch: ArchetypeDef,
  mirrorX: boolean,
  attemptSeed: number,
  jitter: [number, number, number],
  strategy: PlanningStrategyId = 'central_spine'
): HouseModel | null {
  const { width: cw, depth: cd, buildable } = plot.canonical;
  const ex = buildable.x;
  const ey = buildable.y;
  const bw = buildable.width;
  const bd = buildable.depth;

  const isCommercial = isCommercialConfig(cfg);
  const hasStair = cfg.floors > 1;
  const hasCourt = !isCommercial && cfg.includeCourtyard && bw >= 22;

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

  // First pass: assign bands for every floor (ground floor on commercial uses dedicated frontage+core layout)
  const floorBands = program.floors.map((fl, idx) =>
    (isCommercial && idx === 0) || program.isRentalMultiUnit || (program.isPureCommercial && idx >= 1)
      ? { rear: [], mid: [], front: [] }
      : assignBands(
          fl,
          idx === 0,
          arch,
          bw,
          rearD,
          midD,
          frontD,
          hasCourt,
          idx === 0 ? gStairKey : `u${idx}-stair`,
          idx === 0 ? gCourtKey : `u${idx}-void`,
          strategy
        )
  );
  if (floorBands.some((fb) => fb === null)) return null;

  // Align Staircase (and Courtyard) X coordinates IDENTICALLY across all floors!
  // On Ground Floor we pack mid normally with shared fixed widths, then lock Stair/Court X positions
  // so upper floors match the exact vertical shaft!
  const pack = (
    items: PlannedRoom[],
    x: number,
    y: number,
    w: number,
    h: number,
    fixed?: Map<string, number>,
    anchorY: 'top' | 'bottom' = 'top',
    options?: { allowWidthVoid?: boolean; capHabitableDepth?: boolean }
  ) => packRow(items, x, y, w, h, fixed, cfg.preferredRoomSizes, cfg.roomScaleFactors, anchorY, options);

  let commercialGroundCanon: CanonRoom[] | null = null;
  let gMidRooms: CanonRoom[] | null = null;

  if (program.isPureCommercial) {
    const gFl = program.floors[0];
    const shops = gFl.rooms.filter((r) => r.type === 'shop');
    const lobby = gFl.rooms.find((r) => r.type === 'foyer');
    const stairPlan = gFl.rooms.find((r) => r.type === 'staircase');
    const park = gFl.rooms.find((r) => r.type === 'garage');
    const office = gFl.rooms.find((r) => r.type === 'study');
    const wc = gFl.rooms.find((r) => r.type === 'bathroom');

    const lobbyW = lobby ? snapHalf(Math.max(5.5, Math.min(sharedStairW || 7.0, bw * 0.2))) : 0;
    const placed: CanonRoom[] = [];

    if (strategy === 'commercial_corridor' && shops.length >= 2 && lobby) {
      // Central retail corridor/lobby flanked by Shop 1 (left) and Shop 2..N (right)
      const leftShops = [shops[0]];
      const rightShops = [...shops.slice(1), ...(park ? [park] : [])];
      const remW = bw - lobbyW;
      const leftW = snapHalf(Math.max(minWidthForDepth(leftShops[0], frontD), remW * (1 / (shops.length + (park ? 1 : 0)))));
      const rightW = +(remW - leftW).toFixed(2);
      const lobbyX = +(ex + leftW).toFixed(2);

      const leftPacked = pack(leftShops, ex, yFront, leftW, frontD);
      const rightPacked = pack(rightShops, lobbyX + lobbyW, yFront, rightW, frontD);
      if (!leftPacked || !rightPacked) return null;
      placed.push(...leftPacked, ...rightPacked, {
        id: lobby.key,
        name: lobby.name,
        type: 'foyer',
        x: lobbyX,
        y: yFront,
        width: lobbyW,
        depth: frontD,
      });
    } else {
      const lobbyOnRight = arch.garageOnRight;
      const lobbyX = lobbyOnRight ? +(ex + bw - lobbyW).toFixed(2) : ex;
      const frontageX = lobbyOnRight ? ex : +(ex + lobbyW).toFixed(2);
      const frontageW = +(bw - lobbyW).toFixed(2);
      const frontItems: PlannedRoom[] = lobbyOnRight
        ? [...shops, ...(park ? [park] : [])]
        : [...(park ? [park] : []), ...shops];
      const packedFront = pack(frontItems, frontageX, yFront, frontageW, frontD);
      if (!packedFront) return null;
      placed.push(...packedFront);
      if (lobby) {
        placed.push({
          id: lobby.key,
          name: lobby.name,
          type: 'foyer',
          x: lobbyX,
          y: yFront,
          width: lobbyW,
          depth: frontD,
        });
      }
    }

    const midItems: PlannedRoom[] = [
      ...(stairPlan ? [stairPlan] : []),
      ...(office ? [office] : []),
      ...(wc ? [wc] : []),
    ];
    const midPacked = midItems.length > 0 ? pack(midItems, ex, yMid, bw, midD, sharedFixedMid, 'bottom') : [];
    if (!midPacked) return null;
    placed.push(...midPacked);
    gMidRooms = midPacked;
    commercialGroundCanon = placed;
  } else if (isCommercial) {
    const gFl = program.floors[0];
    const shops = gFl.rooms.filter((r) => r.type === 'shop');
    const lobby = gFl.rooms.find((r) => r.type === 'foyer');
    const stairPlan = gFl.rooms.find((r) => r.type === 'staircase');
    const park = gFl.rooms.find((r) => r.type === 'garage');

    const lobbyOnRight = arch.garageOnRight;
    const stairX = lobbyOnRight ? +(ex + bw - sharedStairW).toFixed(2) : ex;
    const frontageX = lobbyOnRight ? ex : +(ex + (lobby ? sharedStairW : 0)).toFixed(2);
    const frontageW = +(bw - (lobby ? sharedStairW : 0)).toFixed(2);

    const shopD = lobby && frontD + midD <= 28 ? +(frontD + midD).toFixed(2) : frontD;
    const shopY = lobby && frontD + midD <= 28 ? yMid : yFront;
    const frontItems: PlannedRoom[] = lobbyOnRight
      ? [...shops, ...(park ? [park] : [])]
      : [...(park ? [park] : []), ...shops];

    const frontFixed = new Map<string, number>();
    if (park) {
      const minPW = minWidthForDepth(park, shopD);
      const prefPW = snapHalf(Math.max(minPW, Math.min(14.5, frontageW * 0.28)));
      const shopsMin = shops.reduce((s, r) => s + minWidthForDepth(r, shopD), 0);
      if (prefPW + shopsMin <= frontageW + 0.05) frontFixed.set(park.key, prefPW);
    }

    const packedFront = pack(frontItems, frontageX, shopY, frontageW, shopD, frontFixed);
    if (!packedFront) return null;

    const placed: CanonRoom[] = [...packedFront];
    if (lobby) {
      placed.push({
        id: lobby.key,
        name: lobby.name,
        type: 'foyer',
        x: stairX,
        y: yFront,
        width: sharedStairW,
        depth: frontD,
      });
    }
    if (stairPlan) {
      const stairRoom: CanonRoom = {
        id: stairPlan.key,
        name: stairPlan.name,
        type: 'staircase',
        x: stairX,
        y: yMid,
        width: sharedStairW,
        depth: midD,
      };
      placed.push(stairRoom);
      gMidRooms = [stairRoom];
    } else {
      gMidRooms = [];
    }
    commercialGroundCanon = placed;
  } else if (program.isRentalMultiUnit) {
    const coreW = snapHalf(Math.max(6.5, Math.min(8.5, bw * 0.2)));
    const coreX = +(ex + snapHalf((bw - coreW) / 2)).toFixed(2);
    const stairPlan = program.floors[0].rooms.find((r) => r.type === 'staircase' || r.type === 'foyer');
    gMidRooms = stairPlan
      ? [{ id: stairPlan.key, name: stairPlan.name, type: stairPlan.type, x: coreX, y: yMid, width: coreW, depth: midD }]
      : [];
  } else {
    gMidRooms = pack(floorBands[0]!.mid, ex, yMid, bw, midD, sharedFixedMid);
    if (!gMidRooms) return null;
  }

  const stairRectRef = gMidRooms.find((r) => r.type === 'staircase');
  const courtRectRef = gMidRooms.find((r) => r.type === 'courtyard');

  const levels: Level[] = [];

  for (let l = 0; l < cfg.floors; l++) {
    let canonAll: CanonRoom[];
    if (l === 0 && commercialGroundCanon) {
      canonAll = commercialGroundCanon;
    } else if (program.isPureCommercial && l >= 1) {
      const fl = program.floors[l];
      const stairPlan = fl.rooms.find((r) => r.type === 'staircase')!;
      const offices = fl.rooms.filter((r) => r.type === 'study');
      const wcs = fl.rooms.filter((r) => r.type === 'bathroom');
      const pinnedStair: CanonRoom = {
        id: stairPlan.key,
        name: stairPlan.name,
        type: 'staircase',
        x: stairRectRef!.x,
        y: stairRectRef!.y,
        width: stairRectRef!.width,
        depth: stairRectRef!.depth,
      };
      const rearRooms = pack([...offices.slice(0, 1), ...wcs], ex, yRear, bw, rearD);
      const frontRooms = pack(offices.slice(1), ex, yFront, bw, frontD);
      if (!rearRooms || !frontRooms) return null;
      canonAll = [...rearRooms, pinnedStair, ...frontRooms];
    } else if (program.isRentalMultiUnit) {
      const fl = program.floors[l];
      const core = stairRectRef ?? gMidRooms[0]!;
      const corePlan = fl.rooms.find((r) => r.type === 'staircase' || r.type === 'foyer')!;
      const leftW = +(core.x - ex).toFixed(2);
      const rightX = +(core.x + core.width).toFixed(2);
      const rightW = +(ex + bw - rightX).toFixed(2);
      const u1 = fl.rooms.filter((r) => r.name.startsWith('Unit 1 '));
      const u2 = fl.rooms.filter((r) => r.name.startsWith('Unit 2 '));
      const park = fl.rooms.filter((r) => r.type === 'garage');

      const u1Rear = pack(u1.filter((r) => r.type === 'bedroom' || r.type === 'bathroom'), ex, yRear, leftW, rearD);
      const u2Rear = pack(u2.filter((r) => r.type === 'bathroom' || r.type === 'bedroom'), rightX, yRear, rightW, rearD);
      const u1Mid = pack(u1.filter((r) => r.type === 'living'), ex, yMid, leftW, midD);
      const u2Mid = pack(u2.filter((r) => r.type === 'living'), rightX, yMid, rightW, midD);
      const u1Front = pack(u1.filter((r) => r.type === 'kitchen'), ex, yFront, leftW, frontD);
      const u2Front = pack([...u2.filter((r) => r.type === 'kitchen'), ...park], rightX, yFront, rightW, frontD);
      if (!u1Rear || !u2Rear || !u1Mid || !u2Mid || !u1Front || !u2Front) return null;
      canonAll = [
        ...u1Rear,
        ...u2Rear,
        ...u1Mid,
        ...u2Mid,
        ...u1Front,
        ...u2Front,
        {
          id: corePlan.key,
          name: corePlan.name,
          type: corePlan.type,
          x: core.x,
          y: yMid,
          width: core.width,
          depth: midD,
        },
      ];
    } else {
      const fb = floorBands[l]!;
      const rearRooms = pack(fb.rear, ex, yRear, bw, rearD, undefined, 'bottom', { allowWidthVoid: true });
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
          const packed = pack(otherMid, gaps[0].x, yMid, gaps[0].w, midD);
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
            const packed = pack(buckets[g], sortedGaps[g].x, yMid, sortedGaps[g].w, midD);
            if (!packed) {
              // Try putting all non-empty into biggest gap if valid
              if (otherMid.length > 0 && sortedGaps[0].w >= otherMid.reduce((s, r) => s + minWidthForDepth(r, midD), 0)) {
                const allPacked = pack(otherMid, sortedGaps[0].x, yMid, sortedGaps[0].w, midD);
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
        midRooms = pack(fb.mid, ex, yMid, bw, midD);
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
      const frontRooms = pack(fb.front, ex, yFront, bw, frontD, frontFixed, 'top', {
        allowWidthVoid: frontFixed.size === 0,
      });
      if (!frontRooms) return null;

      canonAll = [...rearRooms, ...midRooms, ...frontRooms];
    }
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
      furniture: [],
    };

    attachSmartOpenings(level, cfg.facing, cfg, program);
    furnishLevel(level, l, cfg.facing);
    levels.push(level);
  }

  // Silence unused import warning cleanly — kept for future facing-relative transforms
  void transformCanonicalSide;

  const model: HouseModel = sanitizeHouseModel({
    id: `forma-${plot.width}x${plot.depth}-${cfg.facing}-${cfg.bhk}bhk-${arch.id}-${strategy}-${mirrorX ? 'm' : 'n'}-${attemptSeed}`,
    name: program.isPureCommercial
      ? `${program.shopCount ?? 2}-Shop Pure Commercial · ${cfg.facing[0].toUpperCase() + cfg.facing.slice(1)}-Facing`
      : isCommercial
      ? `${program.shopCount ?? 2}-Shop + ${cfg.bhk}BHK ${cfg.facing[0].toUpperCase() + cfg.facing.slice(1)}-Facing Commercial-Res`
      : program.isRentalMultiUnit
      ? `${program.rentalUnitsPerFloor ?? 2}-Unit/Floor Rental · ${cfg.floors}F`
      : `${cfg.bhk}BHK ${cfg.facing[0].toUpperCase() + cfg.facing.slice(1)}-Facing ${cfg.floors > 1 ? 'Residence' : 'Pavilion'}`,
    tagline: `${strategy.replace(/_/g, ' ')} · ${arch.label} · ${plot.width}'×${plot.depth}' · ${cfg.floors}F`,
    style: cfg.style ?? 'modern',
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

  if (isCommercialConfig(cfg) || program.isRentalMultiUnit) return null;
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

    const frontRooms = packRow(frontItems, ex, yFront, bw, frontD, undefined, cfg.preferredRoomSizes, cfg.roomScaleFactors);
    if (!frontRooms) return null;

    let rearRooms: CanonRoom[] | null = null;
    if (l === 0) {
      rearRooms = packRow(rearItems, ex, yRear, bw, rearD, fixedRear, cfg.preferredRoomSizes, cfg.roomScaleFactors, 'bottom');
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
      const packed = packRow(others, gaps[0].x, yRear, gaps[0].w, rearD, undefined, cfg.preferredRoomSizes, cfg.roomScaleFactors, 'bottom');
      if (!packed) return null;
      rearRooms = [...pinned, ...packed];
    } else {
      rearRooms = packRow(rearItems, ex, yRear, bw, rearD, undefined, cfg.preferredRoomSizes, cfg.roomScaleFactors, 'bottom');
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
      furniture: [],
    };
    attachSmartOpenings(level, cfg.facing);
    furnishLevel(level, l, cfg.facing);
    levels.push(level);
  }

  return sanitizeHouseModel({
    id: `forma-${plot.width}x${plot.depth}-${cfg.facing}-${cfg.bhk}bhk-${arch.id}-2b-${mirrorX ? 'm' : 'n'}-${attemptSeed}`,
    name: `${cfg.bhk}BHK ${cfg.facing[0].toUpperCase() + cfg.facing.slice(1)}-Facing ${cfg.floors > 1 ? 'Residence' : 'Pavilion'}`,
    tagline: `${arch.label} (Dual-Band) · ${plot.width}'×${plot.depth}' · ${cfg.floors}F`,
    style: cfg.style ?? 'modern',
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
function roomAdjacencySignature(level: Level): string {
  const byId = new Map(level.rooms.map((r) => [r.id, r.type]));
  const adj = buildLevelAdjacencies(level, 2.0);
  return adj
    .map((e) => {
      const a = byId.get(e.roomA) ?? e.roomA;
      const b = byId.get(e.roomB) ?? e.roomB;
      return a < b ? `${a}-${b}` : `${b}-${a}`;
    })
    .sort()
    .join(',');
}

/**
 * Rejects near-identical alternatives by comparing staircase centroid, mean room centroid shift,
 * and Floor 0 room-type adjacency topology.
 */
export function areLayoutsStructurallyDistinct(a: HouseModel, b: HouseModel): boolean {
  const gA = a.levels[0];
  const gB = b.levels[0];
  if (!gA || !gB) return true;

  const stairA = gA.rooms.find((r) => r.type === 'staircase');
  const stairB = gB.rooms.find((r) => r.type === 'staircase');
  if (stairA && stairB) {
    const dx = (stairA.x + stairA.width / 2) - (stairB.x + stairB.width / 2);
    const dy = (stairA.y + stairA.depth / 2) - (stairB.y + stairB.depth / 2);
    if (Math.hypot(dx, dy) >= 2.5) return true;
  }

  if (roomAdjacencySignature(gA) !== roomAdjacencySignature(gB)) return true;

  let totalShift = 0;
  let count = 0;
  const usedB = new Set<string>();
  for (const rA of gA.rooms) {
    const match = gB.rooms.find((r) => !usedB.has(r.id) && r.type === rA.type);
    if (!match) continue;
    usedB.add(match.id);
    const dx = (rA.x + rA.width / 2) - (match.x + match.width / 2);
    const dy = (rA.y + rA.depth / 2) - (match.y + match.depth / 2);
    totalShift += Math.hypot(dx, dy);
    count++;
  }
  return count === 0 ? true : totalShift / count >= 1.8;
}

/**
 * Dedicated linear front-to-rear narrow-plot solver (buildable width < 26').
 * Arranges 1-2 rooms per row with an aligned side-wall staircase shaft so narrow
 * plots (20x40, 25x50, 25x60) avoid 3-room horizontal crowding.
 */
function buildLinearNarrowAttempt(
  cfg: GeneratorConfig,
  plot: PlotAnalysis,
  program: LayoutProgram,
  arch: ArchetypeDef,
  mirrorX: boolean,
  attemptSeed: number
): HouseModel | null {
  const { width: cw, depth: cd, buildable } = plot.canonical;
  const bw = buildable.width;
  const bd = buildable.depth;
  const ex = buildable.x;
  const ey = buildable.y;
  if (bw < 14.5 || bd < 26) return null;

  const stairW = snapHalf(Math.max(ROOM_SPECS.staircase.minWidth, Math.min(7.5, bw * 0.34)));
  const stairD = snapHalf(Math.max(10.0, Math.min(12.5, bd * 0.28)));
  const stairOnRight = arch.garageOnRight;
  const stairX = stairOnRight ? +(ex + bw - stairW).toFixed(2) : ex;

  const levels: Level[] = [];
  let stairRef: { x: number; y: number; width: number; depth: number } | null = null;

  for (let l = 0; l < program.floors.length; l++) {
    const fl = program.floors[l];
    const byType = (t: Room['type']) => fl.rooms.filter((r) => r.type === t);
    const living = byType('living');
    const dining = byType('dining');
    const kitchen = byType('kitchen');
    const utility = byType('utility');
    const pooja = byType('pooja');
    const stair = byType('staircase');
    const beds = [...byType('master_bedroom'), ...byType('bedroom')];
    const baths = byType('bathroom');
    const studies = byType('study');
    const park = byType('garage');
    const balcs = [...byType('balcony'), ...byType('terrace')];
    const others = [...byType('theatre'), ...byType('courtyard')];

    // Build rows from rear (top) to front (road): each row has at most 2 rooms
    const rows: Array<{ items: PlannedRoom[]; minD: number; prefD: number; hasPinnedStair?: boolean }> = [];

    const canPairBedBath = bw >= 16.5;
    if (l === 0) {
      const canPairLivingStair = bw >= 17.5 && living.length > 0 && stair.length > 0;
      // Rear: Bedrooms + Bath (pair only when buildable width >= 16.5' so 20x40 doesn't overflow)
      if (beds.length > 0) {
        const b0 = beds[0];
        const bath0 = canPairBedBath ? baths.shift() : undefined;
        // Put Guest Suite on the opposite side of Kitchen so Dining connects directly to Guest Suite
        const rearPair = bath0 ? (arch.kitchenOnRight ? [b0, bath0] : [bath0, b0]) : [b0];
        rows.push({ items: rearPair, minD: 10.0, prefD: 12.0 });
        for (let bi = 1; bi < beds.length; bi++) {
          const bExtra = canPairBedBath ? baths.shift() : undefined;
          rows.push({ items: bExtra ? [beds[bi], bExtra] : [beds[bi]], minD: 9.5, prefD: 11.5 });
        }
      }

      const hasUpperFrontBed = program.floors.slice(1).some((ufl) => ufl.rooms.filter((r) => r.type === 'master_bedroom' || r.type === 'bedroom').length >= 2);
      if (beds.length > 0 && canPairLivingStair && park.length === 0 && utility.length === 0 && pooja.length === 0 && studies.length === 0 && balcs.length === 0 && others.length === 0 && baths.length === 0) {
        // 3-row narrow duplex ground floor: [Guest+Bath] -> [Dining+Kitchen] -> [Living+Stair] (zero kitchen pass-through)
        const kdRow: PlannedRoom[] = arch.kitchenOnRight ? [...dining, ...kitchen] : [...kitchen, ...dining];
        if (kdRow.length > 0) {
          rows.push({ items: kdRow, minD: 8.5, prefD: 10.5 });
        }
        const lsRow: PlannedRoom[] = stairOnRight ? [...living, ...stair] : [...stair, ...living];
        // When upper floor places a 2nd bedroom in front of Stair, keep Stair mid-band and extend Living to road
        rows.push({
          items: lsRow,
          minD: stairD,
          prefD: hasUpperFrontBed ? stairD : Math.max(stairD, 12.0),
          hasPinnedStair: true,
        });
      } else {
        // Mid-rear: Kitchen + remaining Bath/Utility/Study (or Dining when paired)
        const kRow: PlannedRoom[] = [...kitchen];
        if (utility.length > 0) kRow.push(utility[0]);
        else if (baths.length > 0) kRow.push(baths.shift()!);
        else if (studies.length > 0) kRow.push(studies.shift()!);
        else if (beds.length > 0 && dining.length > 0 && bw >= 17.5) {
          if (arch.kitchenOnRight) kRow.unshift(...dining);
          else kRow.push(...dining);
        }
        if (kRow.length > 0) {
          rows.push({ items: kRow, minD: 7.5, prefD: 9.5 });
        }
        const diningPlaced = kRow.some((r) => r.type === 'dining');
        // Mid-front: Dining/Living + Staircase
        const midCore: PlannedRoom[] = diningPlaced
          ? (canPairLivingStair ? [...living, ...stair] : [...stair])
          : [...dining, ...stair];
        if (baths.length > 0 && midCore.length < 2) midCore.push(baths.shift()!);
        if (midCore.length > 0) {
          rows.push({ items: midCore, minD: stairD, prefD: stairD, hasPinnedStair: stair.length > 0 });
        }
        const livingPlaced = midCore.some((r) => r.type === 'living');
        // Front: Living (+ Pooja/Parking/Balcony if width allows)
        const frontRow: PlannedRoom[] = [
          ...park,
          ...(livingPlaced ? [] : living),
          ...pooja,
          ...balcs,
          ...studies,
          ...others,
        ];
        if (frontRow.length > 0) {
          rows.push({ items: frontRow.slice(0, 2), minD: 10.0, prefD: 11.5 });
          if (frontRow.length > 2) {
            rows.splice(rows.length - 1, 0, { items: frontRow.slice(2, 4), minD: 8.0, prefD: 9.0 });
          }
        }
      }
    } else {
      // Upper floor: split 2+ bedrooms around central Stair+Lounge (rear + front) to prevent walkthrough bedrooms
      const rearBed = beds[0];
      const frontBeds = beds.slice(1);
      if (rearBed) {
        const bBath = canPairBedBath ? baths.shift() : undefined;
        rows.push({ items: bBath ? [rearBed, bBath] : [rearBed], minD: 10.0, prefD: 12.5 });
      }
      // On <16' width, Living (10') + Stair (6') exceeds width, so place Stair with Bath/Study and Living in its own row
      const canPairLoungeStair = bw >= 16.0 || living.length === 0;
      if (canPairLoungeStair) {
        const midItems: PlannedRoom[] = [...living, ...stair];
        if (midItems.length > 0) {
          rows.push({ items: midItems, minD: stairD, prefD: stairD, hasPinnedStair: stair.length > 0 });
        }
      } else {
        if (living.length > 0) rows.push({ items: [...living], minD: 10.0, prefD: 11.0 });
        const stairSide = baths.shift() ?? studies.shift();
        rows.push({
          items: stairSide ? [stairSide, ...stair] : [...stair],
          minD: stairD,
          prefD: stairD,
          hasPinnedStair: stair.length > 0,
        });
      }
      for (let bi = 0; bi < frontBeds.length; bi++) {
        const bBath = canPairBedBath ? baths.shift() : undefined;
        rows.push({ items: bBath ? [frontBeds[bi], bBath] : [frontBeds[bi]], minD: 10.0, prefD: 12.0 });
      }
      const frontExtra: PlannedRoom[] = [...balcs, ...studies, ...baths, ...others];
      if (frontExtra.length > 0) {
        rows.push({ items: frontExtra.slice(0, 2), minD: 7.5, prefD: 9.5 });
      }
    }

    if (rows.length === 0) return null;

    // Allocate row depths proportionally within bd while honoring stairRef.y on upper floors
    const rowRects: Array<{ y: number; d: number }> = [];
    const stairIdx = rows.findIndex((r) => r.hasPinnedStair);
    if (l > 0 && stairRef && stairIdx >= 0) {
      const topRows = rows.slice(0, stairIdx);
      const botRows = rows.slice(stairIdx + 1);
      const topSpace: number = +(stairRef.y - ey).toFixed(2);
      const botStart: number = +(stairRef.y + stairRef.depth).toFixed(2);
      const botSpace: number = +(ey + bd - botStart).toFixed(2);
      if (topRows.length > 0 && topSpace < topRows.reduce((s, r) => s + r.minD, 0) - 0.1) return null;
      if (botRows.length > 0 && botSpace < botRows.reduce((s, r) => s + r.minD, 0) - 0.1) return null;

      const alloc = (rs: typeof rows, startY: number, span: number) => {
        if (rs.length === 0) return [] as Array<{ y: number; d: number }>;
        const minSum = rs.reduce((s, r) => s + r.minD, 0);
        const extra = Math.max(0, span - minSum);
        const out: Array<{ y: number; d: number }> = [];
        let cy = startY;
        for (let i = 0; i < rs.length; i++) {
          const d = i === rs.length - 1 ? +(startY + span - cy).toFixed(2) : snapHalf(rs[i].minD + extra / rs.length);
          out.push({ y: +cy.toFixed(2), d: +d.toFixed(2) });
          cy += d;
        }
        return out;
      };
      rowRects.push(
        ...alloc(topRows, ey, topSpace),
        { y: stairRef.y, d: stairRef.depth },
        ...alloc(botRows, botStart, botSpace)
      );
    } else {
      const minSum = rows.reduce((s, r) => s + r.minD, 0);
      if (minSum > bd + 0.15) return null;
      const reserveBottom =
        l === 0 &&
        rows[rows.length - 1]?.hasPinnedStair &&
        program.floors.slice(1).some((ufl) => ufl.rooms.filter((r) => r.type === 'master_bedroom' || r.type === 'bedroom').length >= 2) &&
        bd - minSum >= 10.0
          ? snapHalf(Math.min(13.5, Math.max(10.5, (bd - minSum) * 0.68)))
          : 0;
      const availBd = +(bd - reserveBottom).toFixed(2);
      const extra = Math.max(0, availBd - minSum);
      const totalPrefFlex = rows.reduce((s, r) => s + Math.max(0.5, r.prefD - r.minD), 0);
      let cy = ey;
      for (let i = 0; i < rows.length; i++) {
        const d =
          i === rows.length - 1
            ? reserveBottom > 0
              ? stairD
              : +(availBd - (cy - ey)).toFixed(2)
            : rows[i].hasPinnedStair
            ? stairD
            : snapHalf(rows[i].minD + extra * (Math.max(0.5, rows[i].prefD - rows[i].minD) / totalPrefFlex));
        rowRects.push({ y: +cy.toFixed(2), d: +d.toFixed(2) });
        cy += d;
      }
    }

    const canonRooms: CanonRoom[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const { y, d } = rowRects[i];
      if (row.hasPinnedStair) {
        const st = row.items.find((r) => r.type === 'staircase')!;
        const rest = row.items.filter((r) => r.key !== st.key);
        const sx: number = stairRef ? stairRef.x : stairX;
        const sw: number = stairRef ? stairRef.width : stairW;
        canonRooms.push({ id: st.key, name: st.name, type: 'staircase', x: sx, y, width: sw, depth: d });
        if (!stairRef) stairRef = { x: sx, y, width: sw, depth: d };
        if (rest.length > 0) {
          const rx = sx === ex ? +(ex + sw).toFixed(2) : ex;
          const rw = +(bw - sw).toFixed(2);
          const packed = packRow(rest, rx, y, rw, d, undefined, cfg.preferredRoomSizes, cfg.roomScaleFactors, 'top', { capHabitableDepth: false });
          if (!packed) return null;
          // If Living shares the front-pinned stair row with reserved bottom frontage for upper Bedroom 2, extend Living to road edge
          if (l === 0 && i === rows.length - 1 && y + d < ey + bd - 0.5) {
            for (const pr of packed) {
              if (pr.type === 'living') pr.depth = +(ey + bd - pr.y).toFixed(2);
            }
          }
          canonRooms.push(...packed);
        }
      } else {
        const isSoloService =
          row.items.length === 1 &&
          (row.items[0].type === 'bathroom' || row.items[0].type === 'utility' || row.items[0].type === 'pooja');
        const rowW = isSoloService ? Math.min(bw, 9.0) : bw;
        const isSingleUpperTop = l > 0 && i === 0 && rows.length >= 2 && rows[1]?.hasPinnedStair;
        const packed = packRow(
          row.items,
          ex,
          y,
          rowW,
          d,
          undefined,
          cfg.preferredRoomSizes,
          cfg.roomScaleFactors,
          isSingleUpperTop ? 'bottom' : 'top',
          { capHabitableDepth: isSingleUpperTop }
        );
        if (!packed) return null;
        canonRooms.push(...packed);
      }
    }

    const worldRooms: Room[] = canonRooms.map((cr) => {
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
      furniture: [],
    };
    attachSmartOpenings(level, cfg.facing, cfg, program);
    furnishLevel(level, l, cfg.facing);
    levels.push(level);
  }

  return sanitizeHouseModel({
    id: `forma-${plot.width}x${plot.depth}-${cfg.facing}-${cfg.bhk}bhk-${arch.id}-narrow-${mirrorX ? 'm' : 'n'}-${attemptSeed}`,
    name: `${cfg.bhk}BHK ${cfg.facing[0].toUpperCase() + cfg.facing.slice(1)}-Facing Narrow ${cfg.floors > 1 ? 'Residence' : 'Home'}`,
    tagline: `Linear Narrow · ${plot.width}'×${plot.depth}' · ${cfg.floors}F`,
    style: cfg.style ?? 'modern',
    updatedAt: new Date().toISOString(),
    plot: { width: plot.width, depth: plot.depth, northAngle: plot.northAngle, roadSide: cfg.facing },
    setbacks: { ...plot.setbacks },
    wallThickness: { exterior: 0.75, interior: 0.42 },
    finishTier: cfg.finishTier,
    materials: { ...DEFAULT_MATERIALS },
    levels,
  });
}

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
  const typologyPlan = buildTypologyPlan(cfg, plot);
  const preConflicts = validateProgram(cfg, plot, program);
  const blocking = preConflicts.filter((c) => c.severity === 'error');

  if (blocking.length > 0) {
    return {
      ok: false,
      plot,
      program,
      typologyPlan,
      candidates: [],
      selected: null,
      conflicts: preConflicts,
      candidatesEvaluated: 0,
      candidatesRejected: 0,
      algorithm: 'Typology-Aware Multi-Strategy Solver + D₄ Facing Transform',
    };
  }

  const rng = mulberry32(cfg.seed);
  const seenSignatures = new Set<string>();
  const validCandidates: LayoutCandidate[] = [];
  const rejectionReasons = new Map<string, number>();

  let evaluated = 0;
  let rejected = 0;

  const strategies = typologyPlan.strategies.length > 0 ? typologyPlan.strategies : (['central_spine'] as PlanningStrategyId[]);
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
      for (let aIdx = 0; aIdx < ARCHETYPES.length; aIdx++) {
        if (evaluated >= targetAttempts) break outer;
        evaluated++;

        const arch = ARCHETYPES[aIdx];
        const strategy = strategies[(aIdx + j) % strategies.length];
        const attemptSeed = cfg.seed + evaluated * 17;
        const useNarrowLinear =
          plot.canonical.buildable.width < 26 && !program.isCommercial && !program.isRentalMultiUnit;
        const model =
          (useNarrowLinear ? buildLinearNarrowAttempt(cfg, plot, program, arch, mirrorX, attemptSeed) : null) ??
          buildModelForAttempt(cfg, plot, program, arch, mirrorX, attemptSeed, jitterSchedule[j], strategy) ??
          buildShallowTwoBandAttempt(cfg, plot, program, arch, mirrorX, attemptSeed);
        if (!model) {
          rejected++;
          rejectionReasons.set('Band packing / minimum dimensions', (rejectionReasons.get('Band packing / minimum dimensions') ?? 0) + 1);
          continue;
        }

        const sig = layoutSignature(model);
        if (seenSignatures.has(sig)) continue;

        const validation = validateCandidate(model, plot, program, cfg);
        if (!validation.valid) {
          rejected++;
          const first = validation.issues.find((i) => (i.severity ?? 'critical') === 'critical')?.code ?? 'VALIDATION_FAILED';
          rejectionReasons.set(first, (rejectionReasons.get(first) ?? 0) + 1);
          continue;
        }

        if (validCandidates.some((existing) => !areLayoutsStructurallyDistinct(existing.model, model))) {
          continue;
        }

        seenSignatures.add(sig);
        const score = scoreCandidate(model, plot, cfg.goal, validation, typologyPlan, cfg);
        const variantLabel = `${arch.label}${mirrorX ? ' (Mirrored)' : ''}${j > 0 ? ` · Alt ${j + 1}` : ''}`;

        validCandidates.push({
          id: model.id,
          archetype: arch.id,
          archetypeLabel: arch.label,
          variantLabel,
          strategy,
          typology: typologyPlan.typology,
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

    const isNarrow = plot.canonical.buildable.width < 26;
    conflicts.push({
      code: 'NO_VALID_CANDIDATE',
      severity: 'error',
      title: 'No valid architectural layout satisfied all constraints',
      detail: `Evaluated ${evaluated} candidate topologies across ${plot.canonical.buildable.width.toFixed(1)}'×${plot.canonical.buildable.depth.toFixed(1)}' buildable area; all failed checks${topReasons ? `: ${topReasons}` : ''}.`,
      suggestion: isNarrow
        ? `Narrow frontage (${plot.canonical.buildable.width.toFixed(1)}' buildable width): move ground-floor bedrooms upstairs, reduce side/front setbacks, lower BHK/bathroom count, or disable optional rooms (parking, study, utility).`
        : 'Increase plot size, add a floor, lower BHK/bathroom count, or disable optional zones (courtyard, parking, theatre, study, utility).',
    });

    return {
      ok: false,
      plot,
      program,
      typologyPlan,
      candidates: [],
      selected: null,
      conflicts,
      candidatesEvaluated: evaluated,
      candidatesRejected: rejected,
      algorithm: 'Typology-Aware Multi-Strategy Solver + D₄ Facing Transform',
    };
  }

  return {
    ok: true,
    plot,
    program,
    typologyPlan,
    candidates: ranked,
    selected: ranked[0],
    conflicts,
    candidatesEvaluated: evaluated,
    candidatesRejected: rejected,
    algorithm: 'Typology-Aware Multi-Strategy Solver + D₄ Facing Transform',
  };
}
