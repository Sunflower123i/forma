import { DEFAULT_MATERIALS } from './materials';
import type { HouseModel, HouseVariant } from '../types/house';

export const COURTYARD_VILLA: HouseModel = {
  id: 'aurum-villa-40x60',
  name: 'Aurum Courtyard Villa',
  tagline: '4BHK Modern Cantilever Villa · East-Facing · Double Height Living',
  style: 'villa',
  updatedAt: new Date().toISOString(),
  plot: {
    width: 40,
    depth: 60,
    northAngle: 0,
    roadSide: 'east',
  },
  setbacks: {
    front: 6,
    back: 5,
    left: 4,
    right: 6,
  },
  wallThickness: {
    exterior: 0.75,
    interior: 0.42,
  },
  finishTier: 'premium',
  materials: { ...DEFAULT_MATERIALS },
  levels: [
    {
      id: 'lvl-0',
      name: 'Ground Floor',
      index: 0,
      ceilingHeight: 11,
      rooms: [
        // Row 1: North / Rear zone (y=6..20)
        { id: 'r-master-g', name: 'Guest Suite', type: 'bedroom', x: 5, y: 6, width: 15, depth: 14 },
        { id: 'r-bath-g1', name: 'Guest Bath', type: 'bathroom', x: 20, y: 6, width: 6, depth: 8 },
        { id: 'r-utility', name: 'Utility', type: 'utility', x: 20, y: 14, width: 6, depth: 6 },
        { id: 'r-kitchen', name: 'Kitchen', type: 'kitchen', x: 26, y: 6, width: 8, depth: 14 },

        // Row 2: Central Living / Courtyard zone (y=20..36)
        { id: 'r-stair', name: 'Stair Atrium', type: 'staircase', x: 5, y: 20, width: 8, depth: 14 },
        { id: 'r-courtyard', name: 'Sky Courtyard', type: 'courtyard', x: 13, y: 20, width: 8, depth: 10, openToSky: true, wallHeight: 3.5 },
        { id: 'r-dining', name: 'Dining', type: 'dining', x: 21, y: 20, width: 13, depth: 12 },
        { id: 'r-pooja', name: 'Sanctuary', type: 'pooja', x: 13, y: 30, width: 8, depth: 4 },

        // Row 3: Living & Foyer (y=32..46)
        { id: 'r-living', name: 'Grand Living', type: 'living', x: 5, y: 34, width: 20, depth: 14 },
        { id: 'r-foyer', name: 'Foyer', type: 'foyer', x: 25, y: 32, width: 9, depth: 10 },
        { id: 'r-powder', name: 'Powder', type: 'bathroom', x: 25, y: 42, width: 9, depth: 6 },

        // Front zone: Parking & Deck (y=48..54)
        { id: 'r-garage', name: 'Car Porch', type: 'garage', x: 5, y: 48, width: 17, depth: 6, openToSky: false, wallHeight: 0.5 },
        { id: 'r-deck', name: 'Entry Deck', type: 'balcony', x: 22, y: 48, width: 12, depth: 6, isBalcony: true, wallHeight: 1.0 },
      ],
      openings: [
        { id: 'o-1', type: 'sliding_door', roomId: 'r-foyer', side: 'east', offset: 0.5, width: 6, height: 8.5, sillHeight: 0 },
        { id: 'o-2', type: 'door', roomId: 'r-foyer', side: 'south', offset: 0.5, width: 4, height: 8, sillHeight: 0 },
        { id: 'o-3', type: 'sliding_door', roomId: 'r-living', side: 'south', offset: 0.5, width: 10, height: 8.5, sillHeight: 0 },
        { id: 'o-4', type: 'window', roomId: 'r-living', side: 'west', offset: 0.5, width: 7, height: 5.5, sillHeight: 2.5 },
        { id: 'o-5', type: 'sliding_door', roomId: 'r-dining', side: 'east', offset: 0.5, width: 8, height: 8, sillHeight: 0 },
        { id: 'o-6', type: 'window', roomId: 'r-kitchen', side: 'east', offset: 0.5, width: 5.5, height: 4, sillHeight: 3.5 },
        { id: 'o-7', type: 'window', roomId: 'r-kitchen', side: 'north', offset: 0.5, width: 4, height: 4, sillHeight: 3.5 },
        { id: 'o-8', type: 'window', roomId: 'r-master-g', side: 'west', offset: 0.5, width: 6, height: 5, sillHeight: 2.5 },
        { id: 'o-9', type: 'window', roomId: 'r-master-g', side: 'north', offset: 0.5, width: 5, height: 5, sillHeight: 2.5 },
        { id: 'o-10', type: 'door', roomId: 'r-master-g', side: 'east', offset: 0.3, width: 3.2, height: 7.5, sillHeight: 0 },
        { id: 'o-11', type: 'arch', roomId: 'r-dining', side: 'west', offset: 0.5, width: 6, height: 8.5, sillHeight: 0 },
        { id: 'o-12', type: 'door', roomId: 'r-bath-g1', side: 'west', offset: 0.5, width: 2.8, height: 7.2, sillHeight: 0 },
        { id: 'o-13', type: 'window', roomId: 'r-bath-g1', side: 'north', offset: 0.5, width: 2.5, height: 2.2, sillHeight: 5.5 },
        { id: 'o-14', type: 'door', roomId: 'r-powder', side: 'west', offset: 0.5, width: 2.8, height: 7.2, sillHeight: 0 },
        { id: 'o-15', type: 'sliding_door', roomId: 'r-dining', side: 'north', offset: 0.5, width: 5.5, height: 8, sillHeight: 0 },
        { id: 'o-16', type: 'window', roomId: 'r-stair', side: 'west', offset: 0.5, width: 4.5, height: 7.5, sillHeight: 2 },
      ],
      furniture: [
        { id: 'f-1', type: 'l_sofa', roomId: 'r-living', relX: 0.4, relY: 0.5, width: 10, depth: 7, rotation: 0 },
        { id: 'f-2', type: 'coffee_table', roomId: 'r-living', relX: 0.46, relY: 0.56, width: 4.2, depth: 2.4, rotation: 0 },
        { id: 'f-3', type: 'tv_unit', roomId: 'r-living', relX: 0.88, relY: 0.5, width: 1.5, depth: 7.5, rotation: 0 },
        { id: 'f-4', type: 'dining_table', roomId: 'r-dining', relX: 0.52, relY: 0.5, width: 7, depth: 3.6, rotation: 0 },
        { id: 'f-5', type: 'kitchen_counter', roomId: 'r-kitchen', relX: 0.78, relY: 0.5, width: 2.4, depth: 11, rotation: 0 },
        { id: 'f-6', type: 'island', roomId: 'r-kitchen', relX: 0.34, relY: 0.52, width: 2.4, depth: 6.5, rotation: 0 },
        { id: 'f-7', type: 'bed_queen', roomId: 'r-master-g', relX: 0.46, relY: 0.48, width: 5.5, depth: 6.6, rotation: 0 },
        { id: 'f-8', type: 'wardrobe', roomId: 'r-master-g', relX: 0.88, relY: 0.5, width: 2, depth: 7, rotation: 0 },
        { id: 'f-9', type: 'car', roomId: 'r-garage', relX: 0.5, relY: 0.5, width: 13.5, depth: 5.2, rotation: 0 },
        { id: 'f-10', type: 'plant', roomId: 'r-courtyard', relX: 0.5, relY: 0.5, width: 3.2, depth: 3.2, rotation: 0 },
        { id: 'f-11', type: 'stairs_mesh', roomId: 'r-stair', relX: 0.5, relY: 0.5, width: 6.5, depth: 12, rotation: 0 },
        { id: 'f-12', type: 'wc', roomId: 'r-bath-g1', relX: 0.35, relY: 0.3, width: 1.6, depth: 2.2, rotation: 0 },
        { id: 'f-13', type: 'vanity', roomId: 'r-bath-g1', relX: 0.72, relY: 0.25, width: 2.6, depth: 1.8, rotation: 0 },
      ],
    },
    {
      id: 'lvl-1',
      name: 'First Floor',
      index: 1,
      ceilingHeight: 10.5,
      rooms: [
        { id: 'r-master-u', name: 'Master Suite', type: 'master_bedroom', x: 5, y: 6, width: 16, depth: 14 },
        { id: 'r-walkin', name: 'Walk-in Closet', type: 'walk_in', x: 21, y: 6, width: 6, depth: 8 },
        { id: 'r-master-bath', name: 'Master Bath', type: 'bathroom', x: 21, y: 14, width: 13, depth: 6 },
        { id: 'r-balc-n', name: 'East Balcony', type: 'balcony', x: 27, y: 6, width: 7, depth: 8, isBalcony: true, wallHeight: 3.5 },

        { id: 'r-stair-u', name: 'Stair Landing', type: 'staircase', x: 5, y: 20, width: 8, depth: 14 },
        { id: 'r-void', name: 'Courtyard Void', type: 'courtyard', x: 13, y: 20, width: 8, depth: 10, openToSky: true, wallHeight: 3.5 },
        { id: 'r-study', name: 'Sky Study', type: 'study', x: 21, y: 20, width: 13, depth: 10 },

        { id: 'r-bed-2', name: 'Bedroom 2', type: 'bedroom', x: 5, y: 34, width: 14, depth: 14 },
        { id: 'r-bath-2', name: 'Bath 2', type: 'bathroom', x: 19, y: 34, width: 6, depth: 8 },
        { id: 'r-lounge-u', name: 'Family Lounge', type: 'living', x: 19, y: 42, width: 15, depth: 6 },
        { id: 'r-balc-s', name: 'Sunset Terrace', type: 'terrace', x: 25, y: 30, width: 9, depth: 12, isBalcony: true, wallHeight: 3.5 },
      ],
      openings: [
        { id: 'ou-1', type: 'window', roomId: 'r-master-u', side: 'west', offset: 0.5, width: 7, height: 5.5, sillHeight: 2.2 },
        { id: 'ou-2', type: 'window', roomId: 'r-master-u', side: 'north', offset: 0.5, width: 6, height: 5.5, sillHeight: 2.2 },
        { id: 'ou-3', type: 'sliding_door', roomId: 'r-study', side: 'east', offset: 0.5, width: 7, height: 8, sillHeight: 0 },
        { id: 'ou-4', type: 'window', roomId: 'r-bed-2', side: 'south', offset: 0.5, width: 6, height: 5.5, sillHeight: 2.2 },
        { id: 'ou-5', type: 'window', roomId: 'r-bed-2', side: 'west', offset: 0.5, width: 5.5, height: 5.5, sillHeight: 2.2 },
        { id: 'ou-6', type: 'sliding_door', roomId: 'r-lounge-u', side: 'east', offset: 0.5, width: 6, height: 8, sillHeight: 0 },
        { id: 'ou-7', type: 'door', roomId: 'r-master-u', side: 'east', offset: 0.4, width: 3.5, height: 7.5, sillHeight: 0 },
        { id: 'ou-8', type: 'sliding_door', roomId: 'r-master-bath', side: 'east', offset: 0.5, width: 3.5, height: 4, sillHeight: 4 },
        { id: 'ou-9', type: 'window', roomId: 'r-stair-u', side: 'west', offset: 0.5, width: 4.5, height: 7.5, sillHeight: 1.5 },
        { id: 'ou-10', type: 'door', roomId: 'r-study', side: 'south', offset: 0.5, width: 3.5, height: 7.5, sillHeight: 0 },
      ],
      furniture: [
        { id: 'fu-1', type: 'bed_king', roomId: 'r-master-u', relX: 0.45, relY: 0.48, width: 6.5, depth: 7, rotation: 0 },
        { id: 'fu-2', type: 'wardrobe', roomId: 'r-walkin', relX: 0.5, relY: 0.18, width: 5, depth: 2, rotation: 0 },
        { id: 'fu-3', type: 'bed_queen', roomId: 'r-bed-2', relX: 0.48, relY: 0.5, width: 5.5, depth: 6.5, rotation: 0 },
        { id: 'fu-4', type: 'desk', roomId: 'r-study', relX: 0.55, relY: 0.48, width: 5.5, depth: 2.5, rotation: 0 },
        { id: 'fu-5', type: 'sofa', roomId: 'r-lounge-u', relX: 0.45, relY: 0.5, width: 7.5, depth: 3.2, rotation: 0 },
        { id: 'fu-6', type: 'lounger', roomId: 'r-balc-s', relX: 0.55, relY: 0.45, width: 3.2, depth: 6, rotation: 0 },
        { id: 'fu-7', type: 'stairs_mesh', roomId: 'r-stair-u', relX: 0.5, relY: 0.5, width: 6.5, depth: 12, rotation: 0 },
        { id: 'fu-8', type: 'vanity', roomId: 'r-master-bath', relX: 0.3, relY: 0.5, width: 4, depth: 2, rotation: 0 },
        { id: 'fu-9', type: 'wc', roomId: 'r-master-bath', relX: 0.78, relY: 0.5, width: 1.8, depth: 2.2, rotation: 0 },
      ],
    },
  ],
};

