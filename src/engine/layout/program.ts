import { ROOM_META } from '../../lib/units';
import {
  MAX_PLOT_DEPTH_FT,
  MAX_PLOT_WIDTH_FT,
  MIN_BUILDABLE_DEPTH_FT,
  MIN_BUILDABLE_WIDTH_FT,
  MIN_PLOT_DEPTH_FT,
  MIN_PLOT_WIDTH_FT,
  type PlotAnalysis,
} from '../plot';
import type { RoomType } from '../../types/house';
import type { FloorProgram, GeneratorConfig, LayoutConflict, LayoutProgram, PlannedRoom, RoomSpec } from './types';
import { resolveTypology } from './typology';

function makeSpec(
  type: RoomType,
  preferredWidth: number,
  preferredDepth: number,
  maxAspect: number,
  privacy: RoomSpec['privacy'],
  needsExteriorWall: boolean,
  needsDaylight: boolean,
  needsVentilation: boolean,
  preferredAdjacencies: RoomType[],
  avoidAdjacencies: RoomType[]
): RoomSpec {
  const meta = ROOM_META[type];
  return {
    type,
    label: meta.label,
    minWidth: meta.minWidth,
    minArea: meta.minArea,
    preferredWidth,
    preferredDepth,
    maxAspect,
    privacy,
    needsExteriorWall,
    needsDaylight,
    needsVentilation,
    preferredAdjacencies,
    avoidAdjacencies,
  };
}

/**
 * Architectural specification table anchored to ROOM_META minimums (no duplicated min rules).
 */
export const ROOM_SPECS: Record<RoomType, RoomSpec> = {
  living: makeSpec('living', 15, 13, 2.1, 'public', true, true, true, ['dining', 'foyer', 'balcony', 'terrace'], ['bathroom']),
  dining: makeSpec('dining', 12, 10, 2.1, 'semi_private', false, true, true, ['living', 'kitchen', 'staircase'], []),
  kitchen: makeSpec('kitchen', 10, 10, 2.0, 'service', true, true, true, ['dining', 'utility'], ['bathroom', 'master_bedroom']),
  master_bedroom: makeSpec('master_bedroom', 13, 13, 1.8, 'private', true, true, true, ['bathroom', 'walk_in', 'balcony'], ['garage', 'kitchen']),
  bedroom: makeSpec('bedroom', 11, 12, 1.9, 'private', true, true, true, ['bathroom', 'dining'], ['garage', 'kitchen']),
  bathroom: makeSpec('bathroom', 6, 8, 2.2, 'service', true, false, true, ['bedroom', 'master_bedroom'], ['kitchen', 'living']),
  foyer: makeSpec('foyer', 7, 6, 2.2, 'public', true, true, false, ['living'], ['bathroom', 'bedroom']),
  staircase: makeSpec('staircase', 8, 11, 2.2, 'semi_private', true, true, false, ['dining', 'living'], []),
  balcony: makeSpec('balcony', 8, 6, 4.0, 'outdoor', true, true, true, ['living', 'master_bedroom'], []),
  terrace: makeSpec('terrace', 12, 8, 4.5, 'outdoor', true, true, true, ['living', 'staircase', 'master_bedroom'], []),
  theatre: makeSpec('theatre', 13, 12, 1.9, 'private', false, false, false, ['living', 'staircase'], ['kitchen']),
  study: makeSpec('study', 9, 9, 2.0, 'private', true, true, true, ['living', 'staircase'], ['garage']),
  garage: makeSpec('garage', 12, 14, 2.2, 'service', true, false, true, ['living', 'foyer'], ['master_bedroom', 'bedroom']),
  utility: makeSpec('utility', 6, 7, 2.3, 'service', true, false, true, ['kitchen'], ['living']),
  courtyard: makeSpec('courtyard', 7, 9, 2.2, 'outdoor', false, true, true, ['dining', 'living', 'kitchen'], []),
  pooja: makeSpec('pooja', 5, 5, 1.8, 'semi_private', false, true, false, ['living', 'dining'], ['bathroom', 'garage']),
  walk_in: makeSpec('walk_in', 6, 6, 2.2, 'private', false, false, false, ['master_bedroom'], []),
  shop: makeSpec('shop', 12, 16, 2.6, 'public', true, true, true, [], ['master_bedroom', 'bedroom', 'kitchen']),
};

