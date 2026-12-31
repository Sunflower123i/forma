import { calculateBOQ } from './boq';
import {
  ROOM_SPECS,
  generateLayoutCandidates,
  type GeneratorConfig,
  type LayoutCandidate,
  type LayoutConflict,
  type LayoutGoal,
} from './generator';
import { computeHouseGeometry } from './geometry';
import {
  MAX_PLOT_DEPTH_FT,
  MAX_PLOT_WIDTH_FT,
  MIN_BUILDABLE_DEPTH_FT,
  MIN_BUILDABLE_WIDTH_FT,
  MIN_PLOT_DEPTH_FT,
  MIN_PLOT_WIDTH_FT,
  analyzePlot,
  computeRecommendedSetbacks,
  northAngleForRoadSide,
  type PlotAnalysis,
} from './plot';
import { checkBuildingRules } from './rules';
import type { BoqSummary, FinishTier, HouseGeometry, HouseModel, RoomType, RuleIssue, Side } from '../types/house';

export type ConsultationUnit = 'ft' | 'm' | 'yd';

export type BuildingType =
  | 'single_floor'
  | 'duplex'
  | 'independent_floors'
  | 'three_floor'
  | 'commercial'
  | 'commercial_residential'
  | 'rental_portions'
  | 'mixed_use'
  | 'villa';

export type SizeTier = 'compact' | 'standard' | 'spacious' | 'custom';

export type SizingPriority =
  | 'balanced'
  | 'living_spacious'
  | 'bedrooms_spacious'
  | 'kitchen_spacious'
  | 'parking_circulation';

export interface RoomSizePreference {
  tier: SizeTier;
  widthFt?: number;
  depthFt?: number;
}

export type SizableRoomKey = 'living' | 'dining' | 'kitchen' | 'master_bedroom' | 'bedroom' | 'balcony';

export interface ConsultationBrief {
  land: {
    width: number;
    depth: number;
    unit: ConsultationUnit;
    roadSide: Side;
    northAngle: number;
    location: string;
    plotCondition: 'empty' | 'existing_structure' | 'corner' | 'irregular';
    notes: string;
    useCustomSetbacks: boolean;
    setbacks: { front: number; back: number; left: number; right: number };
  };
  building: {
    type: BuildingType;
    floors: 1 | 2 | 3;
    staircaseType: 'internal' | 'external';
    staircaseLocation: 'center' | 'front' | 'side' | 'rear';
    liftRequired: boolean;
    floorConnection: 'open_atrium' | 'landing_door' | 'independent_access';
    hasShutters: boolean;
    shopCount: number;
    shopWidthFt: number;
    separateShopEntrances: boolean;
    independentResidentialEntry: boolean;
    upperUnitsIndependent: boolean;
    rentalUnitsPerFloor: number;
  };
  rooms: {
    bedrooms: 1 | 2 | 3 | 4 | 5;
    childrenBedrooms: number;
    bathrooms: number;
    attachedBathrooms: boolean;
    guestBedroom: boolean;
    familyLoungeUpstairs: boolean;
    masterFloor: 'ground' | 'first' | 'top';
    otherBedroomsSplit: 'all_upper' | 'one_ground' | 'balanced';
    kitchenType: 'open' | 'closed';
    diningConnectedToKitchen: boolean;
    diningIntegratedWithLiving: boolean;
    pooja: boolean;
    study: boolean;
    homeOffice: boolean;
    utility: boolean;
    storeRoom: boolean;
    balcony: boolean;
    parking: boolean;
    gardenCourtyard: boolean;
    theatre: boolean;
  };
  sizing: {
    priority: SizingPriority;
    rooms: Record<SizableRoomKey, RoomSizePreference>;
  };
  parking: {
    needCarParking: boolean;
    carCount: number;
    needTwoWheeler: boolean;
    twoWheelerCount: number;
    coveredParking: boolean;
    placement: 'inside_footprint' | 'open_setback';
  };
  design: {
    style: 'modern' | 'contemporary' | 'traditional' | 'minimalist';
    roofType: 'flat' | 'sloped';
    balconyPref: 'none' | 'compact' | 'generous';
    windowPref: 'standard' | 'large' | 'floor_to_ceiling';
    naturalLight: 'standard' | 'high';
    crossVentilation: 'standard' | 'high';
    privacy: 'open' | 'balanced' | 'high';
    vastu: boolean;
  };
  budget: {
    amountINR: number | null;
    finishTier: FinishTier;
    priority: 'cost_control' | 'balanced' | 'premium_finish';
  };
}

export interface ConsultationPlotSummary {
  widthFt: number;
  depthFt: number;
  unit: ConsultationUnit;
  plotAreaSqft: number;
  buildableAreaSqft: number;
  footprintPct: number;
  setbacksFt: HouseModel['setbacks'];
  analysis: PlotAnalysis;
  errors: string[];
  warnings: string[];
  valid: boolean;
}

export interface SizingFeasibility {
  estimatedGroundMinSqft: number;
  estimatedGroundPreferredSqft: number;
  buildableAreaSqft: number;
  ratio: number;
  status: 'comfortable' | 'tight' | 'exceeds';
  tradeOffs: string[];
}

export interface BudgetEstimate {
  estimatedBuiltUpSqft: number;
  lowINR: number;
  midINR: number;
  highINR: number;
  recommendedTier: FinishTier;
  fit: 'no_budget' | 'within' | 'tight' | 'over';
  guidance: string;
  disclaimer: string;
}

export interface FollowUpPrompt {
  id: string;
  stage: number;
  question: string;
  reason: string;
  kind: 'choice' | 'boolean' | 'number';
  options?: Array<{ value: string; label: string; hint?: string }>;
  fieldPath: string;
  value: string | number | boolean;
}

export interface ConsultationDesignOption {
  id: string;
  code: string;
  title: string;
  focusTag: string;
  summary: string;
  whyRecommended: string;
  candidate: LayoutCandidate;
  geometry: HouseGeometry;
  boq: BoqSummary;
  rules: RuleIssue[];
  floorAreas: Array<{ name: string; areaSqft: number; roomsCount: number }>;
  keyRoomStats: {
    livingSqft: number;
    bedroomsSqft: number;
    kitchenSqft: number;
    avgBedroomSqft: number;
  };
  parkingSummary: string;
  designDecisions: string[];
  pros: string[];
  cons: string[];
  warnings: string[];
  vastuNotes: string[];
  scopeNotes: string[];
  budgetFit: 'no_budget' | 'within' | 'tight' | 'over';
}

export interface ConsultationGenerationResult {
  ok: boolean;
  options: ConsultationDesignOption[];
  conflicts: LayoutConflict[];
  plotSummary: ConsultationPlotSummary;
  sizingFeasibility: SizingFeasibility;
  budgetEstimate: BudgetEstimate;
  evaluatedCount: number;
}

export const FT_PER_UNIT: Record<ConsultationUnit, number> = {
  ft: 1,
  m: 3.28084,
  yd: 3,
};

