import type { FinishTier, HouseModel, RoomType, Side } from '../../types/house';
import type { PlotAnalysis } from '../plot';
import type { ArchitecturalTypology, PlanningStrategyId, TypologyPlan } from './typology';

export type LayoutGoal = 'balanced' | 'solar' | 'compact' | 'max_area';

export type LayoutArchetypeId =
  | 'core_central'
  | 'split_courtyard'
  | 'front_living_suite'
  | 'garden_terrace_villa';

export type PrivacyTier = 'public' | 'semi_private' | 'private' | 'service' | 'outdoor';

export interface RoomSpec {
  type: RoomType;
  label: string;
  /** Reused directly from ROOM_META in src/lib/units.ts */
  minWidth: number;
  minArea: number;
  preferredWidth: number;
  preferredDepth: number;
  maxAspect: number;
  privacy: PrivacyTier;
  needsExteriorWall: boolean;
  needsDaylight: boolean;
  needsVentilation: boolean;
  preferredAdjacencies: RoomType[];
  avoidAdjacencies: RoomType[];
}

export interface GeneratorConfig {
  plotWidth: number;
  plotDepth: number;
  facing: Side;
  bhk: 1 | 2 | 3 | 4 | 5;
  floors: 1 | 2 | 3;
  goal: LayoutGoal;
  includeParking: boolean;
  includeCourtyard: boolean;
  includeTheatre: boolean;
  includeStudy: boolean;
  includeBalcony: boolean;
  includePooja: boolean;
  includeUtility?: boolean;
  bathroomCount?: number;
  setbacks?: HouseModel['setbacks'];
  finishTier: FinishTier;
  seed: number;
  /** Optional consultation-driven room size targets (feet) */
  preferredRoomSizes?: Partial<Record<RoomType, { width: number; depth: number }>>;
  /** Optional consultation-driven room area priority multipliers (e.g. 0.85 compact, 1.25 spacious) */
  roomScaleFactors?: Partial<Record<RoomType, number>>;
  /** Optional architectural style override */
  style?: HouseModel['style'];
  /** Building typology (defaults to residential when omitted) */
  buildingType?: 'residential' | 'commercial' | 'commercial_residential' | 'mixed_use';
  typology?: 'independent_house' | 'duplex' | 'commercial' | 'commercial_residential' | 'mixed_use' | 'rental_multi_unit' | 'villa';
  plotCondition?: 'empty' | 'existing_structure' | 'corner' | 'irregular';
  shopCount?: number;
  shopWidthFt?: number;
  hasShutters?: boolean;
  separateShopEntrances?: boolean;
  independentResidentialEntry?: boolean;
  staircaseType?: 'internal' | 'external';
  staircaseLocation?: 'center' | 'front' | 'side' | 'rear';
  upperUnitsIndependent?: boolean;
  rentalUnitsPerFloor?: number;
}

export interface LayoutConflict {
  code:
    | 'INVALID_PLOT'
    | 'INVALID_CONFIG'
    | 'INVALID_SETBACKS'
    | 'INSUFFICIENT_AREA'
    | 'NARROW_PLOT'
    | 'NO_VALID_CANDIDATE'
    | 'TIGHT_FIT'
    | 'OPTIONAL_DROPPED';
  severity: 'error' | 'warning';
  title: string;
  detail: string;
  suggestion: string;
}

export interface PlannedRoom {
  key: string;
  name: string;
  type: RoomType;
  required: boolean;
  openToSky?: boolean;
  isBalcony?: boolean;
  wallHeight?: number;
}

export interface FloorProgram {
  levelIndex: number;
  name: string;
  rooms: PlannedRoom[];
}

export interface LayoutProgram {
  floors: FloorProgram[];
  totalBedrooms: number;
  totalBathrooms: number;
  minGroundAreaSqft: number;
  minTotalAreaSqft: number;
  requestedFeatures: string[];
  isCommercial?: boolean;
  isPureCommercial?: boolean;
  isRentalMultiUnit?: boolean;
  rentalUnitsPerFloor?: number;
  shopCount?: number;
  requiresShutters?: boolean;
  independentResidentialEntry?: boolean;
}

export interface ValidationIssue {
  code:
    | 'OVERLAP'
    | 'OUT_OF_BOUNDS'
    | 'SETBACK_VIOLATION'
    | 'MIN_DIMENSION'
    | 'MIN_AREA'
    | 'UNREACHABLE_ROOM'
    | 'MISSING_REQUIRED_ROOM'
    | 'BAD_ADJACENCY'
    | 'STAIR_ALIGNMENT'
    | 'WALKTHROUGH_BEDROOM'
    | 'OPENING_INVALID'
    | 'COMMERCIAL_REQUIREMENT'
    | 'IRREGULAR_PLOT_APPROXIMATION'
    | 'POOR_PROPORTION';
  severity?: 'critical' | 'warning' | 'info';
  /** Distinguishes geometric violations from functional concerns and architectural quality warnings. */
  category?: 'geometric' | 'functional' | 'architectural_quality';
  levelIndex?: number;
  roomId?: string;
  openingId?: string;
  message: string;
  recommendation?: string;
}

export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
  stats: {
    overlapCount: number;
    outOfBoundsCount: number;
    unreachableRooms: string[];
    stairsAligned: boolean;
    walkthroughBedrooms: string[];
  };
}

export interface ScoreMetricDetail {
  id: string;
  label: string;
  score: number;
  weight: number;
  status: 'good' | 'fair' | 'poor';
  category: 'universal' | 'typology' | 'site' | 'environmental';
  explanation: string;
}

export interface ScoreBreakdown {
  overall: number;
  spaceUtilization: number;
  dimensionSuitability: number;
  circulationEfficiency: number;
  privacy: number;
  adjacency: number;
  exteriorAccess: number;
  potentialDaylight: number;
  potentialVentilation: number;
  /** Backwards-compatible summary fields for existing UI bars */
  aspectScore: number;
  packingScore: number;
  solarScore: number;
  daylightScore: number;
  explanation: string;
  pros: string[];
  cons: string[];
  disclaimer: string;
  metrics?: ScoreMetricDetail[];
  typologyMetrics?: Array<{ label: string; score: number }>;
  weightRationale?: string;
  referenceNotes?: Array<{ source: string; url: string; principle: string; assumption: string }>;
}

export interface LayoutCandidate {
  id: string;
  archetype: LayoutArchetypeId;
  archetypeLabel: string;
  variantLabel: string;
  strategy?: PlanningStrategyId;
  typology?: ArchitecturalTypology;
  mirrorX: boolean;
  seed: number;
  model: HouseModel;
  validation: ValidationResult;
  score: ScoreBreakdown;
  signature: string;
}

export interface CandidateComparison {
  candidateAId: string;
  candidateBId: string;
  overallDelta: number;
  metricDeltas: Record<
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
  differences: string[];
}

export interface LayoutGenerationResult {
  ok: boolean;
  plot: PlotAnalysis;
  program: LayoutProgram;
  typologyPlan?: TypologyPlan;
  candidates: LayoutCandidate[];
  selected: LayoutCandidate | null;
  conflicts: LayoutConflict[];
  candidatesEvaluated: number;
  candidatesRejected: number;
  algorithm: string;
}