export function isCommercialConfig(cfg: GeneratorConfig): boolean {
  return (
    cfg.buildingType === 'commercial' ||
    cfg.buildingType === 'commercial_residential' ||
    cfg.buildingType === 'mixed_use' ||
    cfg.typology === 'commercial' ||
    cfg.typology === 'commercial_residential' ||
    cfg.typology === 'mixed_use'
  );
}

export function isPureCommercialConfig(cfg: GeneratorConfig): boolean {
  return cfg.buildingType === 'commercial' || cfg.typology === 'commercial';
}

/**
 * Resolves the effective requested bathroom count, keeping defaults proportional to BHK & floors.
 */
export function resolveBathroomCount(cfg: GeneratorConfig): number {
  if (typeof cfg.bathroomCount === 'number' && Number.isFinite(cfg.bathroomCount)) {
    return Math.max(1, Math.min(8, Math.round(cfg.bathroomCount)));
  }
  if (cfg.floors === 1) return cfg.bhk >= 3 ? 2 : 1;
  return Math.max(cfg.floors, Math.min(cfg.bhk, 3));
}

/**
 * Builds an explicit floor-by-floor architectural room program honoring all user requirements.
 * Bedrooms are NEVER silently replaced by optional rooms (e.g. theatre).
 */
export function buildLayoutProgram(cfg: GeneratorConfig): LayoutProgram {
  const typology = resolveTypology(cfg);
  if (typology === 'commercial') {
    return buildPureCommercialProgram(cfg);
  }
  if (typology === 'commercial_residential' || typology === 'mixed_use') {
    return buildCommercialProgram(cfg);
  }
  if (typology === 'rental_multi_unit' && (cfg.rentalUnitsPerFloor ?? 1) >= 2) {
    return buildRentalMultiUnitProgram(cfg);
  }
  const floors: FloorProgram[] = [];
  const totalBedrooms = cfg.bhk;
  const totalBathrooms = resolveBathroomCount(cfg);
  const includeUtility = Boolean(cfg.includeUtility);

  // Distribute bedrooms across floors:
  // 1F: all on ground
  // 2F+: ground gets guest bedroom(s) if bhk >= 2; upper floors hold master + remaining
  const bedCounts: number[] = Array.from({ length: cfg.floors }, () => 0);
  if (cfg.floors === 1) {
    bedCounts[0] = totalBedrooms;
  } else if (cfg.floors === 2) {
    if (totalBedrooms === 1) {
      bedCounts[1] = 1;
    } else if (totalBedrooms === 2) {
      bedCounts[0] = 1;
      bedCounts[1] = 1;
    } else if (totalBedrooms === 3) {
      bedCounts[0] = 1;
      bedCounts[1] = 2;
    } else if (totalBedrooms === 4) {
      bedCounts[0] = 2;
      bedCounts[1] = 2;
    } else {
      bedCounts[0] = 2;
      bedCounts[1] = 3;
    }
  } else {
    // 3 floors
    if (totalBedrooms === 1) {
      bedCounts[1] = 1;
    } else if (totalBedrooms === 2) {
      bedCounts[0] = 0;
      bedCounts[1] = 1;
      bedCounts[2] = 1;
    } else if (totalBedrooms === 3) {
      bedCounts[0] = 1;
      bedCounts[1] = 1;
      bedCounts[2] = 1;
    } else if (totalBedrooms === 4) {
      bedCounts[0] = 1;
      bedCounts[1] = 2;
      bedCounts[2] = 1;
    } else {
      bedCounts[0] = 1;
      bedCounts[1] = 2;
      bedCounts[2] = 2;
    }
  }

  // Distribute bathrooms: at least 1 per floor when count allows
  const bathCounts: number[] = Array.from({ length: cfg.floors }, () => 0);
  let remainingBaths = totalBathrooms;
  for (let i = 0; i < cfg.floors && remainingBaths > 0; i++) {
    bathCounts[i]++;
    remainingBaths--;
  }
  let idx = cfg.floors > 1 ? 1 : 0;
  while (remainingBaths > 0) {
    bathCounts[idx % cfg.floors]++;
    remainingBaths--;
    idx++;
  }

  let bedSerial = 1;
  let masterAssigned = false;
  let bathSerial = 1;

  for (let l = 0; l < cfg.floors; l++) {
    const rooms: PlannedRoom[] = [];
    const name = l === 0 ? 'Ground Floor' : l === 1 ? 'First Floor' : `Floor ${l + 1}`;

    if (l === 0) {
      if (cfg.includeParking) {
        rooms.push({ key: 'g-park', name: 'Parking', type: 'garage', required: true, wallHeight: 0.55 });
      }
      rooms.push({ key: 'g-living', name: 'Living Room', type: 'living', required: true });
      rooms.push({ key: 'g-dining', name: 'Dining Hall', type: 'dining', required: true });
      rooms.push({ key: 'g-kitchen', name: 'Kitchen', type: 'kitchen', required: true });
      if (includeUtility) {
        rooms.push({ key: 'g-util', name: 'Utility', type: 'utility', required: true });
      }
      if (cfg.includePooja) {
        rooms.push({ key: 'g-pooja', name: 'Pooja Room', type: 'pooja', required: true });
      }
      if (cfg.floors > 1) {
        rooms.push({ key: 'g-stair', name: 'Staircase', type: 'staircase', required: true });
      }
      if (cfg.includeCourtyard) {
        rooms.push({
          key: 'g-court',
          name: 'Courtyard',
          type: 'courtyard',
          required: true,
          openToSky: true,
          wallHeight: 3.5,
        });
      }
      if (cfg.includeStudy && cfg.floors === 1) {
        rooms.push({ key: 'g-study', name: 'Study', type: 'study', required: true });
      }
      if (cfg.includeTheatre && cfg.floors === 1) {
        rooms.push({ key: 'g-theatre', name: 'Home Theatre', type: 'theatre', required: true });
      }
      if (cfg.includeBalcony && cfg.floors === 1) {
        rooms.push({
          key: 'g-balc',
          name: 'Veranda',
          type: 'balcony',
          required: true,
          isBalcony: true,
          wallHeight: 3.2,
        });
      }
    } else {
      rooms.push({ key: `u${l}-stair`, name: 'Stair Landing', type: 'staircase', required: true });
      rooms.push({ key: `u${l}-lounge`, name: 'Family Lounge', type: 'living', required: true });
      if (cfg.includeCourtyard) {
        rooms.push({
          key: `u${l}-void`,
          name: 'Courtyard Void',
          type: 'courtyard',
          required: true,
          openToSky: true,
          wallHeight: 3.5,
        });
      }
      if (cfg.includeStudy && l === 1) {
        rooms.push({ key: `u${l}-study`, name: 'Study', type: 'study', required: true });
      }
      if (cfg.includeTheatre && l === cfg.floors - 1) {
        rooms.push({ key: `u${l}-theatre`, name: 'Home Theatre', type: 'theatre', required: true });
      }
      if (cfg.includeBalcony && l === 1) {
        rooms.push({
          key: `u${l}-terrace`,
          name: 'Front Terrace',
          type: 'terrace',
          required: true,
          isBalcony: true,
          wallHeight: 3.4,
        });
      } else if (cfg.includeBalcony && l === 2) {
        rooms.push({
          key: `u${l}-balc`,
          name: 'Upper Balcony',
          type: 'balcony',
          required: true,
          isBalcony: true,
          wallHeight: 3.4,
        });
      }
    }

    // Add assigned bedrooms (master placed on floor 1 when multi-story, else ground)
    const countOnFloor = bedCounts[l];
    for (let b = 0; b < countOnFloor; b++) {
      const makeMaster = !masterAssigned && (cfg.floors === 1 || l >= 1);
      if (makeMaster) {
        masterAssigned = true;
        rooms.push({ key: `f${l}-master`, name: 'Master Suite', type: 'master_bedroom', required: true });
      } else {
        const label = l === 0 && b === 0 && cfg.floors > 1 ? 'Guest Suite' : `Bedroom ${bedSerial}`;
        bedSerial++;
        rooms.push({ key: `f${l}-bed-${b}`, name: label, type: 'bedroom', required: true });
      }
    }

    for (let ba = 0; ba < bathCounts[l]; ba++) {
      rooms.push({ key: `f${l}-bath-${ba}`, name: `Bath ${bathSerial++}`, type: 'bathroom', required: true });
    }

    floors.push({ levelIndex: l, name, rooms });
  }

  const floorMinAreas = floors.map((fl) =>
    fl.rooms.reduce((sum, rm) => sum + ROOM_SPECS[rm.type].minArea, 0)
  );
  const requestedFeatures = [
    `${totalBedrooms}BHK`,
    `${cfg.floors}F`,
    `${totalBathrooms} Bath`,
    ...(cfg.includeParking ? ['Parking'] : []),
    ...(cfg.includeCourtyard ? ['Courtyard'] : []),
    ...(cfg.includePooja ? ['Pooja'] : []),
    ...(includeUtility ? ['Utility'] : []),
    ...(cfg.includeStudy ? ['Study'] : []),
    ...(cfg.includeTheatre ? ['Theatre'] : []),
    ...(cfg.includeBalcony ? ['Balcony'] : []),
  ];

  return {
    floors,
    totalBedrooms,
    totalBathrooms,
    minGroundAreaSqft: floorMinAreas[0] ?? 0,
    minTotalAreaSqft: floorMinAreas.reduce((a, b) => a + b, 0),
    requestedFeatures,
  };
}