export const UNIT_LABEL: Record<ConsultationUnit, string> = {
  ft: 'ft',
  m: 'm',
  yd: 'yd',
};

export const BUILDING_TYPE_META: Record<
  BuildingType,
  { label: string; subtitle: string; defaultFloors: 1 | 2 | 3; isCommercial: boolean }
> = {
  single_floor: { label: 'Single-Floor House', subtitle: 'All rooms on one accessible level', defaultFloors: 1, isCommercial: false },
  duplex: { label: 'Duplex House', subtitle: 'Connected multi-level family residence', defaultFloors: 2, isCommercial: false },
  independent_floors: { label: 'Two Independent Floors', subtitle: 'Separate homes on each floor', defaultFloors: 2, isCommercial: false },
  three_floor: { label: 'Three-Floor Residence', subtitle: 'Vertical villa or multi-gen home', defaultFloors: 3, isCommercial: false },
  commercial: { label: 'Pure Commercial', subtitle: 'Retail shops, offices & service bays', defaultFloors: 1, isCommercial: true },
  commercial_residential: { label: 'Commercial + Residential', subtitle: 'Ground-floor shops with home above', defaultFloors: 2, isCommercial: true },
  rental_portions: { label: 'Rental Portions', subtitle: 'Income units across floors', defaultFloors: 2, isCommercial: false },
  mixed_use: { label: 'Mixed-Use Building', subtitle: 'Flexible retail & independent living', defaultFloors: 3, isCommercial: true },
  villa: { label: 'Courtyard Villa', subtitle: 'Spacious rooms, garden & outdoor living', defaultFloors: 2, isCommercial: false },
};

const TIER_SCALE: Record<SizeTier, number> = {
  compact: 0.86,
  standard: 1.0,
  spacious: 1.24,
  custom: 1.0,
};

const RATE_PER_SQFT_INR: Record<FinishTier, number> = {
  basic: 1780,
  standard: 2080,
  premium: 2620,
};

export const CONSULTATION_STAGES = [
  { id: 'land', title: 'Land', subtitle: 'Plot & setbacks' },
  { id: 'building', title: 'Building', subtitle: 'Type & floors' },
  { id: 'rooms', title: 'Rooms', subtitle: 'Spaces & layout' },
  { id: 'sizing', title: 'Sizing', subtitle: 'Priorities & area' },
  { id: 'parking', title: 'Parking', subtitle: 'Access & ground' },
  { id: 'design', title: 'Style', subtitle: 'Light & facade' },
  { id: 'budget', title: 'Budget', subtitle: 'Finish & range' },
  { id: 'review', title: 'Review', subtitle: 'Confirm & solve' },
] as const;

export function toFeet(value: number, unit: ConsultationUnit): number {
  return +(value * FT_PER_UNIT[unit]).toFixed(2);
}

export function fromFeet(feet: number, unit: ConsultationUnit): number {
  return +(feet / FT_PER_UNIT[unit]).toFixed(2);
}

export function createDefaultConsultationBrief(): ConsultationBrief {
  return {
    land: {
      width: 40,
      depth: 60,
      unit: 'ft',
      roadSide: 'east',
      northAngle: northAngleForRoadSide('east'),
      location: '',
      plotCondition: 'empty',
      notes: '',
      useCustomSetbacks: false,
      setbacks: computeRecommendedSetbacks(40, 60, 'east', 'balanced'),
    },
    building: {
      type: 'duplex',
      floors: 2,
      staircaseType: 'internal',
      staircaseLocation: 'center',
      liftRequired: false,
      floorConnection: 'open_atrium',
      hasShutters: true,
      shopCount: 2,
      shopWidthFt: 12,
      separateShopEntrances: true,
      independentResidentialEntry: true,
      upperUnitsIndependent: true,
      rentalUnitsPerFloor: 2,
    },
    rooms: {
      bedrooms: 3,
      childrenBedrooms: 1,
      bathrooms: 3,
      attachedBathrooms: true,
      guestBedroom: true,
      familyLoungeUpstairs: true,
      masterFloor: 'first',
      otherBedroomsSplit: 'one_ground',
      kitchenType: 'open',
      diningConnectedToKitchen: true,
      diningIntegratedWithLiving: true,
      pooja: false,
      study: false,
      homeOffice: false,
      utility: false,
      storeRoom: false,
      balcony: false,
      parking: false,
      gardenCourtyard: false,
      theatre: false,
    },
    sizing: {
      priority: 'balanced',
      rooms: {
        living: { tier: 'standard' },
        dining: { tier: 'standard' },
        kitchen: { tier: 'standard' },
        master_bedroom: { tier: 'spacious' },
        bedroom: { tier: 'standard' },
        balcony: { tier: 'standard' },
      },
    },
    parking: {
      needCarParking: false,
      carCount: 1,
      needTwoWheeler: true,
      twoWheelerCount: 2,
      coveredParking: true,
      placement: 'inside_footprint',
    },
    design: {
      style: 'modern',
      roofType: 'flat',
      balconyPref: 'generous',
      windowPref: 'large',
      naturalLight: 'high',
      crossVentilation: 'high',
      privacy: 'balanced',
      vastu: false,
    },
    budget: {
      amountINR: 6500000,
      finishTier: 'standard',
      priority: 'balanced',
    },
  };
}

/**
 * Stage 1 calculator & validator. Never assumes the entire plot is buildable.
 */
export function analyzeConsultationPlot(land: ConsultationBrief['land']): ConsultationPlotSummary {
  const widthFt = toFeet(land.width, land.unit);
  const depthFt = toFeet(land.depth, land.unit);
  const setbacksFt = land.useCustomSetbacks
    ? {
        front: toFeet(land.setbacks.front, land.unit),
        back: toFeet(land.setbacks.back, land.unit),
        left: toFeet(land.setbacks.left, land.unit),
        right: toFeet(land.setbacks.right, land.unit),
      }
    : computeRecommendedSetbacks(widthFt, depthFt, land.roadSide, 'balanced');

  const analysis = analyzePlot(
    { width: widthFt, depth: depthFt, roadSide: land.roadSide, northAngle: land.northAngle },
    setbacksFt
  );

  const errors: string[] = [];
  const warnings: string[] = [];

  if (!Number.isFinite(widthFt) || !Number.isFinite(depthFt) || widthFt <= 0 || depthFt <= 0) {
    errors.push('Enter positive numeric values for both plot width and depth.');
  } else {
    if (widthFt < MIN_PLOT_WIDTH_FT || widthFt > MAX_PLOT_WIDTH_FT) {
      errors.push(`Plot width (${widthFt.toFixed(1)}') must be between ${MIN_PLOT_WIDTH_FT}' and ${MAX_PLOT_WIDTH_FT}'.`);
    }
    if (depthFt < MIN_PLOT_DEPTH_FT || depthFt > MAX_PLOT_DEPTH_FT) {
      errors.push(`Plot depth (${depthFt.toFixed(1)}') must be between ${MIN_PLOT_DEPTH_FT}' and ${MAX_PLOT_DEPTH_FT}'.`);
    }
  }

  if (setbacksFt.front < 0 || setbacksFt.back < 0 || setbacksFt.left < 0 || setbacksFt.right < 0) {
    errors.push('Setbacks cannot be negative.');
  }

  if (analysis.buildable.width < MIN_BUILDABLE_WIDTH_FT || analysis.buildable.depth < MIN_BUILDABLE_DEPTH_FT) {
    errors.push(
      `After setbacks, buildable area is only ${analysis.buildable.width.toFixed(1)}' × ${analysis.buildable.depth.toFixed(1)}' (minimum ${MIN_BUILDABLE_WIDTH_FT}' × ${MIN_BUILDABLE_DEPTH_FT}'). Reduce setbacks or increase plot dimensions.`
    );
  }

  if (land.plotCondition === 'existing_structure') {
    warnings.push('Existing structure noted: verify demolition or retention constraints before finalizing structural walls.');
  }
  if (land.plotCondition === 'irregular') {
    warnings.push('Irregular plot noted: generated plans fit the largest rectangular buildable zone inside setbacks.');
  }
  if (analysis.isNarrow && errors.length === 0) {
    warnings.push('Narrow frontage detected: consider compact living width or open setback parking if allowed locally.');
  }

  const footprintPct = analysis.plotArea > 0 ? Math.round((analysis.buildable.area / analysis.plotArea) * 100) : 0;

  return {
    widthFt,
    depthFt,
    unit: land.unit,
    plotAreaSqft: Math.round(analysis.plotArea),
    buildableAreaSqft: Math.round(analysis.buildable.area),
    footprintPct,
    setbacksFt,
    analysis,
    errors,
    warnings,
    valid: errors.length === 0,
  };
}

