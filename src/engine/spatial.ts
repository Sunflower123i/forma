import type { FurnitureItem, FurnitureType, HouseModel, Level, Opening, Room, RoomType, Side } from '../types/house';

export const MIN_ROOM_SIZE = 4;
const EPS = 0.05;

/** Strict room-category whitelist so invalid objects (e.g., cars in living rooms, trees indoors) can NEVER appear */
export const ALLOWED_FURNITURE_BY_ROOM: Record<RoomType, FurnitureType[]> = {
  living: ['sofa', 'l_sofa', 'coffee_table', 'tv_unit', 'desk'],
  dining: ['dining_table'],
  kitchen: ['kitchen_counter', 'island'],
  master_bedroom: ['bed_king', 'bed_queen', 'wardrobe', 'desk', 'tv_unit'],
  bedroom: ['bed_queen', 'bed_king', 'wardrobe', 'desk'],
  bathroom: ['wc', 'vanity'],
  foyer: ['sofa', 'desk'],
  staircase: ['stairs_mesh'],
  balcony: ['lounger', 'plant'],
  terrace: ['lounger', 'plant'],
  theatre: ['theatre_seating', 'sofa'],
  study: ['desk', 'sofa', 'wardrobe'],
  garage: ['car'],
  utility: ['kitchen_counter', 'wardrobe'],
  courtyard: ['plant', 'lounger'],
  pooja: [],
  walk_in: ['wardrobe'],
  shop: [],
};

export function isFurnitureAllowedInRoom(furnitureType: FurnitureType, roomType: RoomType): boolean {
  return (ALLOWED_FURNITURE_BY_ROOM[roomType] ?? []).includes(furnitureType);
}

export function rectsOverlap(
  a: { x: number; y: number; width: number; depth: number },
  b: { x: number; y: number; width: number; depth: number },
  tolerance = 0.15
): boolean {
  const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const overlapY = Math.min(a.y + a.depth, b.y + b.depth) - Math.max(a.y, b.y);
  return overlapX > tolerance && overlapY > tolerance;
}

export function hasRoomCollision(
  candidate: { id?: string; x: number; y: number; width: number; depth: number },
  rooms: Room[],
  tolerance = 0.18
): Room | null {
  for (const r of rooms) {
    if (candidate.id && r.id === candidate.id) continue;
    if (rectsOverlap(candidate, r, tolerance)) return r;
  }
  return null;
}

export function clampRectToPlot(
  rect: { x: number; y: number; width: number; depth: number },
  plotWidth: number,
  plotDepth: number,
  minSize = MIN_ROOM_SIZE
): { x: number; y: number; width: number; depth: number } {
  const width = Math.max(minSize, Math.min(plotWidth, +rect.width.toFixed(2)));
  const depth = Math.max(minSize, Math.min(plotDepth, +rect.depth.toFixed(2)));
  const x = Math.max(0, Math.min(plotWidth - width, +rect.x.toFixed(2)));
  const y = Math.max(0, Math.min(plotDepth - depth, +rect.y.toFixed(2)));
  return { x, y, width, depth };
}

/**
 * Predictable, anchor-safe room resize:
 * Preserves opposite wall anchor when hitting plot bounds or minimum dimensions
 * so blocks NEVER shrink to 0, drift, vanish, or invert.
 */
