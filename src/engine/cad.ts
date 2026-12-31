import { buildConnectivityGraph, buildLevelAdjacencies } from './layout/validator';
import { MIN_ROOM_SIZE, rectsOverlap } from './spatial';
import { ROOM_META } from '../lib/units';
import type {
  DerivedWall,
  HouseModel,
  Level,
  Opening,
  OpeningSwing,
  OpeningType,
  Room,
  RoomType,
  Side,
} from '../types/house';

export type ResizeHandle = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

export interface Rect {
  x: number;
  y: number;
  width: number;
  depth: number;
}

export interface SnapConfig {
  enabled: boolean;
  gridSpacing: number;
  snapToRooms: boolean;
  roomSnapThreshold?: number;
}

export interface SnapGuide {
  orientation: 'x' | 'y';
  pos: number;
  label?: string;
}

export type CadIssueCode =
  | 'LOCKED'
  | 'OUT_OF_BOUNDS'
  | 'SETBACK'
  | 'MIN_SIZE'
  | 'MAX_SIZE'
  | 'OVERLAP'
  | 'STAIR_ALIGN'
  | 'CIRCULATION'
  | 'EXTERIOR_REQUIRED'
  | 'OPENING_BOUNDS'
  | 'OPENING_OVERLAP'
  | 'OPEN_ZONE'
  | 'WALL_TOO_SHORT'
  | 'NOT_FOUND'
  | 'LAST_ROOM';

export interface CadValidationIssue {
  code: CadIssueCode;
  severity: 'error' | 'warning';
  message: string;
  conflictingRoomIds?: string[];
  conflictingOpeningIds?: string[];
  suggestion?: string;
}

export interface RoomDimensionLimits {
  minWidth: number;
  minDepth: number;
  maxWidth: number;
  maxDepth: number;
  minArea: number;
}

export interface RoomEditValidation {
  ok: boolean;
  rect: Rect;
  errors: CadValidationIssue[];
  warnings: CadValidationIssue[];
  conflictingRoomIds: string[];
  sharedRoomIds: string[];
  suggestedRect?: Rect;
}

export interface OpeningEditValidation {
  ok: boolean;
  errors: CadValidationIssue[];
  warnings: CadValidationIssue[];
  conflictingOpeningIds: string[];
  conflictingRoomIds: string[];
  suggestedOffset?: number;
  suggestedWidth?: number;
}

export const GRID_SPACING_OPTIONS = [0.25, 0.5, 1, 2] as const;
export const DEFAULT_GRID_SPACING = 0.5;
export const DEFAULT_SNAP_CONFIG: SnapConfig = {
  enabled: true,
  gridSpacing: DEFAULT_GRID_SPACING,
  snapToRooms: true,
  roomSnapThreshold: 0.45,
};

const EDGE_TOL = 0.16;
const OPENING_MARGIN = 0.25;
const OPENING_GAP = 0.2;

const MAX_DIM_BY_TYPE: Record<RoomType, number> = {
  living: 38,
  dining: 28,
  kitchen: 24,
  master_bedroom: 30,
  bedroom: 26,
  bathroom: 16,
  foyer: 20,
  staircase: 16,
  balcony: 44,
  terrace: 54,
  theatre: 32,
  study: 24,
  garage: 32,
  utility: 16,
  courtyard: 32,
  pooja: 14,
  walk_in: 16,
  shop: 36,
};

const OPENING_WIDTH_LIMITS: Record<OpeningType, { min: number; max: number; defaultW: number; defaultH: number; defaultSill: number }> = {
  door: { min: 2.5, max: 4.5, defaultW: 3.0, defaultH: 7.5, defaultSill: 0 },
  window: { min: 1.5, max: 10.0, defaultW: 4.5, defaultH: 5.0, defaultSill: 2.5 },
  sliding_door: { min: 4.0, max: 12.0, defaultW: 6.5, defaultH: 8.0, defaultSill: 0 },
  arch: { min: 2.5, max: 10.0, defaultW: 4.0, defaultH: 7.5, defaultSill: 0 },
  shutter: { min: 6.0, max: 14.0, defaultW: 8.5, defaultH: 8.5, defaultSill: 0 },
};

export const SWING_CYCLE: OpeningSwing[] = ['in-left', 'in-right', 'out-right', 'out-left'];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function getBuildableBounds(model: Pick<HouseModel, 'plot' | 'setbacks'>): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  depth: number;
} {
  const minX = model.setbacks.left;
  const minY = model.setbacks.back;
  const maxX = model.plot.width - model.setbacks.right;
  const maxY = model.plot.depth - model.setbacks.front;
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(0, maxX - minX),
    depth: Math.max(0, maxY - minY),
  };
}

export function getRoomDimensionLimits(
  type: RoomType,
  model: Pick<HouseModel, 'plot' | 'setbacks'>
): RoomDimensionLimits {
  const meta = ROOM_META[type];
  const buildable = getBuildableBounds(model);
  const typeMax = MAX_DIM_BY_TYPE[type] ?? 32;
  const minDim = Math.max(MIN_ROOM_SIZE, meta.minWidth);
  return {
    minWidth: minDim,
    minDepth: minDim,
    maxWidth: Math.max(minDim, Math.min(typeMax, buildable.width)),
    maxDepth: Math.max(minDim, Math.min(typeMax, buildable.depth)),
    minArea: meta.minArea,
  };
}

export function getOpeningLimits(type: OpeningType) {
  return OPENING_WIDTH_LIMITS[type];
}

export function snapValue(value: number, spacing: number, enabled = true): number {
  if (!enabled || spacing <= 0) return round2(value);
  return round2(Math.round(value / spacing) * spacing);
}