export const URBAN_DUPLEX: HouseModel = {
  id: 'horizon-duplex-30x50',
  name: 'Horizon Urban Duplex',
  tagline: '3BHK Minimal Concrete Residence · Rooftop Home Theatre',
  style: 'modern',
  updatedAt: new Date().toISOString(),
  plot: {
    width: 30,
    depth: 50,
    northAngle: 90,
    roadSide: 'south',
  },
  setbacks: { front: 5, back: 4, left: 3, right: 3 },
  wallThickness: { exterior: 0.75, interior: 0.42 },
  finishTier: 'standard',
  materials: {
    ...DEFAULT_MATERIALS,
    exteriorWall: 'ext-concrete',
    woodAccent: 'wood-teak',
    roof: 'roof-obsidian',
    flooring: 'flr-terrazzo',
  },
  levels: [
    {
      id: 'hd-0',
      name: 'Ground Floor',
      index: 0,
      ceilingHeight: 10.5,
      rooms: [
        { id: 'hd-kitchen', name: 'Kitchen', type: 'kitchen', x: 3.5, y: 4.5, width: 11, depth: 12 },
        { id: 'hd-bed1', name: 'Bedroom 1', type: 'bedroom', x: 14.5, y: 4.5, width: 12, depth: 12 },
        { id: 'hd-bath1', name: 'Bath', type: 'bathroom', x: 14.5, y: 16.5, width: 7, depth: 6 },
        { id: 'hd-stair', name: 'Stairs', type: 'staircase', x: 3.5, y: 16.5, width: 7, depth: 12 },
        { id: 'hd-dining', name: 'Dining', type: 'dining', x: 10.5, y: 22.5, width: 16, depth: 8 },
        { id: 'hd-living', name: 'Living', type: 'living', x: 3.5, y: 30.5, width: 16, depth: 13.5 },
        { id: 'hd-foyer', name: 'Entry', type: 'foyer', x: 19.5, y: 30.5, width: 7, depth: 7 },
        { id: 'hd-balc', name: 'Front Porch', type: 'balcony', x: 19.5, y: 37.5, width: 7, depth: 6.5, isBalcony: true, wallHeight: 3 },
      ],
      openings: [
        { id: 'hdo-1', type: 'sliding_door', roomId: 'hd-living', side: 'south', offset: 0.5, width: 9, height: 8, sillHeight: 0 },
        { id: 'hdo-2', type: 'door', roomId: 'hd-foyer', side: 'east', offset: 0.5, width: 3.8, height: 7.5, sillHeight: 0 },
        { id: 'hdo-3', type: 'window', roomId: 'hd-kitchen', side: 'north', offset: 0.5, width: 5, height: 4, sillHeight: 3.5 },
        { id: 'hdo-4', type: 'window', roomId: 'hd-bed1', side: 'east', offset: 0.5, width: 5.5, height: 5, sillHeight: 2.5 },
        { id: 'hdo-5', type: 'window', roomId: 'hd-dining', side: 'east', offset: 0.5, width: 6, height: 5.5, sillHeight: 2.5 },
      ],
      furniture: [
        { id: 'hdf-1', type: 'l_sofa', roomId: 'hd-living', relX: 0.4, relY: 0.5, width: 9, depth: 6.5, rotation: 0 },
        { id: 'hdf-2', type: 'dining_table', roomId: 'hd-dining', relX: 0.5, relY: 0.5, width: 6.5, depth: 3.4, rotation: 0 },
        { id: 'hdf-3', type: 'kitchen_counter', roomId: 'hd-kitchen', relX: 0.25, relY: 0.5, width: 2.2, depth: 9, rotation: 0 },
        { id: 'hdf-4', type: 'bed_queen', roomId: 'hd-bed1', relX: 0.55, relY: 0.45, width: 5.5, depth: 6.5, rotation: 0 },
        { id: 'hdf-5', type: 'stairs_mesh', roomId: 'hd-stair', relX: 0.5, relY: 0.5, width: 6, depth: 10.5, rotation: 0 },
      ],
    },
    {
      id: 'hd-1',
      name: 'First Floor',
      index: 1,
      ceilingHeight: 10,
      rooms: [
        { id: 'hd-theatre', name: 'Home Theatre', type: 'theatre', x: 3.5, y: 4.5, width: 15, depth: 16 },
        { id: 'hd-bath2', name: 'Master Bath', type: 'bathroom', x: 18.5, y: 4.5, width: 8, depth: 8 },
        { id: 'hd-walk', name: 'Closet', type: 'walk_in', x: 18.5, y: 12.5, width: 8, depth: 8 },
        { id: 'hd-stair2', name: 'Stairs', type: 'staircase', x: 3.5, y: 20.5, width: 7, depth: 10 },
        { id: 'hd-master', name: 'Master Suite', type: 'master_bedroom', x: 10.5, y: 20.5, width: 16, depth: 14 },
        { id: 'hd-terrace', name: 'Sky Terrace', type: 'terrace', x: 3.5, y: 34.5, width: 23, depth: 9.5, isBalcony: true, wallHeight: 3.5 },
      ],
      openings: [
        { id: 'hdo-6', type: 'sliding_door', roomId: 'hd-master', side: 'south', offset: 0.5, width: 8, height: 8, sillHeight: 0 },
        { id: 'hdo-7', type: 'window', roomId: 'hd-master', side: 'east', offset: 0.5, width: 6, height: 5.5, sillHeight: 2.2 },
        { id: 'hdo-8', type: 'door', roomId: 'hd-theatre', side: 'south', offset: 0.5, width: 3.5, height: 7.5, sillHeight: 0 },
      ],
      furniture: [
        { id: 'hdf-6', type: 'theatre_seating', roomId: 'hd-theatre', relX: 0.5, relY: 0.65, width: 10, depth: 5.5, rotation: 0 },
        { id: 'hdf-7', type: 'bed_king', roomId: 'hd-master', relX: 0.55, relY: 0.45, width: 6.5, depth: 7, rotation: 0 },
        { id: 'hdf-8', type: 'lounger', roomId: 'hd-terrace', relX: 0.28, relY: 0.5, width: 3.5, depth: 6, rotation: 0 },
        { id: 'hdf-9', type: 'stairs_mesh', roomId: 'hd-stair2', relX: 0.5, relY: 0.5, width: 6, depth: 9, rotation: 0 },
      ],
    },
  ],
};

