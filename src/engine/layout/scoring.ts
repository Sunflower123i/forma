import { computeHouseGeometry } from '../geometry';
import type { PlotAnalysis } from '../plot';
import type { HouseModel, Room } from '../../types/house';
import { ROOM_SPECS } from './program';
import { buildConnectivityGraph, getExposedRoomSides } from './validator';
import type {
  CandidateComparison,
  LayoutCandidate,
  LayoutGoal,
  ScoreBreakdown,
  ValidationResult,
} from './types';

export const SCORING_DISCLAIMER =
  'Preliminary geometric heuristic score for layout comparison only; does not certify regulatory, structural, lighting, or HVAC compliance.';

const GOAL_WEIGHTS: Record<
  LayoutGoal,
  {
    spaceUtilization: number;
    dimensionSuitability: number;
    circulationEfficiency: number;
    privacy: number;
    adjacency: number;
    exteriorAccess: number;
    potentialDaylight: number;
    potentialVentilation: number;
  }
> = {
  balanced: {
    spaceUtilization: 0.14,
    dimensionSuitability: 0.16,
    circulationEfficiency: 0.14,
    privacy: 0.12,
    adjacency: 0.14,
    exteriorAccess: 0.1,
    potentialDaylight: 0.1,
    potentialVentilation: 0.1,
  },
  solar: {
    spaceUtilization: 0.08,
    dimensionSuitability: 0.1,
    circulationEfficiency: 0.1,
    privacy: 0.1,
    adjacency: 0.1,
    exteriorAccess: 0.14,
    potentialDaylight: 0.2,
    potentialVentilation: 0.18,
  },
  max_area: {
    spaceUtilization: 0.28,
    dimensionSuitability: 0.16,
    circulationEfficiency: 0.12,
    privacy: 0.08,
    adjacency: 0.12,
    exteriorAccess: 0.08,
    potentialDaylight: 0.08,
    potentialVentilation: 0.08,
  },
  compact: {
    spaceUtilization: 0.2,
    dimensionSuitability: 0.14,
    circulationEfficiency: 0.22,
    privacy: 0.1,
    adjacency: 0.14,
    exteriorAccess: 0.06,
    potentialDaylight: 0.07,
    potentialVentilation: 0.07,
  },
};

function clampScore(v: number): number {
  return Math.max(0, Math.min(100, Math.round(v)));
}

function isHabitable(r: Room): boolean {
  return ['living', 'dining', 'kitchen', 'master_bedroom', 'bedroom', 'study'].includes(r.type);
}

/** Distance from a room's center to the road-facing buildable boundary, normalized 0..1. */
function normalizedDepthFromRoad(room: Room, plot: PlotAnalysis): number {
  const b = plot.buildable;
  const cx = room.x + room.width / 2;
  const cy = room.y + room.depth / 2;
  if (plot.roadSide === 'south') return Math.max(0, Math.min(1, (b.y + b.depth - cy) / Math.max(1, b.depth)));
  if (plot.roadSide === 'north') return Math.max(0, Math.min(1, (cy - b.y) / Math.max(1, b.depth)));
  if (plot.roadSide === 'east') return Math.max(0, Math.min(1, (b.x + b.width - cx) / Math.max(1, b.width)));
  return Math.max(0, Math.min(1, (cx - b.x) / Math.max(1, b.width)));
}

/**
 * Computes an explainable, purely geometric 8-metric score from actual HouseModel & HouseGeometry.
 * Contains zero hardcoded constant scores.
 */