function findBestAxisSnap(
  candidates: number[],
  targets: Array<{ pos: number; label?: string }>,
  threshold: number
): { delta: number; guide: SnapGuide | null } {
  let bestDist = threshold + 1e-6;
  let bestDelta = 0;
  let bestTarget: { pos: number; label?: string } | null = null;
  for (const c of candidates) {
    for (const t of targets) {
      const d = Math.abs(t.pos - c);
      if (d < bestDist) {
        bestDist = d;
        bestDelta = t.pos - c;
        bestTarget = t;
      }
    }
  }
  return {
    delta: bestTarget ? round2(bestDelta) : 0,
    guide: bestTarget ? { orientation: 'x', pos: round2(bestTarget.pos), label: bestTarget.label } : null,
  };
}

function collectSnapTargets(
  rooms: Room[],
  excludeIds: Set<string>,
  model: Pick<HouseModel, 'plot' | 'setbacks'>
): { xs: Array<{ pos: number; label?: string }>; ys: Array<{ pos: number; label?: string }> } {
  const b = getBuildableBounds(model);
  const xs: Array<{ pos: number; label?: string }> = [
    { pos: b.minX, label: 'SETBACK' },
    { pos: b.maxX, label: 'SETBACK' },
  ];
  const ys: Array<{ pos: number; label?: string }> = [
    { pos: b.minY, label: 'SETBACK' },
    { pos: b.maxY, label: 'SETBACK' },
  ];
  for (const r of rooms) {
    if (excludeIds.has(r.id)) continue;
    xs.push({ pos: r.x }, { pos: r.x + r.width });
    ys.push({ pos: r.y }, { pos: r.y + r.depth });
  }
  return { xs, ys };
}

export function snapRoomMove(
  orig: Rect,
  dx: number,
  dy: number,
  rooms: Room[],
  excludeIds: string[],
  model: Pick<HouseModel, 'plot' | 'setbacks'>,
  snap: SnapConfig
): { rect: Rect; guides: SnapGuide[] } {
  let x = snapValue(orig.x + dx, snap.gridSpacing, snap.enabled);
  let y = snapValue(orig.y + dy, snap.gridSpacing, snap.enabled);
  const guides: SnapGuide[] = [];

  if (snap.snapToRooms) {
    const threshold = snap.roomSnapThreshold ?? Math.max(0.35, snap.gridSpacing * 0.85);
    const { xs, ys } = collectSnapTargets(rooms, new Set(excludeIds), model);
    const snapX = findBestAxisSnap([x, x + orig.width], xs, threshold);
    if (snapX.guide) {
      x = round2(x + snapX.delta);
      guides.push({ ...snapX.guide, orientation: 'x' });
    }
    const snapY = findBestAxisSnap([y, y + orig.depth], ys, threshold);
    if (snapY.guide) {
      y = round2(y + snapY.delta);
      guides.push({ ...snapY.guide, orientation: 'y' });
    }
  }

  return {
    rect: { x, y, width: orig.width, depth: orig.depth },
    guides,
  };
}

export function computeResizedRect(
  orig: Rect,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  rooms: Room[],
  excludeId: string,
  model: Pick<HouseModel, 'plot' | 'setbacks'>,
  snap: SnapConfig
): { rect: Rect; guides: SnapGuide[] } {
  let left = orig.x;
  let right = orig.x + orig.width;
  let top = orig.y;
  let bottom = orig.y + orig.depth;

  const movesW = handle.includes('w');
  const movesE = handle.includes('e');
  const movesN = handle.includes('n');
  const movesS = handle.includes('s');
  const guides: SnapGuide[] = [];
  const threshold = snap.roomSnapThreshold ?? Math.max(0.35, snap.gridSpacing * 0.85);
  const { xs, ys } = snap.snapToRooms
    ? collectSnapTargets(rooms, new Set([excludeId]), model)
    : { xs: [], ys: [] };

  if (movesE) {
    right = snapValue(orig.x + orig.width + dx, snap.gridSpacing, snap.enabled);
    if (snap.snapToRooms) {
      const s = findBestAxisSnap([right], xs, threshold);
      if (s.guide) {
        right = round2(right + s.delta);
        guides.push({ ...s.guide, orientation: 'x' });
      }
    }
  }
  if (movesW) {
    left = snapValue(orig.x + dx, snap.gridSpacing, snap.enabled);
    if (snap.snapToRooms) {
      const s = findBestAxisSnap([left], xs, threshold);
      if (s.guide) {
        left = round2(left + s.delta);
        guides.push({ ...s.guide, orientation: 'x' });
      }
    }
  }
  if (movesS) {
    bottom = snapValue(orig.y + orig.depth + dy, snap.gridSpacing, snap.enabled);
    if (snap.snapToRooms) {
      const s = findBestAxisSnap([bottom], ys, threshold);
      if (s.guide) {
        bottom = round2(bottom + s.delta);
        guides.push({ ...s.guide, orientation: 'y' });
      }
    }
  }
  if (movesN) {
    top = snapValue(orig.y + dy, snap.gridSpacing, snap.enabled);
    if (snap.snapToRooms) {
      const s = findBestAxisSnap([top], ys, threshold);
      if (s.guide) {
        top = round2(top + s.delta);
        guides.push({ ...s.guide, orientation: 'y' });
      }
    }
  }

  // Never invert width or depth (preserve opposite wall anchor)
  const minClamp = 1.0;
  if (right - left < minClamp) {
    if (movesW && !movesE) left = round2(right - minClamp);
    else right = round2(left + minClamp);
  }
  if (bottom - top < minClamp) {
    if (movesN && !movesS) top = round2(bottom - minClamp);
    else bottom = round2(top + minClamp);
  }

  return {
    rect: {
      x: round2(left),
      y: round2(top),
      width: round2(right - left),
      depth: round2(bottom - top),
    },
    guides,
  };
}

/**
 * Computes exposed (unblocked exterior) intervals along a room's edge.
 * Returns segments [start, end] in absolute plot coordinates.
 */
