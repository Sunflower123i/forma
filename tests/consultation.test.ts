import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  analyzeConsultationPlot,
  computeSizingFeasibility,
  createDefaultConsultationBrief,
  estimateConsultationBudget,
  fromFeet,
  generateConsultationOptions,
  getActiveFollowUps,
  toFeet,
} from '../src/engine/consultation';
import { rectsOverlap } from '../src/engine/spatial';

describe('Consultation engine', () => {
  it('converts plot units accurately across ft, m, and yd', () => {
    assert.equal(toFeet(40, 'ft'), 40);
    assert.ok(Math.abs(fromFeet(toFeet(12, 'm'), 'm') - 12) < 0.05);
    assert.equal(toFeet(10, 'yd'), 30);
    assert.equal(fromFeet(30, 'yd'), 10);
  });

  it('calculates plot and buildable areas and rejects invalid setbacks', () => {
    const brief = createDefaultConsultationBrief();
    const ok = analyzeConsultationPlot(brief.land);
    assert.equal(ok.valid, true);
    assert.equal(ok.plotAreaSqft, 2400);
    assert.ok(ok.buildableAreaSqft > 0 && ok.buildableAreaSqft < ok.plotAreaSqft);

    brief.land.useCustomSetbacks = true;
    brief.land.setbacks = { front: 30, back: 28, left: 18, right: 18 };
    const bad = analyzeConsultationPlot(brief.land);
    assert.equal(bad.valid, false);
    assert.ok(bad.errors.length >= 1);
  });

  it('surfaces intelligent conditional follow-ups per building type', () => {
    const duplex = createDefaultConsultationBrief();
    const duplexIds = new Set(getActiveFollowUps(duplex).map((p) => p.id));
    assert.ok(duplexIds.has('duplex-stair'));
    assert.ok(duplexIds.has('duplex-lounge'));
    assert.ok(duplexIds.has('stair-location'));
    assert.ok(!duplexIds.has('commercial-shutters'));

    const shop = createDefaultConsultationBrief();
    shop.building.type = 'commercial_residential';
    shop.building.floors = 2;
    const shopPrompts = getActiveFollowUps(shop);
    const shopIds = new Set(shopPrompts.map((p) => p.id));
    assert.ok(shopIds.has('commercial-shutters'));
    assert.ok(shopIds.has('shop-count'));
    assert.ok(shopIds.has('res-independent'));
    const parkingPrompt = shopPrompts.find((p) => p.id === 'commercial-parking');
    assert.equal(parkingPrompt?.fieldPath, 'parking.needCarParking');

    const threeF = createDefaultConsultationBrief();
    threeF.building.type = 'three_floor';
    threeF.building.floors = 3;
    assert.ok(getActiveFollowUps(threeF).some((p) => p.id === 'lift-required'));

    const rental = createDefaultConsultationBrief();
    rental.building.type = 'rental_portions';
    rental.building.floors = 2;
    const rentalIds = new Set(getActiveFollowUps(rental).map((p) => p.id));
    assert.ok(rentalIds.has('rental-units'));
    assert.ok(rentalIds.has('upper-independent'));
  });

  it('computes sizing feasibility and budget guidance', () => {
    const brief = createDefaultConsultationBrief();
    const feasibility = computeSizingFeasibility(brief);
    assert.ok(feasibility.buildableAreaSqft > 0);
    assert.ok(['comfortable', 'tight', 'exceeds'].includes(feasibility.status));

    const budget = estimateConsultationBudget(brief);
    assert.ok(budget.lowINR < budget.midINR && budget.midINR < budget.highINR);
    assert.ok(budget.disclaimer.length > 0);
  });

  it('generates multiple distinct, validated alternatives with transparent scope notes', () => {
    const brief = createDefaultConsultationBrief();
    brief.building.type = 'commercial_residential';
    brief.building.liftRequired = true;
    brief.design.roofType = 'sloped';
    brief.design.vastu = true;
    brief.rooms.storeRoom = true;

    const res = generateConsultationOptions(brief, 1042);
    assert.equal(res.ok, true);
    assert.ok(res.options.length >= 2, `Expected >= 2 options, got ${res.options.length}`);

    const sigs = new Set(res.options.map((o) => o.candidate.signature));
    assert.equal(sigs.size, res.options.length, 'Expected distinct candidate signatures');

    for (const opt of res.options) {
      assert.equal(opt.candidate.validation.valid, true);
      assert.ok(opt.scopeNotes.some((n) => n.toLowerCase().includes('commercial')));
      assert.ok(opt.scopeNotes.some((n) => n.toLowerCase().includes('sloped roof')));
      assert.ok(opt.scopeNotes.some((n) => n.toLowerCase().includes('lift')));
      assert.ok(opt.vastuNotes.length > 0);
      assert.ok(opt.boq.totalINR > 0);
      for (const lvl of opt.candidate.model.levels) {
        for (let i = 0; i < lvl.rooms.length; i++) {
          for (let j = i + 1; j < lvl.rooms.length; j++) {
            assert.equal(rectsOverlap(lvl.rooms[i], lvl.rooms[j], 0.15), false);
          }
        }
      }
    }
  });

  it('generates real commercial ground + 3BHK residential upper layout on 40x60 plot with shutters', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 40;
    brief.land.depth = 60;
    brief.land.unit = 'ft';
    brief.land.roadSide = 'south';
    brief.building.type = 'commercial_residential';
    brief.building.floors = 2;
    brief.building.shopCount = 2;
    brief.building.hasShutters = true;
    brief.building.separateShopEntrances = true;
    brief.building.independentResidentialEntry = true;
    brief.rooms.bedrooms = 3;
    brief.rooms.bathrooms = 2;

    const res = generateConsultationOptions(brief, 1042);
    assert.equal(res.ok, true);
    assert.ok(res.options.length >= 2, `Expected >= 2 options, got ${res.options.length}`);

    for (const opt of res.options) {
      const m = opt.candidate.model;
      assert.equal(opt.candidate.validation.valid, true);
      assert.equal(m.levels.length, 2);

      // Ground floor: 2 shops with road-facing shutters + independent lobby + staircase, NO residential rooms
      const g = m.levels[0];
      const shops = g.rooms.filter((r) => r.type === 'shop');
      assert.equal(shops.length, 2, 'Expected 2 commercial shops on ground floor');
      assert.equal(
        g.rooms.some((r) => r.type === 'living' || r.type === 'kitchen' || r.type === 'bedroom' || r.type === 'master_bedroom'),
        false,
        'Commercial ground floor must not contain residential living/kitchen/bedrooms'
      );

      for (const shop of shops) {
        const shutter = g.openings.find(
          (o) => o.roomId === shop.id && o.type === 'shutter' && o.side === 'south' && o.width >= 6 && o.height >= 7
        );
        assert.ok(shutter, `${shop.name} must have a road-facing roller shutter opening`);
      }

      const lobby = g.rooms.find((r) => r.type === 'foyer');
      const gStair = g.rooms.find((r) => r.type === 'staircase');
      assert.ok(lobby && gStair, 'Ground floor must have independent residential lobby and staircase');
      assert.ok(
        g.openings.some((o) => o.roomId === lobby.id && o.side === 'south' && o.type === 'door'),
        'Residential lobby must have independent road-facing entrance door'
      );

      // Upper floor: 3 bedrooms + living + dining + kitchen + aligned staircase
      const u1 = m.levels[1];
      const u1Beds = u1.rooms.filter((r) => r.type === 'master_bedroom' || r.type === 'bedroom');
      assert.equal(u1Beds.length, 3, 'Expected 3 bedrooms on upper residential floor');
      assert.ok(u1.rooms.some((r) => r.type === 'living'), 'Expected living room on upper floor');
      assert.ok(u1.rooms.some((r) => r.type === 'kitchen'), 'Expected kitchen on upper floor');
      const u1Stair = u1.rooms.find((r) => r.type === 'staircase');
      assert.ok(u1Stair && Math.abs(u1Stair.x - gStair.x) <= 0.5 && Math.abs(u1Stair.y - gStair.y) <= 0.5);

      // BOQ includes shutters
      assert.ok(opt.boq.items.some((i) => i.id === 'boq-shutters'), 'BOQ must include commercial shutters');
    }
  });

  it('keeps standard 3BHK residential generation intact without commercial rooms', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 40;
    brief.land.depth = 60;
    brief.building.type = 'duplex';
    brief.building.floors = 2;
    brief.rooms.bedrooms = 3;

    const res = generateConsultationOptions(brief, 1042);
    assert.equal(res.ok, true);
    assert.ok(res.options.length >= 2);
    const g = res.options[0].candidate.model.levels[0];
    assert.equal(g.rooms.some((r) => r.type === 'shop'), false);
    assert.equal(g.openings.some((o) => o.type === 'shutter'), false);
    assert.ok(g.rooms.some((r) => r.type === 'living'));
    assert.ok(g.rooms.some((r) => r.type === 'kitchen'));
  });

  it('rejects impossible commercial frontage with structured conflict instead of residential fallback', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 20;
    brief.land.depth = 50;
    brief.building.type = 'commercial_residential';
    brief.building.floors = 2;
    brief.building.shopCount = 3;
    brief.building.independentResidentialEntry = true;

    const res = generateConsultationOptions(brief, 1042);
    assert.equal(res.ok, false);
    assert.equal(res.options.length, 0);
    assert.ok(res.conflicts.length >= 1);
  });

  it('returns structured conflicts when plot dimensions are invalid', () => {
    const brief = createDefaultConsultationBrief();
    brief.land.width = 8;
    brief.land.depth = 10;
    const res = generateConsultationOptions(brief);
    assert.equal(res.ok, false);
    assert.equal(res.options.length, 0);
    assert.ok(res.conflicts.length >= 1);
  });
});
