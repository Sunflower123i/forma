import type { DerivedWall, HouseGeometry, HouseModel, LevelGeometry, Opening, Room, Side } from '../types/house';

interface RawEdge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  orientation: 'horizontal' | 'vertical';
  coord: number;
  start: number;
  end: number;
  side: Side;
  room: Room;
}

const EPS = 0.08;

function roundKey(n: number): number {
  return Math.round(n * 10) / 10; // exact 0.1 ft alignment (no wall drift on resize!)
}

function getRoomEdges(room: Room): RawEdge[] {
  const x1 = room.x;
  const y1 = room.y;
  const x2 = room.x + room.width;
  const y2 = room.y + room.depth;

  return [
    { x1, y1, x2, y2: y1, orientation: 'horizontal', coord: y1, start: x1, end: x2, side: 'north', room },
    { x1, y1: y2, x2, y2, orientation: 'horizontal', coord: y2, start: x1, end: x2, side: 'south', room },
    { x1: x2, y1, x2, y2, orientation: 'vertical', coord: x2, start: y1, end: y2, side: 'east', room },
    { x1, y1, x2: x1, y2, orientation: 'vertical', coord: x1, start: y1, end: y2, side: 'west', room },
  ];
}

export function deriveLevelWalls(levelIndex: number, model: HouseModel): DerivedWall[] {
  const level = model.levels[levelIndex];
  if (!level) return [];

  const allEdges: RawEdge[] = level.rooms.flatMap((r) => getRoomEdges(r));

  // Group collinear edges by orientation + rounded coordinate
  const groups = new Map<string, RawEdge[]>();
  for (const e of allEdges) {
    const k = `${e.orientation}:${roundKey(e.coord)}`;
    const arr = groups.get(k) ?? [];
    arr.push(e);
    groups.set(k, arr);
  }

  // Track each opening ID globally per level so an opening can NEVER be duplicated onto two wall segments!
  const assignedOpeningIds = new Set<string>();
  const walls: DerivedWall[] = [];
  let wallIdx = 0;

  // Pre-compute each opening's best-matching wall segment by overlap length
  for (const [groupKey, edges] of groups.entries()) {
    const orientation = edges[0].orientation;
    const pts = Array.from(
      new Set(edges.flatMap((e) => [roundKey(e.start), roundKey(e.end)]))
    ).sort((a, b) => a - b);

    for (let i = 0; i < pts.length - 1; i++) {
      const s = pts[i];
      const e = pts[i + 1];
      const len = +(e - s).toFixed(2);
      if (len < 0.25) continue;

      const mid = (s + e) / 2;
      const covering = edges.filter((edge) => edge.start <= mid + EPS && edge.end >= mid - EPS);
      if (covering.length === 0) continue;

      const uniqueRooms = Array.from(new Map(covering.map((c) => [c.room.id, c.room])).values());
      const maxHeight = Math.max(
        ...uniqueRooms.map((r) => {
          if (r.wallHeight !== undefined) return r.wallHeight;
          if (r.isBalcony || r.openToSky) return 3.5;
          return level.ceilingHeight;
        })
      );

      const hasEnclosedRoom = uniqueRooms.some((r) => !r.openToSky && !r.isBalcony && r.type !== 'garage');
      const enclosedCount = uniqueRooms.filter((r) => !r.openToSky && !r.isBalcony).length;
      const isInterior = enclosedCount > 1;
      const isExterior = !isInterior;
      const isParapet = maxHeight < level.ceilingHeight * 0.65;

      // Skip open garage curb thresholds when bordered by no enclosed room
      if (!hasEnclosedRoom && maxHeight < 1.2) continue;

      const thickness = isExterior ? model.wallThickness.exterior : model.wallThickness.interior;
      const coord = edges[0].coord;
      const x1 = orientation === 'horizontal' ? s : coord;
      const y1 = orientation === 'horizontal' ? coord : s;
      const x2 = orientation === 'horizontal' ? e : coord;
      const y2 = orientation === 'horizontal' ? coord : e;

      // Attach each opening ONCE only if its center sits strictly within [s, e] and it physically fits on this wall segment
      const attachedOpenings: Array<{ opening: Opening; centerDist: number }> = [];
      for (const edge of covering) {
        const edgeLen = edge.end - edge.start;
        for (const op of level.openings) {
          if (assignedOpeningIds.has(op.id)) continue;
          if (op.roomId !== edge.room.id || op.side !== edge.side) continue;
          const centerAlongAxis = edge.start + op.offset * edgeLen;
          if (centerAlongAxis < s - EPS || centerAlongAxis > e + EPS) continue;
          if (len < 1.8) continue; // wall segment too short for any physical opening

          const fittedWidth = Math.min(op.width, Math.max(1.4, len - 0.5));
          const half = fittedWidth / 2;
          const centerDist = Math.max(half + 0.15, Math.min(len - half - 0.15, centerAlongAxis - s));

          // Guard against two different openings colliding on the same derived shared wall
          const collides = attachedOpenings.some((ex) => {
            const exHalf = Math.min(ex.opening.width, len - 0.5) / 2;
            return Math.abs(ex.centerDist - centerDist) < exHalf + half + 0.15;
          });
          if (collides) continue;

          assignedOpeningIds.add(op.id);
          attachedOpenings.push({
            opening: { ...op, width: +fittedWidth.toFixed(2) },
            centerDist: +centerDist.toFixed(2),
          });
        }
      }

      walls.push({
        id: `w-${levelIndex}-${groupKey}-${wallIdx++}`,
        levelIndex,
        x1,
        y1,
        x2,
        y2,
        length: len,
        orientation,
        side: covering[0].side,
        isExterior,
        isParapet,
        thickness,
        height: maxHeight,
        roomIds: uniqueRooms.map((r) => r.id),
        openings: attachedOpenings,
      });
    }
  }

  return walls;
}