export function getExposedIntervalsOnSide(
  room: Room,
  side: Side,
  allRooms: Room[]
): Array<{ start: number; end: number; length: number }> {
  const horiz = side === 'north' || side === 'south';
  const coord =
    side === 'north'
      ? room.y
      : side === 'south'
      ? room.y + room.depth
      : side === 'west'
      ? room.x
      : room.x + room.width;
  const edgeStart = horiz ? room.x : room.y;
  const edgeEnd = horiz ? room.x + room.width : room.y + room.depth;

  const blocked: Array<[number, number]> = [];
  for (const o of allRooms) {
    if (o.id === room.id || o.openToSky || o.isBalcony) continue;
    if (horiz) {
      const touches =
        (side === 'north' && Math.abs(o.y + o.depth - coord) <= EDGE_TOL) ||
        (side === 'south' && Math.abs(o.y - coord) <= EDGE_TOL);
      if (!touches) continue;
      const bs = Math.max(edgeStart, o.x);
      const be = Math.min(edgeEnd, o.x + o.width);
      if (be > bs + 0.05) blocked.push([bs, be]);
    } else {
      const touches =
        (side === 'west' && Math.abs(o.x + o.width - coord) <= EDGE_TOL) ||
        (side === 'east' && Math.abs(o.x - coord) <= EDGE_TOL);
      if (!touches) continue;
      const bs = Math.max(edgeStart, o.y);
      const be = Math.min(edgeEnd, o.y + o.depth);
      if (be > bs + 0.05) blocked.push([bs, be]);
    }
  }

  blocked.sort((a, b) => a[0] - b[0]);
  const out: Array<{ start: number; end: number; length: number }> = [];
  let cursor = edgeStart;
  for (const [bs, be] of blocked) {
    if (bs - cursor > 0.05) {
      out.push({ start: round2(cursor), end: round2(bs), length: round2(bs - cursor) });
    }
    cursor = Math.max(cursor, be);
  }
  if (edgeEnd - cursor > 0.05) {
    out.push({ start: round2(cursor), end: round2(edgeEnd), length: round2(edgeEnd - cursor) });
  }
  return out;
}

export function isSpanOnExteriorWall(
  room: Room,
  side: Side,
  spanStartPlot: number,
  spanEndPlot: number,
  allRooms: Room[]
): boolean {
  const intervals = getExposedIntervalsOnSide(room, side, allRooms);
  return intervals.some(
    (iv) => spanStartPlot >= iv.start - EDGE_TOL && spanEndPlot <= iv.end + EDGE_TOL
  );
}

/**
 * Returns opening center & span in absolute plot coordinates along its host wall axis.
 */
export function getOpeningAxisSpan(
  op: Pick<Opening, 'side' | 'offset' | 'width'>,
  room: Pick<Room, 'x' | 'y' | 'width' | 'depth'>
): {
  orientation: 'horizontal' | 'vertical';
  coord: number;
  edgeStart: number;
  edgeEnd: number;
  edgeLen: number;
  center: number;
  start: number;
  end: number;
} {
  const horiz = op.side === 'north' || op.side === 'south';
  const edgeStart = horiz ? room.x : room.y;
  const edgeLen = horiz ? room.width : room.depth;
  const edgeEnd = edgeStart + edgeLen;
  const coord =
    op.side === 'north'
      ? room.y
      : op.side === 'south'
      ? room.y + room.depth
      : op.side === 'west'
      ? room.x
      : room.x + room.width;
  const center = edgeStart + op.offset * edgeLen;
  return {
    orientation: horiz ? 'horizontal' : 'vertical',
    coord: round2(coord),
    edgeStart: round2(edgeStart),
    edgeEnd: round2(edgeEnd),
    edgeLen: round2(edgeLen),
    center: round2(center),
    start: round2(center - op.width / 2),
    end: round2(center + op.width / 2),
  };
}

/** Finds all openings on the same physical collinear wall (including neighboring rooms sharing that wall!) */
function findCollinearOpenings(
  level: Level,
  room: Room,
  side: Side,
  excludeOpeningId?: string
): Array<{ opening: Opening; owner: Room; start: number; end: number }> {
  const targetHoriz = side === 'north' || side === 'south';
  const targetCoord =
    side === 'north'
      ? room.y
      : side === 'south'
      ? room.y + room.depth
      : side === 'west'
      ? room.x
      : room.x + room.width;
  const roomMap = new Map(level.rooms.map((r) => [r.id, r]));

  const out: Array<{ opening: Opening; owner: Room; start: number; end: number }> = [];
  for (const op of level.openings) {
    if (excludeOpeningId && op.id === excludeOpeningId) continue;
    const owner = roomMap.get(op.roomId);
    if (!owner) continue;
    const sp = getOpeningAxisSpan(op, owner);
    if ((sp.orientation === 'horizontal') !== targetHoriz) continue;
    if (Math.abs(sp.coord - targetCoord) > EDGE_TOL) continue;
    out.push({ opening: op, owner, start: sp.start, end: sp.end });
  }
  return out;
}

function clampRectToBuildableAndLimits(
  rect: Rect,
  limits: RoomDimensionLimits,
  model: Pick<HouseModel, 'plot' | 'setbacks'>
): Rect {
  const b = getBuildableBounds(model);
  const w = Math.max(limits.minWidth, Math.min(limits.maxWidth, rect.width));
  const d = Math.max(limits.minDepth, Math.min(limits.maxDepth, rect.depth));
  const x = Math.max(b.minX, Math.min(b.maxX - w, rect.x));
  const y = Math.max(b.minY, Math.min(b.maxY - d, rect.y));
  return { x: round2(x), y: round2(y), width: round2(w), depth: round2(d) };
}