/**
 * Checks whether requested rooms & size tiers fit comfortably inside the buildable envelope.
 */
export function computeSizingFeasibility(brief: ConsultationBrief): SizingFeasibility {
  const plot = analyzeConsultationPlot(brief.land);
  const buildableAreaSqft = plot.buildableAreaSqft;
  const floors = brief.building.floors;

  const sizeArea = (key: SizableRoomKey, type: RoomType) => {
    const pref = brief.sizing.rooms[key];
    const spec = ROOM_SPECS[type];
    if (pref.tier === 'custom' && pref.widthFt && pref.depthFt) {
      return Math.max(spec.minArea, pref.widthFt * pref.depthFt);
    }
    const scale = TIER_SCALE[pref.tier];
    return Math.max(spec.minArea, spec.preferredWidth * spec.preferredDepth * scale * scale);
  };

  const bMeta = BUILDING_TYPE_META[brief.building.type];
  let groundMin = 0;
  let groundPref = 0;

  if (bMeta.isCommercial) {
    const shopCount = Math.max(1, Math.min(6, Math.round(brief.building.shopCount)));
    groundMin += shopCount * ROOM_SPECS.shop.minArea;
    const shopW = Math.max(ROOM_SPECS.shop.minWidth, brief.building.shopWidthFt || ROOM_SPECS.shop.preferredWidth);
    groundPref += shopCount * shopW * ROOM_SPECS.shop.preferredDepth;
    if (brief.building.independentResidentialEntry) {
      groundMin += ROOM_SPECS.foyer.minArea;
      groundPref += ROOM_SPECS.foyer.preferredWidth * ROOM_SPECS.foyer.preferredDepth;
    }
    if (floors > 1) {
      groundMin += ROOM_SPECS.staircase.minArea;
      groundPref += ROOM_SPECS.staircase.preferredWidth * ROOM_SPECS.staircase.preferredDepth;
    }
    if (brief.rooms.parking && brief.parking.needCarParking && brief.parking.placement === 'inside_footprint') {
      groundMin += ROOM_SPECS.garage.minArea;
      groundPref += ROOM_SPECS.garage.preferredWidth * ROOM_SPECS.garage.preferredDepth;
    }
  } else {
    groundMin = ROOM_SPECS.living.minArea + ROOM_SPECS.dining.minArea + ROOM_SPECS.kitchen.minArea;
    groundPref = sizeArea('living', 'living') + sizeArea('dining', 'dining') + sizeArea('kitchen', 'kitchen');

    if (brief.rooms.parking && brief.parking.needCarParking && brief.parking.placement === 'inside_footprint') {
      groundMin += ROOM_SPECS.garage.minArea;
      groundPref += ROOM_SPECS.garage.preferredWidth * ROOM_SPECS.garage.preferredDepth * Math.min(1.8, Math.max(1, brief.parking.carCount * 0.75));
    }
    if (floors > 1) {
      groundMin += ROOM_SPECS.staircase.minArea;
      groundPref += ROOM_SPECS.staircase.preferredWidth * ROOM_SPECS.staircase.preferredDepth;
    }
    if (brief.rooms.gardenCourtyard) {
      groundMin += ROOM_SPECS.courtyard.minArea;
      groundPref += ROOM_SPECS.courtyard.preferredWidth * ROOM_SPECS.courtyard.preferredDepth;
    }
    if (brief.rooms.pooja) {
      groundMin += ROOM_SPECS.pooja.minArea;
      groundPref += ROOM_SPECS.pooja.preferredWidth * ROOM_SPECS.pooja.preferredDepth;
    }
    if (brief.rooms.utility) {
      groundMin += ROOM_SPECS.utility.minArea;
      groundPref += ROOM_SPECS.utility.preferredWidth * ROOM_SPECS.utility.preferredDepth;
    }

    const groundBeds = floors === 1 ? brief.rooms.bedrooms : Math.max(1, Math.floor(brief.rooms.bedrooms / floors));
    if (floors === 1) {
      groundMin += ROOM_SPECS.master_bedroom.minArea + Math.max(0, groundBeds - 1) * ROOM_SPECS.bedroom.minArea;
      groundPref += sizeArea('master_bedroom', 'master_bedroom') + Math.max(0, groundBeds - 1) * sizeArea('bedroom', 'bedroom');
    } else if (groundBeds > 0) {
      groundMin += groundBeds * ROOM_SPECS.bedroom.minArea;
      groundPref += groundBeds * sizeArea('bedroom', 'bedroom');
    }

    groundMin += ROOM_SPECS.bathroom.minArea;
    groundPref += ROOM_SPECS.bathroom.preferredWidth * ROOM_SPECS.bathroom.preferredDepth;
  }

  const ratio = buildableAreaSqft > 0 ? groundPref / buildableAreaSqft : 2;
  const tradeOffs: string[] = [];

  if (groundMin > buildableAreaSqft) {
    tradeOffs.push('Minimum ground-floor rooms exceed the buildable footprint. Add a floor, reduce bedrooms, or move parking to setback.');
  } else if (ratio > 1.08) {
    if (brief.sizing.rooms.living.tier === 'spacious') tradeOffs.push('Set Living Room to Standard or Compact to recover ~70 sq.ft.');
    if (brief.sizing.rooms.master_bedroom.tier === 'spacious') tradeOffs.push('Set Master Bedroom to Standard to recover ~60 sq.ft.');
    if (brief.rooms.gardenCourtyard) tradeOffs.push('Removing the internal Courtyard frees ~63 sq.ft per floor.');
    if (brief.rooms.parking && brief.parking.placement === 'inside_footprint') tradeOffs.push('Shifting parking to open setback (if permitted) frees ~168 sq.ft.');
    if (floors < 3) tradeOffs.push('Adding another floor distributes bedrooms more generously.');
  }

  const status: SizingFeasibility['status'] =
    groundMin > buildableAreaSqft || ratio > 1.15 ? 'exceeds' : ratio > 0.9 ? 'tight' : 'comfortable';

  return {
    estimatedGroundMinSqft: Math.round(groundMin),
    estimatedGroundPreferredSqft: Math.round(groundPref),
    buildableAreaSqft,
    ratio: +ratio.toFixed(2),
    status,
    tradeOffs,
  };
}

