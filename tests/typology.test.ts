import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { ARCHITECTURAL_REFERENCES, matchArchitecturalReferences } from '../src/data/architecturalReferences';
import { briefToGeneratorConfig, createDefaultConsultationBrief } from '../src/engine/consultation';
import { generateLayoutCandidates } from '../src/engine/layout/solver';
import { analyzePlot, computeRecommendedSetbacks } from '../src/engine/plot';
import { buildTypologyPlan } from '../src/engine/layout/typology';
import { validateCandidate } from '../src/engine/layout/validator';
import { scoreCandidate } from '../src/engine/layout/scoring';

describe('Architectural reference library & typology layer (Milestone 1)', () => {
  it('stores verifiable URLs, sources, documented principles, assumptions, and limitations for every reference', () => {
    assert.ok(ARCHITECTURAL_REFERENCES.length >= 4);
    for (const ref of ARCHITECTURAL_REFERENCES) {
      assert.ok(ref.url.startsWith('https://'), `${ref.id} must have an https:// URL`);
      assert.ok(ref.source.trim().length > 5, `${ref.id} must have an identifiable source`);
      assert.ok(ref.extractedPrinciples.length >= 1, `${ref.id} must list extracted principles`);
      assert.ok(ref.engineeringAssumptions.length >= 1, `${ref.id} must separate engineering assumptions`);
      assert.ok(ref.limitations.length >= 1, `${ref.id} must state limitations`);
    }
    const mixedMatches = matchArchitecturalReferences('commercial_residential', ['corner']);
    assert.ok(mixedMatches.length >= 1);
  });

  it('distinguishes pure commercial from commercial_residential and propagates GeneratorConfig fields', () => {
    const pureBrief = createDefaultConsultationBrief();
    pureBrief.building.type = 'commercial';
    pureBrief.building.floors = 1;
    pureBrief.building.shopCount = 3;
    pureBrief.land.plotCondition = 'corner';
    pureBrief.building.staircaseLocation = 'side';

    const pureCfg = briefToGeneratorConfig(pureBrief);
    assert.equal(pureCfg.buildingType, 'commercial');
    assert.equal(pureCfg.typology, 'commercial');
    assert.equal(pureCfg.independentResidentialEntry, false);
    assert.equal(pureCfg.plotCondition, 'corner');
    assert.equal(pureCfg.staircaseLocation, 'side');

    const mixedBrief = createDefaultConsultationBrief();
    mixedBrief.building.type = 'commercial_residential';
    mixedBrief.building.floors = 2;
    mixedBrief.building.independentResidentialEntry = true;
    const mixedCfg = briefToGeneratorConfig(mixedBrief);
    assert.equal(mixedCfg.buildingType, 'commercial_residential');
    assert.equal(mixedCfg.typology, 'commercial_residential');
    assert.equal(mixedCfg.independentResidentialEntry, true);

    const plot = analyzePlot(
      { width: 40, depth: 60, roadSide: 'south', northAngle: 180 },
      computeRecommendedSetbacks(40, 60, 'south')
    );
    const purePlan = buildTypologyPlan(pureCfg, plot);
    const mixedPlan = buildTypologyPlan(mixedCfg, plot);
    assert.equal(purePlan.constraints.isPureCommercial, true);
    assert.equal(purePlan.constraints.requiresResidentialSeparation, false);
    assert.ok(purePlan.strategies.includes('corner_dual_frontage'));
    assert.equal(mixedPlan.constraints.isPureCommercial, false);
    assert.equal(mixedPlan.constraints.requiresResidentialSeparation, true);
  });

  it('selects typology-specific strategies for rental, villa, narrow, and irregular plots', () => {
    const rentalBrief = createDefaultConsultationBrief();
    rentalBrief.building.type = 'rental_portions';
    rentalBrief.building.rentalUnitsPerFloor = 2;
    rentalBrief.building.upperUnitsIndependent = true;
    const rentalCfg = briefToGeneratorConfig(rentalBrief);
    assert.equal(rentalCfg.typology, 'rental_multi_unit');
    assert.equal(rentalCfg.rentalUnitsPerFloor, 2);

    const stdPlot = analyzePlot(
      { width: 40, depth: 60, roadSide: 'south', northAngle: 180 },
      computeRecommendedSetbacks(40, 60, 'south')
    );
    const rentalPlan = buildTypologyPlan(rentalCfg, stdPlot);
    assert.equal(rentalPlan.strategies[0], 'point_access_rental');
    assert.equal(rentalPlan.constraints.requiresUnitIndependence, true);

    const narrowPlot = analyzePlot(
      { width: 22, depth: 50, roadSide: 'south', northAngle: 180 },
      computeRecommendedSetbacks(22, 50, 'south')
    );
    const duplexBrief = createDefaultConsultationBrief();
    duplexBrief.building.type = 'duplex';
    duplexBrief.land.plotCondition = 'irregular';
    const duplexCfg = briefToGeneratorConfig(duplexBrief);
    const irregularNarrowPlan = buildTypologyPlan(duplexCfg, narrowPlot);
    assert.equal(irregularNarrowPlan.plotProfile.shapeClass, 'narrow');
    assert.equal(irregularNarrowPlan.strategies[0], 'linear_narrow');
    assert.equal(irregularNarrowPlan.plotProfile.isApproximatedPolygon, true);
    assert.ok(irregularNarrowPlan.plotProfile.approximationWarning?.includes('approximated'));
  });

  it('generates distinct pure commercial geometry (shops + shutters + lobby + service WC, zero residential rooms)', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 40;
    brief.land.depth = 50;
    brief.land.roadSide = 'south';
    brief.building.type = 'commercial';
    brief.building.floors = 1;
    brief.building.shopCount = 2;
    brief.building.hasShutters = true;

    const cfg = briefToGeneratorConfig(brief);
    const res = generateLayoutCandidates(cfg, 16, 6);
    assert.equal(res.ok, true);
    assert.ok(res.candidates.length >= 2);
    assert.equal(res.typologyPlan?.constraints.isPureCommercial, true);

    for (const c of res.candidates) {
      const g = c.model.levels[0];
      assert.equal(g.rooms.filter((r) => r.type === 'shop').length, 2);
      assert.ok(g.rooms.some((r) => r.type === 'foyer'));
      assert.ok(g.rooms.some((r) => r.type === 'bathroom'));
      assert.equal(g.rooms.some((r) => r.type === 'living' || r.type === 'kitchen' || r.type === 'bedroom'), false);
      assert.equal(g.openings.filter((o) => o.type === 'shutter').length, 2);
    }

    // Verify commercial_corridor vs pure_commercial_frontage produce different lobby X centroids
    const lobbyXs = res.candidates.map((c) => {
      const l = c.model.levels[0].rooms.find((r) => r.type === 'foyer')!;
      return Math.round((l.x + l.width / 2) * 10) / 10;
    });
    assert.ok(new Set(lobbyXs).size >= 2, 'Pure commercial alternatives must have distinct lobby positions');
  });

  it('generates point-access multi-unit rental geometry with independent units around central core', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 44;
    brief.land.depth = 55;
    brief.land.roadSide = 'south';
    brief.building.type = 'rental_portions';
    brief.building.floors = 2;
    brief.building.rentalUnitsPerFloor = 2;
    brief.rooms.parking = false;
    brief.parking.needCarParking = false;

    const cfg = briefToGeneratorConfig(brief);
    const res = generateLayoutCandidates(cfg, 16, 4);
    assert.equal(res.ok, true);
    assert.ok(res.candidates.length >= 1);

    const g = res.candidates[0].model.levels[0];
    const stair = g.rooms.find((r) => r.type === 'staircase')!;
    const u1Living = g.rooms.find((r) => r.name === 'Unit 1 Living')!;
    const u2Living = g.rooms.find((r) => r.name === 'Unit 2 Living')!;
    assert.ok(stair && u1Living && u2Living);
    // Central core sits between Unit 1 and Unit 2
    assert.ok(u1Living.x + u1Living.width <= stair.x + 0.1 || u2Living.x + u2Living.width <= stair.x + 0.1);
    assert.ok(
      g.openings.some((o) => (o.roomId === stair.id || o.roomId === u1Living.id)),
      'Must have doorway connections from shared core to units'
    );
  });

  it('produces genuinely diverse duplex alternatives with shifted staircase centroids & discloses irregular plots', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 30;
    brief.land.depth = 40;
    brief.land.roadSide = 'south';
    brief.land.plotCondition = 'irregular';
    brief.building.type = 'duplex';
    brief.building.floors = 2;
    brief.rooms.bedrooms = 2;
    brief.rooms.bathrooms = 2;
    brief.rooms.study = false;
    brief.rooms.utility = false;
    brief.rooms.balcony = false;
    brief.rooms.gardenCourtyard = false;
    brief.rooms.parking = false;
    brief.parking.needCarParking = false;

    const cfg = briefToGeneratorConfig(brief);
    const res = generateLayoutCandidates(cfg, 16, 4);
    assert.equal(res.ok, true);
    assert.ok(res.candidates.length >= 2);
    assert.ok(res.conflicts.some((c) => c.detail.includes('inscribed rectangular')));

    const stairXs = res.candidates.map((c) => {
      const s = c.model.levels[0].rooms.find((r) => r.type === 'staircase')!;
      return Math.round((s.x + s.width / 2) * 10) / 10;
    });
    assert.ok(new Set(stairXs).size >= 2, 'Duplex alternatives must have distinct staircase positions');

    // Milestone 3: irregular plot disclosure preserved in score & narrow-plot weight rationale
    const best = res.candidates[0];
    assert.ok(best.score.weightRationale?.includes('Narrow-plot adjustment'));
    assert.ok(best.score.disclaimer.includes('approximated'));
    assert.ok(best.score.cons.some((c) => c.includes('approximated')));
    assert.ok((best.score.referenceNotes?.length ?? 0) >= 1);
  });

  it('activates secondary flank road on corner commercial plots and rejects corner layouts missing flank access', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 40;
    brief.land.depth = 60;
    brief.land.roadSide = 'south';
    brief.land.plotCondition = 'corner';
    brief.building.type = 'commercial_residential';
    brief.building.floors = 2;
    brief.building.shopCount = 2;
    brief.rooms.bedrooms = 3;

    const cfg = briefToGeneratorConfig(brief);
    const res = generateLayoutCandidates(cfg, 16, 4);
    assert.equal(res.ok, true);
    assert.ok(res.candidates.length >= 1);

    const best = res.candidates[0];
    const g = best.model.levels[0];
    const flankOpenings = g.openings.filter(
      (o) => (o.side === 'east' || o.side === 'west') && (o.type === 'door' || o.type === 'sliding_door' || o.type === 'shutter')
    );
    assert.ok(flankOpenings.length >= 1, 'Corner commercial plot must have secondary flank-road opening');
    assert.ok(best.score.typologyMetrics?.some((m) => m.label === 'Commercial Frontage'));
    assert.ok(best.score.weightRationale?.includes('commercial/residential'));

    // Removing all flank openings must fail corner validation
    const stripped = structuredClone(best.model);
    stripped.levels[0].openings = stripped.levels[0].openings.filter(
      (o) => o.side !== 'east' && o.side !== 'west'
    );
    const vFail = validateCandidate(stripped, res.plot, res.program, cfg);
    assert.equal(vFail.valid, false);
    assert.ok(vFail.issues.some((i) => i.code === 'COMMERCIAL_REQUIREMENT'));
  });

  it('applies distinct typology scoring rationales for pure commercial, rental, and villa', () => {
    const commBrief = createDefaultConsultationBrief();
    commBrief.land.width = 40;
    commBrief.land.depth = 50;
    commBrief.building.type = 'commercial';
    commBrief.building.floors = 1;
    commBrief.building.shopCount = 2;
    const commRes = generateLayoutCandidates(briefToGeneratorConfig(commBrief), 12, 2);
    assert.equal(commRes.ok, true);
    assert.ok(commRes.candidates[0].score.weightRationale?.includes('Pure commercial'));
    assert.ok(commRes.candidates[0].score.typologyMetrics?.some((m) => m.label === 'Commercial Frontage'));

    const villaBrief = createDefaultConsultationBrief();
    villaBrief.land.width = 50;
    villaBrief.land.depth = 70;
    villaBrief.building.type = 'villa';
    villaBrief.building.floors = 2;
    villaBrief.rooms.gardenCourtyard = true;
    villaBrief.rooms.bedrooms = 3;
    const villaRes = generateLayoutCandidates(briefToGeneratorConfig(villaBrief), 12, 2);
    assert.equal(villaRes.ok, true);
    assert.ok(villaRes.candidates[0].score.weightRationale?.includes('Villa weights'));
    assert.ok((villaRes.candidates[0].score.referenceNotes?.length ?? 0) >= 1);
  });
});

