# FORMA — AI Architectural Design Studio

A unified parametric house-design platform where **one shared house graph** drives the 2D CAD floor plan, real-time 3D visualization, live Bill of Quantities (BOQ), building rule checks, material specifications, and layered `.dxf` CAD export.

## Quick Start

```bash
cd /home/prestinjobi/Projects/forma
npm install
npm run dev
```

## Architecture

```
                 HouseModel (Single Source of Truth · Zustand + Undo/Redo)
                                        │
        ┌───────────────┬───────────────┼───────────────┬───────────────┐
        ▼               ▼               ▼               ▼               ▼
  Wall Graph      2D CAD Editor   3D Studio (R3F   Smart BOQ     Rule Checker
   Engine          (SVG/Drag)      Three.js PBR)   Calculator    & Setback AI
        │                                                               │
        └──────────────────────────┬────────────────────────────────────┘
                                   ▼
                     Layered DXF / PDF / CSV / JSON Export
```

## What's Inside v1

| Module | File | Features |
|---|---|---|
| Core Schema | `src/types/house.ts` | Parametric plot, setbacks, levels, rooms, openings, furniture, materials |
| Shared Wall Engine | `src/engine/geometry.ts` | Deduplicated exterior/interior wall graph, areas, perimeter, FAR, coverage |
| AI Architect Engine | `src/engine/ai.ts` | Direct graph mutations from natural language (resize, add rooms, align balcony, swap materials, plot size, finish tier) |
| Smart Budget / BOQ | `src/engine/boq.ts` | Live itemized quantities derived from geometry, material catalog & finish tier (`₹`/`$`) |
| Building Rule Checker | `src/engine/rules.ts` | Setbacks, ground coverage %, FAR/FSI, min room sizes, daylight/ventilation ratio, orientation, staircase connectivity |
| Export Centre | `src/engine/dxf.ts` | Layered AutoCAD ASCII DXF (`AC1009`), BOQ `.csv`, JSON import/export, printable PDF title sheet |
| 2D CAD Studio | `src/components/PlanEditor2D.tsx` | Dark Blueprint / Paper CAD toggle, drag & resize rooms, add doors/windows/sliders, snap grid, live dimensions |
| 3D Studio | `src/components/HouseViewer3D.tsx` | Three.js WebGL, procedural PBR textures, dynamic sun/compass lighting, cutaway roof, floor isolation, walkthrough camera |

## Sample AI Commands

- `Make the kitchen bigger`
- `Add a home theatre upstairs`
- `Keep the balcony facing east`
- `Switch facade to concrete`
- `Change flooring to oak`
- `Set plot to 50x70`
- `Add a window on the west wall of Living`
- `Upgrade to luxury tier`