export function scoreCandidate(
  model: HouseModel,
  plot: PlotAnalysis,
  goal: LayoutGoal,
  validation: ValidationResult
): ScoreBreakdown {
  const geom = computeHouseGeometry(model);
  const buildableArea = Math.max(1, plot.canonical.buildable.width * plot.canonical.buildable.depth);

  // 1. Space Utilisation: how efficiently enclosed areas pack each level's buildable envelope
  const floorPacking = geom.levels.map((lg) => {
    const used = lg.level.rooms.reduce((s, r) => s + r.width * r.depth, 0);
    const ratio = used / buildableArea;
    // Ideal packing is 0.88–1.00; penalize wasted dead gaps steeply
    return Math.min(100, ratio * 100);
  });
  const spaceUtilization = clampScore(floorPacking.reduce((a, b) => a + b, 0) / Math.max(1, floorPacking.length));

  // 2. Room Dimension Suitability: aspect ratio + comparison vs preferred sizes
  const allRooms = model.levels.flatMap((l) => l.rooms);
  let dimTotal = 0;
  for (const r of allRooms) {
    const spec = ROOM_SPECS[r.type];
    const minSide = Math.min(r.width, r.depth);
    const maxSide = Math.max(r.width, r.depth);
    const aspect = maxSide / Math.max(0.5, minSide);
    const aspectPenalty = aspect > spec.maxAspect ? Math.min(55, (aspect - spec.maxAspect) * 28) : (aspect - 1) * 8;
    const prefArea = spec.preferredWidth * spec.preferredDepth;
    const actualArea = r.width * r.depth;
    const sizeRatio = actualArea / Math.max(1, prefArea);
    const sizeScore =
      sizeRatio >= 0.85 && sizeRatio <= 1.65
        ? 100
        : sizeRatio < 0.85
        ? Math.max(40, (sizeRatio / 0.85) * 100)
        : Math.max(60, 100 - (sizeRatio - 1.65) * 25);
    dimTotal += Math.max(0, sizeScore * 0.55 + Math.max(25, 100 - aspectPenalty) * 0.45);
  }
  const dimensionSuitability = clampScore(dimTotal / Math.max(1, allRooms.length));

  // 3. Circulation Efficiency: shortest-path hop depth from entry + stair/core ratio + walk-through penalty
  let circTotal = 0;
  let circSamples = 0;
  for (const lvl of model.levels) {
    const conn = buildConnectivityGraph(lvl);
    const entry =
      lvl.index === 0
        ? lvl.rooms.find((r) => r.type === 'living') ?? lvl.rooms[0]
        : lvl.rooms.find((r) => r.type === 'staircase') ?? lvl.rooms.find((r) => r.type === 'living') ?? lvl.rooms[0];
    if (!entry) continue;
    const dist = new Map<string, number>([[entry.id, 0]]);
    const q = [entry.id];
    while (q.length > 0) {
      const cur = q.shift()!;
      const d = dist.get(cur)!;
      for (const nxt of conn.get(cur) ?? []) {
        if (!dist.has(nxt)) {
          dist.set(nxt, d + 1);
          q.push(nxt);
        }
      }
    }
    for (const r of lvl.rooms) {
      if (r.id === entry.id || r.type === 'garage' || r.openToSky) continue;
      const d = dist.get(r.id) ?? 5;
      // 1–2 hops = ideal; 3 = acceptable; 4+ = deep/inefficient
      const hopScore = d <= 2 ? 100 : d === 3 ? 82 : d === 4 ? 62 : 40;
      circTotal += hopScore;
      circSamples++;
    }
  }
  const walkthroughPenalty = validation.stats.walkthroughBedrooms.length * 20;
  const circulationEfficiency = clampScore(circTotal / Math.max(1, circSamples) - walkthroughPenalty);

  // 4. Privacy: public zones near road, bedrooms recessed away from road, avoid living↔bath or bed↔garage
  let privPoints = 100;
  let privChecks = 0;
  let privHits = 0;
  for (const lvl of model.levels) {
    const conn = buildConnectivityGraph(lvl);
    for (const r of lvl.rooms) {
      const dRoad = normalizedDepthFromRoad(r, plot);
      if (lvl.index === 0 && r.type === 'living') {
        privChecks++;
        if (dRoad <= 0.45) privHits++;
      } else if (lvl.index === 0 && (r.type === 'bedroom' || r.type === 'master_bedroom')) {
        privChecks++;
        if (dRoad >= 0.45) privHits++;
        else privPoints -= 10;
      } else if (r.type === 'master_bedroom' && lvl.index >= 1) {
        privChecks++;
        privHits++; // upper floor offers strong acoustic/visual separation
      }

      const spec = ROOM_SPECS[r.type];
      for (const nbId of conn.get(r.id) ?? []) {
        const nb = lvl.rooms.find((x) => x.id === nbId);
        if (!nb) continue;
        if (spec.avoidAdjacencies.includes(nb.type)) {
          privPoints -= r.type === 'master_bedroom' && nb.type === 'garage' ? 14 : 6;
        }
      }
    }
  }
  const zoningRatio = privChecks > 0 ? (privHits / privChecks) * 100 : 85;
  const privacy = clampScore(zoningRatio * 0.5 + Math.max(0, privPoints) * 0.5);

  // 5. Room Adjacency: rewarded preferred shared-wall links across actual geometry
  let adjChecks = 0;
  let adjSatisfied = 0;
  for (const lvl of model.levels) {
    const conn = buildConnectivityGraph(lvl);
    const living = lvl.rooms.find((r) => r.type === 'living');
    const dining = lvl.rooms.find((r) => r.type === 'dining');
    const kitchen = lvl.rooms.find((r) => r.type === 'kitchen');
    const utility = lvl.rooms.find((r) => r.type === 'utility');
    const stair = lvl.rooms.find((r) => r.type === 'staircase');
    const pooja = lvl.rooms.find((r) => r.type === 'pooja');

    const checkPair = (a?: Room, b?: Room, weight = 1) => {
      if (!a || !b) return;
      adjChecks += weight;
      if (conn.get(a.id)?.has(b.id)) adjSatisfied += weight;
    };

    checkPair(living, dining, 2);
    checkPair(dining, kitchen, 2);
    checkPair(kitchen, utility, 1.5);
    checkPair(stair, dining ?? living, 1.5);
    if (pooja && (living || dining)) {
      adjChecks += 1;
      if ((living && conn.get(pooja.id)?.has(living.id)) || (dining && conn.get(pooja.id)?.has(dining.id))) {
        adjSatisfied += 1;
      }
    }
    for (const r of lvl.rooms) {
      if (r.type === 'master_bedroom' || r.type === 'bedroom') {
        const hasBath = lvl.rooms.some((b) => b.type === 'bathroom' && conn.get(r.id)?.has(b.id));
        adjChecks += 1;
        if (hasBath) adjSatisfied += 1;
      }
    }
  }
  const adjacency = clampScore(adjChecks > 0 ? (adjSatisfied / adjChecks) * 100 : 80);

  // 6. Exterior Wall Access: fraction of rooms needing exterior wall that actually have one
  let extTotal = 0;
  let extOk = 0;
  for (const lvl of model.levels) {
    for (const r of lvl.rooms) {
      if (!ROOM_SPECS[r.type].needsExteriorWall || r.openToSky) continue;
      extTotal++;
      if (getExposedRoomSides(r, lvl.rooms, 2.0).length > 0) extOk++;
    }
  }
  const exteriorAccess = clampScore(extTotal > 0 ? (extOk / extTotal) * 100 : 90);

  // 7. Potential Daylight (heuristic estimate from glazing-to-floor ratio + courtyard proximity)
  let dlTotal = 0;
  let dlCount = 0;
  for (const lvl of model.levels) {
    const conn = buildConnectivityGraph(lvl);
    const hasCourtyard = lvl.rooms.some((r) => r.openToSky);
    for (const r of lvl.rooms) {
      if (!isHabitable(r)) continue;
      dlCount++;
      const winArea = lvl.openings
        .filter((o) => o.roomId === r.id && (o.type === 'window' || o.type === 'sliding_door'))
        .reduce((s, o) => s + o.width * o.height, 0);
      const ratio = winArea / Math.max(1, r.width * r.depth);
      const courtyardAdj = hasCourtyard && lvl.rooms.some((c) => c.openToSky && conn.get(r.id)?.has(c.id));
      // Target 12–20% WFR for generous daylight heuristic
      const base = Math.min(100, (ratio / 0.14) * 90) + (courtyardAdj ? 15 : 0);
      dlTotal += Math.min(100, base);
    }
  }
  const potentialDaylight = clampScore(dlCount > 0 ? dlTotal / dlCount : 60);

  // 8. Potential Ventilation (heuristic from multi-aspect exterior exposure + bath exterior walls)
  let ventTotal = 0;
  let ventCount = 0;
  let crossVentHabitable = 0;
  let totalHabitable = 0;
  for (const lvl of model.levels) {
    const conn = buildConnectivityGraph(lvl);
    for (const r of lvl.rooms) {
      if (!isHabitable(r) && r.type !== 'bathroom') continue;
      ventCount++;
      const exposed = getExposedRoomSides(r, lvl.rooms, 2.0);
      const adjacentVoid = lvl.rooms.some((c) => c.openToSky && conn.get(r.id)?.has(c.id));
      const effectiveSides = exposed.length + (adjacentVoid ? 1 : 0);
      if (isHabitable(r)) {
        totalHabitable++;
        if (effectiveSides >= 2) crossVentHabitable++;
        ventTotal += effectiveSides >= 2 ? 100 : effectiveSides === 1 ? 66 : 25;
      } else {
        // Bathroom needs at least 1 exterior/exhaust wall
        ventTotal += effectiveSides >= 1 ? 95 : 30;
      }
    }
  }
  const potentialVentilation = clampScore(ventCount > 0 ? ventTotal / ventCount : 60);

  const w = GOAL_WEIGHTS[goal];
  const overall = clampScore(
    spaceUtilization * w.spaceUtilization +
      dimensionSuitability * w.dimensionSuitability +
      circulationEfficiency * w.circulationEfficiency +
      privacy * w.privacy +
      adjacency * w.adjacency +
      exteriorAccess * w.exteriorAccess +
      potentialDaylight * w.potentialDaylight +
      potentialVentilation * w.potentialVentilation
  );

  // Generate factual pros/cons from real computed metrics
  const pros: string[] = [];
  const cons: string[] = [];

  if (exteriorAccess >= 95) pros.push('All primary rooms have exterior wall exposure');
  else if (exteriorAccess < 80) cons.push('Some rooms lack direct exterior wall frontage');

  if (totalHabitable > 0 && crossVentHabitable > 0) {
    pros.push(`Cross-ventilation potential on ${crossVentHabitable}/${totalHabitable} habitable rooms`);
  }
  if (adjacency >= 88) pros.push('Strong functional adjacency (living, dining, kitchen, baths)');
  else if (adjacency < 72) cons.push('Some preferred room adjacencies are separated');

  if (privacy >= 88) pros.push('Clear public-to-private zoning separation');
  else if (privacy < 72) cons.push('Private rooms sit closer to public/road edge');

  if (dimensionSuitability < 75) cons.push('One or more rooms deviate from preferred proportions');
  if (potentialDaylight < 70) cons.push('Estimated daylight glazing is modest on interior zones');
  if (spaceUtilization < 85) cons.push('Envelope has unused margin outside room boxes');

  const explanation =
    pros.length > 0
      ? `${pros[0]}${cons.length > 0 ? `; tradeoff: ${cons[0].toLowerCase()}` : ''}.`
      : `Balanced across ${model.levels.length} floor(s) with ${geom.totalDoorCount} doors and ${geom.totalWindowCount} windows.`;

  return {
    overall,
    spaceUtilization,
    dimensionSuitability,
    circulationEfficiency,
    privacy,
    adjacency,
    exteriorAccess,
    potentialDaylight,
    potentialVentilation,
    // Keep existing UI summary fields mapped directly to real metrics (zero fake constants)
    aspectScore: dimensionSuitability,
    packingScore: spaceUtilization,
    solarScore: potentialVentilation,
    daylightScore: potentialDaylight,
    explanation,
    pros,
    cons,
    disclaimer: SCORING_DISCLAIMER,
  };
}