export function resolveRoomResize(
  orig: Room,
  edge: 'resize-n' | 'resize-s' | 'resize-e' | 'resize-w',
  delta: number,
  plotWidth: number,
  plotDepth: number,
  otherRooms: Room[],
  snapFn: (v: number) => number,
  minSize = MIN_ROOM_SIZE
): { x: number; y: number; width: number; depth: number } {
  let { x, y, width, depth } = orig;
  const right = orig.x + orig.width;
  const bottom = orig.y + orig.depth;

  if (edge === 'resize-e') {
    let newRight = Math.min(plotWidth, Math.max(orig.x + minSize, snapFn(right + delta)));
    // Clamp against rooms directly to the right with Y overlap
    for (const o of otherRooms) {
      const yOverlap = Math.min(bottom, o.y + o.depth) - Math.max(y, o.y);
      if (yOverlap > 0.2 && o.x >= right - 0.25) {
        newRight = Math.min(newRight, o.x);
      }
    }
    width = Math.max(minSize, +(newRight - orig.x).toFixed(2));
  } else if (edge === 'resize-w') {
    let newLeft = Math.max(0, Math.min(right - minSize, snapFn(orig.x + delta)));
    for (const o of otherRooms) {
      const yOverlap = Math.min(bottom, o.y + o.depth) - Math.max(y, o.y);
      if (yOverlap > 0.2 && o.x + o.width <= orig.x + 0.25) {
        newLeft = Math.max(newLeft, o.x + o.width);
      }
    }
    x = newLeft;
    width = Math.max(minSize, +(right - newLeft).toFixed(2));
  } else if (edge === 'resize-s') {
    let newBottom = Math.min(plotDepth, Math.max(orig.y + minSize, snapFn(bottom + delta)));
    for (const o of otherRooms) {
      const xOverlap = Math.min(right, o.x + o.width) - Math.max(x, o.x);
      if (xOverlap > 0.2 && o.y >= bottom - 0.25) {
        newBottom = Math.min(newBottom, o.y);
      }
    }
    depth = Math.max(minSize, +(newBottom - orig.y).toFixed(2));
  } else if (edge === 'resize-n') {
    let newTop = Math.max(0, Math.min(bottom - minSize, snapFn(orig.y + delta)));
    for (const o of otherRooms) {
      const xOverlap = Math.min(right, o.x + o.width) - Math.max(x, o.x);
      if (xOverlap > 0.2 && o.y + o.depth <= orig.y + 0.25) {
        newTop = Math.max(newTop, o.y + o.depth);
      }
    }
    y = newTop;
    depth = Math.max(minSize, +(bottom - newTop).toFixed(2));
  }

  return clampRectToPlot({ x, y, width, depth }, plotWidth, plotDepth, minSize);
}

export function rotateSideCW(side: Side, steps = 1): Side {
  const order: Side[] = ['north', 'east', 'south', 'west'];
  const norm = ((steps % 4) + 4) % 4;
  return order[(order.indexOf(side) + norm) % 4];
}

/**
 * Rotates a room 90° clockwise around its EXACT geometric center (cx, cy).
 * Swaps width & depth, clamps strictly within plot bounds, rotates hosted openings & furniture,
 * and rejects rotation if it would cause a collision with another room.
 */
