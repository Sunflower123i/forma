import { cloneModel } from '../data/presets';
import type { HouseModel, Room, RoomType } from '../types/house';
import { resolveDisplacements, sanitizeHouseModel } from './spatial';

export interface AIResult {
  model: HouseModel;
  reply: string;
  changes: string[];
}

function uid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

function findRoom(model: HouseModel, query: string): { levelIdx: number; room: Room } | null {
  const q = query.toLowerCase();
  for (let i = 0; i < model.levels.length; i++) {
    const exact = model.levels[i].rooms.find((r) => q.includes(r.name.toLowerCase()));
    if (exact) return { levelIdx: i, room: exact };
  }
  const typeMap: Array<[string[], RoomType]> = [
    [['kitchen'], 'kitchen'],
    [['living', 'hall', 'lounge'], 'living'],
    [['dining'], 'dining'],
    [['master'], 'master_bedroom'],
    [['bed', 'bedroom', 'guest'], 'bedroom'],
    [['bath', 'toilet', 'washroom'], 'bathroom'],
    [['theatre', 'theater', 'cinema', 'media'], 'theatre'],
    [['study', 'office'], 'study'],
    [['balcony', 'terrace', 'deck'], 'balcony'],
    [['garage', 'parking', 'car'], 'garage'],
    [['courtyard', 'atrium'], 'courtyard'],
    [['pooja', 'temple', 'sanctuary'], 'pooja'],
    [['utility', 'laundry'], 'utility'],
    [['foyer', 'entry'], 'foyer'],
  ];
  for (const [keywords, type] of typeMap) {
    if (keywords.some((k) => q.includes(k))) {
      for (let i = 0; i < model.levels.length; i++) {
        const hit = model.levels[i].rooms.find((r) => r.type === type);
        if (hit) return { levelIdx: i, room: hit };
      }
    }
  }
  return null;
}

function ensureUpperFloor(m: HouseModel): number {
  if (m.levels.length >= 2) return 1;
  m.levels.push({
    id: uid('lvl'),
    name: 'First Floor',
    index: 1,
    ceilingHeight: 10.5,
    rooms: [
      {
        id: uid('r'),
        name: 'Stair Landing',
        type: 'staircase',
        x: m.setbacks.left + 1,
        y: m.setbacks.back + 1,
        width: 7,
        depth: 11,
      },
    ],
    openings: [],
    furniture: [],
  });
  return 1;
}

/**
 * Deterministic natural-language command engine that directly mutates the single-source-of-truth
 * HouseModel graph — keeping 2D, 3D, BOQ, Rule Checker, and DXF export in perfect sync.
 */