export function estimateConsultationBudget(brief: ConsultationBrief, plot?: ConsultationPlotSummary): BudgetEstimate {
  const p = plot ?? analyzeConsultationPlot(brief.land);
  const estBuiltUp = Math.round(p.buildableAreaSqft * brief.building.floors * (brief.rooms.balcony ? 0.96 : 0.92));
  const rate = RATE_PER_SQFT_INR[brief.budget.finishTier];
  const midINR = Math.round(estBuiltUp * rate);
  const lowINR = Math.round(midINR * 0.9);
  const highINR = Math.round(midINR * 1.15);

  let recommendedTier: FinishTier = brief.budget.finishTier;
  let fit: BudgetEstimate['fit'] = 'no_budget';
  let guidance = 'Enter an approximate budget to compare finish tiers and building scale.';

  if (brief.budget.amountINR && brief.budget.amountINR > 0 && estBuiltUp > 0) {
    const budgetRate = brief.budget.amountINR / estBuiltUp;
    recommendedTier = budgetRate < 1850 ? 'basic' : budgetRate < 2450 ? 'standard' : 'premium';
    if (brief.budget.amountINR >= midINR * 0.95) {
      fit = 'within';
      guidance = `Your budget aligns well with ~${estBuiltUp.toLocaleString()} sq.ft at ${brief.budget.finishTier.toUpperCase()} finish quality.`;
    } else if (brief.budget.amountINR >= lowINR * 0.92) {
      fit = 'tight';
      guidance = `Budget is slightly tight. Choosing ${recommendedTier.toUpperCase()} finishes or trimming optional spaces keeps costs predictable.`;
    } else {
      fit = 'over';
      guidance = `Estimated ${brief.budget.finishTier.toUpperCase()} cost exceeds budget. Consider ${recommendedTier.toUpperCase()} finishes or reducing floor count / built-up area.`;
    }
  }

  return {
    estimatedBuiltUpSqft: estBuiltUp,
    lowINR,
    midINR,
    highINR,
    recommendedTier,
    fit,
    guidance,
    disclaimer: 'Preliminary range estimate for planning only; not a verified contractor quote or structural BOQ.',
  };
}

/**
 * Intelligent conditional follow-up engine.
 * Surfaces ONLY questions that materially influence the generated building design based on prior answers.
 */