/**
 * Pure commercial building program: retail shops, customer lobby/corridor, service WC,
 * optional back office/storage, parking, and staircase (when multi-floor). No residential rooms.
 */
function buildPureCommercialProgram(cfg: GeneratorConfig): LayoutProgram {
  const shopCount = Math.max(1, Math.min(6, Math.round(cfg.shopCount ?? 2)));
  const requiresShutters = cfg.hasShutters !== false;
  const floors: FloorProgram[] = [];

  for (let l = 0; l < cfg.floors; l++) {
    const rooms: PlannedRoom[] = [];
    if (l === 0) {
      for (let i = 1; i <= shopCount; i++) {
        rooms.push({ key: `g-shop-${i}`, name: `Shop ${i}`, type: 'shop', required: true });
      }
      rooms.push({ key: 'g-lobby', name: 'Commercial Lobby', type: 'foyer', required: true });
      if (cfg.floors > 1) {
        rooms.push({ key: 'g-stair', name: 'Staircase', type: 'staircase', required: true });
      }
      if (cfg.includeStudy) {
        rooms.push({ key: 'g-office', name: 'Back Office', type: 'study', required: true });
      }
      rooms.push({ key: 'g-wc', name: 'Service WC', type: 'bathroom', required: true });
      if (cfg.includeParking) {
        rooms.push({ key: 'g-park', name: 'Parking', type: 'garage', required: true, wallHeight: 0.55 });
      }
      floors.push({ levelIndex: 0, name: 'Ground Floor (Commercial)', rooms });
    } else {
      rooms.push({ key: `u${l}-stair`, name: 'Stair Landing', type: 'staircase', required: true });
      rooms.push({ key: `u${l}-office-1`, name: `Office Suite ${l}.1`, type: 'study', required: true });
      rooms.push({ key: `u${l}-office-2`, name: `Office Suite ${l}.2`, type: 'study', required: true });
      rooms.push({ key: `u${l}-wc`, name: `Service WC ${l}`, type: 'bathroom', required: true });
      floors.push({ levelIndex: l, name: `Floor ${l + 1} (Commercial Offices)`, rooms });
    }
  }

  const floorMinAreas = floors.map((fl) =>
    fl.rooms.reduce((sum, rm) => sum + ROOM_SPECS[rm.type].minArea, 0)
  );
  return {
    floors,
    totalBedrooms: 0,
    totalBathrooms: cfg.floors,
    minGroundAreaSqft: floorMinAreas[0] ?? 0,
    minTotalAreaSqft: floorMinAreas.reduce((a, b) => a + b, 0),
    requestedFeatures: [
      'Pure Commercial',
      `${shopCount} Shop${shopCount > 1 ? 's' : ''}`,
      ...(requiresShutters ? ['Shutters'] : []),
      `${cfg.floors}F`,
      ...(cfg.includeParking ? ['Parking'] : []),
    ],
    isCommercial: true,
    isPureCommercial: true,
    shopCount,
    requiresShutters,
    independentResidentialEntry: false,
  };
}