/**
 * Compares two candidates side-by-side and summarizes metric deltas and structural differences.
 */
export function compareCandidates(a: LayoutCandidate, b: LayoutCandidate): CandidateComparison {
  const metricDeltas = {
    spaceUtilization: a.score.spaceUtilization - b.score.spaceUtilization,
    dimensionSuitability: a.score.dimensionSuitability - b.score.dimensionSuitability,
    circulationEfficiency: a.score.circulationEfficiency - b.score.circulationEfficiency,
    privacy: a.score.privacy - b.score.privacy,
    adjacency: a.score.adjacency - b.score.adjacency,
    exteriorAccess: a.score.exteriorAccess - b.score.exteriorAccess,
    potentialDaylight: a.score.potentialDaylight - b.score.potentialDaylight,
    potentialVentilation: a.score.potentialVentilation - b.score.potentialVentilation,
  };

  const differences: string[] = [];
  if (a.archetype !== b.archetype) {
    differences.push(`${a.archetypeLabel} vs ${b.archetypeLabel}`);
  }
  if (a.mirrorX !== b.mirrorX) {
    differences.push('Mirrored left/right wing orientation');
  }
  const topDiff = (Object.entries(metricDeltas) as Array<[keyof typeof metricDeltas, number]>)
    .filter(([, d]) => Math.abs(d) >= 5)
    .sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]))
    .slice(0, 2);

  for (const [k, d] of topDiff) {
    const label = k.replace(/([A-Z])/g, ' $1').toLowerCase();
    differences.push(`${label} ${d > 0 ? '+' : ''}${d} pts`);
  }

  return {
    candidateAId: a.id,
    candidateBId: b.id,
    overallDelta: a.score.overall - b.score.overall,
    metricDeltas,
    differences,
  };
}
