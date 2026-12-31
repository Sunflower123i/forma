import { ARCHITECTURAL_REFERENCES, matchArchitecturalReferences, type ArchitecturalReference } from '../../data/architecturalReferences';
import type { PlotAnalysis } from '../plot';
import type { GeneratorConfig } from './types';

export type ArchitecturalTypology =
  | 'independent_house'
  | 'duplex'
  | 'commercial'
  | 'commercial_residential'
  | 'mixed_use'
  | 'rental_multi_unit'
  | 'villa';

export type PlotCondition = 'empty' | 'existing_structure' | 'corner' | 'irregular';

export type PlanningStrategyId =
  | 'central_spine'
  | 'side_stair_open'
  | 'courtyard_pavilion'
  | 'linear_narrow'
  | 'pure_commercial_frontage'
  | 'commercial_corridor'
  | 'mixed_front_retail_side_core'
  | 'corner_dual_frontage'
  | 'point_access_rental';

export interface PlotProfile {
  shapeClass: 'narrow' | 'wide' | 'shallow' | 'standard';
  condition: PlotCondition;
  /** True when the user marked the plot irregular; rectangular solver is only an inscribed approximation. */
  isApproximatedPolygon: boolean;
  approximationWarning?: string;
}

export interface TypologyPlan {
  typology: ArchitecturalTypology;
  plotProfile: PlotProfile;
  strategies: PlanningStrategyId[];
  constraints: {
    isPureCommercial: boolean;
    hasCommercialGround: boolean;
    requiresCommercialFrontage: boolean;
    requiresResidentialSeparation: boolean;
    requiresUnitIndependence: boolean;
    supportsCourtyard: boolean;
  };
  matchedReferences: ArchitecturalReference[];
}

export function classifyPlotProfile(plot: PlotAnalysis, condition: PlotCondition = 'empty'): PlotProfile {
  const bw = plot.canonical.buildable.width;
  const bd = plot.canonical.buildable.depth;

  let shapeClass: PlotProfile['shapeClass'] = 'standard';
  if (bw < 26) shapeClass = 'narrow';
  else if (bd < 28 && bw >= 32) shapeClass = 'shallow';
  else if (bw >= 38 && bd >= 38) shapeClass = 'wide';

  const isApproximatedPolygon = condition === 'irregular';
  return {
    shapeClass,
    condition,
    isApproximatedPolygon,
    approximationWarning: isApproximatedPolygon
      ? 'Irregular plot boundaries are currently approximated as an inscribed rectangular buildable envelope; verify against actual site survey polygon before construction.'
      : undefined,
  };
}

export function resolveTypology(cfg: GeneratorConfig): ArchitecturalTypology {
  if (cfg.typology) return cfg.typology;
  if (cfg.buildingType === 'commercial') return 'commercial';
  if (cfg.buildingType === 'commercial_residential') return 'commercial_residential';
  if (cfg.buildingType === 'mixed_use') return 'mixed_use';
  if (cfg.rentalUnitsPerFloor && cfg.rentalUnitsPerFloor >= 2) return 'rental_multi_unit';
  if (cfg.upperUnitsIndependent) return 'rental_multi_unit';
  if (cfg.floors >= 2 && cfg.includeCourtyard && cfg.plotWidth >= 42) return 'villa';
  if (cfg.floors >= 2) return 'duplex';
  return 'independent_house';
}

export function buildTypologyPlan(cfg: GeneratorConfig, plot: PlotAnalysis): TypologyPlan {
  const typology = resolveTypology(cfg);
  const plotProfile = classifyPlotProfile(plot, cfg.plotCondition ?? 'empty');

  const isPureCommercial = typology === 'commercial';
  const hasCommercialGround =
    typology === 'commercial' || typology === 'commercial_residential' || typology === 'mixed_use';
  const requiresResidentialSeparation =
    (typology === 'commercial_residential' || typology === 'mixed_use') &&
    cfg.independentResidentialEntry !== false;
  const requiresUnitIndependence =
    typology === 'rental_multi_unit' || Boolean(cfg.upperUnitsIndependent);

  const strategies: PlanningStrategyId[] = [];
  if (isPureCommercial) {
    strategies.push('pure_commercial_frontage', 'commercial_corridor');
    if (plotProfile.condition === 'corner') strategies.push('corner_dual_frontage');
  } else if (hasCommercialGround) {
    strategies.push('mixed_front_retail_side_core');
    if (plotProfile.condition === 'corner') strategies.push('corner_dual_frontage');
    if (plotProfile.shapeClass === 'narrow') strategies.push('linear_narrow');
    else strategies.push('central_spine');
  } else if (typology === 'rental_multi_unit') {
    strategies.push('point_access_rental', 'side_stair_open', 'central_spine');
  } else if (typology === 'villa') {
    strategies.push('courtyard_pavilion', 'side_stair_open', 'central_spine');
  } else if (typology === 'duplex') {
    if (plotProfile.shapeClass === 'narrow') {
      strategies.push('linear_narrow', 'side_stair_open', 'central_spine');
    } else {
      strategies.push('central_spine', 'side_stair_open', 'courtyard_pavilion');
    }
  } else {
    if (plotProfile.shapeClass === 'narrow') {
      strategies.push('linear_narrow', 'side_stair_open', 'central_spine');
    } else {
      strategies.push('central_spine', 'side_stair_open', 'courtyard_pavilion');
    }
  }

  const matched = matchArchitecturalReferences(typology, [plotProfile.condition, plotProfile.shapeClass]);

  return {
    typology,
    plotProfile,
    strategies,
    constraints: {
      isPureCommercial,
      hasCommercialGround,
      requiresCommercialFrontage: hasCommercialGround,
      requiresResidentialSeparation,
      requiresUnitIndependence,
      supportsCourtyard: !hasCommercialGround && plot.canonical.buildable.width >= 26,
    },
    matchedReferences: matched.length > 0 ? matched : ARCHITECTURAL_REFERENCES.slice(0, 2),
  };
}