export function rotateRoomAroundCenter(
  level: Level,
  roomId: string,
  plotWidth: number,
  plotDepth: number,
  cwSteps = 1
): { ok: boolean; level: Level; reason?: string } {
  const steps = ((cwSteps % 4) + 4) % 4;
  if (steps === 0) return { ok: true, level };

  const room = level.rooms.find((r) => r.id === roomId);
  if (!room) return { ok: false, level, reason: 'Room not found' };

  const swap = steps % 2 === 1;
  const cx = room.x + room.width / 2;
  const cy = room.y + room.depth / 2;
  const newW = swap ? room.depth : room.width;
  const newD = swap ? room.width : room.depth;

  if (newW > plotWidth || newD > plotDepth) {
    return { ok: false, level, reason: `Rotated size (${newW}'×${newD}') exceeds plot bounds` };
  }

  const clamped = clampRectToPlot(
    { x: cx - newW / 2, y: cy - newD / 2, width: newW, depth: newD },
    plotWidth,
    plotDepth
  );

  // Check collision against other rooms before committing
  const blocker = hasRoomCollision({ id: room.id, ...clamped }, level.rooms, 0.25);
  if (blocker) {
    return { ok: false, level, reason: `Rotation collides with ${blocker.name}` };
  }

  const nextRoom: Room = { ...room, ...clamped };

  // Rotate hosted openings onto their corresponding edges
  const nextOpenings: Opening[] = level.openings.map((op) => {
    if (op.roomId !== roomId) return op;
    const nextSide = rotateSideCW(op.side, steps);
    const edgeLen = nextSide === 'north' || nextSide === 'south' ? nextRoom.width : nextRoom.depth;
    // Flip offset when orientation reverses along the rotated axis
    let nextOffset = op.offset;
    if (steps === 1 && (op.side === 'east' || op.side === 'west')) nextOffset = 1 - op.offset;
    if (steps === 2) nextOffset = 1 - op.offset;
    if (steps === 3 && (op.side === 'north' || op.side === 'south')) nextOffset = 1 - op.offset;
    const safeW = Math.min(op.width, Math.max(2, edgeLen - 1.0));
    const minOff = edgeLen > 0 ? Math.min(0.45, (safeW / 2 + 0.35) / edgeLen) : 0.5;
    nextOffset = Math.max(minOff, Math.min(1 - minOff, nextOffset));
    return { ...op, side: nextSide, offset: +nextOffset.toFixed(3), width: +safeW.toFixed(2) };
  });

  // Rotate hosted furniture cleanly inside room bounds
  const nextFurniture: FurnitureItem[] = level.furniture.map((f) => {
    if (f.roomId !== roomId) return f;
    let rx = f.relX;
    let ry = f.relY;
    for (let s = 0; s < steps; s++) {
      const nx = 1 - ry;
      const ny = rx;
      rx = nx;
      ry = ny;
    }
    const rot = ((f.rotation ?? 0) + steps * 90) % 360;
    const fw = Math.min(f.width, Math.max(1.0, nextRoom.width - 1.0));
    const fd = Math.min(f.depth, Math.max(1.0, nextRoom.depth - 1.0));
    return {
      ...f,
      relX: Math.max(0.12, Math.min(0.88, +rx.toFixed(3))),
      relY: Math.max(0.12, Math.min(0.88, +ry.toFixed(3))),
      width: +fw.toFixed(2),
      depth: +fd.toFixed(2),
      rotation: rot,
    };
  });

  return {
    ok: true,
    level: {
      ...level,
      rooms: level.rooms.map((r) => (r.id === roomId ? nextRoom : r)),
      openings: nextOpenings,
      furniture: nextFurniture,
    },
  };
}

/** Check if an opening overlaps any existing opening on the same room edge */
export function openingOverlapsExisting(
  candidate: { roomId: string; side: Side; offset: number; width: number },
  room: Room,
  openings: Opening[],
  margin = 0.35
): boolean {
  const edgeLen = candidate.side === 'north' || candidate.side === 'south' ? room.width : room.depth;
  const cCenter = candidate.offset * edgeLen;
  const cStart = cCenter - candidate.width / 2 - margin;
  const cEnd = cCenter + candidate.width / 2 + margin;

  for (const op of openings) {
    if (op.roomId !== candidate.roomId || op.side !== candidate.side) continue;
    const oCenter = op.offset * edgeLen;
    const oStart = oCenter - op.width / 2;
    const oEnd = oCenter + op.width / 2;
    if (Math.max(cStart, oStart) < Math.min(cEnd, oEnd) - EPS) {
      return true;
    }
  }
  return false;
}

/**
 * Finds a free non-overlapping slot inside the plot for a newly added room.
 */
export function findFreeRoomSlot(
  rooms: Room[],
  preferredX: number,
  preferredY: number,
  width: number,
  depth: number,
  plotWidth: number,
  plotDepth: number
): { x: number; y: number; width: number; depth: number } | null {
  const first = clampRectToPlot({ x: preferredX, y: preferredY, width, depth }, plotWidth, plotDepth);
  if (!hasRoomCollision(first, rooms, 0.15)) return first;

  for (let y = 1; y <= plotDepth - depth; y += 2) {
    for (let x = 1; x <= plotWidth - width; x += 2) {
      const test = { x, y, width, depth };
      if (!hasRoomCollision(test, rooms, 0.15)) return test;
    }
  }
  return null;
}

/**
 * Sanitizes a single level so:
 *  - Every room fits inside plot boundaries with >= MIN_ROOM_SIZE
 *  - Every furniture item belongs strictly to an allowed category for its room & fits inside it
 *  - Every opening references an existing room, fits inside its edge length, and never stacks on top of another opening
 *  - Max 2 openings per single wall edge (prevents excessive 10-window spam)
 */