/**
 * Multi-unit rental program: 2 independent 1BHK/2BHK rental units per floor around a shared staircase core.
 */
function buildRentalMultiUnitProgram(cfg: GeneratorConfig): LayoutProgram {
  const unitsPerFloor = Math.max(2, Math.min(2, Math.round(cfg.rentalUnitsPerFloor ?? 2)));
  const floors: FloorProgram[] = [];

  for (let l = 0; l < cfg.floors; l++) {
    const rooms: PlannedRoom[] = [];
    if (l === 0 && cfg.floors === 1) {
      rooms.push({ key: 'g-lobby', name: 'Shared Entry', type: 'foyer', required: true });
    } else {
      rooms.push({
        key: l === 0 ? 'g-stair' : `u${l}-stair`,
        name: l === 0 ? 'Staircase' : 'Stair Landing',
        type: 'staircase',
        required: true,
      });
    }
    if (l === 0 && cfg.includeParking) {
      rooms.push({ key: 'g-park', name: 'Parking', type: 'garage', required: true, wallHeight: 0.55 });
    }
    for (let u = 1; u <= unitsPerFloor; u++) {
      const p = `f${l}-u${u}`;
      rooms.push({ key: `${p}-living`, name: `Unit ${u} Living`, type: 'living', required: true });
      rooms.push({ key: `${p}-kitchen`, name: `Unit ${u} Kitchen`, type: 'kitchen', required: true });
      rooms.push({ key: `${p}-bed`, name: `Unit ${u} Bedroom`, type: 'bedroom', required: true });
      rooms.push({ key: `${p}-bath`, name: `Unit ${u} Bath`, type: 'bathroom', required: true });
    }
    floors.push({
      levelIndex: l,
      name: l === 0 ? 'Ground Floor (2 Rental Units)' : `Floor ${l + 1} (2 Rental Units)`,
      rooms,
    });
  }

  const floorMinAreas = floors.map((fl) =>
    fl.rooms.reduce((sum, rm) => sum + ROOM_SPECS[rm.type].minArea, 0)
  );
  return {
    floors,
    totalBedrooms: cfg.floors * unitsPerFloor,
    totalBathrooms: cfg.floors * unitsPerFloor,
    minGroundAreaSqft: floorMinAreas[0] ?? 0,
    minTotalAreaSqft: floorMinAreas.reduce((a, b) => a + b, 0),
    requestedFeatures: [`${unitsPerFloor} Rental Units/Floor`, `${cfg.floors}F`, ...(cfg.includeParking ? ['Parking'] : [])],
    isRentalMultiUnit: true,
    rentalUnitsPerFloor: unitsPerFloor,
  };
}