export function getActiveFollowUps(brief: ConsultationBrief): FollowUpPrompt[] {
  const out: FollowUpPrompt[] = [];
  const bMeta = BUILDING_TYPE_META[brief.building.type];

  // Duplex / multi-floor follow-ups
  if (brief.building.type === 'duplex' || brief.building.floors >= 2) {
    if (brief.building.type === 'duplex') {
      out.push({
        id: 'duplex-stair',
        stage: 1,
        question: 'For your duplex, should the staircase be internal or external?',
        reason: 'Internal stairs feel cohesive for one family; external stairs help privacy or future rental separation.',
        kind: 'choice',
        fieldPath: 'building.staircaseType',
        value: brief.building.staircaseType,
        options: [
          { value: 'internal', label: 'Internal staircase', hint: 'Open family connection' },
          { value: 'external', label: 'External staircase', hint: 'Better upper-floor privacy' },
        ],
      });
      out.push({
        id: 'duplex-lounge',
        stage: 2,
        question: 'Would you like a family lounge upstairs in the duplex?',
        reason: 'Creates a private evening gathering space near the upper bedrooms.',
        kind: 'boolean',
        fieldPath: 'rooms.familyLoungeUpstairs',
        value: brief.rooms.familyLoungeUpstairs,
        options: [
          { value: 'true', label: 'Yes, include lounge' },
          { value: 'false', label: 'No, prioritize bedrooms' },
        ],
      });
    }

    out.push({
      id: 'stair-location',
      stage: 1,
      question: 'Where do you prefer the staircase core?',
      reason: 'Central stairs minimize hallway waste; front/side stairs preserve rear bedroom privacy.',
      kind: 'choice',
      fieldPath: 'building.staircaseLocation',
      value: brief.building.staircaseLocation,
      options: [
        { value: 'center', label: 'Central core', hint: 'Efficient circulation' },
        { value: 'front', label: 'Front / near entry', hint: 'Easy independent access' },
        { value: 'side', label: 'Along side wall', hint: 'Opens central living span' },
        { value: 'rear', label: 'Rear zone', hint: 'Keeps facade clean' },
      ],
    });

    if (brief.building.floors >= 3 || brief.building.type === 'mixed_use') {
      out.push({
        id: 'lift-required',
        stage: 1,
        question: 'Should we reserve space for a residential lift shaft?',
        reason: 'Recommended for 3+ floor homes, elderly accessibility, and long-term convenience.',
        kind: 'boolean',
        fieldPath: 'building.liftRequired',
        value: brief.building.liftRequired,
        options: [
          { value: 'true', label: 'Yes, plan lift shaft' },
          { value: 'false', label: 'No, stairs only' },
        ],
      });
    }

    if (brief.rooms.bedrooms >= 2) {
      out.push({
        id: 'master-floor',
        stage: 2,
        question: `You requested ${brief.rooms.bedrooms} bedrooms across ${brief.building.floors} floors. Where should the Master Bedroom be?`,
        reason: 'Upper floors offer quieter privacy; ground floor suits accessibility and elderly comfort.',
        kind: 'choice',
        fieldPath: 'rooms.masterFloor',
        value: brief.rooms.masterFloor,
        options: [
          { value: 'first', label: 'First floor', hint: 'Quieter & elevated light' },
          { value: 'ground', label: 'Ground floor', hint: 'Easy step-free access' },
          ...(brief.building.floors === 3 ? [{ value: 'top', label: 'Top floor', hint: 'Terrace suite feel' }] : []),
        ],
      });

      if (brief.rooms.masterFloor !== 'ground') {
        out.push({
          id: 'ground-bed-split',
          stage: 2,
          question: 'Should one of the other bedrooms sit on the ground floor for guests or elderly family members?',
          reason: 'Placing a guest/parents bedroom downstairs improves accessibility and reduces upper-floor congestion.',
          kind: 'choice',
          fieldPath: 'rooms.otherBedroomsSplit',
          value: brief.rooms.otherBedroomsSplit,
          options: [
            { value: 'one_ground', label: 'One downstairs', hint: 'Ideal for guests / elders' },
            { value: 'all_upper', label: 'Keep upstairs', hint: 'Larger ground living zone' },
          ],
        });
      }
    }
  }

  // Commercial & Mixed-use follow-ups
  if (bMeta.isCommercial) {
    out.push({
      id: 'commercial-shutters',
      stage: 1,
      question: 'Would you like ground-floor shopfront roller shutters?',
      reason: 'Determines road-facing bay layout and security shutter frontage.',
      kind: 'boolean',
      fieldPath: 'building.hasShutters',
      value: brief.building.hasShutters,
      options: [
        { value: 'true', label: 'Yes, roller shutters' },
        { value: 'false', label: 'No, glass / recessed lobby' },
      ],
    });
    if (brief.building.hasShutters) {
      out.push({
        id: 'shop-count',
        stage: 1,
        question: 'How many shops should face the road on the ground floor?',
        reason: 'Validates minimum shopfront width against your buildable road frontage.',
        kind: 'number',
        fieldPath: 'building.shopCount',
        value: brief.building.shopCount,
      });
      out.push({
        id: 'shop-separate',
        stage: 1,
        question: 'Should each shop have a separate roller shutter and entrance?',
        reason: 'Separating access allows renting individual bays independently.',
        kind: 'boolean',
        fieldPath: 'building.separateShopEntrances',
        value: brief.building.separateShopEntrances,
      });
    }
    out.push({
      id: 'res-independent',
      stage: 1,
      question: 'Should the residential staircase and entrance be accessible without entering the shops?',
      reason: 'Essential for privacy, security, and evening residential access.',
      kind: 'boolean',
      fieldPath: 'building.independentResidentialEntry',
      value: brief.building.independentResidentialEntry,
    });
    out.push({
      id: 'commercial-parking',
      stage: 1,
      question: 'Do you need dedicated parking on the ground floor alongside the shops?',
      reason: 'Reserves vehicle access without blocking shutter frontage.',
      kind: 'boolean',
      fieldPath: 'parking.needCarParking',
      value: brief.parking.needCarParking,
    });
  }

  // Rental portions / independent floors follow-ups
  if (brief.building.type === 'rental_portions' || brief.building.type === 'independent_floors') {
    out.push({
      id: 'upper-independent',
      stage: 1,
      question: 'Should upper residential floors have completely independent access?',
      reason: 'Allows renting or occupying each floor separately without crossing private rooms.',
      kind: 'boolean',
      fieldPath: 'building.upperUnitsIndependent',
      value: brief.building.upperUnitsIndependent,
    });
  }
  if (brief.building.type === 'rental_portions') {
    out.push({
      id: 'rental-units',
      stage: 1,
      question: 'How many rental units per floor are you targeting?',
      reason: 'Influences vertical circulation placement and wet-wall grouping.',
      kind: 'number',
      fieldPath: 'building.rentalUnitsPerFloor',
      value: brief.building.rentalUnitsPerFloor,
    });
  }

  // Attached bathroom follow-up
  if (brief.rooms.bedrooms >= 2 || brief.rooms.otherBedroomsSplit === 'one_ground') {
    out.push({
      id: 'attached-bath',
      stage: 2,
      question:
        brief.rooms.otherBedroomsSplit === 'one_ground' && brief.building.floors > 1
          ? 'Do you want an attached bathroom for the ground-floor bedroom?'
          : 'Should primary bedrooms include attached bathrooms?',
      reason: 'Controls wet-zone count and adjacency priorities during layout solving.',
      kind: 'boolean',
      fieldPath: 'rooms.attachedBathrooms',
      value: brief.rooms.attachedBathrooms,
    });
  }

  // Open vs closed kitchen follow-up
  out.push({
    id: 'dining-kitchen',
    stage: 2,
    question:
      brief.rooms.kitchenType === 'open'
        ? 'With an open kitchen, should dining integrate directly into the living space?'
        : 'With a closed kitchen, should dining sit directly adjacent to the kitchen pass-through?',
    reason: 'Controls whether living/dining/kitchen share a seamless spine or separated rooms.',
    kind: 'boolean',
    fieldPath: brief.rooms.kitchenType === 'open' ? 'rooms.diningIntegratedWithLiving' : 'rooms.diningConnectedToKitchen',
    value: brief.rooms.kitchenType === 'open' ? brief.rooms.diningIntegratedWithLiving : brief.rooms.diningConnectedToKitchen,
  });

  // Progressive optional-space prompts with explicit area implications
  if (!bMeta.isCommercial || brief.building.type !== 'commercial') {
    const plot = analyzeConsultationPlot(brief.land);
    const tightGround = plot.buildableAreaSqft < 900;
    out.push({
      id: 'opt-parking',
      stage: 2,
      question: 'Do you want dedicated inside-footprint car parking on the ground floor?',
      reason: tightGround
        ? `Adds ~${ROOM_SPECS.garage.minArea}–170 sq.ft on ground floor; on your ${Math.round(plot.buildableAreaSqft)} sq.ft buildable footprint, this may crowd ground-floor living.`
        : `Reserves ~${ROOM_SPECS.garage.minArea}–170 sq.ft for a covered ground-floor bay.`,
      kind: 'boolean',
      fieldPath: 'rooms.parking',
      value: brief.rooms.parking,
    });
    out.push({
      id: 'opt-utility',
      stage: 2,
      question: 'Would you like a dedicated utility / washroom next to the kitchen?',
      reason: `Adds ~${ROOM_SPECS.utility.minArea}–55 sq.ft adjacent to the kitchen; optional on compact plots.`,
      kind: 'boolean',
      fieldPath: 'rooms.utility',
      value: brief.rooms.utility,
    });
    out.push({
      id: 'opt-study',
      stage: 2,
      question: 'Do you need a dedicated study or home office?',
      reason: `Adds ~${ROOM_SPECS.study.minArea}–90 sq.ft; skip if dining or a bedroom can double as a workspace.`,
      kind: 'boolean',
      fieldPath: 'rooms.study',
      value: brief.rooms.study,
    });
    if (brief.building.floors >= 2) {
      out.push({
        id: 'opt-balcony',
        stage: 2,
        question: 'Would you like an upper-floor balcony or sit-out?',
        reason: `Adds ~${ROOM_SPECS.balcony.minArea}–75 sq.ft on upper levels for outdoor ventilation and facade depth.`,
        kind: 'boolean',
        fieldPath: 'rooms.balcony',
        value: brief.rooms.balcony,
      });
    }
    if (plot.analysis.canonical.buildable.width >= 26) {
      out.push({
        id: 'opt-courtyard',
        stage: 2,
        question: 'Would you like an internal open-to-sky garden courtyard?',
        reason: `Reserves ~${ROOM_SPECS.courtyard.minArea}–100 sq.ft per floor as a daylight/ventilation shaft.`,
        kind: 'boolean',
        fieldPath: 'rooms.gardenCourtyard',
        value: brief.rooms.gardenCourtyard,
      });
    }
  }

  // Covered / placement follow-up for car parking
  if (brief.parking.needCarParking) {
    out.push({
      id: 'parking-placement',
      stage: 4,
      question: 'Should car parking sit inside the building footprint or in an open setback area?',
      reason: 'Inside-footprint parking reserves structural bay area; open setback parking frees indoor floor space if local bylaws allow.',
      kind: 'choice',
      fieldPath: 'parking.placement',
      value: brief.parking.placement,
      options: [
        { value: 'inside_footprint', label: 'Inside footprint', hint: 'Reserved covered bay' },
        { value: 'open_setback', label: 'Open setback area', hint: 'Subject to local rules' },
      ],
    });
  }

  return out;
}

