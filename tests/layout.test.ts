import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_GENERATOR_CONFIG,
  ROOM_SPECS,
  compareCandidates,
  generateLayoutCandidates,
  generateOptimalPlan,
  validateCandidate,
  type GeneratorConfig,
} from '../src/engine/generator';
import { analyzePlot, computeRecommendedSetbacks, northAngleForRoadSide } from '../src/engine/plot';
import { computeHouseGeometry } from '../src/engine/geometry';
import { calculateBOQ } from '../src/engine/boq';
import { generateDXF } from '../src/engine/dxf';
import { checkBuildingRules } from '../src/engine/rules';
import { rectsOverlap } from '../src/engine/spatial';
import type { Side } from '../src/types/house';

function assertStrictInvariants(cfg: GeneratorConfig) {
  const res = generateLayoutCandidates(cfg, 20, 6);
  assert.equal(res.ok, true, `Expected valid layout for ${JSON.stringify(cfg)}, got conflicts: ${JSON.stringify(res.conflicts)}`);
  assert.ok(res.candidates.length >= 1, 'Expected at least 1 valid candidate');
  assert.ok(res.selected !== null, 'Expected selected candidate');

  for (const cand of res.candidates) {
    // Hard validator passes cleanly
    const check = validateCandidate(cand.model, res.plot, res.program);
    assert.equal(check.valid, true, `Candidate ${cand.id} failed validation: ${JSON.stringify(check.issues)}`);
    assert.equal(check.stats.overlapCount, 0);
    assert.equal(check.stats.outOfBoundsCount, 0);
    assert.deepEqual(check.stats.unreachableRooms, []);
    assert.equal(check.stats.stairsAligned, true);

    // Independent room overlap & buildable-envelope verification
    const b = res.plot.buildable;
    for (const lvl of cand.model.levels) {
      for (let i = 0; i < lvl.rooms.length; i++) {
        const r = lvl.rooms[i];
        assert.ok(r.x >= b.x - 0.16, `${r.name} violates west setback`);
        assert.ok(r.y >= b.y - 0.16, `${r.name} violates north setback`);
        assert.ok(r.x + r.width <= b.x + b.width + 0.16, `${r.name} violates east setback`);
        assert.ok(r.y + r.depth <= b.y + b.depth + 0.16, `${r.name} violates south setback`);
        const spec = ROOM_SPECS[r.type];
        assert.ok(Math.min(r.width, r.depth) >= spec.minWidth - 0.15, `${r.name} narrower than minWidth`);
        assert.ok(r.width * r.depth >= spec.minArea - 2, `${r.name} smaller than minArea`);
        for (let j = i + 1; j < lvl.rooms.length; j++) {
          assert.equal(rectsOverlap(r, lvl.rooms[j], 0.15), false, `${r.name} overlaps ${lvl.rooms[j].name}`);
        }
      }
    }

    // Scoring metrics stay finite & bounded 0..100 with explicit disclaimer
    const s = cand.score;
    for (const key of [
      'overall',
      'spaceUtilization',
      'dimensionSuitability',
      'circulationEfficiency',
      'privacy',
      'adjacency',
      'exteriorAccess',
      'potentialDaylight',
      'potentialVentilation',
    ] as const) {
      assert.ok(Number.isFinite(s[key]) && s[key] >= 0 && s[key] <= 100, `Metric ${key} out of range: ${s[key]}`);
    }
    assert.ok(s.disclaimer.length > 0);
  }

  return res;
}

describe('Plot analysis', () => {
  it('computes consistent buildable envelope for all four road orientations', () => {
    const facings: Side[] = ['north', 'south', 'east', 'west'];
    for (const facing of facings) {
      const sb = computeRecommendedSetbacks(40, 60, facing, 'balanced');
      const plot = analyzePlot(
        { width: 40, depth: 60, roadSide: facing, northAngle: northAngleForRoadSide(facing) },
        sb
      );
      assert.equal(plot.plotArea, 2400);
      assert.equal(plot.buildable.width, 40 - sb.left - sb.right);
      assert.equal(plot.buildable.depth, 60 - sb.front - sb.back);
      assert.ok(plot.buildable.area > 0);
      assert.equal(plot.canonical.isEW, facing === 'east' || facing === 'west');
    }
  });
});