/**
 * Commercial ground floor + residential upper floor(s) program.
 * Floor 0 contains ONLY shops, independent residential lobby, staircase, optional parking/WC.
 * Residential living/dining/kitchen/bedrooms sit exclusively on upper floors.
 */
function buildCommercialProgram(cfg: GeneratorConfig): LayoutProgram {
  const shopCount = Math.max(1, Math.min(6, Math.round(cfg.shopCount ?? 2)));
  const independentResidentialEntry = cfg.independentResidentialEntry !== false;
  const requiresShutters = cfg.hasShutters !== false;
  const totalBedrooms = cfg.bhk;
  const totalBathrooms = resolveBathroomCount(cfg);
  const resFloors = Math.max(1, cfg.floors - 1);
  const includeUtility = Boolean(cfg.includeUtility);

  const floors: FloorProgram[] = [];

  // Floor 0: Commercial Ground Floor
  const groundRooms: PlannedRoom[] = [];
  for (let i = 1; i <= shopCount; i++) {
    groundRooms.push({ key: `g-shop-${i}`, name: `Shop ${i}`, type: 'shop', required: true });
  }
  if (independentResidentialEntry) {
    groundRooms.push({ key: 'g-lobby', name: 'Residential Lobby', type: 'foyer', required: true });
  }
  if (cfg.floors > 1) {
    groundRooms.push({ key: 'g-stair', name: 'Staircase', type: 'staircase', required: true });
  }
  if (cfg.includeParking) {
    groundRooms.push({ key: 'g-park', name: 'Parking', type: 'garage', required: true, wallHeight: 0.55 });
  }
  floors.push({ levelIndex: 0, name: 'Ground Floor (Commercial)', rooms: groundRooms });

  // Upper Floors (1..floors-1): Residential
  const bedCounts = Array.from({ length: resFloors }, () => 0);
  if (resFloors === 1) {
    bedCounts[0] = totalBedrooms;
  } else {
    for (let b = 0; b < totalBedrooms; b++) bedCounts[b % resFloors]++;
  }
  const bathCounts = Array.from({ length: resFloors }, () => 0);
  for (let ba = 0; ba < totalBathrooms; ba++) bathCounts[ba % resFloors]++;

  let bedSerial = 1;
  let bathSerial = 1;
  let masterAssigned = false;

  for (let l = 1; l < cfg.floors; l++) {
    const rIdx = l - 1;
    const rooms: PlannedRoom[] = [];
    const name = l === 1 ? 'First Floor (Residential)' : `Floor ${l + 1} (Residential)`;
    rooms.push({ key: `u${l}-stair`, name: 'Stair Landing', type: 'staircase', required: true });

    if (l === 1) {
      rooms.push({ key: `u${l}-living`, name: 'Living Room', type: 'living', required: true });
      rooms.push({ key: `u${l}-dining`, name: 'Dining Hall', type: 'dining', required: true });
      rooms.push({ key: `u${l}-kitchen`, name: 'Kitchen', type: 'kitchen', required: true });
      if (includeUtility) rooms.push({ key: `u${l}-util`, name: 'Utility', type: 'utility', required: true });
      if (cfg.includePooja) rooms.push({ key: `u${l}-pooja`, name: 'Pooja Room', type: 'pooja', required: true });
    } else {
      rooms.push({ key: `u${l}-lounge`, name: 'Family Lounge', type: 'living', required: true });
    }

    if (cfg.includeStudy && l === 1) rooms.push({ key: `u${l}-study`, name: 'Study', type: 'study', required: true });
    if (cfg.includeTheatre && l === cfg.floors - 1) rooms.push({ key: `u${l}-theatre`, name: 'Home Theatre', type: 'theatre', required: true });
    if (cfg.includeBalcony && l === 1) {
      rooms.push({ key: `u${l}-terrace`, name: 'Front Balcony', type: 'balcony', required: true, isBalcony: true, wallHeight: 3.4 });
    }

    for (let b = 0; b < bedCounts[rIdx]; b++) {
      if (!masterAssigned) {
        masterAssigned = true;
        rooms.push({ key: `f${l}-master`, name: 'Master Suite', type: 'master_bedroom', required: true });
      } else {
        rooms.push({ key: `f${l}-bed-${b}`, name: `Bedroom ${bedSerial++}`, type: 'bedroom', required: true });
      }
    }
    for (let ba = 0; ba < bathCounts[rIdx]; ba++) {
      rooms.push({ key: `f${l}-bath-${ba}`, name: `Bath ${bathSerial++}`, type: 'bathroom', required: true });
    }
    floors.push({ levelIndex: l, name, rooms });
  }

  const floorMinAreas = floors.map((fl) =>
    fl.rooms.reduce((sum, rm) => sum + ROOM_SPECS[rm.type].minArea, 0)
  );
  return {
    floors,
    totalBedrooms,
    totalBathrooms,
    minGroundAreaSqft: floorMinAreas[0] ?? 0,
    minTotalAreaSqft: floorMinAreas.reduce((a, b) => a + b, 0),
    requestedFeatures: [
      `${shopCount} Shop${shopCount > 1 ? 's' : ''}`,
      ...(requiresShutters ? ['Shutters'] : []),
      ...(independentResidentialEntry ? ['Independent Entry'] : []),
      `${totalBedrooms}BHK Above`,
      `${cfg.floors}F`,
      `${totalBathrooms} Bath`,
      ...(cfg.includeParking ? ['Parking'] : []),
    ],
    isCommercial: true,
    shopCount,
    requiresShutters,
    independentResidentialEntry,
  };
}

