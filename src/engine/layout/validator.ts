import { hasRoomCollision, rectsOverlap } from '../spatial';
import type { PlotAnalysis } from '../plot';
import type { HouseModel, Level, Room, Side } from '../../types/house';
import { ROOM_SPECS } from './program';
import type { LayoutProgram, ValidationIssue, ValidationResult } from './types';

const TOL = 0.16;

export interface RoomAdjacency {
  roomA: string;
  roomB: string;
  sideOfA: Side;
  sideOfB: Side;
  overlapStart: number;
  overlapEnd: number;
  overlapLength: number;
  orientation: 'horizontal' | 'vertical';
  coord: number;
}

/**
 * Finds all pairs of rooms on a level that share a wall segment with at least `minOverlap` ft contact.
 */
export function buildLevelAdjacencies(level: Level, minOverlap = 1.8): RoomAdjacency[] {
  const result: RoomAdjacency[] = [];
  const rooms = level.rooms;

  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const a = rooms[i];
      const b = rooms[j];

      // Horizontal shared wall: a.south == b.north or a.north == b.south
      const xStart = Math.max(a.x, b.x);
      const xEnd = Math.min(a.x + a.width, b.x + b.width);
      const xLen = xEnd - xStart;
      if (xLen >= minOverlap) {
        if (Math.abs(a.y + a.depth - b.y) <= TOL) {
          result.push({
            roomA: a.id,
            roomB: b.id,
            sideOfA: 'south',
            sideOfB: 'north',
            overlapStart: xStart,
            overlapEnd: xEnd,
            overlapLength: +xLen.toFixed(2),
            orientation: 'horizontal',
            coord: +(a.y + a.depth).toFixed(2),
          });
        } else if (Math.abs(b.y + b.depth - a.y) <= TOL) {
          result.push({
            roomA: a.id,
            roomB: b.id,
            sideOfA: 'north',
            sideOfB: 'south',
            overlapStart: xStart,
            overlapEnd: xEnd,
            overlapLength: +xLen.toFixed(2),
            orientation: 'horizontal',
            coord: +a.y.toFixed(2),
          });
        }
      }

      // Vertical shared wall: a.east == b.west or a.west == b.east
      const yStart = Math.max(a.y, b.y);
      const yEnd = Math.min(a.y + a.depth, b.y + b.depth);
      const yLen = yEnd - yStart;
      if (yLen >= minOverlap) {
        if (Math.abs(a.x + a.width - b.x) <= TOL) {
          result.push({
            roomA: a.id,
            roomB: b.id,
            sideOfA: 'east',
            sideOfB: 'west',
            overlapStart: yStart,
            overlapEnd: yEnd,
            overlapLength: +yLen.toFixed(2),
            orientation: 'vertical',
            coord: +(a.x + a.width).toFixed(2),
          });
        } else if (Math.abs(b.x + b.width - a.x) <= TOL) {
          result.push({
            roomA: a.id,
            roomB: b.id,
            sideOfA: 'west',
            sideOfB: 'east',
            overlapStart: yStart,
            overlapEnd: yEnd,
            overlapLength: +yLen.toFixed(2),
            orientation: 'vertical',
            coord: +a.x.toFixed(2),
          });
        }
      }
    }
  }

  return result;
}

/**
 * Returns the list of exterior (unblocked outer perimeter) wall sides for a room,
 * along with the longest exposed segment length on each side.
 */