describe('Layout generation across plot sizes', () => {
  it('generates valid layouts for medium, wide, and large plots', () => {
    const sizes: Array<[number, number]> = [
      [35, 50],
      [40, 60],
      [50, 70],
      [60, 80],
    ];
    for (const [plotWidth, plotDepth] of sizes) {
      const res = assertStrictInvariants({
        ...DEFAULT_GENERATOR_CONFIG,
        plotWidth,
        plotDepth,
      });
      assert.ok(res.candidates.length >= 2, `Expected multiple distinct alternatives for ${plotWidth}x${plotDepth}`);
    }
  });
});

describe('Road orientations', () => {
  it('generates valid road-aligned layouts for north, south, east, and west facing plots', () => {
    const facings: Side[] = ['north', 'south', 'east', 'west'];
    for (const facing of facings) {
      const res = assertStrictInvariants({
        ...DEFAULT_GENERATOR_CONFIG,
        plotWidth: facing === 'east' || facing === 'west' ? 40 : 48,
        plotDepth: facing === 'east' || facing === 'west' ? 60 : 56,
        facing,
        includePooja: true,
        includeUtility: true,
      });
      assert.equal(res.selected!.model.plot.roadSide, facing);
      // Verify Pooja & Utility are actually placed regardless of facing
      const gRooms = res.selected!.model.levels[0].rooms;
      assert.ok(gRooms.some((r) => r.type === 'pooja'), `Expected Pooja room for ${facing}-facing`);
      assert.ok(gRooms.some((r) => r.type === 'utility'), `Expected Utility room for ${facing}-facing`);
    }
  });
});

describe('Room configurations & multiple floors', () => {
  it('fulfills exact BHK counts across 1, 2, and 3 floors without dropping bedrooms', () => {
    const cases: Array<Partial<GeneratorConfig>> = [
      { bhk: 2, floors: 1, plotWidth: 48, plotDepth: 55, includeParking: true, includeCourtyard: false, includeStudy: false, includeBalcony: true, includePooja: false, includeUtility: false },
      { bhk: 3, floors: 2, plotWidth: 42, plotDepth: 60, includeParking: true, includeCourtyard: true, includeStudy: true, includeTheatre: false, includeBalcony: true, includePooja: true, includeUtility: true },
      { bhk: 4, floors: 2, plotWidth: 50, plotDepth: 68, includeParking: true, includeCourtyard: false, includeStudy: true, includeTheatre: true, includeBalcony: true, includePooja: true, includeUtility: true },
      { bhk: 5, floors: 3, plotWidth: 48, plotDepth: 66, includeParking: true, includeCourtyard: false, includeStudy: true, includeTheatre: true, includeBalcony: true, includePooja: true, includeUtility: true },
    ];

    for (const patch of cases) {
      const cfg: GeneratorConfig = { ...DEFAULT_GENERATOR_CONFIG, ...patch };
      const res = assertStrictInvariants(cfg);
      const model = res.selected!.model;
      const bedCount = model.levels
        .flatMap((l) => l.rooms)
        .filter((r) => r.type === 'bedroom' || r.type === 'master_bedroom').length;
      assert.equal(bedCount, cfg.bhk, `Expected ${cfg.bhk} bedrooms, got ${bedCount}`);
      assert.equal(model.levels.length, cfg.floors);

      // Verify exact staircase alignment on multi-story houses
      if (cfg.floors > 1) {
        const ref = model.levels[0].rooms.find((r) => r.type === 'staircase');
        assert.ok(ref, 'Ground floor must have a staircase');
        for (let i = 1; i < model.levels.length; i++) {
          const st = model.levels[i].rooms.find((r) => r.type === 'staircase');
          assert.ok(st, `Level ${i} must have a staircase`);
          assert.ok(Math.abs(st.x - ref.x) <= 0.25);
          assert.ok(Math.abs(st.y - ref.y) <= 0.25);
          assert.ok(Math.abs(st.width - ref.width) <= 0.25);
          assert.ok(Math.abs(st.depth - ref.depth) <= 0.25);
        }
      }
    }
  });
});

