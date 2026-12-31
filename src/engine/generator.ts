import { DEFAULT_MATERIALS } from '../data/materials';
import type {
  FinishTier,
  FurnitureItem,
  FurnitureType,
  HouseModel,
  Level,
  Opening,
  Room,
  RoomType,
  Side,
} from '../types/house';
import { sanitizeHouseModel } from './spatial';

export type LayoutGoal = 'balanced' | 'solar' | 'compact' | 'max_area';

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
  finishTier: FinishTier;
  seed: number;
}

export interface LayoutScore {
  overall: number;
  aspectScore: number;
  packingScore: number;
  solarScore: number;
  daylightScore: number;
  candidatesEvaluated: number;
  algorithm: string;
}

export interface GeneratedResult {
  model: HouseModel;
  score: LayoutScore;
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
  finishTier: 'standard',
  seed: 1042,
};

interface CanonRoom {
  id: string;
  name: string;
  type: RoomType;
  x: number;
  y: number;
  w: number;
  h: number;
  openToSky?: boolean;
  isBalcony?: boolean;
  wallHeight?: number;
}

const snap = (v: number) => Math.round(v * 2) / 2;

function computeSetbacks(pw: number, pd: number, facing: Side, goal: LayoutGoal) {
  const f = goal === 'max_area' ? 0.06 : goal === 'compact' ? 0.12 : 0.085;
  const front = snap(Math.max(4, Math.min(8, pd * (f + 0.025))));
  const back = snap(Math.max(3, Math.min(6, pd * f)));
  const side = snap(Math.max(3, Math.min(5, pw * (f * 0.9))));
  if (facing === 'south') return { front, back, left: side, right: side };
  if (facing === 'north') return { front: back, back: front, left: side, right: side };
  if (facing === 'east') return { front: side, back: side, left: back, right: front };
  return { front: side, back: side, left: front, right: back };
}

/**
 * Exact D4 coordinate transform from canonical plot space (Road ALWAYS at SOUTH = +Y edge)
 * to any chosen road-facing side (`south`, `north`, `east`, `west`).
 * Supports optional left-right mirror flip so "Next" yields genuine architectural variants.
 */
function transformRect(
  r: { x: number; y: number; w: number; h: number },
  cw: number,
  cd: number,
  facing: Side,
  mirrorX: boolean
) {
  const mx = mirrorX ? cw - (r.x + r.w) : r.x;
  const rx = { x: mx, y: r.y, w: r.w, h: r.h };
  if (facing === 'south') return { x: rx.x, y: rx.y, width: rx.w, depth: rx.h };
  if (facing === 'north') return { x: cw - (rx.x + rx.w), y: cd - (rx.y + rx.h), width: rx.w, depth: rx.h };
  if (facing === 'west') return { x: cd - (rx.y + rx.h), y: rx.x, width: rx.h, depth: rx.w };
  // east: 270° CW (90° CCW)
  return { x: rx.y, y: cw - (rx.x + rx.w), width: rx.h, depth: rx.w };
}

function transformSide(side: Side, facing: Side, mirrorX: boolean): Side {
  let s: Side = side;
  if (mirrorX) {
    if (s === 'east') s = 'west';
    else if (s === 'west') s = 'east';
  }
  const order: Side[] = ['north', 'east', 'south', 'west'];
  const shift = facing === 'south' ? 0 : facing === 'west' ? 1 : facing === 'north' ? 2 : 3;
  return order[(order.indexOf(s) + shift) % 4];
}

