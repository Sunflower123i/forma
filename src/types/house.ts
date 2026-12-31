export type UnitSystem = 'ft' | 'm';
export type Currency = 'INR' | 'USD';
export type Side = 'north' | 'south' | 'east' | 'west';
export type FinishTier = 'basic' | 'standard' | 'premium';
export type WorkspaceView = 'consult' | 'studio' | 'plan' | '3d' | 'dashboard' | 'budget' | 'materials' | 'rules' | 'export';
export type BottomTab = 'rooms' | 'budget' | 'rules' | 'materials' | 'variants';
export type PlanTheme = 'dark' | 'paper';
export type RenderMode = 'realistic' | 'clay' | 'wireframe';

export type RoomType =
  | 'living'
  | 'dining'
  | 'kitchen'
  | 'master_bedroom'
  | 'bedroom'
  | 'bathroom'
  | 'foyer'
  | 'staircase'
  | 'balcony'
  | 'terrace'
  | 'theatre'
  | 'study'
  | 'garage'
  | 'utility'
  | 'courtyard'
  | 'pooja'
  | 'walk_in'
  | 'shop';

export type OpeningType = 'door' | 'window' | 'sliding_door' | 'arch' | 'shutter';
export type OpeningSwing = 'in-left' | 'in-right' | 'out-left' | 'out-right';

export type FurnitureType =
  | 'sofa'
  | 'l_sofa'
  | 'bed_king'
  | 'bed_queen'
  | 'dining_table'
  | 'coffee_table'
  | 'kitchen_counter'
  | 'island'
  | 'tv_unit'
  | 'wardrobe'
  | 'desk'
  | 'car'
  | 'wc'
  | 'vanity'
  | 'theatre_seating'
  | 'plant'
  | 'stairs_mesh'
  | 'lounger';

export interface Room {
  id: string;
  name: string;
  type: RoomType;
  /** X position from west plot boundary in feet */
  x: number;
  /** Y position from north plot boundary in feet */
  y: number;
  width: number;
  depth: number;
  floorMaterial?: string;
  openToSky?: boolean;
  isBalcony?: boolean;
  /** Override wall height (e.g., parapet wall = 3.5ft) */
  wallHeight?: number;
  /** When true, prevents accidental move, resize, rotate, or delete in CAD editor */
  locked?: boolean;
}

export interface Opening {
  id: string;
  type: OpeningType;
  roomId: string;
  side: Side;
  /** Normalized position 0..1 along that side of the room */
  offset: number;
  width: number;
  height: number;
  sillHeight: number;
  /** Door swing direction (hinge side and in/out swing relative to host room) */
  swing?: OpeningSwing;
}

export interface FurnitureItem {
  id: string;
  type: FurnitureType;
  roomId: string;
  /** Normalized 0..1 inside room */
  relX: number;
  /** Normalized 0..1 inside room */
  relY: number;
  width: number;
  depth: number;
  rotation: number;
}

export interface Level {
  id: string;
  name: string;
  index: number;
  ceilingHeight: number;
  rooms: Room[];
  openings: Opening[];
  furniture: FurnitureItem[];
}

export interface MaterialChoice {
  exteriorWall: string;
  interiorWall: string;
  roof: string;
  flooring: string;
  woodAccent: string;
  glazing: string;
  deck: string;
}

export interface MaterialSpec {
  id: string;
  name: string;
  category: keyof MaterialChoice;
  brand: string;
  color: string;
  accentColor?: string;
  roughness: number;
  metalness: number;
  opacity?: number;
  pricePerSqftINR: number;
  texture: 'smooth' | 'plaster' | 'concrete' | 'travertine' | 'brick' | 'wood' | 'marble' | 'tile' | 'terrazzo' | 'glass' | 'slate' | 'deck';
  description: string;
}

export interface HouseModel {
  id: string;
  name: string;
  tagline: string;
  style: 'modern' | 'villa' | 'minimal' | 'tropical';
  updatedAt: string;
  plot: {
    width: number;
    depth: number;
    northAngle: number; // degrees, 0 = up/north
    roadSide: Side;
  };
  setbacks: {
    front: number;
    back: number;
    left: number;
    right: number;
  };
  wallThickness: {
    exterior: number;
    interior: number;
  };
  finishTier: FinishTier;
  materials: MaterialChoice;
  levels: Level[];
}

export interface DerivedWall {
  id: string;
  levelIndex: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  length: number;
  orientation: 'horizontal' | 'vertical';
  side: Side;
  isExterior: boolean;
  isParapet: boolean;
  thickness: number;
  height: number;
  roomIds: string[];
  openings: Array<{
    opening: Opening;
    /** Distance from (x1, y1) to center of opening in feet */
    centerDist: number;
  }>;
}

export interface LevelGeometry {
  level: Level;
  walls: DerivedWall[];
  builtUpArea: number;
  carpetArea: number;
  balconyArea: number;
  exteriorWallArea: number;
  interiorWallArea: number;
  openingArea: number;
  perimeter: number;
  bbox: { minX: number; minY: number; maxX: number; maxY: number };
}

export interface HouseGeometry {
  levels: LevelGeometry[];
  totalBuiltUpArea: number;
  totalCarpetArea: number;
  totalBalconyArea: number;
  groundFootprint: number;
  plotArea: number;
  groundCoveragePct: number;
  far: number;
  totalExteriorWallArea: number;
  totalInteriorWallArea: number;
  totalDoorCount: number;
  totalWindowCount: number;
  totalOpeningArea: number;
}

export interface BoqItem {
  id: string;
  category: string;
  name: string;
  spec: string;
  quantity: number;
  unit: string;
  unitRateINR: number;
  totalINR: number;
  formula: string;
}

export interface BoqSummary {
  items: BoqItem[];
  subtotalINR: number;
  contingencyINR: number;
  totalINR: number;
  costPerSqftINR: number;
  tierMultiplier: number;
  breakdownByCategory: Array<{ category: string; amountINR: number; pct: number; color: string }>;
}

export interface RuleIssue {
  id: string;
  severity: 'pass' | 'warning' | 'error';
  category: 'Setback' | 'Coverage' | 'FAR' | 'Room Size' | 'Ventilation' | 'Orientation' | 'Circulation';
  title: string;
  detail: string;
  levelIndex?: number;
  roomId?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  changes?: string[];
  timestamp: number;
}

export interface HouseVariant {
  id: string;
  name: string;
  subtitle: string;
  model: HouseModel;
}