describe('Invalid & conflicting requirements', () => {
  it('rejects out-of-range plot dimensions with structured conflicts', () => {
    const res = generateLayoutCandidates({
      ...DEFAULT_GENERATOR_CONFIG,
      plotWidth: 12,
      plotDepth: 14,
    });
    assert.equal(res.ok, false);
    assert.equal(res.selected, null);
    assert.equal(res.candidates.length, 0);
    assert.ok(res.conflicts.some((c) => c.code === 'INVALID_PLOT' && c.severity === 'error'));
  });

  it('rejects setbacks that erase the buildable envelope', () => {
    const res = generateLayoutCandidates({
      ...DEFAULT_GENERATOR_CONFIG,
      plotWidth: 30,
      plotDepth: 40,
      setbacks: { front: 18, back: 18, left: 10, right: 10 },
    });
    assert.equal(res.ok, false);
    assert.ok(res.conflicts.some((c) => c.code === 'INVALID_SETBACKS' && c.severity === 'error'));
  });

  it('rejects impossible single-floor programs instead of returning a broken plan', () => {
    const res = generateLayoutCandidates({
      ...DEFAULT_GENERATOR_CONFIG,
      plotWidth: 24,
      plotDepth: 28,
      facing: 'south',
      bhk: 5,
      floors: 1,
      includeParking: true,
      includeCourtyard: true,
      includeStudy: true,
      includeTheatre: true,
      includePooja: true,
      includeUtility: true,
    });
    assert.equal(res.ok, false);
    assert.equal(res.candidates.length, 0);
    assert.ok(res.conflicts.some((c) => c.severity === 'error'));
  });
});

describe('Reproducibility, comparison & existing pipeline integration', () => {
  it('produces identical ranked candidates for identical config and seed', () => {
    const cfg: GeneratorConfig = { ...DEFAULT_GENERATOR_CONFIG, seed: 2026 };
    const run1 = generateLayoutCandidates(cfg, 16, 6);
    const run2 = generateLayoutCandidates(cfg, 16, 6);
    assert.equal(run1.ok, true);
    assert.deepEqual(
      run1.candidates.map((c) => ({ id: c.id, sig: c.signature, overall: c.score.overall })),
      run2.candidates.map((c) => ({ id: c.id, sig: c.signature, overall: c.score.overall }))
    );
  });

  it('compares two distinct candidates and feeds cleanly into geometry, BOQ, rules, and DXF', () => {
    const res = generateOptimalPlan(DEFAULT_GENERATOR_CONFIG, 16);
    assert.equal(res.ok, true);
    assert.ok(res.model !== null);
    assert.ok(res.candidates.length >= 2);

    const cmp = compareCandidates(res.candidates[0], res.candidates[1]);
    assert.equal(cmp.candidateAId, res.candidates[0].id);
    assert.equal(cmp.candidateBId, res.candidates[1].id);
    assert.ok(Number.isFinite(cmp.overallDelta));

    const geom = computeHouseGeometry(res.model);
    assert.ok(geom.totalBuiltUpArea > 0);
    assert.ok(geom.far > 0);
    assert.ok(geom.groundCoveragePct > 0);

    const boq = calculateBOQ(res.model, geom);
    assert.ok(boq.totalINR > 0);
    assert.ok(boq.items.length > 0);

    const rules = checkBuildingRules(res.model, geom);
    assert.ok(rules.length > 0);
    assert.equal(rules.filter((r) => r.category === 'Setback' && r.severity === 'error').length, 0);

    const dxf = generateDXF(res.model, geom);
    assert.ok(dxf.includes('SECTION'));
    assert.ok(dxf.includes('ENTITIES'));
    assert.ok(dxf.includes('WALLS_EXT'));
    assert.ok(dxf.includes('EOF'));
  });
});