export function computeHouseGeometry(model: HouseModel): HouseGeometry {
  const levels: LevelGeometry[] = model.levels.map((level, idx) => {
    const walls = deriveLevelWalls(idx, model);
    let builtUpArea = 0;
    let carpetArea = 0;
    let balconyArea = 0;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const r of level.rooms) {
      const area = Math.max(0, r.width * r.depth);
      if (r.openToSky) {
        balconyArea += area;
      } else if (r.isBalcony || r.type === 'balcony' || r.type === 'terrace') {
        balconyArea += area;
        builtUpArea += area * 0.5;
      } else {
        builtUpArea += area;
        carpetArea += area * 0.88;
      }
      minX = Math.min(minX, r.x);
      minY = Math.min(minY, r.y);
      maxX = Math.max(maxX, r.x + r.width);
      maxY = Math.max(maxY, r.y + r.depth);
    }

    if (!isFinite(minX)) {
      minX = 0;
      minY = 0;
      maxX = model.plot.width;
      maxY = model.plot.depth;
    }

    let exteriorWallArea = 0;
    let interiorWallArea = 0;
    let openingArea = 0;
    let perimeter = 0;

    for (const w of walls) {
      const opArea = w.openings.reduce(
        (acc, o) => acc + Math.min(o.opening.width, w.length) * Math.min(o.opening.height, w.height),
        0
      );
      openingArea += opArea;
      const netArea = Math.max(0, w.length * w.height - opArea);
      if (w.isExterior) {
        exteriorWallArea += netArea;
        if (!w.isParapet) perimeter += w.length;
      } else {
        interiorWallArea += netArea;
      }
    }

    return {
      level,
      walls,
      builtUpArea,
      carpetArea,
      balconyArea,
      exteriorWallArea,
      interiorWallArea,
      openingArea,
      perimeter,
      bbox: { minX, minY, maxX, maxY },
    };
  });

  const totalBuiltUpArea = levels.reduce((s, l) => s + l.builtUpArea, 0);
  const totalCarpetArea = levels.reduce((s, l) => s + l.carpetArea, 0);
  const totalBalconyArea = levels.reduce((s, l) => s + l.balconyArea, 0);
  const groundFootprint = levels[0]
    ? levels[0].level.rooms.filter((r) => !r.openToSky).reduce((s, r) => s + r.width * r.depth, 0)
    : 0;
  const plotArea = Math.max(1, model.plot.width * model.plot.depth);
  const groundCoveragePct = (groundFootprint / plotArea) * 100;
  const far = totalBuiltUpArea / plotArea;

  const totalExteriorWallArea = levels.reduce((s, l) => s + l.exteriorWallArea, 0);
  const totalInteriorWallArea = levels.reduce((s, l) => s + l.interiorWallArea, 0);
  const totalOpeningArea = levels.reduce((s, l) => s + l.openingArea, 0);

  let totalDoorCount = 0;
  let totalWindowCount = 0;
  for (const l of levels) {
    for (const w of l.walls) {
      for (const o of w.openings) {
        if (o.opening.type === 'window') totalWindowCount++;
        else if (o.opening.type === 'door' || o.opening.type === 'sliding_door' || o.opening.type === 'shutter') totalDoorCount++;
      }
    }
  }

  return {
    levels,
    totalBuiltUpArea,
    totalCarpetArea,
    totalBalconyArea,
    groundFootprint,
    plotArea,
    groundCoveragePct,
    far,
    totalExteriorWallArea,
    totalInteriorWallArea,
    totalDoorCount,
    totalWindowCount,
    totalOpeningArea,
  };
}
