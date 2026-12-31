import { FT_TO_M, SQFT_TO_SQM } from '../lib/units';
import type { HouseModel, Side } from '../types/house';

/**
 * Axis-aligned rectangle in internal world coordinates (feet).
 * `x` runs west -> east; `y` runs north -> south.
 */
export interface RectFt {
  x: number;
  y: number;
  width: number;
  depth: number;
}

export interface PlotAnalysis {
  width: number;
  depth: number;
  plotArea: number;
  plotAreaSqm: number;
  roadSide: Side;
  northAngle: number;
  /**
   * World-space setbacks matching existing rules.ts, dxf.ts, and PlanEditor2D.tsx:
   * - `left`  = west margin
   * - `right` = east margin
   * - `back`  = north margin
   * - `front` = south margin
   */
  setbacks: HouseModel['setbacks'];
  buildable: RectFt & { area: number };
  /**
   * Canonical plot frame where the road always sits at SOUTH (+y).
   */
  canonical: {
    width: number;
    depth: number;
    isEW: boolean;
    buildable: RectFt;
  };
  aspectRatio: number;
  isNarrow: boolean;
  isCompact: boolean;
  dimensionsM: { width: number; depth: number };
}

export const MIN_PLOT_WIDTH_FT = 18;
export const MIN_PLOT_DEPTH_FT = 22;
export const MAX_PLOT_WIDTH_FT = 140;
export const MAX_PLOT_DEPTH_FT = 160;
export const MIN_BUILDABLE_WIDTH_FT = 12;
export const MIN_BUILDABLE_DEPTH_FT = 16;

export const snapHalf = (v: number): number => Math.round(v * 2) / 2;

export function northAngleForRoadSide(roadSide: Side): number {
  if (roadSide === 'north') return 0;
  if (roadSide === 'east') return 90;
  if (roadSide === 'south') return 180;
  return 270;
}

/**
 * Computes default world-space setbacks scaled to plot size and optimisation goal.
 * Preserves the repository convention where `front` = south, `back` = north,
 * `left` = west, `right` = east regardless of `roadSide`.
 */
export function computeRecommendedSetbacks(
  plotWidth: number,
  plotDepth: number,
  roadSide: Side,
  goal: 'balanced' | 'solar' | 'compact' | 'max_area' = 'balanced'
): HouseModel['setbacks'] {
  const f = goal === 'max_area' ? 0.055 : goal === 'compact' ? 0.11 : 0.08;
  const frontRoad = snapHalf(Math.max(3.5, Math.min(8, (roadSide === 'east' || roadSide === 'west' ? plotWidth : plotDepth) * (f + 0.025))));
  const rear = snapHalf(Math.max(2.5, Math.min(6, (roadSide === 'east' || roadSide === 'west' ? plotWidth : plotDepth) * f)));
  const sideSpan = roadSide === 'east' || roadSide === 'west' ? plotDepth : plotWidth;
  const side = snapHalf(Math.max(2.5, Math.min(5, sideSpan * (f * 0.85))));

  if (roadSide === 'south') return { front: frontRoad, back: rear, left: side, right: side };
  if (roadSide === 'north') return { front: rear, back: frontRoad, left: side, right: side };
  if (roadSide === 'east') return { front: side, back: side, left: rear, right: frontRoad };
  return { front: side, back: side, left: frontRoad, right: rear };
}

/**
 * Maps a rectangle from canonical space (road at SOUTH = +y) to world space.
 */
export function transformCanonicalRect(
  r: RectFt,
  cw: number,
  cd: number,
  roadSide: Side,
  mirrorX = false
): RectFt {
  const mx = mirrorX ? cw - (r.x + r.width) : r.x;
  if (roadSide === 'south') return { x: mx, y: r.y, width: r.width, depth: r.depth };
  if (roadSide === 'north') return { x: cw - (mx + r.width), y: cd - (r.y + r.depth), width: r.width, depth: r.depth };
  if (roadSide === 'west') return { x: cd - (r.y + r.depth), y: mx, width: r.depth, depth: r.width };
  // east: 90° CCW
  return { x: r.y, y: cw - (mx + r.width), width: r.depth, depth: r.width };
}