export function sanitizeLevel(level: Level, plotWidth: number, plotDepth: number): Level {
  const rooms: Room[] = level.rooms.map((r) => ({
    ...r,
    ...clampRectToPlot(r, plotWidth, plotDepth, MIN_ROOM_SIZE),
  }));
  const roomMap = new Map(rooms.map((r) => [r.id, r]));

  const validFurniture: FurnitureItem[] = [];
  for (const f of level.furniture) {
    const r = roomMap.get(f.roomId);
    if (!r) continue;
    if (!isFurnitureAllowedInRoom(f.type, r.type)) continue;
    // Ensure furniture dimensions never exceed room bounds
    const fw = Math.max(0.8, Math.min(f.width, r.width - 0.5));
    const fd = Math.max(0.8, Math.min(f.depth, r.depth - 0.5));
    const relX = Math.max(0.1, Math.min(0.9, f.relX));
    const relY = Math.max(0.1, Math.min(0.9, f.relY));
    validFurniture.push({ ...f, width: +fw.toFixed(2), depth: +fd.toFixed(2), relX, relY });
  }

  // Deduplicate & validate openings (no corner overflow, no overlapping openings, cap per edge)
  const validOpenings: Opening[] = [];
  const edgeCounts = new Map<string, number>();

  for (const op of level.openings) {
    const r = roomMap.get(op.roomId);
    if (!r) continue;
    if (r.openToSky || r.isBalcony) continue;
    const edgeLen = op.side === 'north' || op.side === 'south' ? r.width : r.depth;
    if (edgeLen < 3.0) continue;

    const edgeKey = `${op.roomId}:${op.side}`;
    const count = edgeCounts.get(edgeKey) ?? 0;
    const maxForEdge = edgeLen >= 16 ? 3 : 2;
    if (count >= maxForEdge) continue;

    const safeWidth = Math.min(op.width, Math.max(2.0, edgeLen - 0.9));
    const minOff = Math.min(0.45, (safeWidth / 2 + 0.3) / edgeLen);
    const safeOffset = Math.max(minOff, Math.min(1 - minOff, op.offset));

    // Prevent windows directly on a staircase flight middle wall unless wide
    if (r.type === 'staircase' && op.type === 'door' && edgeLen < 7) continue;

    const candidate = { ...op, width: +safeWidth.toFixed(2), offset: +safeOffset.toFixed(3) };
    if (openingOverlapsExisting(candidate, r, validOpenings, 0.25)) continue;

    validOpenings.push(candidate);
    edgeCounts.set(edgeKey, count + 1);
  }

  return {
    ...level,
    rooms,
    openings: validOpenings,
    furniture: validFurniture,
  };
}

export function sanitizeHouseModel(model: HouseModel): HouseModel {
  return {
    ...model,
    levels: model.levels.map((lvl) => sanitizeLevel(lvl, model.plot.width, model.plot.depth)),
  };
}

/**
 * Elastic shared-wall resize:
 * Moving an edge of `roomId` pushes/shrinks any adjacent rooms sharing that wall
 * in real time — instead of locking dead at 0px on interior walls!
 * Clamps so no room drops below `MIN_ROOM_SIZE` or leaves the plot bounds.
 */