export function getConsultantMessage(step: number, brief: ConsultationBrief): string {
  const unitLbl = UNIT_LABEL[brief.land.unit];
  const plot = analyzeConsultationPlot(brief.land);
  const bLabel = BUILDING_TYPE_META[brief.building.type].label.toLowerCase();

  switch (step) {
    case 0:
      return "Let's start with your land. Share the plot dimensions, road facing, and any known setbacks—I'll calculate your true buildable footprint before we design a single wall.";
    case 1:
      return `Your ${brief.land.width}×${brief.land.depth} ${unitLbl} ${brief.land.roadSide}-facing plot gives ~${plot.buildableAreaSqft.toLocaleString()} sq.ft buildable per floor. What kind of building are we planning?`;
    case 2:
      return `Great—a ${brief.building.floors}-floor ${bLabel}. Tell me which rooms and daily spaces matter to your household, and I'll ask a few targeted follow-ups.`;
    case 3:
      return `Every family weights spaces differently. Tell me which rooms should feel generous versus compact—if everything won't fit comfortably, I'll highlight the trade-offs.`;
    case 4:
      return BUILDING_TYPE_META[brief.building.type].isCommercial
        ? 'Let’s configure the ground floor frontage, shop shutter bays, independent residential access, and parking.'
        : 'Now let’s plan parking and ground-floor arrival so vehicles and guests move cleanly without cramping indoor rooms.';
    case 5:
      return 'How should the home feel? Pick your architectural style, roof preference, daylight/ventilation priorities, and optional Vastu preferences.';
    case 6:
      return 'Finally, an approximate budget helps me calibrate finish quality and flag whether the planned area aligns with realistic construction ranges.';
    default:
      return 'Here is a complete summary of your architectural brief. Review or tweak any detail below, then generate multiple distinct, plot-validated design alternatives.';
  }
}

function mapStyle(style: ConsultationBrief['design']['style']): HouseModel['style'] {
  if (style === 'traditional') return 'villa';
  if (style === 'minimalist') return 'minimal';
  return 'modern';
}

function deriveGoal(brief: ConsultationBrief): LayoutGoal {
  if (brief.design.naturalLight === 'high' && brief.design.crossVentilation === 'high') return 'solar';
  if (brief.sizing.priority === 'parking_circulation') return 'compact';
  if (brief.budget.priority === 'cost_control') return 'compact';
  return 'balanced';
}

/**
 * Converts a structured `ConsultationBrief` into Phase 1 `GeneratorConfig`
 * strictly in internal feet (`ft`) without duplicating the layout engine.
 */
export function briefToGeneratorConfig(
  brief: ConsultationBrief,
  options?: { seed?: number; goalOverride?: LayoutGoal; priorityOverride?: SizingPriority }
): GeneratorConfig {
  const plot = analyzeConsultationPlot(brief.land);
  const priority = options?.priorityOverride ?? brief.sizing.priority;
  const preferredRoomSizes: Partial<Record<RoomType, { width: number; depth: number }>> = {};
  const roomScaleFactors: Partial<Record<RoomType, number>> = {};

  (Object.entries(brief.sizing.rooms) as Array<[SizableRoomKey, RoomSizePreference]>).forEach(([key, pref]) => {
    const rt: RoomType = key;
    if (pref.tier === 'custom' && pref.widthFt && pref.depthFt) {
      preferredRoomSizes[rt] = { width: pref.widthFt, depth: pref.depthFt };
    } else {
      roomScaleFactors[rt] = TIER_SCALE[pref.tier];
    }
  });

  // Apply global priority emphasis cleanly
  if (priority === 'living_spacious') {
    roomScaleFactors.living = Math.max(roomScaleFactors.living ?? 1, 1.28);
    roomScaleFactors.dining = Math.max(roomScaleFactors.dining ?? 1, 1.15);
  } else if (priority === 'bedrooms_spacious') {
    roomScaleFactors.master_bedroom = Math.max(roomScaleFactors.master_bedroom ?? 1, 1.3);
    roomScaleFactors.bedroom = Math.max(roomScaleFactors.bedroom ?? 1, 1.22);
  } else if (priority === 'kitchen_spacious') {
    roomScaleFactors.kitchen = Math.max(roomScaleFactors.kitchen ?? 1, 1.28);
    roomScaleFactors.dining = Math.max(roomScaleFactors.dining ?? 1, 1.15);
  } else if (priority === 'parking_circulation') {
    roomScaleFactors.garage = Math.max(roomScaleFactors.garage ?? 1, 1.15);
  }

  const includeParking =
    (brief.rooms.parking || brief.parking.needCarParking) && brief.parking.placement === 'inside_footprint';
  const bMeta = BUILDING_TYPE_META[brief.building.type];
  const buildingType: GeneratorConfig['buildingType'] =
    brief.building.type === 'commercial'
      ? 'commercial'
      : bMeta.isCommercial
      ? (brief.building.type as 'commercial_residential' | 'mixed_use')
      : 'residential';

  const typology: GeneratorConfig['typology'] =
    brief.building.type === 'commercial'
      ? 'commercial'
      : brief.building.type === 'commercial_residential'
      ? 'commercial_residential'
      : brief.building.type === 'mixed_use'
      ? 'mixed_use'
      : brief.building.type === 'rental_portions' || brief.building.type === 'independent_floors'
      ? 'rental_multi_unit'
      : brief.building.type === 'villa'
      ? 'villa'
      : brief.building.type === 'duplex' || brief.building.type === 'three_floor' || brief.building.floors >= 2
      ? 'duplex'
      : 'independent_house';

  return {
    plotWidth: Math.round(plot.widthFt * 2) / 2,
    plotDepth: Math.round(plot.depthFt * 2) / 2,
    facing: brief.land.roadSide,
    bhk: brief.rooms.bedrooms,
    floors: brief.building.floors,
    goal: options?.goalOverride ?? deriveGoal(brief),
    includeParking,
    includeCourtyard: brief.rooms.gardenCourtyard,
    includeTheatre: brief.rooms.theatre,
    includeStudy: brief.rooms.study || brief.rooms.homeOffice,
    includeBalcony: brief.rooms.balcony && brief.design.balconyPref !== 'none',
    includePooja: brief.rooms.pooja,
    includeUtility: brief.rooms.utility,
    bathroomCount: Math.max(1, Math.min(8, Math.round(brief.rooms.bathrooms))),
    setbacks: brief.land.useCustomSetbacks ? plot.setbacksFt : undefined,
    finishTier: brief.budget.finishTier,
    seed: options?.seed ?? 1042,
    preferredRoomSizes,
    roomScaleFactors,
    style: mapStyle(brief.design.style),
    buildingType,
    typology,
    plotCondition: brief.land.plotCondition,
    shopCount: bMeta.isCommercial ? brief.building.shopCount : undefined,
    shopWidthFt: bMeta.isCommercial ? brief.building.shopWidthFt : undefined,
    hasShutters: bMeta.isCommercial ? brief.building.hasShutters : undefined,
    separateShopEntrances: bMeta.isCommercial ? brief.building.separateShopEntrances : undefined,
    independentResidentialEntry:
      brief.building.type === 'commercial' ? false : bMeta.isCommercial ? brief.building.independentResidentialEntry : undefined,
    staircaseType: brief.building.staircaseType,
    staircaseLocation: brief.building.staircaseLocation,
    upperUnitsIndependent: brief.building.upperUnitsIndependent,
    rentalUnitsPerFloor: brief.building.rentalUnitsPerFloor,
  };
}