/**
 * Maps a room edge side from canonical space (road at SOUTH) to world space.
 */
export function transformCanonicalSide(side: Side, roadSide: Side, mirrorX = false): Side {
  let s: Side = side;
  if (mirrorX) {
    if (s === 'east') s = 'west';
    else if (s === 'west') s = 'east';
  }
  const order: Side[] = ['north', 'east', 'south', 'west'];
  const shift = roadSide === 'south' ? 0 : roadSide === 'west' ? 1 : roadSide === 'north' ? 2 : 3;
  return order[(order.indexOf(s) + shift) % 4];
}

/**
 * Computes the exact canonical buildable envelope corresponding to world-space setbacks
 * so that canonical front (`y = buildable.y + buildable.depth`) always maps to the exact
 * road-facing setback edge after D4 rotation.
 */
export function worldToCanonicalBuildable(
  plotWidth: number,
  plotDepth: number,
  worldBuildable: RectFt,
  roadSide: Side
): { width: number; depth: number; isEW: boolean; buildable: RectFt } {
  const isEW = roadSide === 'east' || roadSide === 'west';
  const cw = isEW ? plotDepth : plotWidth;
  const cd = isEW ? plotWidth : plotDepth;

  if (roadSide === 'south') {
    return { width: cw, depth: cd, isEW, buildable: { ...worldBuildable } };
  }
  if (roadSide === 'north') {
    return {
      width: cw,
      depth: cd,
      isEW,
      buildable: {
        x: cw - (worldBuildable.x + worldBuildable.width),
        y: cd - (worldBuildable.y + worldBuildable.depth),
        width: worldBuildable.width,
        depth: worldBuildable.depth,
      },
    };
  }
  if (roadSide === 'east') {
    return {
      width: cw,
      depth: cd,
      isEW,
      buildable: {
        x: cw - (worldBuildable.y + worldBuildable.depth),
        y: worldBuildable.x,
        width: worldBuildable.depth,
        depth: worldBuildable.width,
      },
    };
  }
  // west
  return {
    width: cw,
    depth: cd,
    isEW,
    buildable: {
      x: worldBuildable.y,
      y: cd - (worldBuildable.x + worldBuildable.width),
      width: worldBuildable.depth,
      depth: worldBuildable.width,
    },
  };
}

/**
 * Produces a structured plot analysis strictly in feet (`ft`) with derived metric hints.
 */
export function analyzePlot(
  plot: Pick<HouseModel['plot'], 'width' | 'depth' | 'roadSide' | 'northAngle'>,
  setbacks: HouseModel['setbacks']
): PlotAnalysis {
  const width = plot.width;
  const depth = plot.depth;
  const plotArea = Math.max(0, width * depth);

  const bx = setbacks.left;
  const by = setbacks.back;
  const bw = width - setbacks.left - setbacks.right;
  const bd = depth - setbacks.front - setbacks.back;

  const worldBuildable: RectFt = {
    x: bx,
    y: by,
    width: bw,
    depth: bd,
  };

  const canonical = worldToCanonicalBuildable(width, depth, worldBuildable, plot.roadSide);
  const minDim = Math.min(canonical.buildable.width, canonical.buildable.depth);
  const aspectRatio = canonical.buildable.depth > 0 ? canonical.buildable.width / canonical.buildable.depth : 1;

  return {
    width,
    depth,
    plotArea,
    plotAreaSqm: plotArea * SQFT_TO_SQM,
    roadSide: plot.roadSide,
    northAngle: plot.northAngle,
    setbacks: { ...setbacks },
    buildable: {
      ...worldBuildable,
      area: Math.max(0, bw) * Math.max(0, bd),
    },
    canonical,
    aspectRatio,
    isNarrow: minDim < 22 || canonical.buildable.width < 24,
    isCompact: plotArea < 1400,
    dimensionsM: {
      width: width * FT_TO_M,
      depth: depth * FT_TO_M,
    },
  };
}