function findNearestValidRect(
  model: HouseModel,
  levelIndex: number,
  room: Room,
  attempted: Rect,
  limits: RoomDimensionLimits
): Rect | undefined {
  const level = model.levels[levelIndex];
  if (!level) return undefined;
  const others = level.rooms.filter((r) => r.id !== room.id);
  const base = clampRectToBuildableAndLimits(attempted, limits, model);

  const candidates: Rect[] = [base];
  // Offer flush-against-conflict candidates for every overlapping room
  for (const o of others) {
    if (!rectsOverlap(base, o, 0.08)) continue;
    candidates.push(
      { x: round2(o.x - base.width), y: base.y, width: base.width, depth: base.depth },
      { x: round2(o.x + o.width), y: base.y, width: base.width, depth: base.depth },
      { x: base.x, y: round2(o.y - base.depth), width: base.width, depth: base.depth },
      { x: base.x, y: round2(o.y + o.depth), width: base.width, depth: base.depth }
    );
  }
  // Also offer a clamped-size fit against conflicting walls (useful for resize)
  const b = getBuildableBounds(model);
  let fitL = Math.max(b.minX, base.x);
  let fitR = Math.min(b.maxX, base.x + base.width);
  let fitT = Math.max(b.minY, base.y);
  let fitB = Math.min(b.maxY, base.y + base.depth);
  for (const o of others) {
    if (!rectsOverlap({ x: fitL, y: fitT, width: fitR - fitL, depth: fitB - fitT }, o, 0.08)) continue;
    const ox = Math.min(fitR, o.x + o.width) - Math.max(fitL, o.x);
    const oy = Math.min(fitB, o.y + o.depth) - Math.max(fitT, o.y);
    if (ox <= oy) {
      if (room.x + room.width <= o.x + EDGE_TOL) fitR = Math.min(fitR, o.x);
      else if (room.x >= o.x + o.width - EDGE_TOL) fitL = Math.max(fitL, o.x + o.width);
    } else {
      if (room.y + room.depth <= o.y + EDGE_TOL) fitB = Math.min(fitB, o.y);
      else if (room.y >= o.y + o.depth - EDGE_TOL) fitT = Math.max(fitT, o.y + o.depth);
    }
  }
  if (fitR - fitL >= limits.minWidth && fitB - fitT >= limits.minDepth) {
    candidates.push({
      x: round2(fitL),
      y: round2(fitT),
      width: round2(fitR - fitL),
      depth: round2(fitB - fitT),
    });
  }

  let best: Rect | undefined;
  let bestDist = Infinity;
  for (const raw of candidates) {
    const c = clampRectToBuildableAndLimits(raw, limits, model);
    if (Math.abs(c.x - room.x) < 0.05 && Math.abs(c.y - room.y) < 0.05 && Math.abs(c.width - room.width) < 0.05 && Math.abs(c.depth - room.depth) < 0.05) {
      continue;
    }
    const testCheck = validateRoomRect(model, levelIndex, room.id, c, {
      skipSuggestion: true,
      allowCirculationWarningOnly: true,
    });
    if (!testCheck.ok) continue;
    const dist =
      Math.hypot(c.x - attempted.x, c.y - attempted.y) +
      Math.hypot(c.width - attempted.width, c.depth - attempted.depth);
    if (dist < bestDist) {
      bestDist = dist;
      best = c;
    }
  }
  return best;
}

/**
 * Validates a proposed room reposition/resize against ALL architectural constraints
 * WITHOUT mutating `model`.
 */
