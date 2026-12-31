---
name: karpathy-guidelines
description: >-
  Architectural engineering discipline adapted from Andrej Karpathy's four
  coding principles (Think Before Coding, Simplicity First, Surgical Changes,
  Goal-Driven Execution) for the FORMA parametric house-design codebase. Use
  this skill before planning, editing, refactoring, or debugging features
  across FORMA's shared HouseModel graph, geometry/spatial/BOQ/rule/DXF/AI
  engines, Zustand store, 2D SVG CAD editor, or Three.js 3D studio.
---

# Karpathy Guidelines — FORMA Architectural Studio

Behavioral guardrails adapted from [`multica-ai/andrej-karpathy-skills`](https://github.com/multica-ai/andrej-karpathy-skills) for **FORMA** (`forma-studio`): a React 19 + TypeScript + Zustand + Three.js parametric architectural design platform where one `HouseModel` graph drives 2D CAD, 3D WebGL, live BOQ, building rule checks, AI mutations, and AutoCAD DXF export.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial one-line copy tweaks, apply judgment and keep overhead minimal.

---

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface architectural tradeoffs.**

Before editing any module in `src/`, verify and state your assumptions against FORMA's invariants:

- **Units & currency:** Internal geometry is always stored in **feet (`ft`)** and rates/costs in **INR (`₹`)**. Metric (`m` / `m²`) and `USD` conversions happen only at the display boundary in `src/lib/units.ts`.
- **Coordinate systems:** In `HouseModel`, `x` runs west → east from the west plot boundary and `y` runs north → south from the north plot boundary. In `src/engine/dxf.ts`, Y is flipped (`pd - y`) so North is `+Y` in CAD space. Three.js uses its own Y-up world space in `src/components/HouseViewer3D.tsx`. Confirm which coordinate frame a change belongs in before modifying math.
- **Normalized offsets:** `Opening.offset` is normalized `0..1` along a `Room`'s `side`; `FurnitureItem.relX` / `relY` are normalized `0..1` inside a `Room`. Clarify whether edits should preserve relative placement or absolute dimensions.
- **Single source of truth:** `HouseModel` (`src/types/house.ts`) is the authoritative graph. `geometry`, `boq`, and `rules` are derived outputs computed in `useHouseStore.ts` (`deriveAll(model)`). Never patch derived state independently of `model`.
- **Surface ambiguity explicitly:** When a prompt is underspecified—e.g. "fix setbacks" (clamp geometry, update `rules.ts`, or change defaults?), "resize the kitchen" (anchor opposite wall, push neighbors via `resolveDisplacements`, or allow overlap warning?), or "add a material" (visual PBR only, or also `pricePerSqftINR` in BOQ?)—present the interpretations and tradeoffs instead of picking silently.
- **Push back when warranted:** If a requested change would break undo/redo (`past`/`future` snapshots), duplicate openings across shared walls, bypass `sanitizeHouseModel`, or diverge 2D/3D/DXF/BOQ outputs, call out the conflict and propose the simpler safe alternative before coding.

---

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- **Reuse existing engine primitives:** Before writing new geometry, collision, clamping, or mutation helpers, check what already exists:
  - Spatial invariants & collisions: `src/engine/spatial.ts` (`MIN_ROOM_SIZE`, `ALLOWED_FURNITURE_BY_ROOM`, `clampRectToPlot`, `resolveRoomResize`, `resolveSharedWallResize`, `resolveDisplacements`, `sanitizeHouseModel`).
  - Shared wall derivation: `src/engine/geometry.ts` (`deriveLevelWalls`, `computeHouseGeometry`, `0.1 ft` `roundKey` alignment, `assignedOpeningIds` deduplication).
  - Units & room defaults: `src/lib/units.ts` (`ROOM_META`, `formatLength`, `formatArea`, `formatMoney`, `formatRate`).
  - Immutable model copying: `cloneModel` in `src/data/presets.ts`.
- **No speculative configurability or single-use abstractions:** Do not introduce plugin registries, generic geometry ECS frameworks, strategy factories, or extra config flags for a one-off room, opening, material, or export tweak.
- **No redundant state:** Do not mirror `geometry`, `boq`, or `rules` into React component state or new Zustand slices when `useHouseStore` already derives them synchronously from `model`.
- **No impossible-scenario defensive bloat:** Match the codebase's validation boundaries (e.g., `sanitizeHouseModel` for AI/generated graphs, `ErrorBoundary` / `IsometricFallback3D` for WebGL failure). Don't scatter speculative try/catch wrappers around typed internal calls.
- **The senior-engineer check:** If a change adds 300 lines of helper layers for a 30-line edit inside `boq.ts`, `rules.ts`, or `PlanEditor2D.tsx`, stop and simplify it.

---

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

- **Respect module boundaries:**
  - Data shapes → `src/types/house.ts`
  - Pure math / domain logic → `src/engine/*.ts` (keep free of React/DOM/Zustand imports unless already coupled)
  - State & history → `src/store/useHouseStore.ts` (`commitModel` for undoable edits, `previewModel` for live drag frames, `pushHistorySnapshot` before drag commit)
  - Display formatting & `ROOM_META` → `src/lib/units.ts`
  - UI & renderers → `src/components/*.tsx`
- **Every changed line must trace to the request:** Do not reformat unrelated files, rename existing exports, tweak tailwind classes in untouched panels, or rewrite `PlanEditor2D.tsx` / `HouseViewer3D.tsx` (~900 lines each) when editing one interaction or render mode.
- **Preserve existing behavior and edge-case guards:**
  - Keep `roundKey` (`0.1 ft`) and `assignedOpeningIds` deduplication intact in `geometry.ts`.
  - Keep `ALLOWED_FURNITURE_BY_ROOM` filtering when touching furniture placement or rendering.
  - Keep `wireframe`, `clay`, and `realistic` modes working in `HouseViewer3D.tsx` (note: wireframe intentionally uses depth-occluding fill + `EdgesGeometry`, not triangle wireframes).
  - Keep `dark` and `paper` plan themes working in `PlanEditor2D.tsx`.
  - Leave `vite.config.ts`'s `/api/nvidia` proxy and `NVIDIA_API_KEY` handling untouched unless explicitly asked.
- **Leave pre-existing unused code alone:** `tsconfig.json` intentionally sets `noUnusedLocals: false` and `noUnusedParameters: false`. Remove imports, variables, or helpers that *your* change made unused, but do not sweep pre-existing dead code unless asked.
- **Match existing style:** Match TypeScript strictness, `import type` usage, helper patterns, and comment style in the file you are editing.

---

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Turn every task into concrete, verifiable checks using what FORMA actually has—do not invent scripts or claim tests ran when no test runner is configured (`package.json` only defines `dev`, `build`, and `preview`).

1. **Baseline check:** Know what should change *and* what must stay invariant before editing.
2. **Type-check and build:** Run `npm run build` (`tsc -b && vite build`) after edits and resolve all TypeScript or Vite errors introduced by your changes.
3. **Verify the affected projection(s) of the shared graph:**
   - **Geometry / spatial edits (`geometry.ts`, `spatial.ts`, `generator.ts`):** Verify no room overlaps beyond tolerance, rooms stay clamped inside plot bounds, shared walls remain collinear without drift, and openings are never duplicated onto two segments.
   - **BOQ / unit edits (`boq.ts`, `materials.ts`, `units.ts`):** Verify `subtotalINR`, `contingencyINR`, `totalINR`, and `costPerSqftINR` stay consistent across `basic` / `standard` / `premium` tiers and both `INR`/`USD` and `ft`/`m` display formats.
   - **Rule edits (`rules.ts`):** Verify pass/warning/error severities and `levelIndex` / `roomId` references match the `HouseModel` cases being changed.
   - **AI mutation edits (`ai.ts`, `aiApi.ts`):** Verify every mutated model passes through `sanitizeHouseModel` (and `resolveDisplacements` where rooms move/resize) so invalid JSON ops cannot corrupt the graph.
   - **DXF export edits (`dxf.ts`):** Verify valid ASCII DXF (`AC1009`) section structure (`HEADER`, `TABLES`, `ENTITIES`), expected layer names, Y-flip orientation (`pd - y`), and non-overlapping horizontal level offsets.
   - **2D / 3D UI edits (`PlanEditor2D.tsx`, `HouseViewer3D.tsx`, `Views.tsx`):** Verify interactive behavior (drag/resize/undo/redo, theme/mode toggles, floor isolation) in the running app when runtime verification is possible; otherwise clearly report what was verified by build/static inspection vs. what still needs manual visual verification.
4. **State the plan for multi-step changes:**
   ```
   1. [Target change] → verify: [exact check]
   2. [Downstream sync/guard] → verify: [exact check]
   3. Run `npm run build` → verify: zero TS/Vite errors and clean `git diff`
   ```
5. **Diff audit:** Run `git diff --stat` (and review changed hunks) before finishing to confirm every modified line serves the request and no unintended files were touched.