export const COMPACT_PAVILION: HouseModel = {
  id: 'aero-pavilion-30x40',
  name: 'Aero Compact Pavilion',
  tagline: '2BHK Single-Story Smart Home · High Daylight Efficiency',
  style: 'minimal',
  updatedAt: new Date().toISOString(),
  plot: {
    width: 30,
    depth: 40,
    northAngle: 0,
    roadSide: 'south',
  },
  setbacks: { front: 5, back: 3, left: 3, right: 3 },
  wallThickness: { exterior: 0.75, interior: 0.42 },
  finishTier: 'basic',
  materials: {
    ...DEFAULT_MATERIALS,
    exteriorWall: 'ext-plaster-warm',
    woodAccent: 'wood-ebony',
    roof: 'roof-limestone',
    flooring: 'flr-oak',
    glazing: 'glz-clear',
  },
  levels: [
    {
      id: 'ap-0',
      name: 'Ground Floor',
      index: 0,
      ceilingHeight: 10,
      rooms: [
        { id: 'ap-master', name: 'Master Suite', type: 'master_bedroom', x: 3.5, y: 3.5, width: 12.5, depth: 13 },
        { id: 'ap-bath1', name: 'Bath 1', type: 'bathroom', x: 16, y: 3.5, width: 5, depth: 7 },
        { id: 'ap-kitchen', name: 'Kitchen', type: 'kitchen', x: 16, y: 10.5, width: 10.5, depth: 10 },
        { id: 'ap-bed2', name: 'Bedroom 2', type: 'bedroom', x: 3.5, y: 16.5, width: 12.5, depth: 11 },
        { id: 'ap-living', name: 'Open Living', type: 'living', x: 3.5, y: 27.5, width: 14, depth: 7.5 },
        { id: 'ap-dining', name: 'Dining', type: 'dining', x: 17.5, y: 20.5, width: 9, depth: 8 },
        { id: 'ap-deck', name: 'Veranda', type: 'balcony', x: 17.5, y: 28.5, width: 9, depth: 6.5, isBalcony: true, wallHeight: 2.5 },
      ],
      openings: [
        { id: 'apo-1', type: 'sliding_door', roomId: 'ap-living', side: 'south', offset: 0.5, width: 8, height: 8, sillHeight: 0 },
        { id: 'apo-2', type: 'window', roomId: 'ap-master', side: 'north', offset: 0.5, width: 5.5, height: 5, sillHeight: 2.5 },
        { id: 'apo-3', type: 'window', roomId: 'ap-kitchen', side: 'east', offset: 0.5, width: 5, height: 4, sillHeight: 3.5 },
        { id: 'apo-4', type: 'window', roomId: 'ap-bed2', side: 'west', offset: 0.5, width: 5, height: 5, sillHeight: 2.5 },
      ],
      furniture: [
        { id: 'apf-1', type: 'bed_king', roomId: 'ap-master', relX: 0.45, relY: 0.45, width: 6, depth: 6.5, rotation: 0 },
        { id: 'apf-2', type: 'bed_queen', roomId: 'ap-bed2', relX: 0.45, relY: 0.5, width: 5.2, depth: 6.2, rotation: 0 },
        { id: 'apf-3', type: 'sofa', roomId: 'ap-living', relX: 0.48, relY: 0.45, width: 8, depth: 3.2, rotation: 0 },
        { id: 'apf-4', type: 'dining_table', roomId: 'ap-dining', relX: 0.5, relY: 0.5, width: 5.5, depth: 3, rotation: 0 },
      ],
    },
  ],
};

export const HOUSE_VARIANTS: HouseVariant[] = [
  { id: 'v-villa', name: 'Aurum Courtyard Villa', subtitle: '40×60 ft · 2 Floors · Courtyard', model: COURTYARD_VILLA },
  { id: 'v-duplex', name: 'Horizon Urban Duplex', subtitle: '30×50 ft · 2 Floors · Home Theatre', model: URBAN_DUPLEX },
  { id: 'v-pavilion', name: 'Aero Compact Pavilion', subtitle: '30×40 ft · 1 Floor · Efficient', model: COMPACT_PAVILION },
];

export function cloneModel(model: HouseModel): HouseModel {
  return JSON.parse(JSON.stringify(model));
}