export function validateRoomRect(
  model: HouseModel,
  levelIndex: number,
  roomId: string,
  nextRect: Rect,
  options?: {
    syncStairs?: boolean;
    skipSuggestion?: boolean;
    allowCirculationWarningOnly?: boolean;
  }
): RoomEditValidation {
  const level = model.levels[levelIndex];
  const room = level?.rooms.find((r) => r.id === roomId);
  const errors: CadValidationIssue[] = [];
  const warnings: CadValidationIssue[] = [];
  const conflictingRoomIds = new Set<string>();

  if (!level || !room) {
    return {
      ok: false,
      rect: nextRect,
      errors: [{ code: 'NOT_FOUND', severity: 'error', message: 'Room not found on active level.' }],
      warnings,
      conflictingRoomIds: [],
      sharedRoomIds: [],
    };
  }

  const rect: Rect = {
    x: round2(nextRect.x),
    y: round2(nextRect.y),
    width: round2(nextRect.width),
    depth: round2(nextRect.depth),
  };

  if (room.locked) {
    errors.push({
      code: 'LOCKED',
      severity: 'error',
      message: `${room.name} is locked. Unlock it before moving or resizing.`,
      conflictingRoomIds: [room.id],
      suggestion: 'Click the lock icon or press L to unlock.',
    });
  }

  const limits = getRoomDimensionLimits(room.type, model);
  const b = getBuildableBounds(model);

  // Min/max dimension checks (allow keeping existing dimension if it started slightly below min in a legacy preset)
  const effectiveMinW = Math.min(limits.minWidth, room.width);
  const effectiveMinD = Math.min(limits.minDepth, room.depth);
  if (rect.width < effectiveMinW - 0.05 || rect.depth < effectiveMinD - 0.05) {
    errors.push({
      code: 'MIN_SIZE',
      severity: 'error',
      message: `${room.name} minimum size is ${limits.minWidth}' × ${limits.minDepth}'.`,
      suggestion: `Keep width ≥ ${limits.minWidth}' and depth ≥ ${limits.minDepth}'.`,
    });
  }
  const effectiveMaxW = Math.max(limits.maxWidth, room.width);
  const effectiveMaxD = Math.max(limits.maxDepth, room.depth);
  if (rect.width > effectiveMaxW + 0.05 || rect.depth > effectiveMaxD + 0.05) {
    errors.push({
      code: 'MAX_SIZE',
      severity: 'error',
      message: `${room.name} maximum size is ${round2(effectiveMaxW)}' × ${round2(effectiveMaxD)}'.`,
      suggestion: `Keep width ≤ ${round2(effectiveMaxW)}' and depth ≤ ${round2(effectiveMaxD)}'.`,
    });
  }

  // Area recommendation warning
  if (rect.width * rect.depth < limits.minArea - 2) {
    warnings.push({
      code: 'MIN_SIZE',
      severity: 'warning',
      message: `${room.name} area (${Math.round(rect.width * rect.depth)} sq.ft) is below recommended ${limits.minArea} sq.ft.`,
    });
  }

  // Plot boundary check
  if (
    rect.x < -0.05 ||
    rect.y < -0.05 ||
    rect.x + rect.width > model.plot.width + 0.05 ||
    rect.y + rect.depth > model.plot.depth + 0.05
  ) {
    errors.push({
      code: 'OUT_OF_BOUNDS',
      severity: 'error',
      message: `${room.name} extends outside the ${model.plot.width}' × ${model.plot.depth}' plot boundary.`,
      suggestion: 'Keep the room inside the property line.',
    });
  } else if (
    rect.x < b.minX - 0.05 ||
    rect.y < b.minY - 0.05 ||
    rect.x + rect.width > b.maxX + 0.05 ||
    rect.y + rect.depth > b.maxY + 0.05
  ) {
    errors.push({
      code: 'SETBACK',
      severity: 'error',
      message: `${room.name} encroaches into required setbacks (L ${model.setbacks.left}', R ${model.setbacks.right}', N ${model.setbacks.back}', S ${model.setbacks.front}').`,
      suggestion: 'Keep the room inside the dashed buildable envelope.',
    });
  }

  // Collision / overlap check (strict tolerance so shared walls are flush, never overlapping)
  const overlapped: Room[] = [];
  for (const other of level.rooms) {
    if (other.id === room.id) continue;
    if (rectsOverlap(rect, other, 0.08)) {
      overlapped.push(other);
      conflictingRoomIds.add(other.id);
    }
  }
  if (overlapped.length > 0) {
    const names = overlapped.slice(0, 2).map((r) => r.name).join(', ');
    const more = overlapped.length > 2 ? ` +${overlapped.length - 2} more` : '';
    errors.push({
      code: 'OVERLAP',
      severity: 'error',
      message: `${room.name} overlaps ${names}${more}.`,
      conflictingRoomIds: overlapped.map((r) => r.id),
      suggestion: 'Snap flush to the shared wall instead of overlapping.',
    });
  }

  // Multi-floor staircase alignment
  if (room.type === 'staircase' && model.levels.length > 1 && !options?.syncStairs) {
    const otherStairs = model.levels
      .filter((l) => l.index !== levelIndex)
      .map((l) => ({ levelName: l.name, stair: l.rooms.find((r) => r.type === 'staircase') }))
      .filter((x) => Boolean(x.stair));
    const misaligned = otherStairs.find(
      (x) =>
        Math.abs(x.stair!.x - rect.x) > 0.25 ||
        Math.abs(x.stair!.y - rect.y) > 0.25 ||
        Math.abs(x.stair!.width - rect.width) > 0.25 ||
        Math.abs(x.stair!.depth - rect.depth) > 0.25
    );
    if (misaligned) {
      errors.push({
        code: 'STAIR_ALIGN',
        severity: 'error',
        message: `Staircase must stay vertically aligned with ${misaligned.levelName}.`,
        suggestion: 'Enable "Sync Stairs" in the panel to move/resize staircases across all floors together.',
      });
    }
  }

  // Staircase sync check on OTHER levels when syncStairs is enabled
  if (room.type === 'staircase' && model.levels.length > 1 && options?.syncStairs) {
    for (const otherLvl of model.levels) {
      if (otherLvl.index === levelIndex) continue;
      const st = otherLvl.rooms.find((r) => r.type === 'staircase');
      if (!st) continue;
      if (st.locked) {
        errors.push({
          code: 'LOCKED',
          severity: 'error',
          message: `Staircase on ${otherLvl.name} is locked.`,
        });
        break;
      }
      const otherHit = otherLvl.rooms.find((r) => r.id !== st.id && rectsOverlap(rect, r, 0.08));
      if (otherHit) {
        errors.push({
          code: 'OVERLAP',
          severity: 'error',
          message: `Synced staircase would overlap ${otherHit.name} on ${otherLvl.name}.`,
        });
        break;
      }
    }
  }

  // Build hypothetical level to check circulation, shared walls, and hosted openings
  const nextRooms = level.rooms.map((r) => (r.id === room.id ? { ...r, ...rect } : r));
  const nextRoomObj = nextRooms.find((r) => r.id === room.id)!;
  const nextLevel: Level = { ...level, rooms: nextRooms };

  // Existing hosted openings must still fit on resized walls
  const hostedOpenings = level.openings.filter((o) => o.roomId === room.id);
  for (const op of hostedOpenings) {
    const edgeLen = op.side === 'north' || op.side === 'south' ? rect.width : rect.depth;
    if (edgeLen < op.width + OPENING_MARGIN * 2 - 0.05) {
      errors.push({
        code: 'OPENING_BOUNDS',
        severity: 'error',
        message: `${room.name}'s ${op.side} wall (${edgeLen}') is too short for its ${op.width}' ${op.type.replace('_', ' ')}.`,
        conflictingOpeningIds: [op.id],
        suggestion: 'Resize or remove the opening first, or keep the wall wider.',
      });
    } else if (op.type === 'window') {
      const span = getOpeningAxisSpan(op, nextRoomObj);
      if (!isSpanOnExteriorWall(nextRoomObj, op.side, span.start, span.end, nextRooms)) {
        warnings.push({
          code: 'EXTERIOR_REQUIRED',
          severity: 'warning',
          message: `A window on ${room.name}'s ${op.side} wall would be blocked by an adjacent room.`,
          conflictingOpeningIds: [op.id],
        });
      }
    }
  }

  // Circulation connectivity: warn/error only if this edit newly disconnects a connected room
  if (errors.length === 0 || !options?.skipSuggestion) {
    const startRoom =
      level.index === 0
        ? nextLevel.rooms.find((r) => r.type === 'foyer') ??
          nextLevel.rooms.find((r) => r.type === 'living') ??
          nextLevel.rooms[0]
        : nextLevel.rooms.find((r) => r.type === 'staircase') ??
          nextLevel.rooms.find((r) => r.type === 'living') ??
          nextLevel.rooms[0];

    const reachableCount = (lvl: Level): Set<string> => {
      const conn = buildConnectivityGraph(lvl);
      const start =
        startRoom && lvl.rooms.some((r) => r.id === startRoom.id) ? startRoom.id : lvl.rooms[0]?.id;
      const visited = new Set<string>();
      if (!start) return visited;
      visited.add(start);
      const q = [start];
      while (q.length > 0) {
        const cur = q.shift()!;
        for (const nxt of conn.get(cur) ?? []) {
          if (!visited.has(nxt)) {
            visited.add(nxt);
            q.push(nxt);
          }
        }
      }
      return visited;
    };

    const beforeReach = reachableCount(level);
    const afterReach = reachableCount(nextLevel);
    const newlyDisconnected = nextLevel.rooms.filter(
      (r) => beforeReach.has(r.id) && !afterReach.has(r.id)
    );
    if (newlyDisconnected.length > 0) {
      const names = newlyDisconnected.slice(0, 2).map((r) => r.name).join(', ');
      const issue: CadValidationIssue = {
        code: 'CIRCULATION',
        severity: options?.allowCirculationWarningOnly ? 'warning' : 'error',
        message: `Edit disconnects ${names} from building circulation.`,
        conflictingRoomIds: newlyDisconnected.map((r) => r.id),
        suggestion: 'Keep rooms touching at least one neighboring wall.',
      };
      if (options?.allowCirculationWarningOnly) warnings.push(issue);
      else errors.push(issue);
    }
  }

  // Shared-wall relationships on the proposed level
  const adj = buildLevelAdjacencies(nextLevel, 0.5);
  const sharedRoomIds = adj
    .filter((a) => a.roomA === room.id || a.roomB === room.id)
    .map((a) => (a.roomA === room.id ? a.roomB : a.roomA));

  let suggestedRect: Rect | undefined;
  if (errors.length > 0 && !options?.skipSuggestion && !room.locked) {
    suggestedRect = findNearestValidRect(model, levelIndex, room, rect, limits);
  }

  return {
    ok: errors.length === 0,
    rect,
    errors,
    warnings,
    conflictingRoomIds: Array.from(conflictingRoomIds),
    sharedRoomIds: Array.from(new Set(sharedRoomIds)),
    suggestedRect,
  };
}

