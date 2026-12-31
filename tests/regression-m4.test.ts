import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { briefToGeneratorConfig, createDefaultConsultationBrief, getActiveFollowUps } from '../src/engine/consultation';
import { toLayoutScore } from '../src/engine/generator';
import { useHouseStore } from '../src/store/useHouseStore';
import { calculateBOQ } from '../src/engine/boq';
import { generateDXF } from '../src/engine/dxf';
import { computeHouseGeometry } from '../src/engine/geometry';
import { compareCandidates, scoreCandidate } from '../src/engine/layout/scoring';
import { areLayoutsStructurallyDistinct, generateLayoutCandidates } from '../src/engine/layout/solver';
import { buildLevelAdjacencies, buildPortalGraph, getExposedRoomSides, touchesBoundarySide, validateCandidate } from '../src/engine/layout/validator';
import type { LayoutCandidate, LayoutGenerationResult } from '../src/engine/layout/types';
import { rectsOverlap } from '../src/engine/spatial';
import type { Side } from '../src/types/house';

function verifyCanonicalPipeline(candidate: LayoutCandidate, res: LayoutGenerationResult, label: string) {
  const { model, validation, score } = candidate;
  assert.equal(validation.valid, true, `${label}: expected valid layout, got issues: ${JSON.stringify(validation.issues)}`);
  assert.equal(validation.stats.overlapCount, 0, `${label}: overlapCount must be 0`);
  assert.equal(validation.stats.outOfBoundsCount, 0, `${label}: outOfBoundsCount must be 0`);

  const b = res.plot.buildable;
  for (const lvl of model.levels) {
    for (let i = 0; i < lvl.rooms.length; i++) {
      const r = lvl.rooms[i];
      assert.ok(
        r.x >= b.x - 0.2 && r.y >= b.y - 0.2 && r.x + r.width <= b.x + b.width + 0.2 && r.y + r.depth <= b.y + b.depth + 0.2,
        `${label}: room ${r.name} outside buildable envelope`
      );
      for (let j = i + 1; j < lvl.rooms.length; j++) {
        assert.equal(rectsOverlap(r, lvl.rooms[j], 0.15), false, `${label}: ${r.name} overlaps ${lvl.rooms[j].name}`);
      }
    }
    const roomIds = new Set(lvl.rooms.map((r) => r.id));
    for (const op of lvl.openings) {
      assert.ok(roomIds.has(op.roomId), `${label}: opening ${op.id} references missing room`);
      assert.ok(op.offset > 0 && op.offset < 1 && op.width > 0, `${label}: opening ${op.id} invalid geometry`);
    }
  }

  if (model.levels.length > 1) {
    assert.equal(validation.stats.stairsAligned, true, `${label}: multi-floor stairs must be aligned`);
  }

  assert.ok(score.overall >= 0 && score.overall <= 100, `${label}: overall score out of range`);
  assert.equal(score.metrics?.length, 8, `${label}: expected 8 transparent metric details`);
  assert.ok(score.disclaimer.length > 10, `${label}: disclaimer must be present`);

  const geom = computeHouseGeometry(model);
  assert.ok(geom.levels.length > 0 && geom.totalBuiltUpArea > 0 && geom.totalDoorCount > 0, `${label}: geometry must derive levels, area & doors`);

  const boq = calculateBOQ(model, geom);
  assert.ok(boq.totalINR > 0 && boq.costPerSqftINR > 0, `${label}: BOQ must compute positive totals`);

  const dxf = generateDXF(model, geom);
  assert.ok(dxf.includes('HEADER') && dxf.includes('ENTITIES') && dxf.includes('EOF'), `${label}: DXF export invalid`);

  if (res.candidates.length >= 2) {
    assert.equal(
      areLayoutsStructurallyDistinct(res.candidates[0].model, res.candidates[1].model),
      true,
      `${label}: top 2 alternatives must be structurally distinct`
    );
    const cmp = compareCandidates(res.candidates[0], res.candidates[1]);
    assert.equal(cmp.candidateAId, res.candidates[0].id);
    assert.equal(cmp.candidateBId, res.candidates[1].id);
  }
}