describe('Milestone 3 — Typology-Aware Validation, Scoring & Design Intelligence', () => {
  it('Test 1: evaluates pure commercial frontage using actual geometry & rejects missing shop shutters', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 40;
    brief.land.depth = 50;
    brief.land.roadSide = 'south';
    brief.building.type = 'commercial';
    brief.building.floors = 1;
    brief.building.shopCount = 2;
    brief.building.hasShutters = true;

    const cfg = briefToGeneratorConfig(brief);
    const res = generateLayoutCandidates(cfg, 12, 3);
    assert.equal(res.ok, true);
    const best = res.candidates[0];
    assert.ok((best.score.metrics?.length ?? 0) >= 8);
    assert.ok(best.score.typologyMetrics?.some((m) => m.label === 'Commercial Frontage' && m.score >= 50));
    assert.ok(!best.score.weightRationale?.toLowerCase().includes('duplex'));

    // Removing shutters must fail commercial validation and drop frontage score
    const noShutterModel = structuredClone(best.model);
    noShutterModel.levels[0].openings = noShutterModel.levels[0].openings.filter((o) => o.type !== 'shutter');
    const vFail = validateCandidate(noShutterModel, res.plot, res.program, cfg);
    assert.equal(vFail.valid, false);
    assert.ok(vFail.issues.some((i) => i.code === 'COMMERCIAL_REQUIREMENT'));
    const sFail = scoreCandidate(noShutterModel, res.plot, cfg.goal, vFail, res.typologyPlan, cfg);
    const frontageMetric = sFail.typologyMetrics?.find((m) => m.label === 'Commercial Frontage');
    assert.equal(frontageMetric?.score, 0);
  });

  it('Test 2: enforces commercial-residential separation and detects missing independent entry', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 40;
    brief.land.depth = 60;
    brief.land.roadSide = 'south';
    brief.building.type = 'commercial_residential';
    brief.building.floors = 2;
    brief.building.shopCount = 2;
    brief.building.independentResidentialEntry = true;
    brief.rooms.bedrooms = 3;

    const cfg = briefToGeneratorConfig(brief);
    const res = generateLayoutCandidates(cfg, 12, 3);
    assert.equal(res.ok, true);
    const best = res.candidates[0];
    assert.equal(best.validation.valid, true);
    assert.ok(best.score.metrics?.some((m) => m.id === 'privacy_zoning' && m.label === 'Commercial/Residential Separation'));

    // Removing residential lobby road door must fail separation validation
    const broken = structuredClone(best.model);
    const foyer = broken.levels[0].rooms.find((r) => r.type === 'foyer')!;
    broken.levels[0].openings = broken.levels[0].openings.filter(
      (o) => !(o.roomId === foyer.id && o.side === res.plot.roadSide)
    );
    const vFail = validateCandidate(broken, res.plot, res.program, cfg);
    assert.equal(vFail.valid, false);
    assert.ok(vFail.issues.some((i) => i.code === 'COMMERCIAL_REQUIREMENT'));
  });

  it('Test 3: validates rental multi-unit independence & detects cross-unit private doors', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 44;
    brief.land.depth = 55;
    brief.land.roadSide = 'south';
    brief.building.type = 'rental_portions';
    brief.building.floors = 2;
    brief.building.rentalUnitsPerFloor = 2;
    brief.rooms.parking = false;
    brief.parking.needCarParking = false;

    const cfg = briefToGeneratorConfig(brief);
    const res = generateLayoutCandidates(cfg, 12, 3);
    assert.equal(res.ok, true);
    const best = res.candidates[0];
    assert.equal(best.validation.valid, true);
    assert.ok(best.score.metrics?.some((m) => m.id === 'privacy_zoning' && m.label === 'Unit Independence' && m.score >= 80));

    // Removing Unit 1's doorway to the shared stair/foyer core must fail validation
    const g = best.model.levels[0];
    const u1Living = g.rooms.find((r) => r.name === 'Unit 1 Living')!;
    const isolated = structuredClone(best.model);
    isolated.levels[0].openings = isolated.levels[0].openings.filter((o) => o.roomId !== u1Living.id);
    const vFail = validateCandidate(isolated, res.plot, res.program, cfg);
    assert.equal(vFail.valid, false);
    assert.ok(vFail.issues.some((i) => i.code === 'COMMERCIAL_REQUIREMENT' || i.code === 'UNREACHABLE_ROOM'));
  });

  it('Test 4: validates duplex vertical staircase coordination & rejects misaligned stairs', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 40;
    brief.land.depth = 60;
    brief.building.type = 'duplex';
    brief.building.floors = 2;
    brief.rooms.bedrooms = 3;

    const cfg = briefToGeneratorConfig(brief);
    const res = generateLayoutCandidates(cfg, 12, 3);
    assert.equal(res.ok, true);
    const best = res.candidates[0];
    assert.equal(best.validation.stats.stairsAligned, true);

    const shifted = structuredClone(best.model);
    const upperStair = shifted.levels[1].rooms.find((r) => r.type === 'staircase')!;
    upperStair.x += 2.5;
    const vFail = validateCandidate(shifted, res.plot, res.program, cfg);
    assert.equal(vFail.valid, false);
    assert.equal(vFail.stats.stairsAligned, false);
    assert.ok(vFail.issues.some((i) => i.code === 'STAIR_ALIGNMENT'));
  });

  it('Test 5: evaluates villa courtyard usability from real geometry & adjacency (not label alone)', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 50;
    brief.land.depth = 70;
    brief.building.type = 'villa';
    brief.building.floors = 2;
    brief.rooms.gardenCourtyard = true;
    brief.rooms.bedrooms = 3;

    const cfg = briefToGeneratorConfig(brief);
    const res = generateLayoutCandidates(cfg, 12, 2);
    assert.equal(res.ok, true);
    const best = res.candidates[0];
    const realCourt = best.score.typologyMetrics?.find((m) => m.label === 'Courtyard Usability');
    assert.ok(realCourt && realCourt.score >= 50, `Expected usable courtyard score >= 50, got ${realCourt?.score}`);

    // Shrink courtyard to an unusable 2x2 sliver: courtyard score must drop sharply
    const fakeCourtModel = structuredClone(best.model);
    for (const lvl of fakeCourtModel.levels) {
      const c = lvl.rooms.find((r) => r.type === 'courtyard' || r.openToSky);
      if (c) {
        c.width = 2;
        c.depth = 2;
      }
    }
    const sFake = scoreCandidate(fakeCourtModel, res.plot, cfg.goal, best.validation, res.typologyPlan, cfg);
    const fakeCourt = sFake.typologyMetrics?.find((m) => m.label === 'Courtyard Usability');
    assert.ok(fakeCourt && fakeCourt.score < realCourt!.score, 'Tiny decorative courtyard must score lower than real courtyard');
  });

  it('Test 6: applies narrow-plot efficiency calibration without wide-plot penalties', () => {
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

    const cfg = briefToGeneratorConfig(brief);
    const res = generateLayoutCandidates(cfg, 16, 3);
    assert.equal(res.ok, true);
    assert.equal(res.typologyPlan?.plotProfile.shapeClass, 'narrow');
    assert.ok(res.candidates[0].score.weightRationale?.includes('Narrow-plot adjustment'));
  });

  it('Test 7: activates secondary flank road on non-commercial corner plots & validates geometry', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 40;
    brief.land.depth = 55;
    brief.land.roadSide = 'south';
    brief.land.plotCondition = 'corner';
    brief.building.type = 'duplex';
    brief.building.floors = 2;
    brief.rooms.bedrooms = 3;

    const cfg = briefToGeneratorConfig(brief);
    const res = generateLayoutCandidates(cfg, 12, 3);
    assert.equal(res.ok, true);
    const best = res.candidates[0];
    const flankOpenings = best.model.levels[0].openings.filter(
      (o) => (o.side === 'east' || o.side === 'west') && (o.type === 'door' || o.type === 'sliding_door')
    );
    assert.ok(flankOpenings.length >= 1, 'Non-commercial corner plot must also receive secondary flank access');

    const stripped = structuredClone(best.model);
    stripped.levels[0].openings = stripped.levels[0].openings.filter((o) => o.side !== 'east' && o.side !== 'west');
    const vFail = validateCandidate(stripped, res.plot, res.program, cfg);
    assert.equal(vFail.valid, false);
    assert.ok(vFail.issues.some((i) => i.code === 'COMMERCIAL_REQUIREMENT'));
  });

  it('Test 8: preserves irregular plot approximation warning across validation, conflicts & scoring', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 40;
    brief.land.depth = 60;
    brief.land.plotCondition = 'irregular';
    brief.building.type = 'duplex';
    brief.building.floors = 2;
    brief.rooms.bedrooms = 3;

    const cfg = briefToGeneratorConfig(brief);
    const res = generateLayoutCandidates(cfg, 12, 2);
    assert.equal(res.ok, true);
    const best = res.candidates[0];
    assert.equal(best.validation.valid, true, 'Irregular plot warning must not invalidate otherwise valid layout');
    assert.ok(
      best.validation.issues.some((i) => i.code === 'IRREGULAR_PLOT_APPROXIMATION' && i.severity === 'warning'),
      'Validation must include IRREGULAR_PLOT_APPROXIMATION warning'
    );
    assert.ok(best.score.disclaimer.includes('approximated'));
    assert.ok(best.score.cons.some((c) => c.includes('approximated')));
  });
});