export function getExposedRoomSides(
  room: Room,
  allRooms: Room[],
  minSpan = 2.0
): Array<{ side: Side; start: number; end: number; length: number }> {
  const sides: Array<{ side: Side; coord: number; s: number; e: number; horiz: boolean }> = [
    { side: 'north', coord: room.y, s: room.x, e: room.x + room.width, horiz: true },
    { side: 'south', coord: room.y + room.depth, s: room.x, e: room.x + room.width, horiz: true },
    { side: 'west', coord: room.x, s: room.y, e: room.y + room.depth, horiz: false },
    { side: 'east', coord: room.x + room.width, s: room.y, e: room.y + room.depth, horiz: false },
  ];

  const exposed: Array<{ side: Side; start: number; end: number; length: number }> = [];

  for (const edge of sides) {
    const blocked: Array<[number, number]> = [];
    for (const o of allRooms) {
      if (o.id === room.id || o.openToSky) continue;
      if (edge.horiz) {
        const touches =
          (edge.side === 'north' && Math.abs(o.y + o.depth - edge.coord) <= TOL) ||
          (edge.side === 'south' && Math.abs(o.y - edge.coord) <= TOL);
        if (touches) {
          const bs = Math.max(edge.s, o.x);
          const be = Math.min(edge.e, o.x + o.width);
          if (be > bs + 0.05) blocked.push([bs, be]);
        }
      } else {
        const touches =
          (edge.side === 'west' && Math.abs(o.x + o.width - edge.coord) <= TOL) ||
          (edge.side === 'east' && Math.abs(o.x - edge.coord) <= TOL);
        if (touches) {
          const bs = Math.max(edge.s, o.y);
          const be = Math.min(edge.e, o.y + o.depth);
          if (be > bs + 0.05) blocked.push([bs, be]);
        }
      }
    }

    blocked.sort((a, b) => a[0] - b[0]);
    let cursor = edge.s;
    let best: { start: number; end: number; length: number } | null = null;
    for (const [bs, be] of blocked) {
      if (bs - cursor >= minSpan) {
        const len = bs - cursor;
        if (!best || len > best.length) best = { start: cursor, end: bs, length: len };
      }
      cursor = Math.max(cursor, be);
    }
    if (edge.e - cursor >= minSpan) {
      const len = edge.e - cursor;
      if (!best || len > best.length) best = { start: cursor, end: edge.e, length: len };
    }
    if (best) {
      exposed.push({ side: edge.side, ...best });
    }
  }

  return exposed;
}

/**
 * Checks whether a room touches the road-facing buildable boundary.
 */
function touchesRoadSide(room: Room, plot: PlotAnalysis): boolean {
  const b = plot.buildable;
  if (plot.roadSide === 'south') return Math.abs(room.y + room.depth - (b.y + b.depth)) <= 0.6;
  if (plot.roadSide === 'north') return Math.abs(room.y - b.y) <= 0.6;
  if (plot.roadSide === 'east') return Math.abs(room.x + room.width - (b.x + b.width)) <= 0.6;
  return Math.abs(room.x - b.x) <= 0.6;
}

/**
 * Builds an undirected adjacency map from actual shared wall contacts (excluding open voids
 * as pass-through corridors unless connected by a sliding door / arch).
 */
export function buildConnectivityGraph(level: Level): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>();
  for (const r of level.rooms) adj.set(r.id, new Set());
  const shared = buildLevelAdjacencies(level, 1.8);
  for (const e of shared) {
    adj.get(e.roomA)?.add(e.roomB);
    adj.get(e.roomB)?.add(e.roomA);
  }
  return adj;
}

/**
 * Builds a portal graph strictly from actual doors/arches/sliding_doors on shared walls.
 * Also links any open garage directly to its adjacent living/foyer/dining entry edge.
 */
function buildPortalGraph(level: Level): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>();
  for (const r of level.rooms) adj.set(r.id, new Set());

  const roomMap = new Map(level.rooms.map((r) => [r.id, r]));
  const shared = buildLevelAdjacencies(level, 1.6);

  for (const op of level.openings) {
    if (op.type === 'window') continue;
    const owner = roomMap.get(op.roomId);
    if (!owner) continue;
    const edgeLen = op.side === 'north' || op.side === 'south' ? owner.width : owner.depth;
    const opPos = (op.side === 'north' || op.side === 'south' ? owner.x : owner.y) + op.offset * edgeLen;

    for (const s of shared) {
      const matchA = s.roomA === owner.id && s.sideOfA === op.side;
      const matchB = s.roomB === owner.id && s.sideOfB === op.side;
      if (!matchA && !matchB) continue;
      if (opPos >= s.overlapStart - 0.3 && opPos <= s.overlapEnd + 0.3) {
        adj.get(s.roomA)?.add(s.roomB);
        adj.get(s.roomB)?.add(s.roomA);
      }
    }
  }

  return adj;
}