function measureKeyRoomStats(model: HouseModel) {
  let livingSqft = 0;
  let bedroomsSqft = 0;
  let bedCount = 0;
  let kitchenSqft = 0;
  for (const lvl of model.levels) {
    for (const r of lvl.rooms) {
      const a = r.width * r.depth;
      if (r.type === 'living') livingSqft += a;
      if (r.type === 'bedroom' || r.type === 'master_bedroom') {
        bedroomsSqft += a;
        bedCount++;
      }
      if (r.type === 'kitchen') kitchenSqft += a;
    }
  }
  return {
    livingSqft: Math.round(livingSqft),
    bedroomsSqft: Math.round(bedroomsSqft),
    kitchenSqft: Math.round(kitchenSqft),
    avgBedroomSqft: bedCount > 0 ? Math.round(bedroomsSqft / bedCount) : 0,
  };
}

function computeVastuNotes(model: HouseModel, brief: ConsultationBrief): string[] {
  if (!brief.design.vastu) return [];
  const notes: string[] = [];
  const g = model.levels[0];
  if (g) {
    const kitchen = g.rooms.find((r) => r.type === 'kitchen');
    if (kitchen) {
      const cx = kitchen.x + kitchen.width / 2;
      const cy = kitchen.y + kitchen.depth / 2;
      const isSE = cx >= model.plot.width / 2 && cy >= model.plot.depth / 2;
      notes.push(
        isSE
          ? 'Kitchen aligns near the south-east quadrant (traditional fire zone).'
          : 'Kitchen sits outside the south-east corner; adjust in 2D CAD if strictly preferred.'
      );
    }
    const pooja = g.rooms.find((r) => r.type === 'pooja');
    if (pooja) {
      const cx = pooja.x + pooja.width / 2;
      const cy = pooja.y + pooja.depth / 2;
      const isNE = cx >= model.plot.width / 2 && cy <= model.plot.depth / 2;
      notes.push(isNE ? 'Pooja room sits in the north-east zone.' : 'Pooja room can be shifted toward north-east in the CAD editor.');
    }
  }
  notes.push('Vastu guidance is an optional cultural preference layer and never overrides structural or building rules.');
  return notes;
}

function computeScopeNotes(brief: ConsultationBrief, plot: ConsultationPlotSummary): string[] {
  const notes: string[] = [];
  const bMeta = BUILDING_TYPE_META[brief.building.type];
  if (bMeta.isCommercial && brief.building.hasShutters) {
    const totalReq = brief.building.shopCount * brief.building.shopWidthFt;
    const avail = plot.analysis.canonical.buildable.width;
    notes.push(
      `Commercial frontage plan: ${brief.building.shopCount} shop bay(s) requesting ~${totalReq}' total vs ${avail.toFixed(1)}' buildable frontage${brief.building.separateShopEntrances ? ' with separate shutters' : ''}. Refine exact shutter partitions inside the 2D CAD editor.`
    );
  }
  if (brief.rooms.storeRoom) {
    notes.push('Store room preference noted — allocate a compact utility partition in the 2D CAD editor if desired.');
  }
  if (brief.rooms.childrenBedrooms > 0) {
    notes.push(`Bedroom mix includes ${brief.rooms.childrenBedrooms} children's bedroom(s) out of ${brief.rooms.bedrooms} total.`);
  }
  if (brief.building.floors > 1) {
    notes.push(`Staircase preference: ${brief.building.staircaseType} (${brief.building.staircaseLocation} zone)${brief.building.liftRequired ? ' + reserved lift shaft (~5\'×5\') — add in 2D CAD editor' : ''}.`);
  }
  if (brief.building.type === 'duplex' && brief.rooms.familyLoungeUpstairs) {
    notes.push('Upper-floor family lounge preference recorded.');
  }
  if (brief.design.roofType === 'sloped') {
    notes.push('Sloped roof preference recorded in the brief (3D preview currently renders the modern flat slab shell).');
  }
  if (brief.parking.needCarParking && brief.parking.placement === 'open_setback') {
    notes.push('Car parking placed in open setback area by preference — verify compliance with local municipal setback bylaws.');
  }
  if (brief.rooms.kitchenType === 'open' || brief.rooms.kitchenType === 'closed') {
    notes.push(`Kitchen configured as ${brief.rooms.kitchenType} concept (${brief.rooms.diningConnectedToKitchen ? 'dining adjacent' : 'separated dining'}).`);
  }
  return notes;
}

/**
 * Generates ≥ 3 meaningfully distinct, validated architectural alternatives using the
 * EXISTING Phase 1 `generateLayoutCandidates` solver across complementary priority runs.
 */
