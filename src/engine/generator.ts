import { generateLayoutCandidates } from './layout/solver';
import type {
  GeneratorConfig,
  LayoutCandidate,
  LayoutConflict,
  LayoutGenerationResult,
  LayoutGoal,
} from './layout/types';
import type { HouseModel } from '../types/house';

export type {
  GeneratorConfig,
  LayoutArchetypeId,
  LayoutCandidate,
  LayoutConflict,
  LayoutGenerationResult,
  LayoutGoal,
  ScoreBreakdown,
  ScoreMetricDetail,
  ValidationIssue,
  ValidationResult,
} from './layout/types';
export { compareCandidates, SCORING_DISCLAIMER } from './layout/scoring';
export { generateLayoutCandidates } from './layout/solver';
export { ROOM_SPECS, buildLayoutProgram, resolveBathroomCount, validateProgram } from './layout/program';
export { validateCandidate, buildLevelAdjacencies, getExposedRoomSides } from './layout/validator';

/**
 * Backward-compatible score view kept for existing store & UI consumers.
 * All metrics are derived dynamically by src/engine/layout/scoring.ts (no hardcoded values).
 */
export interface LayoutScore {
  overall: number;
  aspectScore: number;
  packingScore: number;
  solarScore: number;
  daylightScore: number;
  candidatesEvaluated: number;
  algorithm: string;
  spaceUtilization?: number;
  dimensionSuitability?: number;
  circulationEfficiency?: number;
  privacy?: number;
  adjacency?: number;
  exteriorAccess?: number;
  potentialDaylight?: number;
  potentialVentilation?: number;
  explanation?: string;
  disclaimer?: string;
  pros?: string[];
  cons?: string[];
  metrics?: import('./layout/types').ScoreMetricDetail[];
  typologyMetrics?: Array<{ label: string; score: number }>;
  weightRationale?: string;
  referenceNotes?: Array<{ source: string; url: string; principle: string; assumption: string }>;
  validationWarnings?: import('./layout/types').ValidationIssue[];
  typology?: LayoutCandidate['typology'];
}

export interface GeneratedResult {
  ok: boolean;
  model: HouseModel | null;
  score: LayoutScore;
  candidates: LayoutCandidate[];
  conflicts: LayoutConflict[];
  full: LayoutGenerationResult;
}

export const DEFAULT_GENERATOR_CONFIG: GeneratorConfig = {
  plotWidth: 40,
  plotDepth: 60,
  facing: 'east',
  bhk: 3,
  floors: 2,
  goal: 'balanced',
  includeParking: true,
  includeCourtyard: true,
  includeTheatre: false,
  includeStudy: true,
  includeBalcony: true,
  includePooja: false,
  includeUtility: false,
  finishTier: 'standard',
  seed: 1042,
};

export function toLayoutScore(
  candidate: LayoutCandidate | null,
  evaluated: number,
  algorithm: string
): LayoutScore {
  if (!candidate) {
    return {
      overall: 0,
      aspectScore: 0,
      packingScore: 0,
      solarScore: 0,
      daylightScore: 0,
      candidatesEvaluated: evaluated,
      algorithm,
    };
  }
  const s = candidate.score;
  return {
    overall: s.overall,
    aspectScore: s.aspectScore,
    packingScore: s.packingScore,
    solarScore: s.solarScore,
    daylightScore: s.daylightScore,
    candidatesEvaluated: evaluated,
    algorithm,
    spaceUtilization: s.spaceUtilization,
    dimensionSuitability: s.dimensionSuitability,
    circulationEfficiency: s.circulationEfficiency,
    privacy: s.privacy,
    adjacency: s.adjacency,
    exteriorAccess: s.exteriorAccess,
    potentialDaylight: s.potentialDaylight,
    potentialVentilation: s.potentialVentilation,
    explanation: s.explanation,
    disclaimer: s.disclaimer,
    pros: s.pros,
    cons: s.cons,
    metrics: s.metrics,
    typologyMetrics: s.typologyMetrics,
    weightRationale: s.weightRationale,
    referenceNotes: s.referenceNotes,
    validationWarnings: candidate.validation.issues.filter((i) => i.severity === 'warning' || i.severity === 'info'),
    typology: candidate.typology,
  };
}

/**
 * Generates validated, scored candidate house plans from `cfg`.
 * Never returns a silently broken layout when constraints conflict (`ok: false`, `model: null`).
 */
export function generateOptimalPlan(cfg: GeneratorConfig, candidates = 16): GeneratedResult {
  const full = generateLayoutCandidates(cfg, candidates);
  return {
    ok: full.ok,
    model: full.selected ? full.selected.model : null,
    score: toLayoutScore(full.selected, full.candidatesEvaluated, full.algorithm),
    candidates: full.candidates,
    conflicts: full.conflicts,
    full,
  };
}
