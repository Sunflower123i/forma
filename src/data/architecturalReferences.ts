import type { ArchitecturalTypology, PlotCondition } from '../engine/layout/typology';

export interface ArchitecturalReference {
  id: string;
  title: string;
  source: string;
  url: string;
  typologies: ArchitecturalTypology[];
  applicablePlotConditions: Array<PlotCondition | 'narrow' | 'wide' | 'standard' | 'shallow'>;
  /** Principles documented directly in the cited reference */
  extractedPrinciples: string[];
  /** FORMA solver heuristics derived from those principles (not claimed as source quotes) */
  engineeringAssumptions: string[];
  limitations: string[];
}

export const ARCHITECTURAL_REFERENCES: ArchitecturalReference[] = [
  {
    id: 'bee-india-handbook',
    title: 'Handbook of Replicable Designs for Energy Efficient Residential Buildings (Eco Niwas Samhita)',
    source: 'Bureau of Energy Efficiency (BEE), Ministry of Power, Gov. of India & GIZ India',
    url: 'https://beeindia.gov.in',
    typologies: ['independent_house', 'duplex', 'rental_multi_unit', 'villa'],
    applicablePlotConditions: ['empty', 'standard', 'narrow', 'wide'],
    extractedPrinciples: [
      'Optimize building orientation, natural cross-ventilation, and daylighting potential to reduce mechanical cooling loads.',
      'Use compact service cores and climate-appropriate window-to-wall ratios with shading devices.',
    ],
    engineeringAssumptions: [
      'Score exterior wall exposure and opposite/perpendicular window placement as geometric proxies for cross-ventilation.',
      'Group kitchen, utility, and bathrooms in shared service spines to minimize plumbing runs.',
    ],
    limitations: [
      'Reference designs are type templates for Indian climate zones; FORMA uses geometric proxies rather than thermal/CFD simulation.',
    ],
  },
  {
    id: 'birkhauser-bto',
    title: 'Building Types Online — Taxonomy of Typological Classifications',
    source: 'Birkhäuser / De Gruyter',
    url: 'https://bdt.degruyter.com',
    typologies: ['independent_house', 'duplex', 'commercial', 'commercial_residential', 'mixed_use', 'rental_multi_unit', 'villa'],
    applicablePlotConditions: ['empty', 'corner', 'narrow', 'wide', 'standard', 'shallow'],
    extractedPrinciples: [
      'Circulation systems (point-access stair cores, linear corridors, central spines) are the primary diagnostic differentiator between building typologies.',
      'Separate servant spaces (stairs, MEP cores, utilities) from served habitable/commercial spaces.',
    ],
    engineeringAssumptions: [
      'Generate genuinely distinct layout alternatives by varying circulation topology (central spine vs. side-wall core vs. point-access multi-unit vs. courtyard) rather than minor dimension jitter.',
    ],
    limitations: [
      'Comparative precedent taxonomy only; specific local municipal FAR/setback bye-laws must be configured per site.',
    ],
  },
  {
    id: 'umiami-mixed-use-alley',
    title: 'Architectural Building Typologies, Mixed-Use Urbanism & Alleyway Design',
    source: 'University of Miami School of Architecture (U-SOA)',
    url: 'https://www.arc.miami.edu',
    typologies: ['commercial', 'commercial_residential', 'mixed_use', 'villa'],
    applicablePlotConditions: ['empty', 'corner', 'wide', 'standard'],
    extractedPrinciples: [
      'Activate primary street frontage with continuous ground-floor retail/public edges while routing service, loading, and parking off secondary/flank or rear access.',
      'Use courtyards, loggias, and shaded breezeways to create passive microclimates in warm regions.',
    ],
    engineeringAssumptions: [
      'On corner plots, place commercial shutters on the primary road and route independent residential entry or parking to the flank/side edge where feasible.',
    ],
    limitations: [
      'Assumes municipal permission for secondary-road curb cuts on corner plots; corner splay/chamfer must be checked locally.',
    ],
  },
  {
    id: 'durban-duplex-principles',
    title: 'Duplex & Double-Storey Subtropical Residential Planning Principles',
    source: 'eThekwini Municipality (Durban) Land Use Management Scheme & Subtropical Design Guidance',
    url: 'https://www.durban.gov.za',
    typologies: ['duplex', 'independent_house', 'villa'],
    applicablePlotConditions: ['empty', 'standard', 'narrow', 'wide'],
    extractedPrinciples: [
      'Separate social ground-floor zones (living, dining, kitchen, optional guest room) from private upper-floor family bedrooms and lounge.',
      'Treat the staircase as a side-wall spine rather than cutting through the middle of the living room.',
      'Support stack ventilation and solar control on upper levels.',
    ],
    engineeringAssumptions: [
      'Provide a side-staircase open-plan duplex strategy alongside a central-spine duplex strategy as distinct alternatives.',
    ],
    limitations: [
      'Subtropical slope/stormwater provisions are not modeled in FORMA’s flat-site 2D/3D envelope.',
    ],
  },
  {
    id: 'indian-courtyard-point-access',
    title: 'Indian Courtyard (Angan/Chowk) & Point-Access Multi-Unit Residential Planning',
    source: 'ArchDaily — Indian Courtyard & Vastu-Responsive Residential Precedents',
    url: 'https://www.archdaily.com',
    typologies: ['rental_multi_unit', 'villa', 'duplex', 'independent_house'],
    applicablePlotConditions: ['empty', 'wide', 'standard', 'corner'],
    extractedPrinciples: [
      'Point-access staircase cores serving 2 units per landing eliminate long double-loaded corridors, improve privacy, and give units 2–3 exterior walls for cross-ventilation.',
      'Open-to-sky courtyards daylight deep floor plates and act as thermal chimneys.',
    ],
    engineeringAssumptions: [
      'For rental_multi_unit with 2 units per floor, arrange units around a shared stair landing with independent entry doors and no cross-unit walkthrough.',
    ],
    limitations: [
      'Fire-egress travel distances for single-stair buildings above low-rise heights depend on local NBC/state fire norms.',
    ],
  },
];

export function matchArchitecturalReferences(
  typology: ArchitecturalTypology,
  conditions: Array<PlotCondition | 'narrow' | 'wide' | 'standard' | 'shallow'>
): ArchitecturalReference[] {
  const condSet = new Set(conditions);
  return ARCHITECTURAL_REFERENCES.filter(
    (ref) =>
      ref.typologies.includes(typology) &&
      (ref.applicablePlotConditions.some((c) => condSet.has(c)) || condSet.size === 0)
  );
}