export function generateConsultationOptions(
  brief: ConsultationBrief,
  baseSeed = 1042
): ConsultationGenerationResult {
  const plotSummary = analyzeConsultationPlot(brief.land);
  const sizingFeasibility = computeSizingFeasibility(brief);
  const budgetEstimate = estimateConsultationBudget(brief, plotSummary);

  if (!plotSummary.valid) {
    return {
      ok: false,
      options: [],
      conflicts: plotSummary.errors.map((err, i) => ({
        code: 'INVALID_PLOT',
        severity: 'error',
        title: `Land constraint issue ${i + 1}`,
        detail: err,
        suggestion: 'Go back to Stage 1 (Land) and adjust plot dimensions or setbacks.',
      })),
      plotSummary,
      sizingFeasibility,
      budgetEstimate,
      evaluatedCount: 0,
    };
  }

  // Run complementary priority profiles through the SAME Phase 1 solver for genuine diversity
  const profiles: Array<{ seed: number; goalOverride?: LayoutGoal; priorityOverride?: SizingPriority }> = [
    { seed: baseSeed, goalOverride: deriveGoal(brief), priorityOverride: brief.sizing.priority },
    { seed: baseSeed + 19, goalOverride: 'balanced', priorityOverride: 'living_spacious' },
    { seed: baseSeed + 41, goalOverride: 'solar', priorityOverride: 'bedrooms_spacious' },
    { seed: baseSeed + 73, goalOverride: 'compact', priorityOverride: 'parking_circulation' },
  ];

  const bySignature = new Map<string, LayoutCandidate>();
  let allConflicts: LayoutConflict[] = [];
  let evaluatedCount = 0;

  for (const prof of profiles) {
    const cfg = briefToGeneratorConfig(brief, prof);
    const res = generateLayoutCandidates(cfg, 16, 6);
    evaluatedCount += res.candidatesEvaluated;
    if (!res.ok) {
      if (allConflicts.length === 0) allConflicts = res.conflicts;
      continue;
    }
    for (const c of res.candidates) {
      if (!bySignature.has(c.signature)) {
        bySignature.set(c.signature, c);
      }
    }
  }

  const unique = Array.from(bySignature.values()).sort((a, b) => b.score.overall - a.score.overall);

  if (unique.length === 0) {
    return {
      ok: false,
      options: [],
      conflicts: allConflicts,
      plotSummary,
      sizingFeasibility,
      budgetEstimate,
      evaluatedCount,
    };
  }

  // Pick up to 4 genuinely diverse alternatives by archetype + mirror + room-size emphasis
  const chosen: LayoutCandidate[] = [];
  const usedArch = new Set<string>();
  for (const c of unique) {
    if (chosen.length >= 4) break;
    if (!usedArch.has(c.archetype)) {
      chosen.push(c);
      usedArch.add(c.archetype);
    }
  }
  for (const c of unique) {
    if (chosen.length >= 4) break;
    if (!chosen.some((x) => x.signature === c.signature)) chosen.push(c);
  }

  const roomStatsList = chosen.map((c) => measureKeyRoomStats(c.model));
  const maxLiving = Math.max(...roomStatsList.map((s) => s.livingSqft));
  const maxBeds = Math.max(...roomStatsList.map((s) => s.bedroomsSqft));
  const maxVent = Math.max(...chosen.map((c) => c.score.potentialVentilation));
  const maxPrivacy = Math.max(...chosen.map((c) => c.score.privacy));

  const scopeNotes = computeScopeNotes(brief, plotSummary);
  const twoWheelerNote = brief.parking.needTwoWheeler && brief.parking.twoWheelerCount > 0
    ? ` + ${brief.parking.twoWheelerCount} two-wheeler${brief.parking.twoWheelerCount > 1 ? 's' : ''}`
    : '';
  const parkingSummary =
    !brief.rooms.parking || !brief.parking.needCarParking
      ? brief.parking.needTwoWheeler && brief.parking.twoWheelerCount > 0
        ? `No car bay; ${brief.parking.twoWheelerCount} two-wheeler space${brief.parking.twoWheelerCount > 1 ? 's' : ''}`
        : 'No dedicated car parking bay requested'
      : brief.parking.placement === 'inside_footprint'
      ? `Covered ${brief.parking.carCount}-car parking inside footprint${twoWheelerNote}`
      : `Open setback parking preference (${brief.parking.carCount} car${brief.parking.carCount > 1 ? 's' : ''})${twoWheelerNote} — verify local bylaws`;

  const options: ConsultationDesignOption[] = chosen.map((candidate, idx) => {
    const geometry = computeHouseGeometry(candidate.model);
    const boq = calculateBOQ(candidate.model, geometry);
    const rules = checkBuildingRules(candidate.model, geometry);
    const stats = roomStatsList[idx];

    const floorAreas = geometry.levels.map((lg) => ({
      name: lg.level.name,
      areaSqft: Math.round(lg.builtUpArea),
      roomsCount: lg.level.rooms.length,
    }));

    // Assign truthful focus tag derived from actual computed geometry & scores
    let focusTag = 'Balanced Layout';
    if (stats.livingSqft === maxLiving && chosen.some((c, j) => j !== idx && roomStatsList[j].livingSqft < maxLiving)) {
      focusTag = 'Larger Living Zone';
    } else if (stats.bedroomsSqft === maxBeds && chosen.some((c, j) => j !== idx && roomStatsList[j].bedroomsSqft < maxBeds)) {
      focusTag = 'Spacious Bedrooms';
    } else if (candidate.score.privacy === maxPrivacy) {
      focusTag = 'Higher Privacy';
    } else if (candidate.score.potentialVentilation === maxVent) {
      focusTag = 'Daylight & Airflow';
    }

    const budgetFit: ConsultationDesignOption['budgetFit'] =
      !brief.budget.amountINR || brief.budget.amountINR <= 0
        ? 'no_budget'
        : boq.totalINR <= brief.budget.amountINR * 1.02
        ? 'within'
        : boq.totalINR <= brief.budget.amountINR * 1.15
        ? 'tight'
        : 'over';

    const warnings = rules
      .filter((r) => r.severity === 'error' || r.severity === 'warning')
      .map((r) => `${r.title}: ${r.detail}`);

    const code = String.fromCharCode(65 + idx);
    const designDecisions = [
      `${candidate.archetypeLabel}${candidate.mirrorX ? ' (mirrored orientation)' : ''} aligned to ${brief.land.roadSide.toUpperCase()} road frontage.`,
      `${brief.building.floors}-floor massing (${geometry.groundCoveragePct.toFixed(0)}% ground coverage, FAR ${geometry.far.toFixed(2)}).`,
      `${geometry.totalDoorCount} doors & ${geometry.totalWindowCount} windows derived from shared walls.`,
    ];

    const whyRecommended =
      focusTag === 'Larger Living Zone'
        ? `Maximizes living/gathering footprint (${stats.livingSqft} sq.ft) while keeping all rooms validated inside setbacks.`
        : focusTag === 'Spacious Bedrooms'
        ? `Prioritizes bedroom comfort (avg ${stats.avgBedroomSqft} sq.ft per bedroom) with strong acoustic separation.`
        : focusTag === 'Higher Privacy'
        ? `Strongest zoning score (${candidate.score.privacy}/100) separating road-facing entry from private rooms.`
        : `Balanced score (${candidate.score.overall}/100) across space efficiency, circulation, daylight, and ventilation.`;

    return {
      id: candidate.id,
      code,
      title: `Option ${code} — ${candidate.archetypeLabel}`,
      focusTag,
      summary: candidate.score.explanation,
      whyRecommended,
      candidate,
      geometry,
      boq,
      rules,
      floorAreas,
      keyRoomStats: stats,
      parkingSummary,
      designDecisions,
      pros: candidate.score.pros,
      cons: candidate.score.cons,
      warnings,
      vastuNotes: computeVastuNotes(candidate.model, brief),
      scopeNotes,
      budgetFit,
    };
  });

  return {
    ok: true,
    options,
    conflicts: [],
    plotSummary,
    sizingFeasibility,
    budgetEstimate,
    evaluatedCount,
  };
}