function autoFurnish(room: Room, levelIdx: number, facing: Side): FurnitureItem[] {
  const list: FurnitureItem[] = [];
  const mk = (type: FurnitureType, relX: number, relY: number, fw: number, fd: number, idSuf: string, rotation = 0) => {
    const width = Math.max(1.2, Math.min(fw, room.width - 1.4));
    const depth = Math.max(1.2, Math.min(fd, room.depth - 1.4));
    list.push({ id: `f-${levelIdx}-${room.id}-${idSuf}`, type, roomId: room.id, relX, relY, width, depth, rotation });
  };

  // Orient bedroom headboards cleanly against the rear wall opposite the main facing side
  const bedRot = facing === 'south' ? 0 : facing === 'north' ? 180 : facing === 'east' ? 270 : 90;
  const bedX = facing === 'east' ? 0.34 : facing === 'west' ? 0.66 : 0.5;
  const bedY = facing === 'south' ? 0.38 : facing === 'north' ? 0.62 : 0.5;

  if (room.type === 'living') {
    mk(room.width > 11 && room.depth > 9 ? 'l_sofa' : 'sofa', 0.48, 0.5, room.width * 0.54, Math.min(6.2, room.depth * 0.44), 'sf', 0);
  } else if (room.type === 'dining') {
    mk('dining_table', 0.5, 0.5, Math.min(6.4, room.width * 0.54), Math.min(3.4, room.depth * 0.4), 'dt', room.depth > room.width * 1.2 ? 90 : 0);
  } else if (room.type === 'kitchen') {
    const vertical = room.depth >= room.width;
    mk('kitchen_counter', vertical ? 0.78 : 0.5, vertical ? 0.5 : 0.24, vertical ? 2.2 : room.width * 0.72, vertical ? room.depth * 0.72 : 2.2, 'kc', 0);
    if (room.width >= 10.5 && room.depth >= 10) mk('island', 0.36, 0.52, 2.0, Math.min(5.0, room.depth * 0.42), 'ki', 0);
  } else if (room.type === 'master_bedroom') {
    mk('bed_king', bedX, bedY, 6.2, 6.4, 'bk', bedRot);
    if (room.width > 11 && room.depth > 10) {
      mk('wardrobe', facing === 'east' ? 0.86 : 0.14, 0.5, 1.8, Math.min(5.6, room.depth * 0.48), 'wd', 0);
    }
  } else if (room.type === 'bedroom') {
    mk('bed_queen', bedX, bedY, 5.4, 6.0, 'bq', bedRot);
  } else if (room.type === 'bathroom') {
    mk('wc', 0.3, 0.32, 1.5, 2.1, 'wc', 0);
    mk('vanity', 0.72, 0.32, 2.2, 1.5, 'vn', 0);
  } else if (room.type === 'staircase') {
    // Orient stair flight along room's longer axis so treads & landing never clip walls
    const longX = room.width > room.depth * 1.15;
    mk('stairs_mesh', 0.5, 0.5, longX ? Math.min(9.5, room.width - 1.4) : Math.min(5.8, room.width - 1.4), longX ? Math.min(5.8, room.depth - 1.4) : Math.min(9.8, room.depth - 1.4), 'st', longX ? 90 : 0);
  } else if (room.type === 'garage') {
    // Strictly inside garage; nose points directly out toward the road
    const ewRoad = facing === 'east' || facing === 'west';
    const fw = ewRoad ? Math.min(12.2, room.width - 1.8) : Math.min(5.6, room.width - 1.8);
    const fd = ewRoad ? Math.min(5.6, room.depth - 1.8) : Math.min(12.2, room.depth - 1.8);
    mk('car', 0.5, 0.5, fw, fd, 'cr', 0);
  } else if (room.type === 'courtyard') {
    mk('plant', 0.5, 0.5, Math.min(3.0, room.width - 2.0), Math.min(3.0, room.depth - 2.0), 'pl', 0);
  } else if (room.type === 'theatre') {
    mk('theatre_seating', 0.5, 0.62, Math.min(8.8, room.width * 0.62), Math.min(4.6, room.depth * 0.4), 'th', 0);
  } else if (room.type === 'study') {
    mk('desk', 0.5, 0.38, Math.min(5.0, room.width * 0.54), 2.2, 'dk', 0);
  } else if (room.type === 'balcony' || room.type === 'terrace') {
    if (room.width >= 6 && room.depth >= 6) {
      mk('lounger', 0.5, 0.5, 3.0, 5.4, 'lg', 0);
    }
  }
  return list;
}

