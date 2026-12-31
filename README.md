
# FORMA

### Architecture, reimagined through intelligence.

**From an empty plot to a thoughtfully designed space.**

FORMA is an AI-powered architectural planning platform built to rethink how people design homes and buildings. It combines architectural reasoning, constraint-based spatial generation, intelligent consultation, interactive CAD, and 3D visualization into one unified design environment.

<p align="center">
  <strong>UNDERSTAND THE SPACE. EXPLORE THE POSSIBILITIES. DESIGN BETTER.</strong>
</p>

---

## The Problem

Designing a building is not simply about fitting rooms inside a plot.

Every architectural decision creates another constraint. A room's dimensions affect circulation. Circulation affects accessibility. Staircases influence floor layouts. Windows affect daylight, ventilation, and privacy.

Traditional design workflows often require users to understand these relationships before they can even begin exploring a design.

**FORMA aims to change that.**

Instead of starting with walls and dimensions, it starts with the people, the land, and the way the space needs to work.

## What FORMA Does

### 01 — Understand

An intelligent consultation experience that translates human requirements into a structured architectural brief.

- Plot dimensions, orientation, and setbacks.
- Building type, floors, and usage.
- Room requirements and spatial preferences.
- Parking, stairs, utilities, and optional spaces.
- Commercial, residential, mixed-use, and rental configurations.

### 02 — Generate

A constraint-based architectural engine that explores different ways to organize a building.

- Plot-aware spatial planning.
- Multiple architectural typologies.
- Narrow-plot and irregular-plot strategies.
- Room adjacency and accessibility.
- Room proportion and dimensional constraints.
- Alternative generation and comparative evaluation.

### 03 — Evaluate

A design is only useful when its spaces work together.

FORMA evaluates generated layouts through multiple dimensions:

- Spatial geometry and room proportions.
- Room accessibility and circulation.
- Functional relationships between spaces.
- Door and window placement.
- Opening conflicts and geometric validation.
- Staircase connectivity and alignment.
- Architectural quality indicators.

### 04 — Visualize & Refine

Turn generated layouts into interactive architectural representations.

- Interactive 2D floor-plan editing.
- Room selection, movement, and resizing.
- Live dimensions and room areas.
- Door, window, and opening representation.
- Multi-floor 3D visualization.
- Architectural geometry and facade representation.

### 05 — Quantify & Export

Connect architectural geometry to downstream design information.

- Bill of Quantities (BOQ).
- Material and quantity estimation.
- Building rule checks.
- DXF export.

---

## The Engineering Behind FORMA

At the heart of FORMA is a constraint-driven architectural planning engine.

Rather than treating a floor plan as a collection of independent rectangles, the system considers the relationships between spaces, their dimensions, their accessibility, and the overall building configuration.

### Architectural Intelligence

| Engineering Layer | Responsibility |
|---|---|
| Typology Engine | Selects suitable spatial planning strategies |
| Layout Generator | Creates plot-aware room arrangements |
| Spatial Validator | Evaluates geometry and dimensional constraints |
| Portal Graph | Evaluates accessibility and circulation |
| Opening Validator | Checks doors, windows, and opening geometry |
| Staircase Validator | Evaluates stair connectivity and alignment |
| Scoring Engine | Compares candidates across quality metrics |

### A Unified Architectural Model

FORMA uses a canonical `HouseModel` as the central source of truth.

```text
                 HUMAN REQUIREMENTS
                         |
                         v
               INTELLIGENT CONSULTATION
                         |
                         v
                ARCHITECTURAL BRIEF
                         |
                         v
                TYPOLOGY SELECTION
                         |
                         v
                 LAYOUT GENERATION
                         |
                         v
                CANDIDATE EVALUATION
                         |
                         v
                    HouseModel
                         |
             +-----------+-----------+
             |           |           |
             v           v           v
          2D CAD       3D VIEW    VALIDATION
             |           |           |
             +-----------+-----------+
                         |
              +----------+----------+
              |          |          |
              v          v          v
             BOQ       RULES      DXF
              |          |          |
              +----------+----------+
                         |
                         v
                DESIGN INFORMATION
```

This architecture is intended to keep geometry, visualization, validation, and downstream calculations consistent as the design evolves.

---

## Technology

| Technology | Role |
|---|---|
| TypeScript | Core application and engineering logic |
| React | User interface |
| Vite | Build and development tooling |
| Zustand | State management |
| Three.js / React Three Fiber | 3D visualization |
| SVG | 2D rendering |
| Node.js | Runtime and testing |

---

## Run Locally

### Requirements

- Node.js
- npm
- Git

### Setup

```bash
git clone https://github.com/Sunflower123i/forma.git
cd forma
npm install
npm run dev
```

### Development Checks

Run the automated test suite:

```bash
npm test
```

Create a production build:

```bash
npm run build
```

---

## Development Roadmap

FORMA is an evolving engineering project. The focus is on improving the depth and reliability of architectural reasoning.

- [ ] More sophisticated spatial optimization.
- [ ] Improved circulation and accessibility reasoning.
- [ ] Advanced opening and staircase validation.
- [ ] More powerful interactive CAD workflows.
- [ ] Detailed architectural 3D modelling.
- [ ] Daylight and natural ventilation analysis.
- [ ] Natural-language architectural modifications.
- [ ] Advanced material and cost intelligence.
- [ ] Project persistence and design versioning.

---

## Design Philosophy

**A floor plan should be more than geometrically correct. It should make sense to the people who will live and work inside it.**

FORMA is being developed around that principle.

The objective is not simply to automate drawing. It is to build a system that understands spatial relationships, explores design alternatives, evaluates trade-offs, and helps people make more informed architectural decisions.

---

## Disclaimer

FORMA is an architectural planning and design-assistance project. Generated layouts and validation results are not substitutes for professional architectural, structural, or regulatory review.

All designs must be reviewed by qualified professionals and checked against applicable local building regulations before construction.

---

### FORMA

**From spatial constraints to intelligent possibilities.**