describe('Milestone 4 — Full Architectural Regression & Quality Verification (9 Scenarios)', () => {
  it('1. Standard 30x40 independent house: single floor, 2BHK, road entrance, zero commercial/rental rooms', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 30;
    brief.land.depth = 40;
    brief.land.roadSide = 'south';
    brief.building.type = 'single_floor';
    brief.building.floors = 1;
    brief.rooms.bedrooms = 2;
    brief.rooms.bathrooms = 2;
    brief.rooms.parking = false;
    brief.parking.needCarParking = false;
    brief.rooms.study = false;
    brief.rooms.utility = false;
    brief.rooms.balcony = false;
    brief.rooms.gardenCourtyard = false;

    const res = generateLayoutCandidates(briefToGeneratorConfig(brief), 16, 4);
    assert.equal(res.ok, true);
    const best = res.candidates[0];
    verifyCanonicalPipeline(best, res, '30x40 independent');
    assert.equal(best.model.levels.length, 1);
    const g = best.model.levels[0];
    assert.equal(g.rooms.some((r) => r.type === 'shop'), false);
    assert.equal(g.rooms.filter((r) => r.type === 'bedroom' || r.type === 'master_bedroom').length, 2);
    const living = g.rooms.find((r) => r.type === 'living')!;
    assert.ok(touchesBoundarySide(living, res.plot, 'south'));
    assert.ok(g.openings.some((o) => o.roomId === living.id && o.side === 'south' && o.type === 'door'));
  });

  it('2. 30x40 duplex: 2 floors, aligned stairs, ground social / upper private zoning, distinct alternatives', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 30;
    brief.land.depth = 40;
    brief.land.roadSide = 'south';
    brief.building.type = 'duplex';
    brief.building.floors = 2;
    brief.rooms.bedrooms = 2;
    brief.rooms.bathrooms = 2;
    brief.rooms.parking = false;
    brief.parking.needCarParking = false;
    brief.rooms.study = false;
    brief.rooms.utility = false;
    brief.rooms.balcony = false;
    brief.rooms.gardenCourtyard = false;

    const res = generateLayoutCandidates(briefToGeneratorConfig(brief), 16, 4);
    assert.equal(res.ok, true);
    const best = res.candidates[0];
    verifyCanonicalPipeline(best, res, '30x40 duplex');
    assert.equal(best.model.levels.length, 2);
    assert.ok(best.model.levels[0].rooms.some((r) => r.type === 'living'));
    assert.ok(best.model.levels[1].rooms.some((r) => r.type === 'master_bedroom' || r.type === 'bedroom'));
  });

  it('3. 40x60 commercial-residential: shops with shutters, isolated foyer->stair, 3BHK upper', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 40;
    brief.land.depth = 60;
    brief.land.roadSide = 'south';
    brief.building.type = 'commercial_residential';
    brief.building.floors = 2;
    brief.building.shopCount = 2;
    brief.building.hasShutters = true;
    brief.building.independentResidentialEntry = true;
    brief.rooms.bedrooms = 3;

    const res = generateLayoutCandidates(briefToGeneratorConfig(brief), 16, 4);
    assert.equal(res.ok, true);
    const best = res.candidates[0];
    verifyCanonicalPipeline(best, res, '40x60 comm-res');

    const g = best.model.levels[0];
    const shops = g.rooms.filter((r) => r.type === 'shop');
    const foyer = g.rooms.find((r) => r.type === 'foyer')!;
    const stair = g.rooms.find((r) => r.type === 'staircase')!;
    assert.equal(shops.length, 2);
    for (const s of shops) {
      assert.ok(touchesBoundarySide(s, res.plot, 'south'));
      assert.ok(g.openings.some((o) => o.roomId === s.id && o.side === 'south' && o.type === 'shutter'));
    }
    const portals = buildPortalGraph(g);
    assert.ok(g.openings.some((o) => o.roomId === foyer.id && o.side === 'south' && o.type === 'door'));
    assert.ok(portals.get(foyer.id)?.has(stair.id), 'Foyer must connect via doorway to staircase');
    for (const s of shops) {
      assert.equal(portals.get(s.id)?.has(foyer.id) ?? false, false, 'Shop must not open into residential foyer');
      assert.equal(portals.get(s.id)?.has(stair.id) ?? false, false, 'Shop must not open into residential stair');
    }
  });

  it('4. Narrow commercial plot: pure commercial shops + shutters + lobby + service WC, zero residential rooms', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 28;
    brief.land.depth = 50;
    brief.land.roadSide = 'south';
    brief.building.type = 'commercial';
    brief.building.floors = 1;
    brief.building.shopCount = 1;
    brief.building.hasShutters = true;

    const res = generateLayoutCandidates(briefToGeneratorConfig(brief), 16, 4);
    assert.equal(res.ok, true);
    assert.equal(res.typologyPlan?.plotProfile.shapeClass, 'narrow');
    const best = res.candidates[0];
    verifyCanonicalPipeline(best, res, 'narrow commercial');

    const g = best.model.levels[0];
    assert.equal(g.rooms.filter((r) => r.type === 'shop').length, 1);
    assert.ok(g.rooms.some((r) => r.type === 'foyer'));
    assert.ok(g.rooms.some((r) => r.type === 'bathroom'));
    assert.equal(g.rooms.some((r) => r.type === 'living' || r.type === 'kitchen' || r.type === 'bedroom'), false);
    assert.equal(g.openings.filter((o) => o.type === 'shutter').length, 1);
  });

  it('5. Two-unit rental building: independent units via actual doorways, zero cross-unit doors', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 44;
    brief.land.depth = 55;
    brief.land.roadSide = 'south';
    brief.building.type = 'rental_portions';
    brief.building.floors = 2;
    brief.building.rentalUnitsPerFloor = 2;
    brief.rooms.parking = false;
    brief.parking.needCarParking = false;

    const res = generateLayoutCandidates(briefToGeneratorConfig(brief), 16, 4);
    assert.equal(res.ok, true);
    const best = res.candidates[0];
    verifyCanonicalPipeline(best, res, '2-unit rental');

    for (const lvl of best.model.levels) {
      const portals = buildPortalGraph(lvl);
      const hub = lvl.rooms.find((r) => r.type === 'staircase') ?? lvl.rooms.find((r) => r.type === 'foyer')!;
      for (const prefix of ['Unit 1', 'Unit 2']) {
        const unitRooms = lvl.rooms.filter((r) => r.name.startsWith(`${prefix} `));
        const uLiving = unitRooms.find((r) => r.type === 'living')!;
        assert.ok(portals.get(hub.id)?.has(uLiving.id), `${prefix} Living must connect to shared core via door`);
        for (const ur of unitRooms) {
          for (const nbId of portals.get(ur.id) ?? []) {
            const nb = lvl.rooms.find((x) => x.id === nbId);
            if (nb && nb.name.startsWith('Unit ') && !nb.name.startsWith(`${prefix} `)) {
              assert.fail(`Cross-unit door between ${ur.name} and ${nb.name}`);
            }
          }
        }
      }
    }
  });

  it('6. Large courtyard villa: usable open-to-sky courtyard bordering habitable rooms', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 50;
    brief.land.depth = 70;
    brief.land.roadSide = 'south';
    brief.building.type = 'villa';
    brief.building.floors = 2;
    brief.rooms.gardenCourtyard = true;
    brief.rooms.bedrooms = 3;

    const res = generateLayoutCandidates(briefToGeneratorConfig(brief), 16, 4);
    assert.equal(res.ok, true);
    const best = res.candidates[0];
    verifyCanonicalPipeline(best, res, 'courtyard villa');

    const g = best.model.levels[0];
    const court = g.rooms.find((r) => r.type === 'courtyard' || r.openToSky);
    assert.ok(court, 'Courtyard villa must contain an open-to-sky courtyard');
    assert.ok(Math.min(court.width, court.depth) >= 6, 'Courtyard min dimension must be >= 6 ft');
    const adj = buildLevelAdjacencies(g, 1.8);
    const bordersHabitable = adj.some((e) => {
      const otherId = e.roomA === court.id ? e.roomB : e.roomB === court.id ? e.roomA : null;
      if (!otherId) return false;
      const other = g.rooms.find((r) => r.id === otherId);
      return Boolean(other && ['living', 'dining', 'kitchen', 'master_bedroom', 'bedroom'].includes(other.type));
    });
    assert.equal(bordersHabitable, true, 'Courtyard must border habitable rooms');
  });

  it('7. Corner plot with two road frontages: primary road + exposed secondary flank entrance', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 40;
    brief.land.depth = 55;
    brief.land.roadSide = 'south';
    brief.land.plotCondition = 'corner';
    brief.building.type = 'duplex';
    brief.building.floors = 2;
    brief.rooms.bedrooms = 3;

    const res = generateLayoutCandidates(briefToGeneratorConfig(brief), 16, 4);
    assert.equal(res.ok, true);
    const best = res.candidates[0];
    verifyCanonicalPipeline(best, res, 'corner duplex');

    const g = best.model.levels[0];
    const flankDoor = g.openings.find((o) => {
      if (o.side !== 'east' && o.side !== 'west') return false;
      if (o.type !== 'door' && o.type !== 'sliding_door') return false;
      const owner = g.rooms.find((r) => r.id === o.roomId);
      return Boolean(
        owner &&
          touchesBoundarySide(owner, res.plot, o.side) &&
          getExposedRoomSides(owner, g.rooms, 1.5).some((e) => e.side === o.side)
      );
    });
    assert.ok(flankDoor, 'Corner plot must place secondary entrance on an exposed flank-boundary wall');
  });

  it('8. Irregular plot with approximation disclosure preserved in conflicts, validation & score', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 40;
    brief.land.depth = 60;
    brief.land.roadSide = 'south';
    brief.land.plotCondition = 'irregular';
    brief.building.type = 'duplex';
    brief.building.floors = 2;
    brief.rooms.bedrooms = 3;

    const res = generateLayoutCandidates(briefToGeneratorConfig(brief), 16, 4);
    assert.equal(res.ok, true);
    const best = res.candidates[0];
    verifyCanonicalPipeline(best, res, 'irregular duplex');
    assert.ok(res.conflicts.some((c) => c.detail.includes('inscribed rectangular')));
    assert.ok(best.validation.issues.some((i) => i.code === 'IRREGULAR_PLOT_APPROXIMATION' && i.severity === 'warning'));
    assert.ok(best.score.disclaimer.includes('approximated'));
  });

  it('9. Four road orientations (N/S/E/W): road-aligned primary entrances, valid geometry & DXF/BOQ', () => {
    const sides: Side[] = ['north', 'south', 'east', 'west'];
    for (const side of sides) {
      const brief = createDefaultConsultationBrief();
      brief.land.width = 40;
      brief.land.depth = 60;
      brief.land.roadSide = side;
      brief.building.type = 'duplex';
      brief.building.floors = 2;
      brief.rooms.bedrooms = 3;

      const res = generateLayoutCandidates(briefToGeneratorConfig(brief), 12, 2);
      assert.equal(res.ok, true, `Failed for roadSide=${side}`);
      const best = res.candidates[0];
      verifyCanonicalPipeline(best, res, `roadSide=${side}`);
      const g = best.model.levels[0];
      const hasRoadEntry = g.openings.some((o) => {
        if (o.side !== side || o.type !== 'door') return false;
        const owner = g.rooms.find((r) => r.id === o.roomId);
        return Boolean(owner && touchesBoundarySide(owner, res.plot, side));
      });
      assert.equal(hasRoadEntry, true, `Missing road-facing entrance on ${side} wall`);
    }
  });
});

