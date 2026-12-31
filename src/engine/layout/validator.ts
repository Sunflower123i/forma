import { hasRoomCollision, rectsOverlap } from '../spatial';
import type { PlotAnalysis } from '../plot';
import type { HouseModel, Level, Opening, Room, Side } from '../../types/house';
import { ROOM_SPECS } from './program';
import type { GeneratorConfig, LayoutProgram, ValidationIssue, ValidationResult } from './types';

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
 * Checks whether a room touches a given buildable boundary side.
 */
export function touchesBoundarySide(room: Room, plot: PlotAnalysis, side: Side): boolean {
  const b = plot.buildable;
  if (side === 'south') return Math.abs(room.y + room.depth - (b.y + b.depth)) <= 0.6;
  if (side === 'north') return Math.abs(room.y - b.y) <= 0.6;
  if (side === 'east') return Math.abs(room.x + room.width - (b.x + b.width)) <= 0.6;
  return Math.abs(room.x - b.x) <= 0.6;
}

/**
 * Checks whether a room touches the road-facing buildable boundary.
 */
function touchesRoadSide(room: Room, plot: PlotAnalysis): boolean {
  return touchesBoundarySide(room, plot, plot.roadSide);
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
export function buildPortalGraph(level: Level): Map<string, Set<string>> {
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
  program?: LayoutProgram,
  cfg?: GeneratorConfig
): ValidationResult {
  const issues: ValidationIssue[] = [];
  let overlapCount = 0;
  let outOfBoundsCount = 0;
  const unreachableRooms: string[] = [];
  const walkthroughBedrooms: string[] = [];
  let stairsAligned = true;

  const b = plot.buildable;
  const isCommercial = Boolean(program?.isCommercial || model.levels[0]?.rooms.some((r) => r.type === 'shop'));

  // 1. Validate each floor independently
  for (const lvl of model.levels) {
    const roomMap = new Map(lvl.rooms.map((r) => [r.id, r]));
    const isCommercialGround = isCommercial && lvl.index === 0;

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
      /**
       * FORMA room-specific proportion & functional sizing heuristics (anchored to ROOM_SPECS):
       * - Functional concerns: service rooms (bathroom/utility/pooja/walk_in) > 1.15 * maxAspect or > 2.2 * prefArea,
       *   or kitchens > 2.4 * prefArea.
       * - Architectural quality warnings: habitable rooms > 1.35 * maxAspect, or secondary spaces
       *   (guest/bedroom/study/foyer) > 2.4 * prefArea.
       */
      const maxSide = Math.max(r.width, r.depth);
      const aspect = maxSide / Math.max(0.5, minSide);
      const isServiceSpace = r.type === 'bathroom' || r.type === 'utility' || r.type === 'pooja' || r.type === 'walk_in';
      const aspectLimit = isServiceSpace ? spec.maxAspect * 1.15 : spec.maxAspect * 1.35;
      if (!r.isBalcony && aspect > aspectLimit) {
        issues.push({
          code: 'POOR_PROPORTION',
          severity: 'warning',
          category: isServiceSpace ? 'functional' : 'architectural_quality',
          levelIndex: lvl.index,
          roomId: r.id,
          message: `${r.name} has an elongated aspect ratio (${aspect.toFixed(1)}:1 vs FORMA heuristic <= ${aspectLimit.toFixed(1)}:1) on ${lvl.name}.`,
          recommendation: isServiceSpace
            ? 'Cap service-room depth or widen its narrow side to avoid bowling-alley usability issues.'
            : 'Rebalance room width and depth so furniture layout remains functional.',
        });
      }
      const prefArea = spec.preferredWidth * spec.preferredDepth;
      const isSecondarySpace = r.type === 'bedroom' || r.type === 'study' || r.type === 'foyer';
      const areaCapMult = isServiceSpace ? 2.2 : 2.4;
      if ((isServiceSpace || isSecondarySpace || r.type === 'kitchen') && area > prefArea * areaCapMult) {
        issues.push({
          code: 'POOR_PROPORTION',
          severity: 'warning',
          category: isServiceSpace || r.type === 'kitchen' ? 'functional' : 'architectural_quality',
          levelIndex: lvl.index,
          roomId: r.id,
          message: `${r.name} (${Math.round(area)} sq.ft) is oversized relative to FORMA's ${r.type} target (~${Math.round(prefArea)} sq.ft) on ${lvl.name}.`,
          recommendation: 'Reallocate excess floor area to living, dining, or outdoor space.',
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

      // Check portal reachability (actual doors/arches) ignoring open garages, courtyards & road-facing shops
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
        if (isCommercialGround && r.type === 'shop') continue;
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
      // Prevent routing through private rooms (bedrooms), service spaces (kitchen/bath/utility), or open-to-sky voids
      const isNonCirculationTransit = (t: Room['type'], openToSky?: boolean) =>
        Boolean(openToSky) ||
        t === 'bedroom' ||
        t === 'master_bedroom' ||
        t === 'bathroom' ||
        t === 'kitchen' ||
        t === 'utility' ||
        t === 'walk_in';

      while (sQueue.length > 0) {
        const cur = sQueue.shift()!;
        const curRoom = roomMap.get(cur);
        if (cur !== startRoom.id && curRoom && isNonCirculationTransit(curRoom.type, curRoom.openToSky)) {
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
            message: `${r.name} is only accessible through a kitchen, service space, or another private room on ${lvl.name}.`,
          });
        }
      }
    }

    // Commercial ground-floor validations (shops, shutters, independent residential entry & stair access)
    if (isCommercialGround) {
      const shops = lvl.rooms.filter((r) => r.type === 'shop');
      const foyer = lvl.rooms.find((r) => r.type === 'foyer');
      const stair = lvl.rooms.find((r) => r.type === 'staircase');
      const garage = lvl.rooms.find((r) => r.type === 'garage');
      const expectedShops = program?.shopCount ?? shops.length;
      const requireShutters = program?.requiresShutters !== false;
      const requireIndep = program?.independentResidentialEntry !== false;

      if (shops.length !== expectedShops) {
        issues.push({
          code: 'COMMERCIAL_REQUIREMENT',
          levelIndex: 0,
          message: `Expected ${expectedShops} commercial shop(s) on ground floor, got ${shops.length}.`,
        });
      }
      for (const shop of shops) {
        if (!touchesRoadSide(shop, plot)) {
          issues.push({
            code: 'COMMERCIAL_REQUIREMENT',
            levelIndex: 0,
            roomId: shop.id,
            message: `${shop.name} must touch the road-facing boundary for customer access.`,
          });
        }
        const roadOps = lvl.openings.filter((o) => o.roomId === shop.id && o.side === plot.roadSide);
        if (requireShutters) {
          const shutter = roadOps.find((o) => o.type === 'shutter' && o.width >= 6.0 - 0.1 && o.height >= 7.0 && o.sillHeight === 0);
          if (!shutter) {
            issues.push({
              code: 'COMMERCIAL_REQUIREMENT',
              levelIndex: 0,
              roomId: shop.id,
              message: `${shop.name} is missing a road-facing roller shutter opening.`,
            });
          }
        } else if (!roadOps.some((o) => o.type === 'door' || o.type === 'sliding_door' || o.type === 'shutter')) {
          issues.push({
            code: 'COMMERCIAL_REQUIREMENT',
            levelIndex: 0,
            roomId: shop.id,
            message: `${shop.name} is missing a road-facing entrance opening.`,
          });
        }
      }
      if (requireIndep) {
        if (!foyer || !touchesRoadSide(foyer, plot)) {
          issues.push({
            code: 'COMMERCIAL_REQUIREMENT',
            levelIndex: 0,
            roomId: foyer?.id,
            message: 'Independent residential lobby must touch the road-facing boundary.',
          });
        } else {
          const hasRoadDoor = lvl.openings.some(
            (o) => o.roomId === foyer.id && o.side === plot.roadSide && (o.type === 'door' || o.type === 'arch' || o.type === 'sliding_door')
          );
          if (!hasRoadDoor) {
            issues.push({
              code: 'COMMERCIAL_REQUIREMENT',
              levelIndex: 0,
              roomId: foyer.id,
              message: 'Residential lobby is missing its independent road-facing entrance door.',
            });
          }
          // Verify foyer reaches staircase via portals WITHOUT entering any shop
          if (stair) {
            const shopIds = new Set(shops.map((s) => s.id));
            const seen = new Set<string>([foyer.id]);
            const q = [foyer.id];
            while (q.length > 0) {
              const cur = q.shift()!;
              for (const nxt of portals.get(cur) ?? []) {
                if (shopIds.has(nxt) || seen.has(nxt)) continue;
                seen.add(nxt);
                q.push(nxt);
              }
            }
            if (!seen.has(stair.id)) {
              issues.push({
                code: 'COMMERCIAL_REQUIREMENT',
                levelIndex: 0,
                roomId: stair.id,
                message: 'Staircase must be accessible from the residential lobby without entering any shop.',
              });
            }
          }
          // Ensure no shop has an internal doorway into residential lobby/staircase or another shop
          for (const shop of shops) {
            for (const nxt of portals.get(shop.id) ?? []) {
              const target = roomMap.get(nxt);
              if (target && (target.type === 'foyer' || target.type === 'staircase')) {
                issues.push({
                  code: 'COMMERCIAL_REQUIREMENT',
                  levelIndex: 0,
                  roomId: shop.id,
                  message: `${shop.name} must not open directly into the independent residential ${target.name}.`,
                });
              } else if (target && target.type === 'shop') {
                issues.push({
                  code: 'COMMERCIAL_REQUIREMENT',
                  levelIndex: 0,
                  roomId: shop.id,
                  message: `${shop.name} must not require pass-through access via ${target.name}.`,
                });
              }
            }
          }
        }
      }
      // Verify service WC is reachable from commercial lobby without crossing a shop
      const serviceWc = lvl.rooms.find((r) => r.type === 'bathroom');
      if (serviceWc && foyer) {
        const shopIds = new Set(shops.map((s) => s.id));
        const seen = new Set<string>([foyer.id]);
        const q = [foyer.id];
        while (q.length > 0) {
          const cur = q.shift()!;
          for (const nxt of portals.get(cur) ?? []) {
            if (shopIds.has(nxt) || seen.has(nxt)) continue;
            seen.add(nxt);
            q.push(nxt);
          }
        }
        if (!seen.has(serviceWc.id)) {
          issues.push({
            code: 'COMMERCIAL_REQUIREMENT',
            levelIndex: 0,
            roomId: serviceWc.id,
            message: `${serviceWc.name} must be accessible from ${foyer.name} without passing through a shop.`,
          });
        }
      }
      if (garage && !touchesRoadSide(garage, plot)) {
        issues.push({
          code: 'BAD_ADJACENCY',
          levelIndex: 0,
          roomId: garage.id,
          message: 'Parking bay must touch the road-facing buildable boundary.',
        });
      }
    }

    // Corner dual-frontage validation across all typologies: verify actual flank-boundary opening on exposed wall
    if (lvl.index === 0 && cfg?.plotCondition === 'corner') {
      const flanks: Side[] = plot.roadSide === 'north' || plot.roadSide === 'south' ? ['east', 'west'] : ['north', 'south'];
      const hasFlankAccess = lvl.openings.some((o) => {
        if (!flanks.includes(o.side)) return false;
        if (o.type !== 'door' && o.type !== 'sliding_door' && o.type !== 'shutter') return false;
        const owner = roomMap.get(o.roomId);
        if (!owner || !touchesBoundarySide(owner, plot, o.side)) return false;
        return getExposedRoomSides(owner, lvl.rooms, 1.5).some((e) => e.side === o.side);
      });
      if (!hasFlankAccess) {
        issues.push({
          code: 'COMMERCIAL_REQUIREMENT',
          levelIndex: 0,
          message: 'Corner plot layout must activate the secondary flank road with an opening on an exposed flank-facing wall.',
          recommendation: 'Place a secondary entrance or display opening on a room touching the flank road boundary.',
        });
      }
    }

    // Required adjacencies on primary residential floor (floor 0 for homes, floor 1 for commercial+residential; none for pure commercial)
    const primaryResIndex = program?.isPureCommercial ? -1 : isCommercial ? 1 : 0;
    if (lvl.index === primaryResIndex) {
      const kitchen = lvl.rooms.find((r) => r.type === 'kitchen');
      const dining = lvl.rooms.find((r) => r.type === 'dining');
      const living = lvl.rooms.find((r) => r.type === 'living');
      const garage = lvl.rooms.find((r) => r.type === 'garage');
      const utility = lvl.rooms.find((r) => r.type === 'utility');

      if (kitchen && dining && !conn.get(kitchen.id)?.has(dining.id)) {
        issues.push({
          code: 'BAD_ADJACENCY',
          levelIndex: lvl.index,
          roomId: kitchen.id,
          message: 'Kitchen must share an edge with Dining Hall.',
        });
      }
      if (living && dining && !conn.get(living.id)?.has(dining.id)) {
        issues.push({
          code: 'BAD_ADJACENCY',
          levelIndex: lvl.index,
          roomId: living.id,
          message: 'Living Room must connect directly to Dining Hall.',
        });
      }
      if (lvl.index === 0 && garage && !touchesRoadSide(garage, plot)) {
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
          levelIndex: lvl.index,
          roomId: utility.id,
          message: 'Utility must be adjacent to Kitchen.',
        });
      }
    }

    // Multi-unit rental independence: every unit's living room must connect directly to shared stair/entry without crossing another unit,
    // no cross-unit private doorways may exist, and each unit's rooms must be internally connected.
    if (program?.isRentalMultiUnit) {
      const hub = lvl.rooms.find((r) => r.type === 'staircase') ?? lvl.rooms.find((r) => r.type === 'foyer');
      const unitLivings = lvl.rooms.filter((r) => r.type === 'living');
      if (hub && unitLivings.length >= 2) {
        const hubNeighbors = portals.get(hub.id) ?? new Set<string>();
        for (const ul of unitLivings) {
          if (!hubNeighbors.has(ul.id)) {
            issues.push({
              code: 'COMMERCIAL_REQUIREMENT',
              levelIndex: lvl.index,
              roomId: ul.id,
              message: `${ul.name} must have an independent doorway directly off ${hub.name}.`,
            });
          }
          const prefix = ul.name.match(/^(Unit \d+)\s/)?.[1];
          if (prefix) {
            const unitRooms = lvl.rooms.filter((r) => r.name.startsWith(`${prefix} `));
            const unitIds = new Set(unitRooms.map((r) => r.id));
            const seen = new Set<string>([ul.id]);
            const q = [ul.id];
            while (q.length > 0) {
              const cur = q.shift()!;
              for (const nxt of portals.get(cur) ?? []) {
                if (!unitIds.has(nxt)) {
                  const target = roomMap.get(nxt);
                  const targetPrefix = target?.name.match(/^(Unit \d+)\s/)?.[1];
                  if (targetPrefix && targetPrefix !== prefix) {
                    issues.push({
                      code: 'COMMERCIAL_REQUIREMENT',
                      levelIndex: lvl.index,
                      roomId: cur,
                      message: `Cross-unit private doorway detected between ${prefix} and ${targetPrefix} on ${lvl.name}.`,
                    });
                  }
                  continue;
                }
                if (!seen.has(nxt)) {
                  seen.add(nxt);
                  q.push(nxt);
                }
              }
            }
            for (const ur of unitRooms) {
              if (!seen.has(ur.id)) {
                issues.push({
                  code: 'UNREACHABLE_ROOM',
                  levelIndex: lvl.index,
                  roomId: ur.id,
                  message: `${ur.name} is not internally connected to ${ul.name} on ${lvl.name}.`,
                });
              }
            }
          }
        }
      }
    }

    // Opening geometry, wall bounds, exterior shutter check & overlap sanity
    const openingsByWall = new Map<string, Array<{ id: string; start: number; end: number }>>();
    for (const op of lvl.openings) {
      const owner = roomMap.get(op.roomId);
      if (!owner) {
        issues.push({ code: 'OPENING_INVALID', levelIndex: lvl.index, openingId: op.id, message: `Opening ${op.id} references missing room.` });
        continue;
      }
      if (op.offset <= 0 || op.offset >= 1 || op.width <= 0) {
        issues.push({ code: 'OPENING_INVALID', levelIndex: lvl.index, roomId: owner.id, openingId: op.id, message: `Opening ${op.id} has invalid geometry.` });
        continue;
      }
      const edgeLen = op.side === 'north' || op.side === 'south' ? owner.width : owner.depth;
      const center = op.offset * edgeLen;
      const s = center - op.width / 2;
      const e = center + op.width / 2;
      if (s < -0.1 || e > edgeLen + 0.1) {
        issues.push({
          code: 'OPENING_INVALID',
          levelIndex: lvl.index,
          roomId: owner.id,
          openingId: op.id,
          message: `Opening ${op.id} (${op.type}) extends beyond ${owner.name}'s ${op.side} wall (${edgeLen.toFixed(1)}').`,
        });
      }
      if (op.type === 'shutter' || op.type === 'window') {
        const isExposed = getExposedRoomSides(owner, lvl.rooms, 1.5).some((ex) => ex.side === op.side);
        if (!isExposed) {
          issues.push({
            code: 'OPENING_INVALID',
            category: 'geometric',
            levelIndex: lvl.index,
            roomId: owner.id,
            openingId: op.id,
            message: `${op.type === 'shutter' ? 'Roller shutter' : 'Window'} ${op.id} on ${owner.name} is placed on an internal partition rather than an exposed exterior or courtyard wall.`,
          });
        }
      }
      const wallKey = `${owner.id}:${op.side}`;
      const list = openingsByWall.get(wallKey) ?? [];
      for (const prev of list) {
        if (Math.min(e, prev.end) - Math.max(s, prev.start) > 0.05) {
          issues.push({
            code: 'OPENING_INVALID',
            levelIndex: lvl.index,
            roomId: owner.id,
            openingId: op.id,
            message: `Opening ${op.id} overlaps opening ${prev.id} on ${owner.name} (${op.side} wall).`,
          });
          break;
        }
      }
      list.push({ id: op.id, start: s, end: e });
      openingsByWall.set(wallKey, list);
    }

    // 1b. Door-swing clearance vs furniture & overlapping door swings inside each room
    const swingBox = (owner: Room, op: Opening) => {
      const len = op.side === 'north' || op.side === 'south' ? owner.width : owner.depth;
      const cx = owner.x + (op.side === 'north' || op.side === 'south' ? op.offset * len : op.side === 'west' ? op.width / 2 : owner.width - op.width / 2);
      const cy = owner.y + (op.side === 'east' || op.side === 'west' ? op.offset * len : op.side === 'north' ? op.width / 2 : owner.depth - op.width / 2);
      return { x: cx - op.width / 2, y: cy - op.width / 2, width: op.width, depth: op.width };
    };
    for (const r of lvl.rooms) {
      const inDoors = lvl.openings.filter((o) => o.roomId === r.id && o.type === 'door' && !(o.swing ?? 'in-left').startsWith('out'));
      const boxes = inDoors.map((d) => ({ op: d, box: swingBox(r, d) }));
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          if (rectsOverlap(boxes[i].box, boxes[j].box, 0.25)) {
            issues.push({
              code: 'OPENING_INVALID',
              severity: 'warning',
              category: 'functional',
              levelIndex: lvl.index,
              roomId: r.id,
              openingId: boxes[i].op.id,
              message: `Door swings in ${r.name} overlap between ${boxes[i].op.id} and ${boxes[j].op.id} on ${lvl.name}.`,
              recommendation: 'Flip one door swing or separate doorway offsets.',
            });
          }
        }
        const furns = lvl.furniture.filter((f) => f.roomId === r.id);
        for (const f of furns) {
          const fBox = {
            x: r.x + f.relX * r.width - f.width / 2,
            y: r.y + f.relY * r.depth - f.depth / 2,
            width: f.width,
            depth: f.depth,
          };
          if (rectsOverlap(boxes[i].box, fBox, 0.25)) {
            issues.push({
              code: 'POOR_PROPORTION',
              severity: 'warning',
              category: 'functional',
              levelIndex: lvl.index,
              roomId: r.id,
              openingId: boxes[i].op.id,
              message: `Door ${boxes[i].op.id} swing in ${r.name} conflicts with ${f.type} clearance on ${lvl.name}.`,
              recommendation: 'Reposition furniture or reverse door swing direction.',
            });
            break;
          }
        }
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
      for (const s of stairs) {
        if (!s) continue;
        const longSpan = Math.max(s.width, s.depth);
        if (longSpan < 9.0) {
          issues.push({
            code: 'STAIR_ALIGNMENT',
            severity: 'warning',
            category: 'functional',
            roomId: s.id,
            message: `${s.name} clear run/landing span (${longSpan.toFixed(1)}') is below FORMA's 9.0' usability heuristic.`,
            recommendation: 'Lengthen staircase bay for comfortable tread run and landing clearance (verify local code).',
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

  // 4. Irregular plot approximation disclosure (warning, non-blocking)
  if (cfg?.plotCondition === 'irregular') {
    issues.push({
      code: 'IRREGULAR_PLOT_APPROXIMATION',
      severity: 'warning',
      message:
        'Irregular plot boundary is approximated as an inscribed rectangular buildable envelope; polygon-boundary compliance is not verified.',
      recommendation: 'Verify final footprint against the actual site survey polygon before construction.',
    });
  }

  return {
    valid: issues.every((i) => (i.severity ?? 'critical') !== 'critical'),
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