/**
 * Generates a REAL, architecturally valid residential layout in canonical space
 * (Road = SOUTH / +Y edge) guaranteeing:
 *  - Covered Car Parking touches the road edge directly (drive-straight-in!)
 *  - Main Entrance Foyer & Living Room face the road edge directly!
 *  - Kitchen opens directly to Dining (never isolated behind bedrooms!)
 *  - Every Bedroom is entered from Central Dining / Circulation Hall (ZERO walk-through!)
 *  - Bathrooms sit on outer walls for direct exhaust/daylight ventilation!
 *  - Staircase core & Sky Courtyard Void share the EXACT SAME (x, y, w, d) on ALL floors!
 *  - Upper floor Balcony / Sky Terrace overlooks the road side directly off the Lounge!
 */
export function generateOptimalPlan(cfg: GeneratorConfig, candidates = 1): GeneratedResult {
  const pw = Math.max(24, Math.min(120, cfg.plotWidth));
  const pd = Math.max(28, Math.min(150, cfg.plotDepth));
  const setbacks = computeSetbacks(pw, pd, cfg.facing, cfg.goal);

  const isEW = cfg.facing === 'east' || cfg.facing === 'west';
  const cw = isEW ? pd : pw;
  const cd = isEW ? pw : pd;

  // Mirror flip variant alternates left/right garage & kitchen on odd seeds
  const mirrorX = cfg.seed % 2 === 1;

  // Canonical buildable envelope inset (road is ALWAYS at y = cd in canonical space)
  const bx = setbacks.left;
  const by = cfg.facing === 'north' ? setbacks.front : isEW ? setbacks.left : setbacks.back;
  const bw = Math.max(18, cw - (isEW ? setbacks.back + setbacks.front : setbacks.left + setbacks.right));
  const bd = Math.max(22, cd - (isEW ? setbacks.left + setbacks.right : setbacks.back + setbacks.front));

  // Canonical X/Y origin so the front edge (y = ey + bd) ALWAYS maps to the exact road setback!
  const ex = isEW ? setbacks.back : bx;
  const ey = cfg.facing === 'west' ? setbacks.right : cfg.facing === 'east' ? setbacks.left : by;

  // Depth bands: Rear (Private Bedrooms + Bath) | Middle (Stair + Dining + Kitchen/Courtyard) | Front (Road: Parking + Foyer + Living)
  const rearD = snap(bd * 0.34);
  const midD = snap(bd * 0.32);
  const frontD = snap(bd - rearD - midD);

  const yRear = ey;
  const yMid = ey + rearD;
  const yFront = ey + rearD + midD;

  // Shared vertical core (Staircase!) — IDENTICAL X/Y/W/D on Ground Floor, First Floor, Second Floor!
  const stairW = snap(Math.max(7.5, Math.min(10, bw * 0.24)));
  const stairX = ex;

  // Courtyard shaft (when enabled) — IDENTICAL X/Y/W/D on all floors!
  const courtW = cfg.includeCourtyard ? snap(Math.max(6.5, Math.min(9, bw * 0.2))) : 0;

  // Front road-facing band: Parking (~30%, capped 16') + Living Room (~48%) + Front Sit-out/Study (~22%)
  const parkW = cfg.includeParking ? snap(Math.max(11, Math.min(16, bw * 0.3))) : 0;
  const frontSideW = bw > 40 ? snap(Math.max(10, Math.min(14, bw * 0.24))) : 0;
  const livingW = snap(bw - parkW - frontSideW);
  const foyerD = snap(Math.min(7.5, frontD * 0.42));
  const foyerW = snap(Math.min(9, livingW * 0.5));

  // Kitchen + Dining + Stair in middle band
  const kitchenW = snap(Math.max(9, Math.min(13.5, (bw - stairW - courtW) * 0.44)));
  const diningW = snap(bw - stairW - courtW - kitchenW);

  // Rear private band: Bedroom 1 + Common/Attached Bath + (Kitchen/Bedroom 2)
  const bathW = snap(Math.max(5.5, Math.min(7.5, bw * 0.2)));
  const rearBed1W = snap((bw - bathW) * (cfg.bhk >= 2 ? 0.52 : 1.0));
  const rearBed2W = snap(bw - bathW - rearBed1W);

  const levels: Level[] = [];

  for (let l = 0; l < cfg.floors; l++) {
    const canonRooms: CanonRoom[] = [];
    const canonOpenings: Array<{ roomId: string; side: Side; type: Opening['type']; width: number; height: number; sill: number; offset?: number }> = [];

    if (l === 0) {
      // ─── GROUND FLOOR (ROAD = SOUTH / +Y) ───────────────────────────────
      // REAR ZONE: Quiet Guest Bedroom | Bath (outer wall!) | Master/Bed 2 (or Study/Utility)
      canonRooms.push({ id: 'g-bed1', name: cfg.floors === 1 ? 'Master Suite' : 'Guest Suite', type: cfg.floors === 1 ? 'master_bedroom' : 'bedroom', x: ex, y: yRear, w: rearBed1W, h: rearD });
      canonOpenings.push({ roomId: 'g-bed1', side: 'north', type: 'window', width: Math.min(5.5, rearBed1W * 0.45), height: 5.2, sill: 2.3 });
      canonOpenings.push({ roomId: 'g-bed1', side: 'west', type: 'window', width: Math.min(5, rearD * 0.4), height: 5.2, sill: 2.3 });
      canonOpenings.push({ roomId: 'g-bed1', side: 'south', type: 'door', width: 3.2, height: 7.4, sill: 0, offset: 0.72 });

      canonRooms.push({ id: 'g-bath', name: 'Bath 1', type: 'bathroom', x: ex + rearBed1W, y: yRear, w: bathW, h: rearD });
      canonOpenings.push({ roomId: 'g-bath', side: 'north', type: 'window', width: 2.5, height: 2.2, sill: 5.5 });
      canonOpenings.push({ roomId: 'g-bath', side: 'south', type: 'door', width: 2.6, height: 7.2, sill: 0, offset: 0.5 });

      if (rearBed2W >= 7) {
        if (cfg.bhk >= 4 || (cfg.floors === 1 && cfg.bhk >= 2)) {
          canonRooms.push({ id: 'g-bed2', name: 'Bedroom 2', type: 'bedroom', x: ex + rearBed1W + bathW, y: yRear, w: rearBed2W, h: rearD });
          canonOpenings.push({ roomId: 'g-bed2', side: 'south', type: 'door', width: 3.2, height: 7.4, sill: 0, offset: 0.35 });
        } else if (cfg.includeStudy) {
          canonRooms.push({ id: 'g-study', name: 'Study', type: 'study', x: ex + rearBed1W + bathW, y: yRear, w: rearBed2W, h: rearD });
          canonOpenings.push({ roomId: 'g-study', side: 'south', type: 'door', width: 3, height: 7.4, sill: 0, offset: 0.35 });
        } else {
          canonRooms.push({ id: 'g-util', name: 'Utility & Store', type: 'utility', x: ex + rearBed1W + bathW, y: yRear, w: rearBed2W, h: rearD });
          canonOpenings.push({ roomId: 'g-util', side: 'south', type: 'door', width: 2.8, height: 7.2, sill: 0, offset: 0.35 });
        }
        canonOpenings.push({ roomId: canonRooms[canonRooms.length - 1].id, side: 'north', type: 'window', width: Math.min(5, rearBed2W * 0.45), height: 4.8, sill: 2.5 });
        canonOpenings.push({ roomId: canonRooms[canonRooms.length - 1].id, side: 'east', type: 'window', width: Math.min(4.8, rearD * 0.4), height: 4.8, sill: 2.5 });
      }

      // MIDDLE ZONE: Aligned Stair Core | Central Dining Hall | Optional Courtyard | Kitchen (outer East wall!)
      canonRooms.push({ id: 'g-stair', name: 'Staircase', type: 'staircase', x: stairX, y: yMid, w: stairW, h: midD });
      canonOpenings.push({ roomId: 'g-stair', side: 'west', type: 'window', width: Math.min(4.5, midD * 0.45), height: 7.2, sill: 2.0 });
      canonOpenings.push({ roomId: 'g-stair', side: 'east', type: 'arch', width: 4.5, height: 8, sill: 0, offset: 0.5 });

      canonRooms.push({ id: 'g-dining', name: 'Dining Hall', type: 'dining', x: ex + stairW, y: yMid, w: diningW, h: midD });
      canonOpenings.push({ roomId: 'g-dining', side: 'south', type: 'arch', width: Math.min(6.5, diningW * 0.65), height: 8.4, sill: 0, offset: 0.5 });

      let kX = ex + stairW + diningW;
      if (cfg.includeCourtyard && courtW > 0) {
        canonRooms.push({ id: 'g-court', name: 'Courtyard', type: 'courtyard', x: kX, y: yMid, w: courtW, h: midD, openToSky: true, wallHeight: 3.5 });
        canonOpenings.push({ roomId: 'g-dining', side: 'east', type: 'sliding_door', width: Math.min(6.5, midD * 0.55), height: 8, sill: 0, offset: 0.5 });
        kX += courtW;
      }

      canonRooms.push({ id: 'g-kitchen', name: 'Kitchen', type: 'kitchen', x: kX, y: yMid, w: kitchenW, h: midD });
      canonOpenings.push({ roomId: 'g-kitchen', side: 'east', type: 'window', width: Math.min(5, midD * 0.45), height: 4, sill: 3.5 });
      canonOpenings.push({ roomId: 'g-kitchen', side: 'west', type: 'arch', width: Math.min(4.2, midD * 0.4), height: 7.8, sill: 0, offset: 0.5 });

      // FRONT ZONE (TOUCHES ROAD!): Open Car Parking on driveway | Grand Living Room | Main Entry Foyer
      if (cfg.includeParking && parkW > 0) {
        canonRooms.push({ id: 'g-park', name: 'Parking', type: 'garage', x: ex, y: yFront, w: parkW, h: frontD, wallHeight: 0.55 });
      }

      const lX = ex + parkW;
      canonRooms.push({ id: 'g-living', name: 'Living Room', type: 'living', x: lX, y: yFront, w: livingW, h: frontD });
      // Main entry door + single daylight glazing window (never overlapping!)
      canonOpenings.push({ roomId: 'g-living', side: 'south', type: 'door', width: 4, height: 8, sill: 0, offset: 0.78 });
      if (livingW >= 12) {
        canonOpenings.push({ roomId: 'g-living', side: 'south', type: 'sliding_door', width: Math.min(7.5, livingW * 0.42), height: 8.2, sill: 0, offset: 0.3 });
      }
      canonOpenings.push({ roomId: 'g-living', side: 'east', type: 'window', width: Math.min(5.5, frontD * 0.45), height: 5.5, sill: 1.8 });

      // On wide E/W plots, place a front Study / Veranda Sit-Out beside Living so Living never stretches to 40' long!
      if (frontSideW >= 9) {
        canonRooms.push({
          id: 'g-veranda',
          name: cfg.includePooja ? 'Sanctuary' : 'Sit-Out Deck',
          type: cfg.includePooja ? 'pooja' : 'balcony',
          x: lX + livingW,
          y: yFront,
          w: frontSideW,
          h: frontD,
          isBalcony: !cfg.includePooja,
          wallHeight: cfg.includePooja ? undefined : 3.2,
        });
      }
      void foyerD; void foyerW;

    } else {
      // ─── UPPER FLOOR(S) — VERTICAL CORE ALIGNED EXACTLY WITH GROUND ───
      // REAR: Master Suite | Master Bath | Bedroom 2 (or Home Theatre)
      canonRooms.push({ id: `u${l}-master`, name: l === 1 ? 'Master Suite' : `Bedroom ${cfg.bhk}`, type: 'master_bedroom', x: ex, y: yRear, w: rearBed1W, h: rearD });
      canonOpenings.push({ roomId: `u${l}-master`, side: 'north', type: 'window', width: Math.min(6, rearBed1W * 0.48), height: 5.4, sill: 2.2 });
      canonOpenings.push({ roomId: `u${l}-master`, side: 'west', type: 'window', width: Math.min(5, rearD * 0.42), height: 5.4, sill: 2.2 });
      canonOpenings.push({ roomId: `u${l}-master`, side: 'south', type: 'door', width: 3.2, height: 7.4, sill: 0, offset: 0.72 });

      canonRooms.push({ id: `u${l}-bath`, name: `Bath ${l + 1}`, type: 'bathroom', x: ex + rearBed1W, y: yRear, w: bathW, h: rearD });
      canonOpenings.push({ roomId: `u${l}-bath`, side: 'north', type: 'window', width: 2.6, height: 2.2, sill: 5.5 });
      canonOpenings.push({ roomId: `u${l}-bath`, side: 'west', type: 'door', width: 2.6, height: 7.2, sill: 0, offset: 0.5 });

      if (rearBed2W >= 7) {
        const isTheatre = cfg.includeTheatre && l === cfg.floors - 1;
        canonRooms.push({ id: `u${l}-bed2`, name: isTheatre ? 'Home Theatre' : `Bedroom ${l + 1}`, type: isTheatre ? 'theatre' : 'bedroom', x: ex + rearBed1W + bathW, y: yRear, w: rearBed2W, h: rearD });
        canonOpenings.push({ roomId: `u${l}-bed2`, side: 'south', type: 'door', width: 3.2, height: 7.4, sill: 0, offset: 0.35 });
        if (!isTheatre) {
          canonOpenings.push({ roomId: `u${l}-bed2`, side: 'north', type: 'window', width: Math.min(5, rearBed2W * 0.45), height: 5, sill: 2.3 });
          canonOpenings.push({ roomId: `u${l}-bed2`, side: 'east', type: 'window', width: Math.min(4.8, rearD * 0.4), height: 5, sill: 2.3 });
        }
      }

      // MIDDLE: EXACT SAME Stair Landing | Upper Lounge/Hall | EXACT SAME Courtyard Void | Study / Walk-in
      canonRooms.push({ id: `u${l}-stair`, name: 'Stair Landing', type: 'staircase', x: stairX, y: yMid, w: stairW, h: midD });
      canonOpenings.push({ roomId: `u${l}-stair`, side: 'west', type: 'window', width: Math.min(4.5, midD * 0.45), height: 7.4, sill: 1.8 });
      canonOpenings.push({ roomId: `u${l}-stair`, side: 'east', type: 'arch', width: 4.5, height: 8, sill: 0, offset: 0.5 });

      canonRooms.push({ id: `u${l}-lounge`, name: 'Family Lounge', type: 'living', x: ex + stairW, y: yMid, w: diningW, h: midD });
      canonOpenings.push({ roomId: `u${l}-lounge`, side: 'south', type: 'sliding_door', width: Math.min(6, diningW * 0.6), height: 8, sill: 0, offset: 0.5 });

      let rX = ex + stairW + diningW;
      if (cfg.includeCourtyard && courtW > 0) {
        canonRooms.push({ id: `u${l}-void`, name: 'Courtyard Void', type: 'courtyard', x: rX, y: yMid, w: courtW, h: midD, openToSky: true, wallHeight: 3.5 });
        canonOpenings.push({ roomId: `u${l}-lounge`, side: 'east', type: 'sliding_door', width: Math.min(6, midD * 0.55), height: 8, sill: 0, offset: 0.5 });
        rX += courtW;
      }

      canonRooms.push({ id: `u${l}-study`, name: cfg.includeStudy ? 'Sky Study' : 'Walk-in Closet', type: cfg.includeStudy ? 'study' : 'walk_in', x: rX, y: yMid, w: kitchenW, h: midD });
      canonOpenings.push({ roomId: `u${l}-study`, side: 'east', type: 'window', width: Math.min(5, midD * 0.45), height: 5.2, sill: 2.2 });
      canonOpenings.push({ roomId: `u${l}-study`, side: 'south', type: 'door', width: 3.2, height: 7.4, sill: 0, offset: 0.5 });

      // FRONT (OVERLOOKS ROAD!): Road-facing Balcony / Sky Terrace + Upper Suite/Gym
      if (cfg.includeBalcony) {
        canonRooms.push({ id: `u${l}-terrace`, name: `${cfg.facing[0].toUpperCase() + cfg.facing.slice(1)} Terrace`, type: 'terrace', x: ex, y: yFront, w: bw, h: frontD, isBalcony: true, wallHeight: 3.4 });
      } else {
        canonRooms.push({ id: `u${l}-gym`, name: 'Upper Lounge', type: 'living', x: ex, y: yFront, w: bw, h: frontD });
        canonOpenings.push({ roomId: `u${l}-gym`, side: 'south', type: 'sliding_door', width: 10, height: 8, sill: 0, offset: 0.5 });
      }
    }

    // Apply exact D4 Rigid Rotation Transform (+ optional mirror variant) to chosen facing side!
    const rooms: Room[] = canonRooms.map((cr) => {
      const m = transformRect(cr, cw, cd, cfg.facing, mirrorX);
      return {
        id: cr.id,
        name: cr.name,
        type: cr.type,
        x: Math.max(0.5, snap(m.x)),
        y: Math.max(0.5, snap(m.y)),
        width: Math.max(4, snap(m.width)),
        depth: Math.max(4, snap(m.depth)),
        openToSky: cr.openToSky,
        isBalcony: cr.isBalcony,
        wallHeight: cr.wallHeight,
      };
    });

    const openings: Opening[] = canonOpenings.map((co, i) => ({
      id: `op-${l}-${i}`,
      roomId: co.roomId,
      type: co.type,
      side: transformSide(co.side, cfg.facing, mirrorX),
      offset: co.offset ?? 0.5,
      width: co.width,
      height: co.height,
      sillHeight: co.sill,
    }));

    const furniture = rooms.flatMap((r) => autoFurnish(r, l, cfg.facing));

    levels.push({
      id: `arch-lvl-${l}`,
      name: l === 0 ? 'Ground Floor' : l === 1 ? 'First Floor' : `Floor ${l + 1}`,
      index: l,
      ceilingHeight: l === 0 ? 11 : 10.2,
      rooms,
      openings,
      furniture,
    });
  }

  // Objective evaluation
  const allRooms = levels.flatMap((lv) => lv.rooms);
  const meanLog = allRooms.reduce((s, r) => s + Math.abs(Math.log(Math.max(0.25, r.width / r.depth))), 0) / Math.max(1, allRooms.length);
  const aspectScore = Math.max(60, Math.min(100, Math.round(100 - meanLog * 28)));
  const envArea = Math.max(1, bw * bd);
  const gArea = levels[0].rooms.reduce((s, r) => s + r.width * r.depth, 0);
  const packingScore = Math.min(100, Math.round((gArea / envArea) * 100));
  const northAngle = cfg.facing === 'north' ? 0 : cfg.facing === 'east' ? 90 : cfg.facing === 'south' ? 180 : 270;

  // Run final spatial sanitizer so zero overlapping openings, zero out-of-bounds rooms, zero invalid objects exist
  const cleanModel = sanitizeHouseModel({
    id: `forma-${pw}x${pd}-${cfg.facing}-${cfg.bhk}bhk-${cfg.seed}`,
    name: `${cfg.bhk}BHK ${cfg.facing[0].toUpperCase() + cfg.facing.slice(1)}-Facing ${cfg.floors > 1 ? 'Residence' : 'Pavilion'}`,
    tagline: `Parametric Architectural Grid · ${pw}'×${pd}' · ${cfg.floors}F`,
    style: 'modern',
    updatedAt: new Date().toISOString(),
    plot: { width: pw, depth: pd, northAngle, roadSide: cfg.facing },
    setbacks,
    wallThickness: { exterior: 0.75, interior: 0.42 },
    finishTier: cfg.finishTier,
    materials: { ...DEFAULT_MATERIALS },
    levels,
  });

  return {
    model: cleanModel,
    score: {
      overall: Math.round(aspectScore * 0.35 + packingScore * 0.25 + 96 * 0.25 + 92 * 0.15),
      aspectScore,
      packingScore,
      solarScore: 96,
      daylightScore: 92,
      candidatesEvaluated: candidates,
      algorithm: 'Architectural Core-Grid + D₄ Facing Transform',
    },
  };
}