/**
 * Hard architectural validator executed on every generated candidate.
 * Rejects overlaps, boundary/setback breaches, invalid dimensions, unreachable rooms,
 * broken required adjacencies, misaligned stairs, and walk-through bedrooms.
 */
export function validateCandidate(
  model: HouseModel,
  plot: PlotAnalysis,
  program?: LayoutProgram
): ValidationResult {
  const issues: ValidationIssue[] = [];
  let overlapCount = 0;
  let outOfBoundsCount = 0;
  const unreachableRooms: string[] = [];
  const walkthroughBedrooms: string[] = [];
  let stairsAligned = true;

  const b = plot.buildable;

  // 1. Validate each floor independently
  for (const lvl of model.levels) {
    const roomMap = new Map(lvl.rooms.map((r) => [r.id, r]));

    // Overlaps
    for (let i = 0; i < lvl.rooms.length; i++) {
      for (let j = i + 1; j < lvl.rooms.length; j++) {
        if (rectsOverlap(lvl.rooms[i], lvl.rooms[j], 0.15)) {
          overlapCount++;
          issues.push({
            code: 'OVERLAP',
            levelIndex: lvl.index,
            roomId: lvl.rooms[i].id,
            message: `${lvl.rooms[i].name} overlaps ${lvl.rooms[j].name} on ${lvl.name}.`,
          });
        }
      }
    }

    // Also cross-check via existing spatial helper for consistency
    if (overlapCount === 0) {
      for (const r of lvl.rooms) {
        const hit = hasRoomCollision(r, lvl.rooms, 0.18);
        if (hit) {
          overlapCount++;
          issues.push({
            code: 'OVERLAP',
            levelIndex: lvl.index,
            roomId: r.id,
            message: `${r.name} collides with ${hit.name} on ${lvl.name}.`,
          });
          break;
        }
      }
    }

    // Plot bounds, buildable setbacks & minimum dimensions
    for (const r of lvl.rooms) {
      if (
        !Number.isFinite(r.x) ||
        !Number.isFinite(r.y) ||
        !Number.isFinite(r.width) ||
        !Number.isFinite(r.depth) ||
        r.x < -TOL ||
        r.y < -TOL ||
        r.x + r.width > plot.width + TOL ||
        r.y + r.depth > plot.depth + TOL
      ) {
        outOfBoundsCount++;
        issues.push({
          code: 'OUT_OF_BOUNDS',
          levelIndex: lvl.index,
          roomId: r.id,
          message: `${r.name} extends outside plot bounds on ${lvl.name}.`,
        });
      } else if (
        r.x < b.x - TOL ||
        r.y < b.y - TOL ||
        r.x + r.width > b.x + b.width + TOL ||
        r.y + r.depth > b.y + b.depth + TOL
      ) {
        outOfBoundsCount++;
        issues.push({
          code: 'SETBACK_VIOLATION',
          levelIndex: lvl.index,
          roomId: r.id,
          message: `${r.name} encroaches outside buildable setback envelope on ${lvl.name}.`,
        });
      }

      const spec = ROOM_SPECS[r.type];
      const minSide = Math.min(r.width, r.depth);
      const area = r.width * r.depth;
      if (minSide < spec.minWidth - 0.15) {
        issues.push({
          code: 'MIN_DIMENSION',
          levelIndex: lvl.index,
          roomId: r.id,
          message: `${r.name} min side ${minSide.toFixed(1)}' is below ${spec.minWidth}'.`,
        });
      }
      if (area < spec.minArea - 2) {
        issues.push({
          code: 'MIN_AREA',
          levelIndex: lvl.index,
          roomId: r.id,
          message: `${r.name} area ${Math.round(area)} sq.ft is below ${spec.minArea} sq.ft.`,
        });
      }
    }

    // Room reachability via BFS on shared-wall connectivity graph (and portal check for enclosed rooms)
    const conn = buildConnectivityGraph(lvl);
    const portals = buildPortalGraph(lvl);
    const startRoom =
      lvl.index === 0
        ? lvl.rooms.find((r) => r.type === 'foyer') ?? lvl.rooms.find((r) => r.type === 'living') ?? lvl.rooms[0]
        : lvl.rooms.find((r) => r.type === 'staircase') ?? lvl.rooms.find((r) => r.type === 'living') ?? lvl.rooms[0];

    if (startRoom) {
      const visited = new Set<string>([startRoom.id]);
      const queue = [startRoom.id];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const nxt of conn.get(cur) ?? []) {
          if (!visited.has(nxt)) {
            visited.add(nxt);
            queue.push(nxt);
          }
        }
      }
      for (const r of lvl.rooms) {
        if (!visited.has(r.id)) {
          unreachableRooms.push(r.name);
          issues.push({
            code: 'UNREACHABLE_ROOM',
            levelIndex: lvl.index,
            roomId: r.id,
            message: `${r.name} is disconnected from circulation on ${lvl.name}.`,
          });
        }
      }

      // Check portal reachability (actual doors/arches) ignoring open garages & courtyards
      const portalVisited = new Set<string>([startRoom.id]);
      const pQueue = [startRoom.id];
      while (pQueue.length > 0) {
        const cur = pQueue.shift()!;
        for (const nxt of portals.get(cur) ?? []) {
          if (!portalVisited.has(nxt)) {
            portalVisited.add(nxt);
            pQueue.push(nxt);
          }
        }
      }
      for (const r of lvl.rooms) {
        if (r.type === 'garage' || r.openToSky || r.type === 'balcony' || r.type === 'terrace') continue;
        if (!portalVisited.has(r.id) && visited.has(r.id)) {
          unreachableRooms.push(`${r.name} (no doorway)`);
          issues.push({
            code: 'UNREACHABLE_ROOM',
            levelIndex: lvl.index,
            roomId: r.id,
            message: `${r.name} lacks a doorway/arch connecting to the circulation graph on ${lvl.name}.`,
          });
        }
      }

      // Check walk-through bedrooms: every bedroom/master must be reachable from startRoom
      // WITHOUT passing through another bedroom or bathroom.
      const safeVisited = new Set<string>([startRoom.id]);
      const sQueue = [startRoom.id];
      while (sQueue.length > 0) {
        const cur = sQueue.shift()!;
        const curRoom = roomMap.get(cur);
        if (cur !== startRoom.id && curRoom && (curRoom.type === 'bedroom' || curRoom.type === 'master_bedroom' || curRoom.type === 'bathroom')) {
          continue;
        }
        for (const nxt of portals.get(cur) ?? []) {
          if (!safeVisited.has(nxt)) {
            safeVisited.add(nxt);
            sQueue.push(nxt);
          }
        }
      }
      for (const r of lvl.rooms) {
        if ((r.type === 'bedroom' || r.type === 'master_bedroom') && !safeVisited.has(r.id)) {
          walkthroughBedrooms.push(r.name);
          issues.push({
            code: 'WALKTHROUGH_BEDROOM',
            levelIndex: lvl.index,
            roomId: r.id,
            message: `${r.name} is only accessible through another bedroom or bathroom on ${lvl.name}.`,
          });
        }
      }
    }

    // Required adjacencies on ground floor
    if (lvl.index === 0) {
      const kitchen = lvl.rooms.find((r) => r.type === 'kitchen');
      const dining = lvl.rooms.find((r) => r.type === 'dining');
      const living = lvl.rooms.find((r) => r.type === 'living');
      const garage = lvl.rooms.find((r) => r.type === 'garage');
      const utility = lvl.rooms.find((r) => r.type === 'utility');

      if (kitchen && dining && !conn.get(kitchen.id)?.has(dining.id)) {
        issues.push({
          code: 'BAD_ADJACENCY',
          levelIndex: 0,
          roomId: kitchen.id,
          message: 'Kitchen must share an edge with Dining Hall.',
        });
      }
      if (living && dining && !conn.get(living.id)?.has(dining.id)) {
        issues.push({
          code: 'BAD_ADJACENCY',
          levelIndex: 0,
          roomId: living.id,
          message: 'Living Room must connect directly to Dining Hall.',
        });
      }
      if (garage && !touchesRoadSide(garage, plot)) {
        issues.push({
          code: 'BAD_ADJACENCY',
          levelIndex: 0,
          roomId: garage.id,
          message: 'Parking bay must touch the road-facing buildable boundary.',
        });
      }
      if (utility && kitchen && !conn.get(utility.id)?.has(kitchen.id)) {
        issues.push({
          code: 'BAD_ADJACENCY',
          levelIndex: 0,
          roomId: utility.id,
          message: 'Utility must be adjacent to Kitchen.',
        });
      }
    }

    // Opening sanity
    for (const op of lvl.openings) {
      const owner = roomMap.get(op.roomId);
      if (!owner) {
        issues.push({ code: 'OPENING_INVALID', levelIndex: lvl.index, message: `Opening ${op.id} references missing room.` });
        continue;
      }
      if (op.offset <= 0 || op.offset >= 1 || op.width <= 0) {
        issues.push({ code: 'OPENING_INVALID', levelIndex: lvl.index, roomId: owner.id, message: `Opening ${op.id} has invalid geometry.` });
      }
    }
  }

  // 2. Vertical staircase alignment across all floors
  if (model.levels.length > 1) {
    const stairs = model.levels.map((l) => l.rooms.find((r) => r.type === 'staircase'));
    if (stairs.some((s) => !s)) {
      stairsAligned = false;
      issues.push({
        code: 'STAIR_ALIGNMENT',
        message: 'Every floor in a multi-story building must contain a staircase.',
      });
    } else {
      const ref = stairs[0]!;
      for (let i = 1; i < stairs.length; i++) {
        const s = stairs[i]!;
        if (
          Math.abs(s.x - ref.x) > 0.25 ||
          Math.abs(s.y - ref.y) > 0.25 ||
          Math.abs(s.width - ref.width) > 0.25 ||
          Math.abs(s.depth - ref.depth) > 0.25
        ) {
          stairsAligned = false;
          issues.push({
            code: 'STAIR_ALIGNMENT',
            levelIndex: i,
            roomId: s.id,
            message: `Staircase on ${model.levels[i].name} does not align vertically with Ground Floor staircase.`,
          });
        }
      }
    }
  }

  // 3. Required program fulfillment check
  if (program) {
    const allRooms = model.levels.flatMap((l) => l.rooms);
    const bedCount = allRooms.filter((r) => r.type === 'bedroom' || r.type === 'master_bedroom').length;
    const bathCount = allRooms.filter((r) => r.type === 'bathroom').length;
    if (bedCount < program.totalBedrooms) {
      issues.push({
        code: 'MISSING_REQUIRED_ROOM',
        message: `Generated ${bedCount} bedroom(s), but program requested ${program.totalBedrooms}.`,
      });
    }
    if (bathCount < program.totalBathrooms) {
      issues.push({
        code: 'MISSING_REQUIRED_ROOM',
        message: `Generated ${bathCount} bathroom(s), but program requested ${program.totalBathrooms}.`,
      });
    }
    for (const fl of program.floors) {
      const level = model.levels[fl.levelIndex];
      if (!level) {
        issues.push({ code: 'MISSING_REQUIRED_ROOM', message: `Missing floor ${fl.name}.` });
        continue;
      }
      for (const req of fl.rooms) {
        if (!req.required) continue;
        if (!level.rooms.some((r) => r.type === req.type)) {
          issues.push({
            code: 'MISSING_REQUIRED_ROOM',
            levelIndex: fl.levelIndex,
            message: `${fl.name} is missing required ${req.name} (${req.type}).`,
          });
        }
      }
    }
  }

  return {
    valid: issues.length === 0,
    issues,
    stats: {
      overlapCount,
      outOfBoundsCount,
      unreachableRooms,
      stairsAligned,
      walkthroughBedrooms,
    },
  };
}