export function applyAICommand(input: string, current: HouseModel): AIResult {
  const m = cloneModel(current);
  const p = input.toLowerCase().trim();
  const changes: string[] = [];

  // 1. Resize room commands (e.g., "make the kitchen bigger", "make the living space huge")
  if (/(bigger|larger|expand|enlarge|increase|wider|deeper|huge|massive|giant|spacious|\bbig\b)/.test(p)) {
    const match = findRoom(m, p);
    if (match) {
      const numMatch = p.match(/(\d+(?:\.\d+)?)\s*(?:ft|feet|'|m)?/);
      const isHuge = /(huge|massive|giant)/.test(p);
      const delta = numMatch ? Math.min(12, Math.max(1.5, parseFloat(numMatch[1]))) : isHuge ? 6 : 3;
      const r = match.room;
      const maxX = m.plot.width - m.setbacks.right;
      const maxY = m.plot.depth - m.setbacks.front;

      const oldW = r.width;
      const oldD = r.depth;

      if (r.x + r.width + delta <= maxX) {
        r.width = +(r.width + delta).toFixed(1);
      } else if (r.x - delta >= m.setbacks.left) {
        r.x = +(r.x - delta).toFixed(1);
        r.width = +(r.width + delta).toFixed(1);
      } else if (r.y + r.depth + delta <= maxY) {
        r.depth = +(r.depth + delta).toFixed(1);
      } else if (r.y - delta >= m.setbacks.back) {
        r.y = +(r.y - delta).toFixed(1);
        r.depth = +(r.depth + delta).toFixed(1);
      } else {
        r.width = +(r.width + Math.min(2, delta)).toFixed(1);
      }

      // Gently ensure room sits nicely within plot
      r.x = Math.max(0.5, r.x);
      r.y = Math.max(0.5, r.y);
      // Reflow / displace neighboring rooms so expanded room never collides
      m.levels[match.levelIdx] = resolveDisplacements(m.levels[match.levelIdx], [r.id], m.plot.width, m.plot.depth, 28, m.setbacks);
      changes.push(
        `Resized ${r.name} from ${oldW}'×${oldD}' to ${r.width}'×${r.depth}' (+${Math.round(r.width * r.depth - oldW * oldD)} sq.ft) & reflowed neighbors`
      );
    }
  }

  // 2. Shrink room
  if (/(smaller|shrink|reduce|compact)/.test(p)) {
    const match = findRoom(m, p);
    if (match) {
      const r = match.room;
      const oldW = r.width;
      const oldD = r.depth;
      r.width = Math.max(6, +(r.width - 2.5).toFixed(1));
      changes.push(`Reduced ${r.name} from ${oldW}'×${oldD}' to ${r.width}'×${r.depth}'`);
    }
  }

  // 3. Add Home Theatre / Cinema
  if (/(theatre|theater|cinema|media room)/.test(p)) {
    const wantUpstairs = /(upstairs|first floor|upper|second floor|top|roof)/.test(p);
    const lvlIdx = wantUpstairs ? ensureUpperFloor(m) : 0;
    const lvl = m.levels[lvlIdx];
    const existing = lvl.rooms.find((r) => r.type === 'theatre');
    if (existing) {
      existing.width = Math.min(18, existing.width + 2);
      changes.push(`Expanded existing ${existing.name} on ${lvl.name} to ${existing.width}'×${existing.depth}'`);
    } else {
      const tx = Math.max(m.setbacks.left, m.plot.width - m.setbacks.right - 14);
      const ty = Math.max(m.setbacks.back, m.plot.depth - m.setbacks.front - 14);
      const id = uid('r');
      lvl.rooms.push({
        id,
        name: 'Home Theatre',
        type: 'theatre',
        x: Math.max(m.setbacks.left + 0.5, Math.min(tx, m.plot.width - 15)),
        y: Math.max(m.setbacks.back + 0.5, Math.min(ty, m.plot.depth - 14)),
        width: 14,
        depth: 12,
      });
      lvl.openings.push({
        id: uid('op'),
        type: 'door',
        roomId: id,
        side: 'west',
        offset: 0.5,
        width: 3.5,
        height: 7.5,
        sillHeight: 0,
      });
      lvl.furniture.push({
        id: uid('furn'),
        type: 'theatre_seating',
        roomId: id,
        relX: 0.5,
        relY: 0.6,
        width: 9,
        depth: 5,
        rotation: 0,
      });
      changes.push(`Added 14'×12' Home Theatre with acoustic seating on ${lvl.name}`);
    }
  }

  // 4. Add Study / Office
  if (/add.*(study|office|workspace)/.test(p)) {
    const lvlIdx = /(upstairs|first|upper)/.test(p) ? ensureUpperFloor(m) : 0;
    const lvl = m.levels[lvlIdx];
    const id = uid('r');
    lvl.rooms.push({
      id,
      name: 'AI Study',
      type: 'study',
      x: m.setbacks.left + 1,
      y: Math.max(m.setbacks.back + 1, m.plot.depth - m.setbacks.front - 11),
      width: 10,
      depth: 9,
    });
    lvl.openings.push({
      id: uid('op'),
      type: 'window',
      roomId: id,
      side: 'west',
      offset: 0.5,
      width: 5,
      height: 5,
      sillHeight: 2.5,
    });
    lvl.furniture.push({
      id: uid('furn'),
      type: 'desk',
      roomId: id,
      relX: 0.5,
      relY: 0.45,
      width: 5,
      depth: 2.4,
      rotation: 0,
    });
    changes.push(`Added 10'×9' Study / Office on ${lvl.name}`);
  }

  // 5. Add Bedroom
  if (/add.*(bedroom|bed room|guest room)/.test(p)) {
    const lvlIdx = /(upstairs|first|upper)/.test(p) ? ensureUpperFloor(m) : 0;
    const lvl = m.levels[lvlIdx];
    const id = uid('r');
    const count = m.levels.reduce((s, l) => s + l.rooms.filter((r) => r.type === 'bedroom' || r.type === 'master_bedroom').length, 0);
    lvl.rooms.push({
      id,
      name: `Bedroom ${count + 1}`,
      type: 'bedroom',
      x: m.setbacks.left + 1,
      y: m.setbacks.back + 1,
      width: 12,
      depth: 12,
    });
    lvl.openings.push({
      id: uid('op'),
      type: 'window',
      roomId: id,
      side: 'north',
      offset: 0.5,
      width: 5,
      height: 5,
      sillHeight: 2.5,
    });
    lvl.furniture.push({
      id: uid('furn'),
      type: 'bed_queen',
      roomId: id,
      relX: 0.5,
      relY: 0.5,
      width: 5.5,
      depth: 6.5,
      rotation: 0,
    });
    changes.push(`Added Bedroom ${count + 1} (12'×12') on ${lvl.name}`);
  }

  // 6. Keep / Move balcony facing east / north / south / west
  if (/(balcony|terrace|deck)/.test(p) && /(east|west|north|south)/.test(p)) {
    const dir = (p.match(/(east|west|north|south)/)![1]) as 'east' | 'west' | 'north' | 'south';
    let target: Room | null = null;
    let targetLvl = m.levels[m.levels.length - 1];
    for (const l of [...m.levels].reverse()) {
      const b = l.rooms.find((r) => r.isBalcony || r.type === 'balcony' || r.type === 'terrace');
      if (b) {
        target = b;
        targetLvl = l;
        break;
      }
    }
    if (!target) {
      target = {
        id: uid('r'),
        name: `${dir[0].toUpperCase() + dir.slice(1)} Balcony`,
        type: 'balcony',
        x: 5,
        y: 5,
        width: 8,
        depth: 12,
        isBalcony: true,
        wallHeight: 3.5,
      };
      targetLvl.rooms.push(target);
    }
    if (dir === 'east') {
      target.x = Math.max(m.setbacks.left, +(m.plot.width - m.setbacks.right - target.width).toFixed(1));
    } else if (dir === 'west') {
      target.x = m.setbacks.left;
    } else if (dir === 'north') {
      target.y = m.setbacks.back;
    } else if (dir === 'south') {
      target.y = Math.max(m.setbacks.back, +(m.plot.depth - m.setbacks.front - target.depth).toFixed(1));
    }
    target.name = `${dir[0].toUpperCase() + dir.slice(1)} Balcony`;
    changes.push(`Aligned ${target.name} on ${targetLvl.name} along the ${dir} facade`);
  }

  // 7. Add a second floor
  if (/add.*(floor|story|storey|level)|make.*duplex/.test(p) && m.levels.length < 3) {
    const idx = m.levels.length;
    const base = m.levels[0];
    const clonedRooms: Room[] = base.rooms
      .filter((r) => r.type !== 'garage' && r.type !== 'foyer')
      .map((r) => ({
        ...r,
        id: uid('r'),
        name: r.type === 'living' ? 'Upper Lounge' : r.name,
      }));
    m.levels.push({
      id: uid('lvl'),
      name: idx === 1 ? 'First Floor' : `Floor ${idx}`,
      index: idx,
      ceilingHeight: 10.5,
      rooms: clonedRooms,
      openings: [],
      furniture: [],
    });
    changes.push(`Generated ${idx === 1 ? 'First Floor' : `Floor ${idx}`} mirroring structural grid (${clonedRooms.length} zones)`);
  }

  // 8. Material swaps
  const extSwaps: Array<[string[], string, string]> = [
    [['concrete', 'brutalist'], 'ext-concrete', 'Board-Formed Concrete'],
    [['travertine', 'limestone', 'stone'], 'ext-travertine', 'Roman Travertine'],
    [['charcoal', 'dark facade', 'black', 'basalt'], 'ext-charcoal', 'Basalt Charcoal Slate'],
    [['brick', 'terracotta', 'clay'], 'ext-terracotta', 'Kiln Terracotta Brick'],
    [['white', 'ivory', 'stucco', 'plaster'], 'ext-plaster-warm', 'Warm Ivory Stucco'],
  ];
  for (const [keys, matId, label] of extSwaps) {
    if (keys.some((k) => p.includes(k)) && /(facade|exterior|wall|house|make it|switch|change|material|style)/.test(p)) {
      m.materials.exteriorWall = matId;
      changes.push(`Switched exterior facade material to ${label}`);
      break;
    }
  }
  if (/(oak|wood floor|timber floor)/.test(p)) {
    m.materials.flooring = 'flr-oak';
    changes.push('Switched primary flooring to Smoked European Oak');
  } else if (/marble/.test(p)) {
    m.materials.flooring = 'flr-marble-calacatta';
    changes.push('Switched primary flooring to Calacatta Italian Marble');
  } else if (/terrazzo/.test(p)) {
    m.materials.flooring = 'flr-terrazzo';
    changes.push('Switched primary flooring to Venetian Terrazzo');
  }
  if (/teak/.test(p)) {
    m.materials.woodAccent = 'wood-teak';
    changes.push('Switched louvers & soffits to Burma Teak');
  } else if (/walnut/.test(p)) {
    m.materials.woodAccent = 'wood-walnut';
    changes.push('Switched louvers & soffits to American Walnut');
  }

  // 9. Plot size change ("plot 50x70" or "set plot to 45 x 65")
  const plotMatch = p.match(/(?:plot|site|land).*?(\d{2,3})\s*[x×by]\s*(\d{2,3})/);
  if (plotMatch) {
    const nw = Math.max(20, Math.min(140, parseInt(plotMatch[1], 10)));
    const nd = Math.max(25, Math.min(160, parseInt(plotMatch[2], 10)));
    m.plot.width = nw;
    m.plot.depth = nd;
    changes.push(`Updated plot dimensions to ${nw}' × ${nd}' (${(nw * nd).toLocaleString()} sq.ft)`);
  }

  // 10. Finish tier / budget optimization
  if (/(budget|cheap|economy|basic tier|save cost|lower cost)/.test(p)) {
    m.finishTier = 'basic';
    changes.push('Switched finish specification to Basic Tier (saves ~15–30% on BOQ)');
  } else if (/(luxury|premium|ultra|high-end)/.test(p)) {
    m.finishTier = 'premium';
    changes.push('Upgraded finish specification to Premium Luxury Tier');
  } else if (/(standard tier|balanced)/.test(p)) {
    m.finishTier = 'standard';
    changes.push('Set finish specification to Standard Architectural Tier');
  }

  // 11. Add window / door
  if (/add.*window/.test(p)) {
    const match = findRoom(m, p) ?? { levelIdx: 0, room: m.levels[0].rooms[0] };
    const side = (p.match(/(east|west|north|south)/)?.[1] ?? 'east') as 'east' | 'west' | 'north' | 'south';
    m.levels[match.levelIdx].openings.push({
      id: uid('op'),
      type: 'window',
      roomId: match.room.id,
      side,
      offset: 0.5,
      width: Math.min(5.5, Math.max(3, match.room.width * 0.45)),
      height: 5,
      sillHeight: 2.5,
    });
    changes.push(`Added a daylight window on the ${side} wall of ${match.room.name}`);
  }

  // 12. Remove room
  if (/(remove|delete)\s/.test(p)) {
    const match = findRoom(m, p);
    if (match && m.levels[match.levelIdx].rooms.length > 2) {
      const lvl = m.levels[match.levelIdx];
      lvl.rooms = lvl.rooms.filter((r) => r.id !== match.room.id);
      lvl.openings = lvl.openings.filter((o) => o.roomId !== match.room.id);
      lvl.furniture = lvl.furniture.filter((f) => f.roomId !== match.room.id);
      changes.push(`Removed ${match.room.name} from ${lvl.name}`);
    }
  }

  m.updatedAt = new Date().toISOString();

  if (changes.length === 0) {
    return {
      model: current,
      reply:
        'Try a concrete structural command like: "Make the kitchen bigger, add a home theatre upstairs and keep the balcony facing east", "Switch facade to concrete", "Add a window on the west wall of Living", "Set plot to 50x70", or "Upgrade to luxury tier".',
      changes: [],
    };
  }

  return {
    model: sanitizeHouseModel(m),
    reply: `Updated the shared house model (${changes.length} mutation${changes.length > 1 ? 's' : ''}). 2D floor plan, 3D geometry, BOQ estimate, and rule checks all synced live.`,
    changes,
  };
}