describe('Milestone 5 — Score Propagation & Store/UI Consistency', () => {
  it('preserves metrics, typologyMetrics, weightRationale, referenceNotes & warnings through selectCandidate & applyConsultationOption', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 40;
    brief.land.depth = 60;
    brief.land.roadSide = 'south';
    brief.land.plotCondition = 'irregular';
    brief.building.type = 'commercial_residential';
    brief.building.floors = 2;
    brief.building.shopCount = 2;
    brief.rooms.bedrooms = 3;

    const res = generateLayoutCandidates(briefToGeneratorConfig(brief), 12, 3);
    assert.equal(res.ok, true);
    assert.ok(res.candidates.length >= 2);

    // 1. toLayoutScore preserves full ScoreBreakdown fields
    const mapped = toLayoutScore(res.candidates[0], res.candidatesEvaluated, res.algorithm);
    assert.equal(mapped.overall, res.candidates[0].score.overall);
    assert.equal(mapped.metrics?.length, 8);
    assert.equal(mapped.typology, 'commercial_residential');
    assert.ok(mapped.weightRationale?.includes('Commercial-residential'));
    assert.ok((mapped.referenceNotes?.length ?? 0) >= 1);
    assert.ok(mapped.validationWarnings?.some((w) => w.code === 'IRREGULAR_PLOT_APPROXIMATION'));

    // 2. selectCandidate forwards the exact selected candidate's full score into lastScore
    useHouseStore.setState({ candidates: res.candidates, selectedCandidateId: res.candidates[0].id });
    const alt = res.candidates[1];
    useHouseStore.getState().selectCandidate(alt.id);
    const afterSelect = useHouseStore.getState().lastScore;
    assert.equal(afterSelect.overall, alt.score.overall);
    assert.deepEqual(afterSelect.metrics, alt.score.metrics);
    assert.equal(afterSelect.weightRationale, alt.score.weightRationale);
    assert.deepEqual(afterSelect.referenceNotes, alt.score.referenceNotes);

    // 3. selectConsultationOption forwards the exact option's full score into lastScore
    useHouseStore.setState({ consultationBrief: brief });
    useHouseStore.getState().generateConsultationDesigns();
    const opts = useHouseStore.getState().consultationOptions;
    assert.ok(opts.length >= 1);
    const chosen = opts[0];
    useHouseStore.getState().selectConsultationOption(chosen.id, 'studio');
    const afterConsult = useHouseStore.getState().lastScore;
    assert.equal(afterConsult.overall, chosen.candidate.score.overall);
    assert.deepEqual(afterConsult.metrics, chosen.candidate.score.metrics);
    assert.equal(afterConsult.weightRationale, chosen.candidate.score.weightRationale);
    assert.deepEqual(afterConsult.referenceNotes, chosen.candidate.score.referenceNotes);
    assert.ok(afterConsult.validationWarnings?.some((w) => w.code === 'IRREGULAR_PLOT_APPROXIMATION'));
  });
});