/**
 * Validates moving a set of rooms by (dx, dy) together (multi-select group move).
 */
export function validateMultiRoomMove(
  model: HouseModel,
  levelIndex: number,
  roomIds: string[],
  dx: number,
  dy: number
): {
  ok: boolean;
  errors: CadValidationIssue[];
  warnings: CadValidationIssue[];
  conflictingRoomIds: string[];
  nextRects: Record<string, Rect>;
} {
  const level = model.levels[levelIndex];
  const errors: CadValidationIssue[] = [];
  const warnings: CadValidationIssue[] = [];
  const conflictingRoomIds = new Set<string>();
  const nextRects: Record<string, Rect> = {};
  if (!level || roomIds.length === 0) {
    return { ok: false, errors: [{ code: 'NOT_FOUND', severity: 'error', message: 'No rooms selected.' }], warnings, conflictingRoomIds: [], nextRects };
  }

  const movingSet = new Set(roomIds);
  const b = getBuildableBounds(model);
  const movedRooms: Room[] = [];

  for (const r of level.rooms) {
    if (!movingSet.has(r.id)) {
      movedRooms.push(r);
      continue;
    }
    if (r.locked) {
      errors.push({ code: 'LOCKED', severity: 'error', message: `${r.name} is locked.`, conflictingRoomIds: [r.id] });
    }
    const nr: Rect = { x: round2(r.x + dx), y: round2(r.y + dy), width: r.width, depth: r.depth };
    nextRects[r.id] = nr;
    if (nr.x < -0.05 || nr.y < -0.05 || nr.x + nr.width > model.plot.width + 0.05 || nr.y + nr.depth > model.plot.depth + 0.05) {
      errors.push({ code: 'OUT_OF_BOUNDS', severity: 'error', message: `${r.name} exits the plot boundary.` });
    } else if (nr.x < b.minX - 0.05 || nr.y < b.minY - 0.05 || nr.x + nr.width > b.maxX + 0.05 || nr.y + nr.depth > b.maxY + 0.05) {
      errors.push({ code: 'SETBACK', severity: 'error', message: `${r.name} enters the setback zone.` });
    }
    if (r.type === 'staircase' && model.levels.length > 1) {
      errors.push({ code: 'STAIR_ALIGN', severity: 'error', message: 'Staircase cannot be moved independently in a group.' });
    }
    movedRooms.push({ ...r, ...nr });
  }

  // Check collisions between moved rooms and stationary rooms
  for (const id of roomIds) {
    const m = movedRooms.find((r) => r.id === id);
    if (!m) continue;
    for (const o of movedRooms) {
      if (o.id === id || movingSet.has(o.id)) continue;
      if (rectsOverlap(m, o, 0.08)) {
        conflictingRoomIds.add(o.id);
        errors.push({
          code: 'OVERLAP',
          severity: 'error',
          message: `${m.name} overlaps ${o.name}.`,
          conflictingRoomIds: [o.id],
        });
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    conflictingRoomIds: Array.from(conflictingRoomIds),
    nextRects,
  };
}

/**
 * Validates adding or updating an opening along a room wall.
 * Checks open-zone restrictions, wall length, bounds, exterior wall access for windows,
 * same-wall & shared-wall cross-room opening overlap, and height/sill validity.
 */
export function validateOpeningEdit(
  level: Level,
  candidate: {
    id?: string;
    roomId: string;
    side: Side;
    type: OpeningType;
    offset: number;
    width: number;
    height: number;
    sillHeight: number;
    swing?: OpeningSwing;
  }
): OpeningEditValidation {
  const errors: CadValidationIssue[] = [];
  const warnings: CadValidationIssue[] = [];
  const conflictingOpeningIds = new Set<string>();
  const conflictingRoomIds = new Set<string>();

  const room = level.rooms.find((r) => r.id === candidate.roomId);
  if (!room) {
    return {
      ok: false,
      errors: [{ code: 'NOT_FOUND', severity: 'error', message: 'Host room not found.' }],
      warnings,
      conflictingOpeningIds: [],
      conflictingRoomIds: [],
    };
  }

  if (room.openToSky || room.isBalcony) {
    errors.push({
      code: 'OPEN_ZONE',
      severity: 'error',
      message: `${room.name} is an open zone and cannot host enclosed doors or windows.`,
    });
    return { ok: false, errors, warnings, conflictingOpeningIds: [], conflictingRoomIds: [room.id] };
  }

  const limits = getOpeningLimits(candidate.type);
  const span = getOpeningAxisSpan(candidate, room);

  if (span.edgeLen < limits.min + OPENING_MARGIN * 2) {
    errors.push({
      code: 'WALL_TOO_SHORT',
      severity: 'error',
      message: `${room.name}'s ${candidate.side} wall (${span.edgeLen}') is too short for a ${candidate.type.replace('_', ' ')} (min ${(limits.min + OPENING_MARGIN * 2).toFixed(1)}').`,
    });
  }

  if (candidate.width < limits.min - 0.05 || candidate.width > limits.max + 0.05) {
    errors.push({
      code: 'OPENING_BOUNDS',
      severity: 'error',
      message: `${candidate.type.replace('_', ' ')} width must be between ${limits.min}' and ${limits.max}'.`,
    });
  }

  if (candidate.height < 2.0 || candidate.sillHeight < 0 || candidate.sillHeight + candidate.height > level.ceilingHeight - 0.2) {
    errors.push({
      code: 'OPENING_BOUNDS',
      severity: 'error',
      message: `Opening height + sill (${(candidate.sillHeight + candidate.height).toFixed(1)}') must stay within ceiling height (${level.ceilingHeight}').`,
    });
  }

  // Wall boundary check
  const minAllowedStart = span.edgeStart + OPENING_MARGIN;
  const maxAllowedEnd = span.edgeEnd - OPENING_MARGIN;
  let suggestedOffset: number | undefined;
  if (span.start < minAllowedStart - 0.02 || span.end > maxAllowedEnd + 0.02) {
    errors.push({
      code: 'OPENING_BOUNDS',
      severity: 'error',
      message: `Opening exceeds ${room.name}'s ${candidate.side} wall boundary.`,
      suggestion: 'Slide the opening inward or reduce its width.',
    });
    const clampedStart = Math.max(minAllowedStart, Math.min(maxAllowedEnd - candidate.width, span.start));
    suggestedOffset = round2((clampedStart + candidate.width / 2 - span.edgeStart) / span.edgeLen);
    suggestedOffset = Math.max(0.05, Math.min(0.95, suggestedOffset));
  }

  // Exterior wall access for windows and commercial roller shutters
  if ((candidate.type === 'window' || candidate.type === 'shutter') && errors.length === 0) {
    if (!isSpanOnExteriorWall(room, candidate.side, span.start, span.end, level.rooms)) {
      const exposed = getExposedIntervalsOnSide(room, candidate.side, level.rooms).filter(
        (iv) => iv.length >= candidate.width + OPENING_MARGIN * 2
      );
      if (exposed.length > 0) {
        const iv = exposed[0];
        suggestedOffset = round2(((iv.start + iv.end) / 2 - span.edgeStart) / span.edgeLen);
      }
      errors.push({
        code: 'EXTERIOR_REQUIRED',
        severity: 'error',
        message: `Windows require an exterior wall. ${room.name}'s ${candidate.side} wall is blocked by an adjacent room here.`,
        suggestion:
          exposed.length > 0
            ? 'Move the window to the exposed exterior segment of this wall.'
            : 'Choose an exterior wall or place a door/arch on this interior partition.',
      });
    }
  }

  // Overlap detection across ALL openings on this collinear physical wall (same room + adjacent shared wall!)
  const collinear = findCollinearOpenings(level, room, candidate.side, candidate.id);
  for (const ex of collinear) {
    if (Math.max(span.start - OPENING_GAP, ex.start) < Math.min(span.end + OPENING_GAP, ex.end) - 0.05) {
      conflictingOpeningIds.add(ex.opening.id);
      if (ex.owner.id !== room.id) conflictingRoomIds.add(ex.owner.id);
      errors.push({
        code: 'OPENING_OVERLAP',
        severity: 'error',
        message: `Overlaps existing ${ex.opening.type.replace('_', ' ')} on ${ex.owner.name}'s ${ex.opening.side} wall.`,
        conflictingOpeningIds: [ex.opening.id],
        suggestion: 'Slide the opening clear or reduce its width.',
      });
    }
  }

  // Cap check matching sanitizeLevel so committed openings are never silently pruned
  if (!candidate.id) {
    const edgeCount = level.openings.filter((o) => o.roomId === room.id && o.side === candidate.side).length;
    const maxForEdge = span.edgeLen >= 16 ? 3 : 2;
    if (edgeCount >= maxForEdge) {
      errors.push({
        code: 'OPENING_OVERLAP',
        severity: 'error',
        message: `Maximum ${maxForEdge} openings allowed on ${room.name}'s ${candidate.side} wall.`,
      });
    }
  }

  // Keep width suggestion if wall is too short for requested width
  let suggestedWidth: number | undefined;
  if (candidate.width > span.edgeLen - OPENING_MARGIN * 2 && span.edgeLen >= limits.min + OPENING_MARGIN * 2) {
    suggestedWidth = round2(Math.min(limits.max, span.edgeLen - OPENING_MARGIN * 2));
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    conflictingOpeningIds: Array.from(conflictingOpeningIds),
    conflictingRoomIds: Array.from(conflictingRoomIds),
    suggestedOffset,
    suggestedWidth,
  };
}

/**
 * Given a world point (fx, fy) in plot feet, finds the closest room edge on the level.
 */
export function findNearestWallAtPoint(
  level: Level,
  fx: number,
  fy: number,
  maxDist = 1.6
): { room: Room; side: Side; offset: number; dist: number; point: { x: number; y: number } } | null {
  let best: { room: Room; side: Side; offset: number; dist: number; point: { x: number; y: number } } | null = null;
  for (const r of level.rooms) {
    if (r.openToSky || r.isBalcony) continue;
    const edges: Array<{ side: Side; dist: number; offset: number; x: number; y: number }> = [
      {
        side: 'north',
        dist: fx >= r.x - 0.5 && fx <= r.x + r.width + 0.5 ? Math.abs(fy - r.y) : Infinity,
        offset: (fx - r.x) / r.width,
        x: Math.max(r.x, Math.min(r.x + r.width, fx)),
        y: r.y,
      },
      {
        side: 'south',
        dist: fx >= r.x - 0.5 && fx <= r.x + r.width + 0.5 ? Math.abs(fy - (r.y + r.depth)) : Infinity,
        offset: (fx - r.x) / r.width,
        x: Math.max(r.x, Math.min(r.x + r.width, fx)),
        y: r.y + r.depth,
      },
      {
        side: 'west',
        dist: fy >= r.y - 0.5 && fy <= r.y + r.depth + 0.5 ? Math.abs(fx - r.x) : Infinity,
        offset: (fy - r.y) / r.depth,
        x: r.x,
        y: Math.max(r.y, Math.min(r.y + r.depth, fy)),
      },
      {
        side: 'east',
        dist: fy >= r.y - 0.5 && fy <= r.y + r.depth + 0.5 ? Math.abs(fx - (r.x + r.width)) : Infinity,
        offset: (fy - r.y) / r.depth,
        x: r.x + r.width,
        y: Math.max(r.y, Math.min(r.y + r.depth, fy)),
      },
    ];
    for (const e of edges) {
      if (e.dist <= maxDist && (!best || e.dist < best.dist)) {
        best = {
          room: r,
          side: e.side,
          offset: round2(Math.max(0.05, Math.min(0.95, e.offset))),
          dist: e.dist,
          point: { x: e.x, y: e.y },
        };
      }
    }
  }
  return best;
}

/** Finds the derived wall segment currently hosting an opening */
export function findOpeningHostWall(openingId: string, walls: DerivedWall[]): {
  wall: DerivedWall;
  opening: Opening;
  centerDist: number;
} | null {
  for (const w of walls) {
    const match = w.openings.find((o) => o.opening.id === openingId);
    if (match) return { wall: w, opening: match.opening, centerDist: match.centerDist };
  }
  return null;
}

export function cycleSwing(
  current: OpeningSwing | undefined,
  mode: 'cycle' | 'hinge' | 'side' = 'cycle'
): OpeningSwing {
  const cur: OpeningSwing = current ?? 'in-left';
  if (mode === 'hinge') {
    const [inOut, hinge] = cur.split('-') as ['in' | 'out', 'left' | 'right'];
    return `${inOut}-${hinge === 'left' ? 'right' : 'left'}` as OpeningSwing;
  }
  if (mode === 'side') {
    const [inOut, hinge] = cur.split('-') as ['in' | 'out', 'left' | 'right'];
    return `${inOut === 'in' ? 'out' : 'in'}-${hinge}` as OpeningSwing;
  }
  const idx = SWING_CYCLE.indexOf(cur);
  return SWING_CYCLE[(idx + 1) % SWING_CYCLE.length];
}

export function computeDoorSwingGeometry(
  cx: number,
  cy: number,
  len: number,
  orientation: 'horizontal' | 'vertical',
  swing: OpeningSwing = 'in-left'
): {
  hx: number;
  hy: number;
  lx: number;
  ly: number;
  arcPath: string;
  closedEndX: number;
  closedEndY: number;
} {
  const r = Math.min(24, len);
  const [inOut, hinge] = swing.split('-') as ['in' | 'out', 'left' | 'right'];
  const sign = inOut === 'in' ? 1 : -1;
  const startIsFirst = hinge === 'left';

  if (orientation === 'horizontal') {
    const hx = startIsFirst ? cx - len / 2 : cx + len / 2;
    const hy = cy;
    const lx = hx;
    const ly = cy + sign * r;
    const closedEndX = startIsFirst ? hx + r : hx - r;
    const closedEndY = cy;
    const sweep = (startIsFirst ? 0 : 1) ^ (sign < 0 ? 1 : 0);
    return {
      hx,
      hy,
      lx,
      ly,
      closedEndX,
      closedEndY,
      arcPath: `M ${lx} ${ly} A ${r} ${r} 0 0 ${sweep} ${closedEndX} ${closedEndY}`,
    };
  } else {
    const hx = cx;
    const hy = startIsFirst ? cy - len / 2 : cy + len / 2;
    const lx = cx + sign * r;
    const ly = hy;
    const closedEndX = cx;
    const closedEndY = startIsFirst ? hy + r : hy - r;
    const sweep = (startIsFirst ? 1 : 0) ^ (sign < 0 ? 1 : 0);
    return {
      hx,
      hy,
      lx,
      ly,
      closedEndX,
      closedEndY,
      arcPath: `M ${lx} ${ly} A ${r} ${r} 0 0 ${sweep} ${closedEndX} ${closedEndY}`,
    };
  }
}

export function buildDefaultOpening(
  id: string,
  room: Room,
  side: Side,
  type: OpeningType,
  offset = 0.5,
  width?: number
): Opening {
  const limits = getOpeningLimits(type);
  const edgeLen = side === 'north' || side === 'south' ? room.width : room.depth;
  const rawW = width ?? Math.min(limits.defaultW, Math.max(limits.min, edgeLen - OPENING_MARGIN * 2));
  const w = round2(Math.max(limits.min, Math.min(limits.max, rawW)));
  const minOff = edgeLen > 0 ? Math.min(0.45, (w / 2 + OPENING_MARGIN) / edgeLen) : 0.5;
  const safeOff = round2(Math.max(minOff, Math.min(1 - minOff, offset)));
  return {
    id,
    type,
    roomId: room.id,
    side,
    offset: safeOff,
    width: w,
    height: limits.defaultH,
    sillHeight: limits.defaultSill,
    swing: type === 'door' ? 'in-left' : undefined,
  };
}