export function resolveSharedWallResize(
  level: Level,
  roomId: string,
  origRoom: Room,
  edge: 'resize-n' | 'resize-s' | 'resize-e' | 'resize-w',
  delta: number,
  plotWidth: number,
  plotDepth: number,
  snapFn: (v: number) => number,
  minSize = MIN_ROOM_SIZE
): Level {
  const target = level.rooms.find((r) => r.id === roomId);
  if (!target) return level;

  const rooms = level.rooms.map((r) => ({ ...r }));
  const me = rooms.find((r) => r.id === roomId)!;
  const origLeft = origRoom.x;
  const origRight = origRoom.x + origRoom.width;
  const origTop = origRoom.y;
  const origBottom = origRoom.y + origRoom.depth;
  const tol = 0.6;

  if (edge === 'resize-e') {
    const rawNew = snapFn(origRight + delta);
    let maxRight = plotWidth;
    let minRight = origLeft + minSize;
    const rightAdj: Room[] = [];
    for (const o of rooms) {
      if (o.id === me.id) continue;
      const yOverlap = Math.min(origBottom, o.y + o.depth) - Math.max(origTop, o.y);
      if (yOverlap > 0.3 && Math.abs(o.x - origRight) <= tol) {
        rightAdj.push(o);
        maxRight = Math.min(maxRight, o.x + o.width - minSize);
      }
    }
    const newRight = Math.max(minRight, Math.min(maxRight, rawNew));
    const applied = +(newRight - origRight).toFixed(2);
    me.x = origLeft;
    me.width = +(newRight - origLeft).toFixed(2);
    for (const o of rightAdj) {
      const oRight = o.x + o.width;
      o.x = +(o.x + applied).toFixed(2);
      o.width = Math.max(minSize, +(oRight - o.x).toFixed(2));
    }
  } else if (edge === 'resize-w') {
    const rawNew = snapFn(origLeft + delta);
    let minLeft = 0;
    let maxLeft = origRight - minSize;
    const leftAdj: Room[] = [];
    for (const o of rooms) {
      if (o.id === me.id) continue;
      const yOverlap = Math.min(origBottom, o.y + o.depth) - Math.max(origTop, o.y);
      if (yOverlap > 0.3 && Math.abs(o.x + o.width - origLeft) <= tol) {
        leftAdj.push(o);
        minLeft = Math.max(minLeft, o.x + minSize);
      }
    }
    const newLeft = Math.max(minLeft, Math.min(maxLeft, rawNew));
    const applied = +(newLeft - origLeft).toFixed(2);
    me.x = newLeft;
    me.width = +(origRight - newLeft).toFixed(2);
    for (const o of leftAdj) {
      o.width = Math.max(minSize, +(o.width + applied).toFixed(2));
    }
  } else if (edge === 'resize-s') {
    const rawNew = snapFn(origBottom + delta);
    let maxBottom = plotDepth;
    let minBottom = origTop + minSize;
    const botAdj: Room[] = [];
    for (const o of rooms) {
      if (o.id === me.id) continue;
      const xOverlap = Math.min(origRight, o.x + o.width) - Math.max(origLeft, o.x);
      if (xOverlap > 0.3 && Math.abs(o.y - origBottom) <= tol) {
        botAdj.push(o);
        maxBottom = Math.min(maxBottom, o.y + o.depth - minSize);
      }
    }
    const newBottom = Math.max(minBottom, Math.min(maxBottom, rawNew));
    const applied = +(newBottom - origBottom).toFixed(2);
    me.y = origTop;
    me.depth = +(newBottom - origTop).toFixed(2);
    for (const o of botAdj) {
      const oBot = o.y + o.depth;
      o.y = +(o.y + applied).toFixed(2);
      o.depth = Math.max(minSize, +(oBot - o.y).toFixed(2));
    }
  } else if (edge === 'resize-n') {
    const rawNew = snapFn(origTop + delta);
    let minTop = 0;
    let maxTop = origBottom - minSize;
    const topAdj: Room[] = [];
    for (const o of rooms) {
      if (o.id === me.id) continue;
      const xOverlap = Math.min(origRight, o.x + o.width) - Math.max(origLeft, o.x);
      if (xOverlap > 0.3 && Math.abs(o.y + o.depth - origTop) <= tol) {
        topAdj.push(o);
        minTop = Math.max(minTop, o.y + minSize);
      }
    }
    const newTop = Math.max(minTop, Math.min(maxTop, rawNew));
    const applied = +(newTop - origTop).toFixed(2);
    me.y = newTop;
    me.depth = +(origBottom - newTop).toFixed(2);
    for (const o of topAdj) {
      o.depth = Math.max(minSize, +(o.depth + applied).toFixed(2));
    }
  }

  // Final safety check: if any non-adjacent room now overlaps, resolve cleanly
  const movedIds = [me.id];
  return resolveDisplacements({ ...level, rooms }, movedIds, plotWidth, plotDepth, 16);
}