describe('Milestone 6 — Core Spatial Packing, Proportions & Narrow-Plot Corrections', () => {
  function assertServiceRoomProportions(res: LayoutGenerationResult, label: string) {
    const best = res.candidates[0];
    verifyCanonicalPipeline(best, res, label);
    for (const lvl of best.model.levels) {
      for (const r of lvl.rooms) {
        if (r.type === 'bathroom' || r.type === 'utility' || r.type === 'pooja') {
          const aspect = Math.max(r.width, r.depth) / Math.max(0.5, Math.min(r.width, r.depth));
          assert.ok(aspect <= 2.6, `${label}: ${r.name} aspect ${aspect.toFixed(2)} exceeds 2.6:1`);
          if (r.type === 'bathroom') {
            assert.ok(r.width * r.depth <= 120, `${label}: ${r.name} area ${Math.round(r.width * r.depth)} exceeds 120 sq.ft`);
          }
        }
      }
    }
  }

  it('generates valid 30x40 single-floor & 30x40 duplex with default consultation brief', () => {
    const sf = createDefaultConsultationBrief();
    sf.land.width = 30;
    sf.land.depth = 40;
    sf.land.roadSide = 'south';
    sf.building.type = 'single_floor';
    sf.building.floors = 1;
    sf.rooms.bedrooms = 2;
    sf.rooms.bathrooms = 2;
    const sfRes = generateLayoutCandidates(briefToGeneratorConfig(sf), 16, 3);
    assert.equal(sfRes.ok, true);
    assertServiceRoomProportions(sfRes, '30x40 single-floor default');

    const dup = createDefaultConsultationBrief();
    dup.land.width = 30;
    dup.land.depth = 40;
    dup.land.roadSide = 'south';
    dup.building.type = 'duplex';
    dup.building.floors = 2;
    dup.rooms.bedrooms = 2;
    dup.rooms.bathrooms = 2;
    const dupRes = generateLayoutCandidates(briefToGeneratorConfig(dup), 16, 3);
    assert.equal(dupRes.ok, true);
    assertServiceRoomProportions(dupRes, '30x40 duplex default');
  });

  it('generates valid 25x50 and 25x60 narrow residential layouts (including 3BHK) using linear_narrow strategy', () => {
    for (const [depth, beds] of [[50, 2], [60, 2], [60, 3]] as const) {
      const b = createDefaultConsultationBrief();
      b.land.width = 25;
      b.land.depth = depth;
      b.land.roadSide = 'south';
      b.building.type = 'duplex';
      b.building.floors = 2;
      b.rooms.bedrooms = beds;
      b.rooms.bathrooms = beds;

      const res = generateLayoutCandidates(briefToGeneratorConfig(b), 16, 3);
      assert.equal(res.ok, true, `25x${depth} ${beds}BHK narrow plot must succeed`);
      assert.equal(res.typologyPlan?.plotProfile.shapeClass, 'narrow');
      assertServiceRoomProportions(res, `25x${depth} ${beds}BHK narrow`);
    }

    // 20x40 2BHK duplex is genuinely over-constrained on 15x33 buildable footprint; verify clear conflict + actionable guidance
    const tight = createDefaultConsultationBrief();
    tight.land.width = 20;
    tight.land.depth = 40;
    tight.land.roadSide = 'south';
    tight.building.type = 'duplex';
    tight.building.floors = 2;
    tight.rooms.bedrooms = 2;
    tight.rooms.bathrooms = 2;
    const tightRes = generateLayoutCandidates(briefToGeneratorConfig(tight), 16, 3);
    assert.equal(tightRes.ok, false);
    assert.ok(tightRes.conflicts.some((c) => c.code === 'NO_VALID_CANDIDATE' && /Narrow frontage/i.test(c.suggestion)));
  });

  it('keeps service and secondary rooms well-proportioned across 40x60 mixed-use, 50x70 villa, and 40x55 rental', () => {
    const mixed = createDefaultConsultationBrief();
    mixed.land.width = 40;
    mixed.land.depth = 60;
    mixed.land.roadSide = 'south';
    mixed.building.type = 'commercial_residential';
    mixed.building.floors = 2;
    mixed.building.shopCount = 2;
    mixed.rooms.bedrooms = 3;
    const mixedRes = generateLayoutCandidates(briefToGeneratorConfig(mixed), 16, 3);
    assert.equal(mixedRes.ok, true);
    assertServiceRoomProportions(mixedRes, '40x60 mixed-use');

    const villa = createDefaultConsultationBrief();
    villa.land.width = 50;
    villa.land.depth = 70;
    villa.land.roadSide = 'south';
    villa.building.type = 'villa';
    villa.building.floors = 2;
    villa.rooms.gardenCourtyard = true;
    villa.rooms.bedrooms = 3;
    const villaRes = generateLayoutCandidates(briefToGeneratorConfig(villa), 16, 3);
    assert.equal(villaRes.ok, true);
    assertServiceRoomProportions(villaRes, '50x70 villa');
    for (const lvl of villaRes.candidates[0].model.levels) {
      for (const r of lvl.rooms) {
        if (r.type === 'bedroom') {
          assert.ok(r.width * r.depth <= 320, `50x70 villa ${r.name} area ${Math.round(r.width * r.depth)} must stay <= 320 sq.ft`);
        }
      }
    }

    const rental = createDefaultConsultationBrief();
    rental.land.width = 40;
    rental.land.depth = 55;
    rental.land.roadSide = 'south';
    rental.building.type = 'rental_portions';
    rental.building.floors = 2;
    rental.building.rentalUnitsPerFloor = 2;
    const rentalRes = generateLayoutCandidates(briefToGeneratorConfig(rental), 16, 3);
    assert.equal(rentalRes.ok, true);
    assertServiceRoomProportions(rentalRes, '40x55 rental');
  });

  it('keeps optional consultation defaults off, surfaces area implications, and categorizes proportion warnings', () => {
    const def = createDefaultConsultationBrief();
    assert.equal(def.rooms.parking, false);
    assert.equal(def.rooms.study, false);
    assert.equal(def.rooms.utility, false);
    assert.equal(def.rooms.balcony, false);
    assert.equal(def.rooms.gardenCourtyard, false);

    const followUps = getActiveFollowUps(def);
    for (const id of ['opt-parking', 'opt-utility', 'opt-study', 'opt-balcony', 'opt-courtyard']) {
      const f = followUps.find((item) => item.id === id);
      assert.ok(f, `Expected progressive optional follow-up ${id}`);
      assert.ok(/sq\.ft/i.test(f.reason), `${id} should communicate area implications`);
    }

    // Verify validator distinguishes functional concerns (elongated bath) from architectural quality warnings (oversized guest suite)
    const sf = createDefaultConsultationBrief();
    sf.land.width = 40;
    sf.land.depth = 50;
    sf.land.roadSide = 'south';
    sf.building.type = 'single_floor';
    sf.building.floors = 1;
    sf.rooms.bedrooms = 2;
    sf.rooms.bathrooms = 2;
    const cfg = briefToGeneratorConfig(sf);
    const res = generateLayoutCandidates(cfg, 16, 3);
    assert.equal(res.ok, true);
    const mutated = structuredClone(res.candidates[0].model);
    const bath = mutated.levels[0].rooms.find((r) => r.type === 'bathroom');
    const bed = mutated.levels[0].rooms.find((r) => r.type === 'bedroom');
    assert.ok(bath && bed);
    bath.width = 4.5;
    bath.depth = 18; // 4:1 elongated bathroom -> functional warning
    bed.width = 25;
    bed.depth = 16; // 400 sq.ft guest bedroom -> architectural_quality warning
    const val = validateCandidate(mutated, res.plot, res.program, cfg);
    assert.ok(val.issues.some((i) => i.code === 'POOR_PROPORTION' && i.category === 'functional' && i.roomId === bath.id));
    assert.ok(val.issues.some((i) => i.code === 'POOR_PROPORTION' && i.category === 'architectural_quality' && i.roomId === bed.id));

    // Verify rooms.parking toggle alone propagates includeParking: true
    const withParking = createDefaultConsultationBrief();
    withParking.rooms.parking = true;
    assert.equal(briefToGeneratorConfig(withParking).includeParking, true);

    // Verify bedrooms and bathrooms never require passing through a kitchen across 30x40 1F, 25x50 2F, 25x60 3BHK 2F, and 50x70 villa
    for (const [pw, pd, btype, floors, beds, gc] of [
      [30, 40, 'single_floor', 1, 2, false],
      [25, 50, 'duplex', 2, 2, false],
      [25, 60, 'duplex', 2, 3, false],
      [50, 70, 'villa', 2, 3, true],
    ] as const) {
      const b = createDefaultConsultationBrief();
      b.land.width = pw;
      b.land.depth = pd;
      b.land.roadSide = 'south';
      b.building.type = btype;
      b.building.floors = floors;
      b.rooms.bedrooms = beds;
      b.rooms.bathrooms = beds;
      b.rooms.gardenCourtyard = gc;
      const gRes = generateLayoutCandidates(briefToGeneratorConfig(b), 16, 3);
      assert.equal(gRes.ok, true, `${pw}x${pd} ${btype} must succeed`);
      const bestCand = gRes.candidates[0];
      verifyCanonicalPipeline(bestCand, gRes, `M6.2 ${pw}x${pd} ${btype}`);
      assert.equal(bestCand.validation.stats.walkthroughBedrooms.length, 0, `${pw}x${pd} ${btype} must have 0 walkthrough/kitchen-pass-through bedrooms`);
      for (const lvl of bestCand.model.levels) {
        const portals = buildPortalGraph(lvl);
        for (const r of lvl.rooms) {
          if (r.type === 'master_bedroom') {
            assert.ok(r.width * r.depth <= 420, `${pw}x${pd} ${r.name} area ${Math.round(r.width * r.depth)} must stay <= 420 sq.ft`);
          }
          if (r.type !== 'bathroom') continue;
          const neighbors = Array.from(portals.get(r.id) ?? []).map((id) => lvl.rooms.find((x) => x.id === id));
          assert.equal(neighbors.some((n) => n?.type === 'kitchen'), false, `${pw}x${pd} ${r.name} must not open into kitchen`);
          assert.equal(neighbors.some((n) => n?.openToSky), false, `${pw}x${pd} ${r.name} must not open only into open-to-sky void`);
        }
      }
    }
  });
  it('Milestone 6.3 — verifies openings, windows, furniture clearances, and critical score capping across Scenarios A-E', () => {
    const scenarios = [
      { label: 'A 30x40 1F', w: 30, d: 40, type: 'single_floor', floors: 1, beds: 2, gc: false },
      { label: 'B 25x50 2F', w: 25, d: 50, type: 'duplex', floors: 2, beds: 2, gc: false },
      { label: 'C 25x60 3BHK', w: 25, d: 60, type: 'duplex', floors: 2, beds: 3, gc: false },
      { label: 'D 30x40 2F', w: 30, d: 40, type: 'duplex', floors: 2, beds: 2, gc: false },
      { label: 'E 50x70 villa', w: 50, d: 70, type: 'villa', floors: 2, beds: 3, gc: true },
    ] as const;

    for (const sc of scenarios) {
      const b = createDefaultConsultationBrief();
      b.land.width = sc.w;
      b.land.depth = sc.d;
      b.land.roadSide = 'south';
      b.building.type = sc.type;
      b.building.floors = sc.floors;
      b.rooms.bedrooms = sc.beds;
      b.rooms.bathrooms = sc.beds;
      b.rooms.gardenCourtyard = sc.gc;
      const cfg = briefToGeneratorConfig(b);
      const res = generateLayoutCandidates(cfg, 16, 3);
      assert.equal(res.ok, true, `${sc.label} must generate valid candidates`);
      const best = res.candidates[0];
      verifyCanonicalPipeline(best, res, sc.label);

      // Ground floor must have a road-facing entrance door
      const gLvl = best.model.levels[0];
      const hasRoadEntry = gLvl.openings.some((o) => {
        if (o.side !== 'south' || (o.type !== 'door' && o.type !== 'sliding_door')) return false;
        const owner = gLvl.rooms.find((r) => r.id === o.roomId);
        return owner ? touchesBoundarySide(owner, res.plot, 'south') : false;
      });
      assert.equal(hasRoadEntry, true, `${sc.label} must have a road-facing entrance`);

      // Furniture must fit within room bounds and kitchen island must respect clearance
      for (const lvl of best.model.levels) {
        for (const f of lvl.furniture) {
          const rm = lvl.rooms.find((r) => r.id === f.roomId);
          assert.ok(rm, `${sc.label}: furniture ${f.id} must reference existing room`);
          assert.ok(f.width <= rm.width && f.depth <= rm.depth, `${sc.label}: ${f.type} must fit inside ${rm.name}`);
          if (f.type === 'island') {
            assert.ok(rm.width >= 11.5 && rm.depth >= 11.0, `${sc.label}: kitchen island requires >= 11.5x11 ft`);
          }
        }
      }
    }

    // Critical validation failure must cap overall score <= 49
    const b = createDefaultConsultationBrief();
    b.land.width = 30;
    b.land.depth = 40;
    b.land.roadSide = 'south';
    b.building.type = 'single_floor';
    b.building.floors = 1;
    b.rooms.bedrooms = 2;
    b.rooms.bathrooms = 2;
    const cfg = briefToGeneratorConfig(b);
    const res = generateLayoutCandidates(cfg, 16, 3);
    assert.equal(res.ok, true);
    const broken = structuredClone(res.candidates[0].model);
    broken.levels[0].rooms[0].x = -5; // force OUT_OF_BOUNDS critical failure
    const val = validateCandidate(broken, res.plot, res.program, cfg);
    assert.equal(val.valid, false);
    const sc = scoreCandidate(broken, res.plot, cfg.goal, val, res.typologyPlan, cfg);
    assert.ok(sc.overall <= 49, `Expected critical failure score <= 49, got ${sc.overall}`);

    // Milestone 6.3.1: window on internal partition & overlapping openings must fail validation
    const winBad = structuredClone(res.candidates[0].model);
    const dining = winBad.levels[0].rooms.find((r) => r.type === 'dining');
    assert.ok(dining);
    winBad.levels[0].openings.push({
      id: 'bad-int-win',
      type: 'window',
      roomId: dining.id,
      side: 'north',
      offset: 0.5,
      width: 3.0,
      height: 4.0,
      sillHeight: 3.0,
    });
    const winVal = validateCandidate(winBad, res.plot, res.program, cfg);
    assert.equal(winVal.valid, false);
    assert.ok(winVal.issues.some((i) => i.code === 'OPENING_INVALID' && i.openingId === 'bad-int-win'));

    // Overlapping openings on the same wall must fail validation
    const overlapBad = structuredClone(res.candidates[0].model);
    const existingOp = overlapBad.levels[0].openings[0];
    overlapBad.levels[0].openings.push({ ...existingOp, id: 'dup-overlap-op' });
    const overlapVal = validateCandidate(overlapBad, res.plot, res.program, cfg);
    assert.equal(overlapVal.valid, false);
    assert.ok(overlapVal.issues.some((i) => i.code === 'OPENING_INVALID' && i.openingId === 'dup-overlap-op'));

    // Door-swing vs furniture collision & short stair span trigger functional warnings
    const swingBad = structuredClone(res.candidates[0].model);
    const living = swingBad.levels[0].rooms.find((r) => r.type === 'living');
    const livingDoor = swingBad.levels[0].openings.find((o) => o.roomId === living?.id && o.type === 'door');
    assert.ok(living && livingDoor);
    swingBad.levels[0].furniture.push({
      id: 'blocking-sofa',
      type: 'sofa',
      roomId: living.id,
      relX: livingDoor.side === 'south' ? livingDoor.offset : 0.5,
      relY: livingDoor.side === 'south' ? 0.92 : 0.5,
      width: 5.0,
      depth: 3.0,
      rotation: 0,
    });
    const swingVal = validateCandidate(swingBad, res.plot, res.program, cfg);
    assert.ok(swingVal.issues.some((i) => i.severity === 'warning' && i.category === 'functional' && i.openingId === livingDoor.id));
  });
});