/**
 * Validates plot dimensions, setbacks, configuration bounds, and minimum area feasibility.
 * Returns structured conflicts explaining *why* a configuration is invalid or tight.
 */
export function validateProgram(
  cfg: GeneratorConfig,
  plot: PlotAnalysis,
  program: LayoutProgram
): LayoutConflict[] {
  const conflicts: LayoutConflict[] = [];

  if (
    !Number.isFinite(cfg.plotWidth) ||
    !Number.isFinite(cfg.plotDepth) ||
    cfg.plotWidth < MIN_PLOT_WIDTH_FT ||
    cfg.plotDepth < MIN_PLOT_DEPTH_FT ||
    cfg.plotWidth > MAX_PLOT_WIDTH_FT ||
    cfg.plotDepth > MAX_PLOT_DEPTH_FT
  ) {
    conflicts.push({
      code: 'INVALID_PLOT',
      severity: 'error',
      title: 'Plot dimensions are out of supported range',
      detail: `Received ${cfg.plotWidth}' × ${cfg.plotDepth}'. Supported plots are ${MIN_PLOT_WIDTH_FT}'–${MAX_PLOT_WIDTH_FT}' wide by ${MIN_PLOT_DEPTH_FT}'–${MAX_PLOT_DEPTH_FT}' deep.`,
      suggestion: `Set plot width between ${MIN_PLOT_WIDTH_FT}' and ${MAX_PLOT_WIDTH_FT}' and depth between ${MIN_PLOT_DEPTH_FT}' and ${MAX_PLOT_DEPTH_FT}'.`,
    });
  }

  if (cfg.bhk < 1 || cfg.bhk > 5 || !Number.isInteger(cfg.bhk) || cfg.floors < 1 || cfg.floors > 3 || !Number.isInteger(cfg.floors)) {
    conflicts.push({
      code: 'INVALID_CONFIG',
      severity: 'error',
      title: 'Unsupported bedroom or floor count',
      detail: `Received ${cfg.bhk}BHK across ${cfg.floors} floor(s). Supported ranges are 1–5 BHK and 1–3 floors.`,
      suggestion: 'Choose 1–5 bedrooms and 1–3 floors.',
    });
  }

  if (typeof cfg.bathroomCount === 'number' && (!Number.isInteger(cfg.bathroomCount) || cfg.bathroomCount < 1 || cfg.bathroomCount > 8)) {
    conflicts.push({
      code: 'INVALID_CONFIG',
      severity: 'error',
      title: 'Invalid bathroom count',
      detail: `Received ${cfg.bathroomCount} bathrooms. Supported range is 1–8.`,
      suggestion: 'Specify between 1 and 8 bathrooms.',
    });
  }

  const sb = plot.setbacks;
  if (sb.front < 0 || sb.back < 0 || sb.left < 0 || sb.right < 0) {
    conflicts.push({
      code: 'INVALID_SETBACKS',
      severity: 'error',
      title: 'Negative setback value',
      detail: `Setbacks cannot be negative (got front ${sb.front}', back ${sb.back}', left ${sb.left}', right ${sb.right}').`,
      suggestion: 'Use setback values of 0 ft or greater.',
    });
  }

  const bw = plot.canonical.buildable.width;
  const bd = plot.canonical.buildable.depth;
  if (bw < MIN_BUILDABLE_WIDTH_FT || bd < MIN_BUILDABLE_DEPTH_FT) {
    conflicts.push({
      code: 'INVALID_SETBACKS',
      severity: 'error',
      title: 'Setbacks leave insufficient buildable envelope',
      detail: `Buildable envelope is only ${bw.toFixed(1)}' × ${bd.toFixed(1)}' (minimum ${MIN_BUILDABLE_WIDTH_FT}' × ${MIN_BUILDABLE_DEPTH_FT}').`,
      suggestion: 'Reduce setbacks or increase plot dimensions.',
    });
    return conflicts;
  }

  const buildableArea = bw * bd;
  if (cfg.plotCondition === 'irregular') {
    conflicts.push({
      code: 'TIGHT_FIT',
      severity: 'warning',
      title: 'Irregular plot approximated as inscribed rectangle',
      detail: 'The layout solver currently packs within an inscribed rectangular buildable envelope and does not clip to irregular polygon vertices.',
      suggestion: 'Preserve your site survey polygon and verify boundary clearances manually before construction.',
    });
  }
  if (isCommercialConfig(cfg)) {
    const shopCount = Math.round(cfg.shopCount ?? 2);
    const pureComm = isPureCommercialConfig(cfg);
    if (!pureComm && cfg.floors < 2) {
      conflicts.push({
        code: 'INVALID_CONFIG',
        severity: 'error',
        title: 'Commercial + residential requires at least 2 floors',
        detail: `Selected ${cfg.floors} floor(s), but residential spaces sit above the ground-floor shops.`,
        suggestion: 'Set floor count to 2 or 3 floors.',
      });
    }
    if (shopCount < 1 || shopCount > 6) {
      conflicts.push({
        code: 'INVALID_CONFIG',
        severity: 'error',
        title: 'Unsupported shop count',
        detail: `Requested ${shopCount} shops. Supported range is 1–6 ground-floor shops.`,
        suggestion: 'Choose between 1 and 6 shops.',
      });
    }
    const lobbyMin = cfg.independentResidentialEntry !== false ? ROOM_SPECS.foyer.minWidth : 0;
    const parkMin = cfg.includeParking ? ROOM_SPECS.garage.minWidth : 0;
    const minFrontage = shopCount * ROOM_SPECS.shop.minWidth + lobbyMin + parkMin;
    if (bw < minFrontage - 0.1) {
      conflicts.push({
        code: 'NARROW_PLOT',
        severity: 'error',
        title: 'Road frontage too narrow for requested shops and access',
        detail: `Buildable road frontage is ${bw.toFixed(1)}', but ${shopCount} shop(s) (${shopCount * ROOM_SPECS.shop.minWidth}')${lobbyMin ? ` + Residential Lobby (${lobbyMin}')` : ''}${parkMin ? ` + Parking (${parkMin}')` : ''} require at least ${minFrontage}'.`,
        suggestion: cfg.includeParking
          ? 'Move parking to open setback, reduce shop count, widen frontage, or choose the longer side as road-facing.'
          : 'Reduce shop count, lower setbacks, widen the plot frontage, or rotate road facing to the longer side.',
      });
    } else if (cfg.shopWidthFt && shopCount * cfg.shopWidthFt + lobbyMin + parkMin > bw + 0.1) {
      conflicts.push({
        code: 'TIGHT_FIT',
        severity: 'warning',
        title: 'Requested shop width scaled to fit buildable frontage',
        detail: `${shopCount} × ${cfg.shopWidthFt}' shops + access need ${shopCount * cfg.shopWidthFt + lobbyMin + parkMin}' vs ${bw.toFixed(1)}' available; shops will be sized narrower (≥ ${ROOM_SPECS.shop.minWidth}' each).`,
        suggestion: 'Reduce shop count or move parking out of the ground-floor frontage if wider bays are required.',
      });
    }
  } else if (cfg.includeParking && bw < ROOM_SPECS.garage.minWidth + ROOM_SPECS.living.minWidth) {
    conflicts.push({
      code: 'NARROW_PLOT',
      severity: 'error',
      title: 'Road frontage too narrow for parking + living room',
      detail: `Buildable frontage is ${bw.toFixed(1)}', but Parking (${ROOM_SPECS.garage.minWidth}') + Living (${ROOM_SPECS.living.minWidth}') require at least ${ROOM_SPECS.garage.minWidth + ROOM_SPECS.living.minWidth}'.`,
      suggestion: 'Disable enclosed Parking, widen the plot frontage, or rotate the road orientation.',
    });
  }

  for (const fl of program.floors) {
    const flMinArea = fl.rooms.reduce((s, r) => s + ROOM_SPECS[r.type].minArea, 0);
    if (flMinArea > buildableArea * 1.02) {
      conflicts.push({
        code: 'INSUFFICIENT_AREA',
        severity: 'error',
        title: `${fl.name} room minimums exceed buildable area`,
        detail: `${fl.name} requires at least ${Math.round(flMinArea)} sq.ft across ${fl.rooms.length} spaces, but buildable footprint is ${Math.round(buildableArea)} sq.ft.`,
        suggestion:
          cfg.floors < 3
            ? 'Increase plot size, add another floor, reduce BHK/bath count, or turn off optional zones.'
            : 'Increase plot size, reduce BHK/bath count, or turn off optional zones.',
      });
    } else if (flMinArea > buildableArea * 0.85) {
      conflicts.push({
        code: 'TIGHT_FIT',
        severity: 'warning',
        title: `${fl.name} has a tight spatial budget`,
        detail: `Minimum room areas consume ${Math.round((flMinArea / buildableArea) * 100)}% of the ${Math.round(buildableArea)} sq.ft buildable envelope.`,
        suggestion: 'Consider adding a floor or disabling optional rooms for more generous room proportions.',
      });
    }
  }

  return conflicts;
}
