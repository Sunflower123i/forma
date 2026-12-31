import { getMaterial } from '../data/materials';
import type { BoqItem, BoqSummary, FinishTier, HouseGeometry, HouseModel } from '../types/house';

const TIER_MULTIPLIER: Record<FinishTier, number> = {
  basic: 0.85,
  standard: 1.0,
  premium: 1.28,
};

const CATEGORY_COLORS: Record<string, string> = {
  Structure: '#38bdf8',
  Masonry: '#818cf8',
  Finishes: '#2dd4bf',
  Openings: '#fbbf24',
  MEP: '#f472b6',
  Interiors: '#a78bfa',
};

export function calculateBOQ(model: HouseModel, geom: HouseGeometry): BoqSummary {
  const mult = TIER_MULTIPLIER[model.finishTier];
  const extMat = getMaterial(model.materials.exteriorWall, 'exteriorWall');
  const intMat = getMaterial(model.materials.interiorWall, 'interiorWall');
  const roofMat = getMaterial(model.materials.roof, 'roof');
  const flrMat = getMaterial(model.materials.flooring, 'flooring');
  const woodMat = getMaterial(model.materials.woodAccent, 'woodAccent');
  const glzMat = getMaterial(model.materials.glazing, 'glazing');
  const deckMat = getMaterial(model.materials.deck, 'deck');

  const builtUp = Math.round(geom.totalBuiltUpArea);
  const carpet = Math.round(geom.totalCarpetArea);
  const balcony = Math.round(geom.totalBalconyArea);
  const extWallSqft = Math.round(geom.totalExteriorWallArea);
  const intWallSqft = Math.round(geom.totalInteriorWallArea);
  const paintIntSqft = Math.round(intWallSqft * 2 + extWallSqft * 0.65);

  const windowArea = Math.round(
    model.levels.reduce(
      (s, l) => s + l.openings.filter((o) => o.type === 'window' || o.type === 'sliding_door').reduce((a, o) => a + o.width * o.height, 0),
      0
    )
  );
  const solidDoorCount = model.levels.reduce(
    (s, l) => s + l.openings.filter((o) => o.type === 'door').length,
    0
  );
  const shutterItems = model.levels.flatMap((l) => l.openings.filter((o) => o.type === 'shutter'));
  const shutterArea = Math.round(shutterItems.reduce((a, o) => a + o.width * o.height, 0));
  const roofArea = Math.round(geom.levels[geom.levels.length - 1]?.builtUpArea ?? geom.groundFootprint);
  const woodFeatureArea = Math.round(extWallSqft * 0.14);
  const bathroomCount = model.levels.reduce(
    (s, l) => s + l.rooms.filter((r) => r.type === 'bathroom').length,
    0
  );
  const stairLevels = Math.max(0, model.levels.length - 1);

  const items: BoqItem[] = [
    {
      id: 'boq-excavation',
      category: 'Structure',
      name: 'Foundation & Plinth RCC',
      spec: 'M25 Footings, tie beams, soil filling & anti-termite',
      quantity: Math.round(geom.groundFootprint),
      unit: 'sq.ft',
      unitRateINR: Math.round(420 * mult),
      totalINR: Math.round(geom.groundFootprint * 420 * mult),
      formula: 'Ground footprint × ₹/sq.ft',
    },
    {
      id: 'boq-rcc',
      category: 'Structure',
      name: 'RCC Superstructure Frame',
      spec: 'Fe550D TMT steel, M25 columns, beams & slabs',
      quantity: builtUp,
      unit: 'sq.ft',
      unitRateINR: Math.round(680 * mult),
      totalINR: Math.round(builtUp * 680 * mult),
      formula: 'Built-up area × structural rate',
    },
    {
      id: 'boq-ext-wall',
      category: 'Masonry',
      name: 'Exterior Blockwork / Brickwork',
      spec: `${Math.round(model.wallThickness.exterior * 12)}" thick thermal AAC / clay masonry`,
      quantity: extWallSqft,
      unit: 'sq.ft',
      unitRateINR: Math.round(165 * mult),
      totalINR: Math.round(extWallSqft * 165 * mult),
      formula: 'Net exterior wall area (minus openings)',
    },
    {
      id: 'boq-int-wall',
      category: 'Masonry',
      name: 'Interior Partition Walls',
      spec: `${Math.round(model.wallThickness.interior * 12)}" thick partition masonry + lintels`,
      quantity: intWallSqft,
      unit: 'sq.ft',
      unitRateINR: Math.round(115 * mult),
      totalINR: Math.round(intWallSqft * 115 * mult),
      formula: 'Shared interior wall area (minus openings)',
    },
    {
      id: 'boq-facade',
      category: 'Finishes',
      name: `Exterior Facade (${extMat.name})`,
      spec: extMat.brand,
      quantity: extWallSqft,
      unit: 'sq.ft',
      unitRateINR: Math.round(extMat.pricePerSqftINR * (model.finishTier === 'basic' ? 0.9 : 1)),
      totalINR: Math.round(extWallSqft * extMat.pricePerSqftINR * (model.finishTier === 'basic' ? 0.9 : 1)),
      formula: 'Exterior wall area × selected facade material',
    },
    {
      id: 'boq-wood',
      category: 'Finishes',
      name: `Timber Louvers & Soffits (${woodMat.name})`,
      spec: woodMat.brand,
      quantity: woodFeatureArea,
      unit: 'sq.ft',
      unitRateINR: woodMat.pricePerSqftINR,
      totalINR: Math.round(woodFeatureArea * woodMat.pricePerSqftINR),
      formula: '14% architectural feature cladding allowance',
    },
    {
      id: 'boq-int-paint',
      category: 'Finishes',
      name: `Interior Plaster & Paint (${intMat.name})`,
      spec: intMat.brand,
      quantity: paintIntSqft,
      unit: 'sq.ft',
      unitRateINR: intMat.pricePerSqftINR + 28,
      totalINR: Math.round(paintIntSqft * (intMat.pricePerSqftINR + 28)),
      formula: 'Both sides internal + inner face of exterior walls',
    },
    {
      id: 'boq-flooring',
      category: 'Finishes',
      name: `Primary Flooring (${flrMat.name})`,
      spec: `${flrMat.brand} incl. laying & skirting`,
      quantity: carpet,
      unit: 'sq.ft',
      unitRateINR: flrMat.pricePerSqftINR + 65,
      totalINR: Math.round(carpet * (flrMat.pricePerSqftINR + 65)),
      formula: 'Total carpet area × material + laying',
    },
    {
      id: 'boq-deck',
      category: 'Finishes',
      name: `Balcony / Deck (${deckMat.name})`,
      spec: deckMat.brand,
      quantity: Math.max(0, balcony),
      unit: 'sq.ft',
      unitRateINR: deckMat.pricePerSqftINR + 45,
      totalINR: Math.round(Math.max(0, balcony) * (deckMat.pricePerSqftINR + 45)),
      formula: 'Balcony, terrace & courtyard area',
    },
    {
      id: 'boq-roof',
      category: 'Structure',
      name: `Roof Waterproofing & Finish (${roofMat.name})`,
      spec: roofMat.brand,
      quantity: roofArea,
      unit: 'sq.ft',
      unitRateINR: roofMat.pricePerSqftINR + 55,
      totalINR: Math.round(roofArea * (roofMat.pricePerSqftINR + 55)),
      formula: 'Top floor footprint + parapet flashing',
    },
    {
      id: 'boq-glazing',
      category: 'Openings',
      name: `Windows & Sliding Glass (${glzMat.name})`,
      spec: `${glzMat.brand} with slim aluminum frames`,
      quantity: windowArea,
      unit: 'sq.ft',
      unitRateINR: glzMat.pricePerSqftINR + 180,
      totalINR: Math.round(windowArea * (glzMat.pricePerSqftINR + 180)),
      formula: 'Total window + sliding door opening area',
    },
    {
      id: 'boq-doors',
      category: 'Openings',
      name: 'Architectural Flush & Main Doors',
      spec: 'Engineered wood frames, veneer shutter & smart locks',
      quantity: Math.max(1, solidDoorCount),
      unit: 'nos',
      unitRateINR: Math.round(28000 * mult),
      totalINR: Math.round(Math.max(1, solidDoorCount) * 28000 * mult),
      formula: 'Hosted door openings count',
    },
    ...(shutterItems.length > 0
      ? [
          {
            id: 'boq-shutters',
            category: 'Openings',
            name: 'Commercial Rolling Steel Shutters',
            spec: `${shutterItems.length} motorized/manual GI shutter bay(s) with guides & hood`,
            quantity: shutterArea,
            unit: 'sq.ft',
            unitRateINR: Math.round(240 * mult),
            totalINR: Math.round(shutterArea * 240 * mult),
            formula: 'Total shutter opening area × ₹/sq.ft',
          },
        ]
      : []),
    {
      id: 'boq-mep',
      category: 'MEP',
      name: 'Electrical, Lighting & Smart Automation',
      spec: 'Concealed copper wiring, modular switchgear, conduits',
      quantity: builtUp,
      unit: 'sq.ft',
      unitRateINR: Math.round(165 * mult),
      totalINR: Math.round(builtUp * 165 * mult),
      formula: 'Built-up area × MEP electrical allowance',
    },
    {
      id: 'boq-plumbing',
      category: 'MEP',
      name: 'Plumbing & Sanitaryware',
      spec: `${bathroomCount} bathrooms, kitchen, CPVC/UPVC & fixtures`,
      quantity: Math.max(1, bathroomCount),
      unit: 'baths',
      unitRateINR: Math.round(145000 * mult),
      totalINR: Math.round(Math.max(1, bathroomCount) * 145000 * mult),
      formula: 'Bathroom count × wet-zone turnkey package',
    },
  ];

  if (stairLevels > 0) {
    items.push({
      id: 'boq-stairs',
      category: 'Interiors',
      name: 'Floating Staircase & Glass Railing',
      spec: 'MS spine / RCC waist slab with toughened glass handrail',
      quantity: stairLevels,
      unit: 'flights',
      unitRateINR: Math.round(195000 * mult),
      totalINR: Math.round(stairLevels * 195000 * mult),
      formula: 'Number of upper floor flights',
    });
  }

  const subtotalINR = items.reduce((s, item) => s + item.totalINR, 0);
  const contingencyINR = Math.round(subtotalINR * 0.08);
  const totalINR = subtotalINR + contingencyINR;
  const costPerSqftINR = builtUp > 0 ? totalINR / builtUp : 0;

  const catMap = new Map<string, number>();
  for (const item of items) {
    catMap.set(item.category, (catMap.get(item.category) ?? 0) + item.totalINR);
  }
  const breakdownByCategory = Array.from(catMap.entries()).map(([category, amountINR]) => ({
    category,
    amountINR,
    pct: subtotalINR > 0 ? (amountINR / subtotalINR) * 100 : 0,
    color: CATEGORY_COLORS[category] ?? '#64748b',
  })).sort((a, b) => b.amountINR - a.amountINR);

  return {
    items,
    subtotalINR,
    contingencyINR,
    totalINR,
    costPerSqftINR,
    tierMultiplier: mult,
    breakdownByCategory,
  };
}
