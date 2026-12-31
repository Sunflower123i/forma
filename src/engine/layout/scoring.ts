import { computeHouseGeometry } from '../geometry';
import type { PlotAnalysis } from '../plot';
import type { HouseModel, Room } from '../../types/house';
import { ROOM_SPECS } from './program';
import { buildConnectivityGraph, buildPortalGraph, getExposedRoomSides, touchesBoundarySide } from './validator';
import type {
  CandidateComparison,
  GeneratorConfig,
  LayoutCandidate,
  LayoutGoal,
  ScoreBreakdown,
  ScoreMetricDetail,
  ValidationResult,
} from './types';
import type { ArchitecturalTypology, TypologyPlan } from './typology';

export const SCORING_DISCLAIMER =
  'Preliminary geometric heuristic score for layout comparison only; does not certify regulatory, structural, lighting, or HVAC compliance.';

type WeightVector = Record<
  | 'spaceUtilization'
  | 'dimensionSuitability'
  | 'circulationEfficiency'
  | 'privacy'
  | 'adjacency'
  | 'exteriorAccess'
  | 'potentialDaylight'
  | 'potentialVentilation',
  number
>;

const GOAL_WEIGHTS: Record<LayoutGoal, WeightVector> = {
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

/**
 * Typology-specific weight profiles grounded in each building type's primary architectural priorities.
 * Every weight vector sums to 1.00.
 */
const TYPOLOGY_WEIGHTS: Record<ArchitecturalTypology, { weights: WeightVector; rationale: string }> = {
  independent_house: {
    weights: GOAL_WEIGHTS.balanced,
    rationale: 'Balanced residential weights across room proportions, circulation, adjacency, and daylight.',
  },
  duplex: {
    weights: {
      spaceUtilization: 0.12,
      dimensionSuitability: 0.14,
      circulationEfficiency: 0.16,
      privacy: 0.16,
      adjacency: 0.15,
      exteriorAccess: 0.07,
      potentialDaylight: 0.1,
      potentialVentilation: 0.1,
    },
    rationale: 'Duplex weights prioritize vertical public/private privacy, staircase circulation integration, and floor-to-floor adjacency.',
  },
  commercial: {
    weights: {
      spaceUtilization: 0.16,
      dimensionSuitability: 0.18,
      circulationEfficiency: 0.18,
      privacy: 0.04,
      adjacency: 0.08,
      exteriorAccess: 0.2,
      potentialDaylight: 0.1,
      potentialVentilation: 0.06,
    },
    rationale: 'Pure commercial weights prioritize street frontage, shop bay proportions, and customer/service circulation over residential privacy.',
  },
  commercial_residential: {
    weights: {
      spaceUtilization: 0.1,
      dimensionSuitability: 0.14,
      circulationEfficiency: 0.15,
      privacy: 0.18,
      adjacency: 0.12,
      exteriorAccess: 0.16,
      potentialDaylight: 0.08,
      potentialVentilation: 0.07,
    },
    rationale: 'Commercial-residential weights prioritize commercial/residential entrance separation (privacy) and active road-facing shop frontage.',
  },
  mixed_use: {
    weights: {
      spaceUtilization: 0.1,
      dimensionSuitability: 0.14,
      circulationEfficiency: 0.15,
      privacy: 0.18,
      adjacency: 0.12,
      exteriorAccess: 0.16,
      potentialDaylight: 0.08,
      potentialVentilation: 0.07,
    },
    rationale: 'Mixed-use weights prioritize retail street frontage alongside isolated upper-level residential access and privacy.',
  },
  rental_multi_unit: {
    weights: {
      spaceUtilization: 0.1,
      dimensionSuitability: 0.14,
      circulationEfficiency: 0.18,
      privacy: 0.2,
      adjacency: 0.12,
      exteriorAccess: 0.07,
      potentialDaylight: 0.07,
      potentialVentilation: 0.12,
    },
    rationale: 'Rental multi-unit weights prioritize unit independence (privacy), direct shared-core circulation, and multi-aspect cross-ventilation.',
  },
  villa: {
    weights: {
      spaceUtilization: 0.07,
      dimensionSuitability: 0.16,
      circulationEfficiency: 0.09,
      privacy: 0.12,
      adjacency: 0.14,
      exteriorAccess: 0.1,
      potentialDaylight: 0.16,
      potentialVentilation: 0.16,
    },
    rationale: 'Villa weights prioritize daylight, cross-ventilation, generous room proportions, and indoor/outdoor courtyard adjacency without penalizing open courts.',
  },
};

function clampScore(v: number): number {
  return Math.max(0, Math.min(100, Math.round(v)));
}

function isHabitable(r: Room): boolean {
  return ['living', 'dining', 'kitchen', 'master_bedroom', 'bedroom', 'study', 'shop'].includes(r.type);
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

function metricStatus(score: number): 'good' | 'fair' | 'poor' {
  return score >= 80 ? 'good' : score >= 60 ? 'fair' : 'poor';
}

/**
 * Evaluates courtyard usability from actual geometry and habitable room adjacency.
 * Note: Numerical thresholds (6' min side, 42 sq.ft area, 2.2 aspect) are FORMA
 * engineering heuristics for comparative scoring, not universal architectural standards.
 */
function evaluateCourtyardUsability(model: HouseModel): number | null {
  const courtyards = model.levels.flatMap((lvl) =>
    lvl.rooms.filter((r) => r.type === 'courtyard' || r.openToSky).map((c) => ({ lvl, c }))
  );
  if (courtyards.length === 0) return null;

  let total = 0;
  for (const { lvl, c } of courtyards) {
    const conn = buildConnectivityGraph(lvl);
    const minSide = Math.min(c.width, c.depth);
    const maxSide = Math.max(c.width, c.depth);
    const area = c.width * c.depth;
    const aspect = maxSide / Math.max(0.5, minSide);

    const sizeScore = minSide >= 6 && area >= 42 ? 100 : minSide >= 4.5 && area >= 25 ? 65 : 25;
    const propScore = aspect <= 2.2 ? 100 : aspect <= 2.8 ? 75 : 40;
    const adjHabitable = lvl.rooms.filter((r) => r.id !== c.id && isHabitable(r) && conn.get(c.id)?.has(r.id));
    const adjScore = adjHabitable.length >= 3 ? 100 : adjHabitable.length === 2 ? 80 : adjHabitable.length === 1 ? 50 : 0;

    // Count openings on habitable rooms facing or adjoining the courtyard
    const courtyardOpenings = adjHabitable.filter((r) =>
      lvl.openings.some((o) => o.roomId === r.id && (o.type === 'window' || o.type === 'sliding_door' || o.type === 'door'))
    ).length;
    const openingScore = adjHabitable.length > 0 ? Math.min(100, (courtyardOpenings / adjHabitable.length) * 100) : 0;

    total += sizeScore * 0.3 + propScore * 0.2 + adjScore * 0.35 + openingScore * 0.15;
  }
  return clampScore(total / courtyards.length);
}

/**
 * Computes an explainable, purely geometric 8-metric score from actual HouseModel & HouseGeometry,
 * calibrated to the resolved ArchitecturalTypology and PlotProfile.
 */
export function scoreCandidate(
  model: HouseModel,
  plot: PlotAnalysis,
  goal: LayoutGoal,
  validation: ValidationResult,
  typologyPlan?: TypologyPlan,
  cfg?: GeneratorConfig
): ScoreBreakdown {
  const geom = computeHouseGeometry(model);
  const buildableArea = Math.max(1, plot.canonical.buildable.width * plot.canonical.buildable.depth);
  const typology = typologyPlan?.typology ?? 'independent_house';
  const isPureCommercial = Boolean(typologyPlan?.constraints.isPureCommercial);
  const hasCommercialGround = Boolean(typologyPlan?.constraints.hasCommercialGround);
  const isRentalMultiUnit = typology === 'rental_multi_unit';
  const isNarrow = typologyPlan?.plotProfile.shapeClass === 'narrow';
  const isCorner = typologyPlan?.plotProfile.condition === 'corner' || cfg?.plotCondition === 'corner';
  const courtyardUsability = evaluateCourtyardUsability(model);

  // 1. Space Utilisation: how efficiently enclosed areas pack each level's buildable envelope
  // (Villa excludes open-to-sky courtyards from dead-space penalty; duplex/villa upper floors allow step-backs; narrow plots use calibrated target)
  const floorPacking = geom.levels.map((lg) => {
    const enclosed = lg.level.rooms.filter((r) => !r.openToSky).reduce((s, r) => s + r.width * r.depth, 0);
    const openCourts = lg.level.rooms.filter((r) => r.openToSky).reduce((s, r) => s + r.width * r.depth, 0);
    const effectiveEnv = Math.max(1, buildableArea - (typology === 'villa' ? openCourts : 0));
    const ratio = enclosed / effectiveEnv;
    if (lg.level.index >= 1 && (typology === 'duplex' || typology === 'villa')) {
      return Math.min(100, (ratio / 0.72) * 100);
    }
    return Math.min(100, isNarrow ? (ratio / 0.88) * 100 : ratio * 100);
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
    const effectiveMaxAspect = isNarrow && r.type !== 'shop' ? spec.maxAspect * 1.15 : spec.maxAspect;
    const aspectPenalty =
      aspect > effectiveMaxAspect ? Math.min(55, (aspect - effectiveMaxAspect) * 28) : (aspect - 1) * 8;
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

  // 3. Circulation Efficiency: shortest-path hop depth from entry + shared-core ratio + walk-through penalty
  let circTotal = 0;
  let circSamples = 0;
  for (const lvl of model.levels) {
    const conn = buildConnectivityGraph(lvl);
    const entry =
      lvl.index === 0
        ? hasCommercialGround || isRentalMultiUnit
          ? lvl.rooms.find((r) => r.type === 'foyer') ?? lvl.rooms.find((r) => r.type === 'staircase') ?? lvl.rooms[0]
          : lvl.rooms.find((r) => r.type === 'living') ?? lvl.rooms[0]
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
      if (isPureCommercial && r.type === 'shop') {
        // Pure commercial shops are accessed directly from road frontage; evaluate frontage access instead of interior hop depth
        const hasRoadOpening = touchesBoundarySide(r, plot, plot.roadSide) &&
          lvl.openings.some((o) => o.roomId === r.id && o.side === plot.roadSide && (o.type === 'shutter' || o.type === 'door' || o.type === 'sliding_door'));
        circTotal += hasRoadOpening ? 100 : 35;
        circSamples++;
        continue;
      }
      const d = dist.get(r.id) ?? 5;
      // 1–2 hops = ideal; 3 = acceptable; 4+ = deep/inefficient
      const hopScore = d <= 2 ? 100 : d === 3 ? 82 : d === 4 ? 62 : 40;
      circTotal += hopScore;
      circSamples++;
    }
  }
  const walkthroughPenalty = validation.stats.walkthroughBedrooms.length * 20;
  const circulationEfficiency = clampScore(circTotal / Math.max(1, circSamples) - walkthroughPenalty);

  // 4. Privacy & Typological Zoning Separation
  let privPoints = 100;
  let privChecks = 0;
  let privHits = 0;
  for (const lvl of model.levels) {
    const conn = buildConnectivityGraph(lvl);
    const portals = buildPortalGraph(lvl);
    const isCommGroundLvl = hasCommercialGround && lvl.index === 0;
    if (isPureCommercial) {
      // Pure commercial: shops must be independent (no shop-to-shop pass-through) and service WC accessed off lobby
      const shops = lvl.rooms.filter((r) => r.type === 'shop');
      const foyer = lvl.rooms.find((r) => r.type === 'foyer');
      const wc = lvl.rooms.find((r) => r.type === 'bathroom');
      for (const s of shops) {
        privChecks++;
        const crossShop = Array.from(portals.get(s.id) ?? []).some((nid) => lvl.rooms.find((x) => x.id === nid)?.type === 'shop');
        if (!crossShop) privHits++;
        else privPoints -= 20;
      }
      if (wc && foyer) {
        privChecks++;
        if (portals.get(foyer.id)?.has(wc.id)) privHits++;
        else privPoints -= 10;
      }
    } else if (isCommGroundLvl) {
      // Commercial-residential: score commercial/residential separation on Ground Floor via actual portals
      const shops = lvl.rooms.filter((r) => r.type === 'shop');
      const foyer = lvl.rooms.find((r) => r.type === 'foyer');
      const stair = lvl.rooms.find((r) => r.type === 'staircase');
      privChecks++;
      const hasSeparation = Boolean(foyer && (!stair || portals.get(foyer.id)?.has(stair.id) || conn.get(foyer.id)?.has(stair.id)));
      const shopTouchesStair = stair
        ? shops.some((s) => portals.get(s.id)?.has(stair.id) || (foyer ? portals.get(s.id)?.has(foyer.id) : false))
        : false;
      if (hasSeparation && !shopTouchesStair) privHits++;
      else privPoints -= 22;
    } else if (isRentalMultiUnit) {
      // Rental multi-unit: score independence of each unit via actual doorways (not shared party walls)
      const units = lvl.rooms.filter((r) => r.type === 'living');
      const hub = lvl.rooms.find((r) => r.type === 'staircase') ?? lvl.rooms.find((r) => r.type === 'foyer');
      privChecks += units.length;
      for (const u of units) {
        const prefix = u.name.match(/^(Unit \d+)\s/)?.[1];
        const unitRooms = prefix ? lvl.rooms.filter((r) => r.name.startsWith(`${prefix} `)) : [u];
        const crossUnitDoor = unitRooms.some((ur) =>
          Array.from(portals.get(ur.id) ?? []).some((nid) => {
            const nb = lvl.rooms.find((x) => x.id === nid);
            const np = nb?.name.match(/^(Unit \d+)\s/)?.[1];
            return Boolean(prefix && np && prefix !== np);
          })
        );
        const hasHubDoor = hub ? portals.get(hub.id)?.has(u.id) : true;
        if (!crossUnitDoor && hasHubDoor) privHits++;
        else privPoints -= 20;
      }
    }
    for (const r of lvl.rooms) {
      const dRoad = normalizedDepthFromRoad(r, plot);
      if (lvl.index === 0 && r.type === 'living' && !isRentalMultiUnit) {
        privChecks++;
        if (dRoad <= 0.45) privHits++;
      } else if (lvl.index === 0 && (r.type === 'bedroom' || r.type === 'master_bedroom') && !isRentalMultiUnit) {
        privChecks++;
        if (dRoad >= 0.45) privHits++;
        else privPoints -= 10;
      } else if (r.type === 'master_bedroom' && lvl.index >= 1) {
        privChecks++;
        privHits++; // upper floor offers strong acoustic/visual separation
      }

      const spec = ROOM_SPECS[r.type];
      const adjCheckSet = isRentalMultiUnit ? portals.get(r.id) ?? new Set<string>() : conn.get(r.id) ?? new Set<string>();
      for (const nbId of adjCheckSet) {
        const nb = lvl.rooms.find((x) => x.id === nbId);
        if (!nb) continue;
        if (isRentalMultiUnit && ((r.type === 'living' && nb.type === 'bathroom') || (r.type === 'bathroom' && nb.type === 'living'))) {
          continue;
        }
        if (spec.avoidAdjacencies.includes(nb.type)) {
          privPoints -= r.type === 'master_bedroom' && nb.type === 'garage' ? 14 : 6;
        }
      }
    }
  }
  const zoningRatio = privChecks > 0 ? (privHits / privChecks) * 100 : 85;
  const privacy = clampScore(zoningRatio * 0.5 + Math.max(0, privPoints) * 0.5);

  // 5. Room Adjacency: typology-aware preferred shared-wall / portal links across actual geometry
  let adjChecks = 0;
  let adjSatisfied = 0;
  for (const lvl of model.levels) {
    const conn = buildConnectivityGraph(lvl);
    const portals = buildPortalGraph(lvl);
    const checkPair = (a?: Room, b?: Room, weight = 1) => {
      if (!a || !b) return;
      adjChecks += weight;
      if (conn.get(a.id)?.has(b.id)) adjSatisfied += weight;
    };

    if (isPureCommercial && lvl.index === 0) {
      const foyer = lvl.rooms.find((r) => r.type === 'foyer');
      const wc = lvl.rooms.find((r) => r.type === 'bathroom');
      const stair = lvl.rooms.find((r) => r.type === 'staircase');
      const shops = lvl.rooms.filter((r) => r.type === 'shop');
      if (foyer && wc) {
        adjChecks += 2;
        if (portals.get(foyer.id)?.has(wc.id) || conn.get(foyer.id)?.has(wc.id)) adjSatisfied += 2;
      }
      if (foyer && stair) checkPair(foyer, stair, 1.5);
      for (const s of shops) {
        adjChecks += 1.5;
        if (touchesBoundarySide(s, plot, plot.roadSide)) adjSatisfied += 1.5;
      }
      continue;
    }

    if (isRentalMultiUnit) {
      for (const uLiving of lvl.rooms.filter((r) => r.type === 'living')) {
        const prefix = uLiving.name.match(/^(Unit \d+)\s/)?.[1];
        const uKit = lvl.rooms.find((r) => r.type === 'kitchen' && (!prefix || r.name.startsWith(`${prefix} `)));
        const uBed = lvl.rooms.find((r) => r.type === 'bedroom' && (!prefix || r.name.startsWith(`${prefix} `)));
        const uBath = lvl.rooms.find((r) => r.type === 'bathroom' && (!prefix || r.name.startsWith(`${prefix} `)));
        const core = lvl.rooms.find((r) => r.type === 'staircase' || r.type === 'foyer');
        checkPair(uLiving, core, 2);
        checkPair(uLiving, uKit, 1.5);
        checkPair(uLiving, uBed, 1.5);
        checkPair(uBed ?? uLiving, uBath, 1);
      }
      continue;
    }

    const living = lvl.rooms.find((r) => r.type === 'living');
    const dining = lvl.rooms.find((r) => r.type === 'dining');
    const kitchen = lvl.rooms.find((r) => r.type === 'kitchen');
    const utility = lvl.rooms.find((r) => r.type === 'utility');
    const stair = lvl.rooms.find((r) => r.type === 'staircase');
    const foyer = lvl.rooms.find((r) => r.type === 'foyer');
    const pooja = lvl.rooms.find((r) => r.type === 'pooja');
    const courtyard = lvl.rooms.find((r) => r.type === 'courtyard');

    checkPair(living, dining, 2);
    checkPair(dining, kitchen, 2);
    checkPair(kitchen, utility, 1.5);
    checkPair(stair, hasCommercialGround && lvl.index === 0 ? foyer : dining ?? living, 1.5);
    if (courtyard) checkPair(courtyard, living ?? dining, 1.5);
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

  // 6. Exterior Wall Access + Commercial Frontage / Corner Dual-Frontage Utilization
  let extTotal = 0;
  let extOk = 0;
  for (const lvl of model.levels) {
    for (const r of lvl.rooms) {
      if (!ROOM_SPECS[r.type].needsExteriorWall || r.openToSky) continue;
      extTotal++;
      if (getExposedRoomSides(r, lvl.rooms, 2.0).length > 0) extOk++;
    }
  }
  let exteriorAccess = clampScore(extTotal > 0 ? (extOk / extTotal) * 100 : 90);
  let frontageUtilizationPct: number | null = null;
  if (hasCommercialGround && model.levels[0]) {
    const g = model.levels[0];
    const shops = g.rooms.filter((r) => r.type === 'shop');
    const isEW = plot.roadSide === 'east' || plot.roadSide === 'west';
    const activatedSpan = shops.reduce((s, r) => {
      if (!touchesBoundarySide(r, plot, plot.roadSide)) return s;
      const hasOpening = g.openings.some(
        (o) => o.roomId === r.id && o.side === plot.roadSide && (o.type === 'shutter' || o.type === 'door' || o.type === 'sliding_door')
      );
      if (!hasOpening) return s;
      return s + (isEW ? r.depth : r.width);
    }, 0);
    frontageUtilizationPct = clampScore((activatedSpan / Math.max(1, plot.canonical.buildable.width)) * 100);
    exteriorAccess = clampScore(exteriorAccess * 0.5 + frontageUtilizationPct * 0.5);
  }
  let cornerFlankActive: boolean | null = null;
  if (isCorner && model.levels[0]) {
    const g = model.levels[0];
    const flanks = plot.roadSide === 'north' || plot.roadSide === 'south' ? ['east', 'west'] : ['north', 'south'];
    cornerFlankActive = g.openings.some((o) => {
      if (!flanks.includes(o.side)) return false;
      if (o.type !== 'door' && o.type !== 'sliding_door' && o.type !== 'shutter') return false;
      const owner = g.rooms.find((r) => r.id === o.roomId);
      if (!owner || !touchesBoundarySide(owner, plot, o.side)) return false;
      return getExposedRoomSides(owner, g.rooms, 1.5).some((e) => e.side === o.side);
    });
    exteriorAccess = clampScore(exteriorAccess * 0.8 + (cornerFlankActive ? 100 : 35) * 0.2);
  }

  // 7. Potential Daylight (heuristic estimate from glazing-to-floor ratio + usable courtyard proximity)
  let dlTotal = 0;
  let dlCount = 0;
  for (const lvl of model.levels) {
    const conn = buildConnectivityGraph(lvl);
    const hasUsableCourtyard =
      lvl.rooms.some((r) => r.openToSky) && (courtyardUsability === null || courtyardUsability >= 50);
    for (const r of lvl.rooms) {
      if (!isHabitable(r)) continue;
      dlCount++;
      const winArea = lvl.openings
        .filter((o) => o.roomId === r.id && (o.type === 'window' || o.type === 'sliding_door' || o.type === 'shutter'))
        .reduce((s, o) => s + o.width * o.height, 0);
      const ratio = winArea / Math.max(1, r.width * r.depth);
      const courtyardAdj = hasUsableCourtyard && lvl.rooms.some((c) => c.openToSky && conn.get(r.id)?.has(c.id));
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
  const unventilatedRooms: string[] = [];
  for (const lvl of model.levels) {
    const conn = buildConnectivityGraph(lvl);
    const usableCourt = courtyardUsability === null || courtyardUsability >= 50;
    for (const r of lvl.rooms) {
      if (!isHabitable(r) && r.type !== 'bathroom') continue;
      ventCount++;
      const exposed = getExposedRoomSides(r, lvl.rooms, 2.0);
      const adjacentVoid = usableCourt && lvl.rooms.some((c) => c.openToSky && conn.get(r.id)?.has(c.id));
      const effectiveSides = exposed.length + (adjacentVoid ? 1 : 0);
      if (effectiveSides === 0 && ROOM_SPECS[r.type].needsVentilation) {
        unventilatedRooms.push(r.name);
      }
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

  const baseWeights = typologyPlan ? TYPOLOGY_WEIGHTS[typology].weights : GOAL_WEIGHTS[goal];
  const w: WeightVector = { ...baseWeights };
  if (goal === 'solar') {
    w.potentialDaylight = +(w.potentialDaylight + 0.05).toFixed(2);
    w.potentialVentilation = +(w.potentialVentilation + 0.05).toFixed(2);
    w.spaceUtilization = Math.max(0.04, +(w.spaceUtilization - 0.05).toFixed(2));
    w.dimensionSuitability = Math.max(0.06, +(w.dimensionSuitability - 0.05).toFixed(2));
  } else if (isNarrow) {
    w.circulationEfficiency = +(w.circulationEfficiency + 0.04).toFixed(2);
    w.spaceUtilization = +(w.spaceUtilization + 0.02).toFixed(2);
    w.potentialDaylight = Math.max(0.04, +(w.potentialDaylight - 0.03).toFixed(2));
    w.exteriorAccess = Math.max(0.04, +(w.exteriorAccess - 0.03).toFixed(2));
  }
  const wSum = Object.values(w).reduce((a, b) => a + b, 0);
  const baseOverall =
    (spaceUtilization * w.spaceUtilization +
      dimensionSuitability * w.dimensionSuitability +
      circulationEfficiency * w.circulationEfficiency +
      privacy * w.privacy +
      adjacency * w.adjacency +
      exteriorAccess * w.exteriorAccess +
      potentialDaylight * w.potentialDaylight +
      potentialVentilation * w.potentialVentilation) /
    wSum;
  const criticalCount = validation.issues.filter((i) => (i.severity ?? 'critical') === 'critical').length;
  const warningCount = validation.issues.filter((i) => i.severity === 'warning' && i.code !== 'IRREGULAR_PLOT_APPROXIMATION').length;
  const courtyardAdjust = courtyardUsability !== null && typology === 'villa' ? (courtyardUsability - 75) * 0.12 : 0;
  const rawOverall = clampScore(baseOverall + courtyardAdjust - criticalCount * 15 - warningCount * 2);
  // Critical geometric or accessibility failures must never be masked by a high aggregate score
  const overall = criticalCount > 0 ? Math.min(49, rawOverall) : rawOverall;

  // Generate factual pros/cons from real computed metrics
  const pros: string[] = [];
  const cons: string[] = [];

  if (typologyPlan?.plotProfile.isApproximatedPolygon && typologyPlan.plotProfile.approximationWarning) {
    cons.push(typologyPlan.plotProfile.approximationWarning);
  }
  if (frontageUtilizationPct !== null) {
    pros.push(`Commercial frontage utilization: ${frontageUtilizationPct}% of buildable road edge`);
  }
  if (courtyardUsability !== null) {
    if (courtyardUsability >= 75) pros.push(`Usable courtyard (${courtyardUsability}/100) bordering habitable rooms`);
    else cons.push(`Courtyard usability is limited (${courtyardUsability}/100) by size or weak room adjacency`);
  }
  if (cornerFlankActive !== null) {
    if (cornerFlankActive) pros.push('Secondary flank-road frontage is activated with an exposed opening');
    else cons.push('Secondary flank-road frontage lacks an active exposed opening');
  }
  if (exteriorAccess >= 95) pros.push('All primary rooms have exterior wall exposure');
  else if (exteriorAccess < 80) cons.push('Some rooms lack direct exterior wall frontage');

  if (totalHabitable > 0 && crossVentHabitable > 0) {
    pros.push(`Cross-ventilation potential on ${crossVentHabitable}/${totalHabitable} habitable rooms`);
  }
  if (adjacency >= 88) pros.push('Strong functional adjacency for this typology');
  else if (adjacency < 72) cons.push('Some preferred room adjacencies are separated');

  if (privacy >= 88) {
    pros.push(
      hasCommercialGround && !isPureCommercial
        ? 'Clean commercial/residential separation'
        : isRentalMultiUnit
        ? 'Independent rental units with isolated entrances'
        : 'Clear public-to-private zoning separation'
    );
  } else if (privacy < 72) {
    cons.push('Private or unit zones sit closer to shared/public edges');
  }

  if (unventilatedRooms.length > 0) {
    cons.push(`Geometric ventilation estimate: ${unventilatedRooms.slice(0, 3).join(', ')} lack exposed exterior/courtyard walls (mechanical exhaust needed)`);
  }
  if (circulationEfficiency < 75) cons.push('Circulation paths require extra hops or pass-throughs from primary entry');
  if (dimensionSuitability < 75) cons.push('One or more rooms deviate from preferred proportions');
  if (potentialDaylight < 70) cons.push('Estimated daylight glazing is modest on interior zones');
  if (spaceUtilization < 85 && typology !== 'villa') cons.push('Envelope has unused margin outside room boxes');

  const weightRationale = typologyPlan
    ? `${TYPOLOGY_WEIGHTS[typology].rationale}${isNarrow ? ' Narrow-plot adjustment boosts circulation & packing weights.' : ''}`
    : undefined;

  const referenceNotes = typologyPlan?.matchedReferences.slice(0, 2).map((ref) => ({
    source: ref.source,
    url: ref.url,
    principle: ref.extractedPrinciples[0] ?? '',
    assumption: ref.engineeringAssumptions[0] ?? '',
  }));

  const metrics: ScoreMetricDetail[] = [
    {
      id: 'space_utilization',
      label: 'Space Utilization',
      score: spaceUtilization,
      weight: +(w.spaceUtilization / wSum).toFixed(2),
      status: metricStatus(spaceUtilization),
      category: 'universal',
      explanation: `Enclosed floor area packing across ${model.levels.length} floor(s)${isNarrow ? ' (narrow-plot calibrated)' : ''}.`,
    },
    {
      id: 'dimension_suitability',
      label: 'Room Proportions',
      score: dimensionSuitability,
      weight: +(w.dimensionSuitability / wSum).toFixed(2),
      status: metricStatus(dimensionSuitability),
      category: 'universal',
      explanation: `Aspect ratios and area fit across ${allRooms.length} rooms.`,
    },
    {
      id: 'circulation_efficiency',
      label: 'Circulation Efficiency',
      score: circulationEfficiency,
      weight: +(w.circulationEfficiency / wSum).toFixed(2),
      status: metricStatus(circulationEfficiency),
      category: isPureCommercial || isRentalMultiUnit ? 'typology' : 'universal',
      explanation: isPureCommercial
        ? 'Direct road-frontage shop access and lobby-to-service reachability.'
        : 'Shortest-path hop depth from primary entry/stair core without walk-through bedrooms.',
    },
    {
      id: 'privacy_zoning',
      label: hasCommercialGround && !isPureCommercial ? 'Commercial/Residential Separation' : isRentalMultiUnit ? 'Unit Independence' : 'Privacy & Zoning',
      score: privacy,
      weight: +(w.privacy / wSum).toFixed(2),
      status: metricStatus(privacy),
      category: hasCommercialGround || isRentalMultiUnit ? 'typology' : 'universal',
      explanation: isRentalMultiUnit
        ? 'Isolated unit entrances off shared core with zero cross-unit doorways.'
        : hasCommercialGround && !isPureCommercial
        ? 'Independent residential lobby/staircase separated from commercial shop bays.'
        : 'Public-to-private depth gradient and separation of incompatible adjacencies.',
    },
    {
      id: 'adjacency',
      label: 'Functional Adjacency',
      score: adjacency,
      weight: +(w.adjacency / wSum).toFixed(2),
      status: metricStatus(adjacency),
      category: 'universal',
      explanation: 'Shared-wall and doorway coordination between functionally paired rooms.',
    },
    {
      id: 'exterior_access',
      label: hasCommercialGround ? 'Frontage & Exterior Access' : 'Exterior Exposure',
      score: exteriorAccess,
      weight: +(w.exteriorAccess / wSum).toFixed(2),
      status: metricStatus(exteriorAccess),
      category: hasCommercialGround || isCorner ? 'site' : 'universal',
      explanation: hasCommercialGround
        ? `Activated road-facing shop frontage${frontageUtilizationPct !== null ? ` (${frontageUtilizationPct}%)` : ''} and exterior wall exposure.`
        : 'Exterior wall availability for rooms requiring daylight/ventilation.',
    },
    {
      id: 'potential_daylight',
      label: 'Potential Daylight (Est.)',
      score: potentialDaylight,
      weight: +(w.potentialDaylight / wSum).toFixed(2),
      status: metricStatus(potentialDaylight),
      category: 'environmental',
      explanation: 'Geometric window-to-floor ratio and usable courtyard proximity (not a lighting simulation).',
    },
    {
      id: 'potential_ventilation',
      label: 'Potential Ventilation (Est.)',
      score: potentialVentilation,
      weight: +(w.potentialVentilation / wSum).toFixed(2),
      status: metricStatus(potentialVentilation),
      category: 'environmental',
      explanation: 'Geometric multi-aspect exterior exposure proxy (not an airflow/CFD simulation).',
    },
  ];

  const typologyMetrics: Array<{ label: string; score: number }> = [
    ...(frontageUtilizationPct !== null ? [{ label: 'Commercial Frontage', score: frontageUtilizationPct }] : []),
    ...(courtyardUsability !== null ? [{ label: 'Courtyard Usability', score: courtyardUsability }] : []),
    { label: 'Circulation', score: circulationEfficiency },
    { label: isRentalMultiUnit ? 'Unit Independence' : 'Zoning / Privacy', score: privacy },
    { label: 'Daylight (Est.)', score: potentialDaylight },
  ];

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
    aspectScore: dimensionSuitability,
    packingScore: spaceUtilization,
    solarScore: potentialVentilation,
    daylightScore: potentialDaylight,
    explanation,
    pros,
    cons,
    disclaimer: typologyPlan?.plotProfile.isApproximatedPolygon
      ? `${SCORING_DISCLAIMER} Irregular plot boundary is approximated as an inscribed rectangle.`
      : SCORING_DISCLAIMER,
    metrics,
    typologyMetrics,
    weightRationale,
    referenceNotes,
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
  const aCrit = a.validation.issues.filter((i) => (i.severity ?? 'critical') === 'critical').length;
  const bCrit = b.validation.issues.filter((i) => (i.severity ?? 'critical') === 'critical').length;
  if (aCrit !== bCrit) {
    differences.push(`Critical issues: ${aCrit} vs ${bCrit}`);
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