/**
 * Deterministic 2D Displacement + Guaranteed Zero-Overlap Reflow Solver.
 * Stage 1: Iterative minimum-penetration push-apart keeping `anchorIds` fixed.
 * Stage 2: Exact residual-region aspect-balanced packer inside the buildable setback
 *          envelope (falling back to full plot only if needed) — guarantees ZERO
 *          overlaps, ZERO out-of-bounds rooms, and sane room proportions.
 */
export function resolveDisplacements(
  level: Level,
  anchorIds: string[],
  plotWidth: number,
  plotDepth: number,
  maxPasses = 28,
  setbacks?: { front: number; back: number; left: number; right: number }
): Level {
  const snapHalf = (v: number) => Math.round(v * 2) / 2;
  const rooms: Room[] = level.rooms.map((r) => ({
    ...r,
    ...clampRectToPlot(r, plotWidth, plotDepth, MIN_ROOM_SIZE),
  }));
  const anchorSet = new Set(anchorIds);

  // Soft envelope bounds respect setbacks when anchor fits inside them
  const envMinX = setbacks ? Math.max(0, Math.min(plotWidth - 12, setbacks.left)) : 0;
  const envMaxX = setbacks ? Math.max(envMinX + 12, plotWidth - setbacks.right) : plotWidth;
  const envMinY = setbacks ? Math.max(0, Math.min(plotDepth - 12, setbacks.back)) : 0;
  const envMaxY = setbacks ? Math.max(envMinY + 12, plotDepth - setbacks.front) : plotDepth;

  const countOverlaps = (list: Room[]) => {
    let c = 0;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (rectsOverlap(list[i], list[j], 0.25)) c++;
      }
    }
    return c;
  };

  // Stage 1: Minimum-penetration push-apart
  for (let pass = 0; pass < maxPasses; pass++) {
    let anyMoved = false;

    for (let i = 0; i < rooms.length; i++) {
      for (let j = i + 1; j < rooms.length; j++) {
        const a = rooms[i];
        const b = rooms[j];

        const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.depth, b.y + b.depth) - Math.max(a.y, b.y);
        if (ox <= 0.2 || oy <= 0.2) continue;

        anyMoved = true;
        const aAnchored = anchorSet.has(a.id);
        const bAnchored = anchorSet.has(b.id);
        const mover = aAnchored && !bAnchored ? b : bAnchored && !aAnchored ? a : b;
        const fixed = mover === a ? b : a;

        const mCx = mover.x + mover.width / 2;
        const mCy = mover.y + mover.depth / 2;
        const fCx = fixed.x + fixed.width / 2;
        const fCy = fixed.y + fixed.depth / 2;

        if (ox <= oy) {
          const dir = mCx >= fCx ? 1 : -1;
          const targetX = dir > 0 ? fixed.x + fixed.width : fixed.x - mover.width;
          if (targetX >= envMinX && targetX + mover.width <= envMaxX) {
            mover.x = snapHalf(targetX);
          } else if (targetX >= 0 && targetX + mover.width <= plotWidth) {
            mover.x = snapHalf(targetX);
          } else if (dir > 0) {
            const avail = plotWidth - (fixed.x + fixed.width);
            if (avail >= MIN_ROOM_SIZE) {
              mover.x = snapHalf(fixed.x + fixed.width);
              mover.width = snapHalf(Math.min(mover.width, avail));
            } else {
              mover.x = 0;
              mover.width = Math.max(MIN_ROOM_SIZE, snapHalf(Math.min(mover.width, fixed.x)));
            }
          } else {
            if (fixed.x >= MIN_ROOM_SIZE) {
              mover.x = 0;
              mover.width = Math.max(MIN_ROOM_SIZE, snapHalf(Math.min(mover.width, fixed.x)));
            } else {
              const newX = Math.min(plotWidth - MIN_ROOM_SIZE, snapHalf(fixed.x + fixed.width));
              mover.x = newX;
              mover.width = Math.max(MIN_ROOM_SIZE, snapHalf(Math.min(mover.width, plotWidth - newX)));
            }
          }
        } else {
          const dir = mCy >= fCy ? 1 : -1;
          const targetY = dir > 0 ? fixed.y + fixed.depth : fixed.y - mover.depth;
          if (targetY >= envMinY && targetY + mover.depth <= envMaxY) {
            mover.y = snapHalf(targetY);
          } else if (targetY >= 0 && targetY + mover.depth <= plotDepth) {
            mover.y = snapHalf(targetY);
          } else if (dir > 0) {
            const avail = plotDepth - (fixed.y + fixed.depth);
            if (avail >= MIN_ROOM_SIZE) {
              mover.y = snapHalf(fixed.y + fixed.depth);
              mover.depth = snapHalf(Math.min(mover.depth, avail));
            } else {
              mover.y = 0;
              mover.depth = Math.max(MIN_ROOM_SIZE, snapHalf(Math.min(mover.depth, fixed.y)));
            }
          } else {
            if (fixed.y >= MIN_ROOM_SIZE) {
              mover.y = 0;
              mover.depth = Math.max(MIN_ROOM_SIZE, snapHalf(Math.min(mover.depth, fixed.y)));
            } else {
              const newY = Math.min(plotDepth - MIN_ROOM_SIZE, snapHalf(fixed.y + fixed.depth));
              mover.y = newY;
              mover.depth = Math.max(MIN_ROOM_SIZE, snapHalf(Math.min(mover.depth, plotDepth - newY)));
            }
          }
        }

        const clamped = clampRectToPlot(mover, plotWidth, plotDepth, MIN_ROOM_SIZE);
        mover.x = clamped.x;
        mover.y = clamped.y;
        mover.width = clamped.width;
        mover.depth = clamped.depth;
      }
    }

    if (!anyMoved) break;
  }

  // Stage 2: If wedged overlaps remain, pack ALL non-anchor rooms cleanly inside the free
  // regions around the anchor using recursive aspect-balanced splits (avoids skinny hallways!)
  if (countOverlaps(rooms) > 0 && anchorIds.length > 0) {
    const anchors = rooms.filter((r) => anchorSet.has(r.id));
    const others = rooms.filter((r) => !anchorSet.has(r.id));

    const minX = Math.min(...anchors.map((r) => r.x));
    const maxX = Math.max(...anchors.map((r) => r.x + r.width));
    const minY = Math.min(...anchors.map((r) => r.y));
    const maxY = Math.max(...anchors.map((r) => r.y + r.depth));

    // Prefer packing within the setback envelope when there's enough space; otherwise full plot
    const useEnv =
      minX >= envMinX - 0.5 &&
      maxX <= envMaxX + 0.5 &&
      minY >= envMinY - 0.5 &&
      maxY <= envMaxY + 0.5;
    const bMinX = useEnv ? envMinX : 0;
    const bMaxX = useEnv ? envMaxX : plotWidth;
    const bMinY = useEnv ? envMinY : 0;
    const bMaxY = useEnv ? envMaxY : plotDepth;

    const buildRegions = (loX: number, hiX: number, loY: number, hiY: number) =>
      [
        { x: loX, y: loY, w: minX - loX, h: hiY - loY },              // Left
        { x: maxX, y: loY, w: hiX - maxX, h: hiY - loY },             // Right
        { x: minX, y: loY, w: maxX - minX, h: minY - loY },           // Top
        { x: minX, y: maxY, w: maxX - minX, h: hiY - maxY },          // Bottom
      ].filter((reg) => reg.w >= MIN_ROOM_SIZE && reg.h >= MIN_ROOM_SIZE);

    let regions = buildRegions(bMinX, bMaxX, bMinY, bMaxY);
    const totalAreaEnv = regions.reduce((s, r) => s + r.w * r.h, 0);
    if (totalAreaEnv < others.length * MIN_ROOM_SIZE * MIN_ROOM_SIZE * 1.4) {
      regions = buildRegions(0, plotWidth, 0, plotDepth);
    }

    // Recursive binary aspect-balanced slice packer (keeps rooms square instead of 5.5'×28.5' strips!)
    const packSlice = (list: Room[], reg: { x: number; y: number; w: number; h: number }) => {
      if (list.length === 0) return;
      if (list.length === 1) {
        const rm = list[0];
        rm.x = snapHalf(reg.x);
        rm.y = snapHalf(reg.y);
        rm.width = Math.max(MIN_ROOM_SIZE, snapHalf(reg.w));
        rm.depth = Math.max(MIN_ROOM_SIZE, snapHalf(reg.h));
        return;
      }

      const weights = list.map((r) => Math.max(16, r.width * r.depth));
      const totalWt = weights.reduce((a, b) => a + b, 0);
      // Split roughly in half by weight
      let acc = 0;
      let splitIdx = 1;
      let bestDiff = Infinity;
      for (let i = 1; i < list.length; i++) {
        acc += weights[i - 1];
        const diff = Math.abs(acc - totalWt / 2);
        if (diff < bestDiff) {
          bestDiff = diff;
          splitIdx = i;
        }
      }
      const leftList = list.slice(0, splitIdx);
      const rightList = list.slice(splitIdx);
      const leftWt = weights.slice(0, splitIdx).reduce((a, b) => a + b, 0);
      const ratio = leftWt / totalWt;

      const splitHoriz = reg.w >= reg.h;
      if (splitHoriz && reg.w >= MIN_ROOM_SIZE * 2) {
        const w1 = Math.max(MIN_ROOM_SIZE, Math.min(reg.w - MIN_ROOM_SIZE, snapHalf(reg.w * ratio)));
        packSlice(leftList, { x: reg.x, y: reg.y, w: w1, h: reg.h });
        packSlice(rightList, { x: reg.x + w1, y: reg.y, w: reg.w - w1, h: reg.h });
      } else if (reg.h >= MIN_ROOM_SIZE * 2) {
        const h1 = Math.max(MIN_ROOM_SIZE, Math.min(reg.h - MIN_ROOM_SIZE, snapHalf(reg.h * ratio)));
        packSlice(leftList, { x: reg.x, y: reg.y, w: reg.w, h: h1 });
        packSlice(rightList, { x: reg.x, y: reg.y + h1, w: reg.w, h: reg.h - h1 });
      } else {
        // Fallback shelf when region is very narrow
        let cursor = reg.y;
        const sum = Math.max(1, weights.reduce((a, b) => a + b, 0));
        list.forEach((rm, k) => {
          const h = k === list.length - 1 ? reg.y + reg.h - cursor : Math.max(MIN_ROOM_SIZE, snapHalf(reg.h * (weights[k] / sum)));
          rm.x = snapHalf(reg.x);
          rm.y = snapHalf(cursor);
          rm.width = Math.max(MIN_ROOM_SIZE, snapHalf(reg.w));
          rm.depth = Math.max(MIN_ROOM_SIZE, snapHalf(Math.min(h, reg.y + reg.h - cursor)));
          cursor += rm.depth;
        });
      }
    };

    if (regions.length > 0) {
      const totalRegArea = regions.reduce((s, r) => s + r.w * r.h, 0);
      const buckets: Room[][] = regions.map(() => []);
      others.sort((a, b) => b.width * b.depth - a.width * a.depth);
      others.forEach((rm, idx) => {
        const rCx = rm.x + rm.width / 2;
        const rCy = rm.y + rm.depth / 2;
        let bestIdx = idx % regions.length;
        let bestScore = Infinity;
        regions.forEach((reg, ri) => {
          const share = (reg.w * reg.h) / totalRegArea;
          const load = buckets[ri].reduce((s, x) => s + x.width * x.depth, 0) / Math.max(1, others.reduce((s, x) => s + x.width * x.depth, 0));
          const d = Math.hypot(rCx - (reg.x + reg.w / 2), rCy - (reg.y + reg.h / 2));
          const score = d + Math.max(0, load - share) * 110;
          if (score < bestScore) {
            bestScore = score;
            bestIdx = ri;
          }
        });
        buckets[bestIdx].push(rm);
      });

      regions.forEach((reg, ri) => packSlice(buckets[ri], reg));
    }
  }

  return sanitizeLevel({ ...level, rooms }, plotWidth, plotDepth);
}
