import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  computeDoorSwingGeometry,
  computeResizedRect,
  cycleSwing,
  findOpeningHostWall,
  getBuildableBounds,
  getExposedIntervalsOnSide,
  getOpeningAxisSpan,
  getRoomDimensionLimits,
  snapRoomMove,
  snapValue,
  validateMultiRoomMove,
  validateOpeningEdit,
  validateRoomRect,
} from '../src/engine/cad';
import { computeHouseGeometry } from '../src/engine/geometry';
import { calculateBOQ } from '../src/engine/boq';
import { checkBuildingRules } from '../src/engine/rules';
import { generateDXF } from '../src/engine/dxf';
import { DEFAULT_GENERATOR_CONFIG, generateOptimalPlan } from '../src/engine/generator';
import { cloneModel } from '../src/data/presets';
import { useHouseStore } from '../src/store/useHouseStore';
import type { HouseModel, Room } from '../src/types/house';

/** Helper: clean synthetic 2-floor house model with generous free space inside setbacks */
function makeSandboxModel(): HouseModel {
  return {
    id: 'test-cad',
    name: 'CAD Test House',
    tagline: 'Sandbox',
    style: 'modern',
    updatedAt: '2027-01-01T00:00:00.000Z',
    plot: { width: 50, depth: 60, northAngle: 0, roadSide: 'south' },
    setbacks: { front: 5, back: 5, left: 4, right: 4 },
    wallThickness: { exterior: 0.75, interior: 0.5 },
    finishTier: 'standard',
    materials: {
      exteriorWall: 'ext-plaster-white',
      interiorWall: 'int-ivory',
      roof: 'roof-cool-grey',
      flooring: 'flr-terrazzo',
      woodAccent: 'wood-teak',
      glazing: 'glz-clear',
      deck: 'deck-teak',
    },
    levels: [
      {
        id: 'l0',
        name: 'Ground Floor',
        index: 0,
        ceilingHeight: 10.5,
        rooms: [
          { id: 'living', name: 'Living Room', type: 'living', x: 6, y: 8, width: 16, depth: 14 },
          { id: 'dining', name: 'Dining Hall', type: 'dining', x: 22, y: 8, width: 12, depth: 14 },
          { id: 'kitchen', name: 'Kitchen', type: 'kitchen', x: 34, y: 8, width: 10, depth: 14 },
          { id: 'stair', name: 'Staircase', type: 'staircase', x: 22, y: 22, width: 8, depth: 10 },
          { id: 'bed1', name: 'Bedroom 1', type: 'bedroom', x: 6, y: 22, width: 16, depth: 12 },
        ],
        openings: [
          { id: 'op-win-l', type: 'window', roomId: 'living', side: 'west', offset: 0.5, width: 5, height: 5, sillHeight: 2.5 },
          { id: 'op-door-ld', type: 'door', roomId: 'living', side: 'east', offset: 0.5, width: 3, height: 7.5, sillHeight: 0, swing: 'in-left' },
        ],
        furniture: [],
      },
      {
        id: 'l1',
        name: 'First Floor',
        index: 1,
        ceilingHeight: 10.5,
        rooms: [
          { id: 'stair-1', name: 'Stair Landing', type: 'staircase', x: 22, y: 22, width: 8, depth: 10 },
          { id: 'master', name: 'Master Suite', type: 'master_bedroom', x: 6, y: 8, width: 16, depth: 14 },
          { id: 'bath1', name: 'Bath', type: 'bathroom', x: 22, y: 8, width: 6, depth: 8 },
        ],
        openings: [],
        furniture: [],
      },
    ],
  };
}

function resetStore(model: HouseModel) {
  useHouseStore.getState().loadVariant(model);
  useHouseStore.getState().clearSelection();
  useHouseStore.setState({
    activeLevelIndex: 0,
    past: [],
    future: [],
    editorFeedback: null,
    syncStairs: false,
    gridSpacing: 0.5,
    snapEnabled: true,
    snapToRooms: true,
  });
}

describe('Phase 2 CAD Editor — Room Manipulation & Constraints', () => {
  beforeEach(() => {
    resetStore(makeSandboxModel());
  });

  it('1. repositions a room validly while preserving shared-wall contact', () => {
    const store = useHouseStore.getState();
    const before = cloneModel(store.model);
    // Slide Bedroom 1 slightly east? No, stair is at x=22. Slide Bedroom 1 south? It would lose contact at y=22.
    // Slide Bedroom 1 west by 0 would be noop; shift it to y=20? overlaps living.
    // Expand Bedroom 1 south or move Kitchen east by 2 ft (buildable maxX = 46, kitchen ends at 44).
    const ok = store.tryUpdateRoomRect('kitchen', { x: 34, y: 10, width: 10, depth: 14 });
    assert.equal(ok, true);
    const updated = useHouseStore.getState().model.levels[0].rooms.find((r) => r.id === 'kitchen')!;
    assert.equal(updated.x, 34);
    assert.equal(updated.y, 10);
    // Unrelated room untouched
    const livingBefore = before.levels[0].rooms.find((r) => r.id === 'living')!;
    const livingAfter = useHouseStore.getState().model.levels[0].rooms.find((r) => r.id === 'living')!;
    assert.deepEqual(livingAfter, livingBefore);
  });

  it('2. resizes rooms using edge and corner handles while anchoring the opposite wall', () => {
    const model = makeSandboxModel();
    const kitchen = model.levels[0].rooms.find((r) => r.id === 'kitchen')!;
    const rooms = model.levels[0].rooms;

    // Edge resize east (+2 ft)
    const eastRes = computeResizedRect(kitchen, 'e', 2, 0, rooms, kitchen.id, model, {
      enabled: true,
      gridSpacing: 0.5,
      snapToRooms: false,
    });
    assert.equal(eastRes.rect.x, kitchen.x);
    assert.equal(eastRes.rect.width, kitchen.width + 2);
    assert.equal(eastRes.rect.y, kitchen.y);
    assert.equal(eastRes.rect.depth, kitchen.depth);

    // Corner resize SE (+2 ft width, +3 ft depth)
    const seRes = computeResizedRect(kitchen, 'se', 2, 3, rooms, kitchen.id, model, {
      enabled: true,
      gridSpacing: 0.5,
      snapToRooms: false,
    });
    assert.equal(seRes.rect.x, kitchen.x);
    assert.equal(seRes.rect.y, kitchen.y);
    assert.equal(seRes.rect.width, kitchen.width + 2);
    assert.equal(seRes.rect.depth, kitchen.depth + 3);

    // Corner resize NW on Living room (-2 ft left, -2 ft top -> right & bottom stay anchored!)
    const living = model.levels[0].rooms.find((r) => r.id === 'living')!;
    const nwRes = computeResizedRect(living, 'nw', -2, -2, rooms, living.id, model, {
      enabled: true,
      gridSpacing: 0.5,
      snapToRooms: false,
    });
    assert.equal(nwRes.rect.x + nwRes.rect.width, living.x + living.width);
    assert.equal(nwRes.rect.y + nwRes.rect.depth, living.y + living.depth);
    assert.equal(nwRes.rect.width, living.width + 2);
    assert.equal(nwRes.rect.depth, living.depth + 2);

    // Commit valid resize via store
    assert.equal(useHouseStore.getState().tryUpdateRoomRect('kitchen', seRes.rect), true);
    const committed = useHouseStore.getState().model.levels[0].rooms.find((r) => r.id === 'kitchen')!;
    assert.equal(committed.width, 12);
    assert.equal(committed.depth, 17);
  });

  it('3. enforces minimum and maximum room dimensions', () => {
    const model = makeSandboxModel();
    const limits = getRoomDimensionLimits('kitchen', model);
    assert.equal(limits.minWidth, 7);

    // Below minimum
    const tooSmall = validateRoomRect(model, 0, 'kitchen', { x: 34, y: 8, width: 5, depth: 14 });
    assert.equal(tooSmall.ok, false);
    assert.ok(tooSmall.errors.some((e) => e.code === 'MIN_SIZE'));

    // Above maximum
    const bathModel = makeSandboxModel();
    useHouseStore.getState().loadVariant(bathModel);
    useHouseStore.getState().setActiveLevelIndex(1);
    const bathLimits = getRoomDimensionLimits('bathroom', bathModel);
    const tooBig = validateRoomRect(bathModel, 1, 'bath1', { x: 22, y: 8, width: bathLimits.maxWidth + 4, depth: 8 });
    assert.equal(tooBig.ok, false);
    assert.ok(tooBig.errors.some((e) => e.code === 'MAX_SIZE'));
  });

  it('4. snaps coordinates to configurable grid spacing and adjacent room boundaries', () => {
    assert.equal(snapValue(10.12, 0.25, true), 10);
    assert.equal(snapValue(10.18, 0.25, true), 10.25);
    assert.equal(snapValue(10.3, 0.5, true), 10.5);
    assert.equal(snapValue(10.6, 1, true), 11);
    assert.equal(snapValue(11.2, 2, true), 12);
    assert.equal(snapValue(10.17, 0.5, false), 10.17);

    const model = makeSandboxModel();
    const kitchen = model.levels[0].rooms.find((r) => r.id === 'kitchen')!;
    // Move slightly left near dining's east edge (x=34) -> should snap flush to x=34 with guide
    const snapped = snapRoomMove(
      { ...kitchen, x: 36 },
      -1.7,
      0,
      model.levels[0].rooms,
      [kitchen.id],
      model,
      { enabled: true, gridSpacing: 0.25, snapToRooms: true, roomSnapThreshold: 0.5 }
    );
    assert.equal(snapped.rect.x, 34);
    assert.ok(snapped.guides.some((g) => g.orientation === 'x' && g.pos === 34));

    // Snap to setback line (left=4)
    const living = model.levels[0].rooms.find((r) => r.id === 'living')!;
    const sbSnap = snapRoomMove(
      living,
      -1.8,
      0,
      model.levels[0].rooms,
      [living.id],
      model,
      { enabled: true, gridSpacing: 0.5, snapToRooms: true, roomSnapThreshold: 0.5 }
    );
    assert.equal(sbSnap.rect.x, getBuildableBounds(model).minX);
    assert.ok(sbSnap.guides.some((g) => g.label === 'SETBACK'));
  });

  it('5. enforces plot boundaries and setback envelope', () => {
    const store = useHouseStore.getState();
    const before = JSON.stringify(store.model);

    // Outside plot boundary
    const outPlot = store.tryUpdateRoomRect('living', { x: -2, y: 8, width: 16, depth: 14 });
    assert.equal(outPlot, false);
    assert.equal(JSON.stringify(useHouseStore.getState().model), before);
    assert.match(useHouseStore.getState().editorFeedback?.message ?? '', /plot boundary/i);

    // Inside plot but inside setback (left setback is 4 ft)
    const inSetback = useHouseStore.getState().tryUpdateRoomRect('living', { x: 2, y: 8, width: 16, depth: 14 });
    assert.equal(inSetback, false);
    assert.equal(JSON.stringify(useHouseStore.getState().model), before);
    assert.match(useHouseStore.getState().editorFeedback?.message ?? '', /setback/i);
  });

  it('6. detects room collisions, highlights conflicts, and never mutates unrelated rooms', () => {
    const store = useHouseStore.getState();
    const before = JSON.stringify(store.model);

    // Attempt to push Kitchen into Dining Hall
    const ok = store.tryUpdateRoomRect('kitchen', { x: 30, y: 8, width: 10, depth: 14 });
    assert.equal(ok, false);
    assert.equal(JSON.stringify(useHouseStore.getState().model), before);

    const fb = useHouseStore.getState().editorFeedback;
    assert.ok(fb);
    assert.ok(fb.conflictingRoomIds.includes('dining'));
    assert.match(fb.message, /overlaps Dining Hall/i);
    assert.ok(fb.suggestedRect, 'Expected a valid suggested alternative');

    // Verify applying suggested edit yields a valid non-overlapping model!
    const applied = useHouseStore.getState().applySuggestedEdit();
    assert.equal(applied, true);
    const val = validateRoomRect(
      useHouseStore.getState().model,
      0,
      'kitchen',
      useHouseStore.getState().model.levels[0].rooms.find((r) => r.id === 'kitchen')!
    );
    assert.equal(val.ok, true);
  });

  it('7. respects locked rooms across move, resize, rotate, updateRoom, and delete', () => {
    const store = useHouseStore.getState();
    store.toggleRoomLock('kitchen');
    assert.equal(
      useHouseStore.getState().model.levels[0].rooms.find((r) => r.id === 'kitchen')!.locked,
      true
    );

    const before = JSON.stringify(useHouseStore.getState().model);
    assert.equal(useHouseStore.getState().tryUpdateRoomRect('kitchen', { x: 36, y: 8, width: 10, depth: 14 }), false);
    assert.equal(JSON.stringify(useHouseStore.getState().model), before);

    useHouseStore.getState().updateRoom('kitchen', { width: 12 });
    assert.equal(JSON.stringify(useHouseStore.getState().model), before);

    useHouseStore.getState().rotateRoom('kitchen', 1);
    assert.equal(JSON.stringify(useHouseStore.getState().model), before);

    useHouseStore.getState().deleteRoom('kitchen');
    assert.equal(JSON.stringify(useHouseStore.getState().model), before);

    useHouseStore.getState().selectRoom('kitchen');
    assert.equal(useHouseStore.getState().tryDeleteSelection(), false);
    assert.equal(JSON.stringify(useHouseStore.getState().model), before);

    // Multi-select move with locked room also rejected
    const multi = validateMultiRoomMove(useHouseStore.getState().model, 0, ['kitchen', 'dining'], 1, 0);
    assert.equal(multi.ok, false);
    assert.ok(multi.errors.some((e) => e.code === 'LOCKED'));

    // Unlock restores mutability
    useHouseStore.getState().toggleRoomLock('kitchen');
    assert.equal(useHouseStore.getState().tryUpdateRoomRect('kitchen', { x: 34, y: 8, width: 12, depth: 14 }), true);
  });

  it('11. rejects invalid edits safely including circulation disconnection', () => {
    const store = useHouseStore.getState();
    const before = JSON.stringify(store.model);

    // Move Kitchen to x=36, y=40 (floating detached inside setbacks -> disconnects circulation)
    const ok = store.tryUpdateRoomRect('kitchen', { x: 36, y: 40, width: 10, depth: 14 });
    assert.equal(ok, false);
    assert.equal(JSON.stringify(useHouseStore.getState().model), before);
    assert.match(useHouseStore.getState().editorFeedback?.message ?? '', /circulation/i);

    // Shrinking Living room east wall below existing door width or resizing west wall below window width
    const shrinkBad = validateRoomRect(useHouseStore.getState().model, 0, 'living', { x: 6, y: 8, width: 16, depth: 4 });
    assert.equal(shrinkBad.ok, false);
  });

  it('12. preserves multi-floor staircase alignment unless Sync Stairs is enabled', () => {
    const store = useHouseStore.getState();
    const before = JSON.stringify(store.model);

    // Moving staircase on L0 without syncStairs must be rejected
    const rejected = store.tryUpdateRoomRect('stair', { x: 22, y: 24, width: 8, depth: 10 });
    assert.equal(rejected, false);
    assert.equal(JSON.stringify(useHouseStore.getState().model), before);
    assert.match(useHouseStore.getState().editorFeedback?.message ?? '', /aligned with First Floor/i);

    // Enable syncStairs -> both L0 and L1 staircases move together in lockstep
    useHouseStore.getState().toggleSyncStairs();
    const synced = useHouseStore.getState().tryUpdateRoomRect('stair', { x: 22, y: 24, width: 8, depth: 10 });
    assert.equal(synced, true);
    const s0 = useHouseStore.getState().model.levels[0].rooms.find((r) => r.id === 'stair')!;
    const s1 = useHouseStore.getState().model.levels[1].rooms.find((r) => r.id === 'stair-1')!;
    assert.equal(s0.y, 24);
    assert.equal(s1.y, 24);
    assert.equal(s0.x, s1.x);
  });
});

describe('Phase 2 CAD Editor — Doors, Windows, History & Pipeline Sync', () => {
  beforeEach(() => {
    resetStore(makeSandboxModel());
  });

  it('8. places doors and windows and requires exterior wall exposure for windows', () => {
    const store = useHouseStore.getState();

    // Window on Living's north exterior wall succeeds
    assert.equal(store.tryAddOpening('living', 'north', 'window', 0.5, 4), true);

    // Window on Living's east wall (shared completely with Dining Hall) must be rejected
    assert.equal(useHouseStore.getState().tryAddOpening('living', 'east', 'window', 0.2, 3), false);
    assert.match(useHouseStore.getState().editorFeedback?.message ?? '', /exterior wall/i);

    // Exterior interval helper verifies exposed wall
    const lvl0 = useHouseStore.getState().model.levels[0];
    const living = lvl0.rooms.find((r) => r.id === 'living')!;
    assert.equal(getExposedIntervalsOnSide(living, 'east', lvl0.rooms).length, 0);
    assert.ok(getExposedIntervalsOnSide(living, 'north', lvl0.rooms).length >= 1);

    // Door on interior partition (Dining <-> Kitchen) succeeds
    assert.equal(useHouseStore.getState().tryAddOpening('dining', 'east', 'door', 0.5, 3), true);

    // Sliding door and arch placement
    assert.equal(useHouseStore.getState().tryAddOpening('kitchen', 'east', 'sliding_door', 0.5, 6), true);
  });

  it('9. prevents opening overlaps (same wall & shared wall), enforces bounds, moves, resizes, flips swing, and deletes', () => {
    const store = useHouseStore.getState();

    // Same wall overlap with op-win-l (west wall of living, center=15, width=5 -> 12.5..17.5)
    assert.equal(store.tryAddOpening('living', 'west', 'window', 0.5, 3), false);
    assert.match(useHouseStore.getState().editorFeedback?.message ?? '', /Overlaps existing/i);

    // Cross-room shared-wall overlap: Dining's west wall overlaps Living's east door (op-door-ld at center=15, w=3)
    assert.equal(useHouseStore.getState().tryAddOpening('dining', 'west', 'door', 0.5, 3), false);
    assert.match(useHouseStore.getState().editorFeedback?.message ?? '', /Overlaps existing/i);

    // Out-of-wall-bounds opening rejected
    const lvl0 = useHouseStore.getState().model.levels[0];
    const outBounds = validateOpeningEdit(lvl0, {
      roomId: 'living',
      side: 'north',
      type: 'window',
      offset: 0.05,
      width: 5,
      height: 5,
      sillHeight: 2.5,
    });
    assert.equal(outBounds.ok, false);
    assert.ok(outBounds.errors.some((e) => e.code === 'OPENING_BOUNDS'));

    // Move & resize existing door
    assert.equal(useHouseStore.getState().tryUpdateOpening('op-door-ld', { offset: 0.35, width: 3.5 }), true);
    const moved = useHouseStore.getState().model.levels[0].openings.find((o) => o.id === 'op-door-ld')!;
    assert.equal(moved.offset, 0.35);
    assert.equal(moved.width, 3.5);

    // Flip door swing (cycle, hinge, side) + verify SVG arc geometry helper
    assert.equal(moved.swing, 'in-left');
    assert.equal(useHouseStore.getState().flipOpeningSwing('op-door-ld', 'hinge'), true);
    assert.equal(
      useHouseStore.getState().model.levels[0].openings.find((o) => o.id === 'op-door-ld')!.swing,
      'in-right'
    );
    assert.equal(useHouseStore.getState().flipOpeningSwing('op-door-ld', 'side'), true);
    assert.equal(
      useHouseStore.getState().model.levels[0].openings.find((o) => o.id === 'op-door-ld')!.swing,
      'out-right'
    );
    assert.equal(cycleSwing('out-left', 'cycle'), 'in-left');
    const sg = computeDoorSwingGeometry(100, 100, 30, 'horizontal', 'out-right');
    assert.ok(sg.arcPath.startsWith('M '));

    // Delete opening
    useHouseStore.getState().deleteOpening('op-door-ld');
    assert.equal(
      useHouseStore.getState().model.levels[0].openings.some((o) => o.id === 'op-door-ld'),
      false
    );
  });

  it('10. undo and redo restore exact canonical HouseModel and derived views', () => {
    const store = useHouseStore.getState();
    const initialModel = cloneModel(store.model);
    const initialArea = store.geometry.totalBuiltUpArea;
    const initialBoqTotal = store.boq.totalINR;

    // 1. Resize kitchen (+2 ft width -> +28 sq.ft)
    assert.equal(store.tryUpdateRoomRect('kitchen', { x: 34, y: 8, width: 12, depth: 14 }), true);
    const afterResizeArea = useHouseStore.getState().geometry.totalBuiltUpArea;
    const afterResizeBoq = useHouseStore.getState().boq.totalINR;
    assert.equal(afterResizeArea, initialArea + 28);
    assert.ok(afterResizeBoq > initialBoqTotal);

    // 2. Add a window
    assert.equal(useHouseStore.getState().tryAddOpening('kitchen', 'east', 'window', 0.5, 5), true);
    const afterWinCount = useHouseStore.getState().geometry.totalWindowCount;
    assert.equal(afterWinCount, 2);

    // Undo window
    useHouseStore.getState().undo();
    assert.equal(useHouseStore.getState().geometry.totalWindowCount, 1);
    assert.equal(useHouseStore.getState().geometry.totalBuiltUpArea, afterResizeArea);

    // Undo resize
    useHouseStore.getState().undo();
    assert.equal(useHouseStore.getState().geometry.totalBuiltUpArea, initialArea);
    assert.equal(useHouseStore.getState().boq.totalINR, initialBoqTotal);
    assert.deepEqual(useHouseStore.getState().model.levels, initialModel.levels);

    // Redo resize
    useHouseStore.getState().redo();
    assert.equal(useHouseStore.getState().geometry.totalBuiltUpArea, afterResizeArea);
    assert.equal(useHouseStore.getState().boq.totalINR, afterResizeBoq);

    // Redo window
    useHouseStore.getState().redo();
    assert.equal(useHouseStore.getState().geometry.totalWindowCount, 2);
  });

  it('13. keeps HouseModel, derived walls, openings, rules, and DXF strictly synchronized', () => {
    const store = useHouseStore.getState();

    // Verify no opening is duplicated onto two derived wall segments
    const allAttachedIds = store.geometry.levels[0].walls.flatMap((w) => w.openings.map((o) => o.opening.id));
    assert.equal(allAttachedIds.length, new Set(allAttachedIds).size);
    assert.ok(findOpeningHostWall('op-win-l', store.geometry.levels[0].walls));

    // Measure exterior wall net area before and after adding a 5'x5' (25 sq.ft) window
    const extBefore = store.geometry.totalExteriorWallArea;
    assert.equal(store.tryAddOpening('kitchen', 'north', 'window', 0.5, 5), true);
    const extAfter = useHouseStore.getState().geometry.totalExteriorWallArea;
    assert.equal(Math.round(extBefore - extAfter), 25);

    // Check DXF export includes the newly added opening & updated rules
    const m = useHouseStore.getState().model;
    const g = useHouseStore.getState().geometry;
    const dxf = generateDXF(m, g);
    assert.ok(dxf.includes('WINDOWS'));
    assert.ok(dxf.includes('DOORS'));

    const rules = checkBuildingRules(m, g);
    assert.ok(rules.length > 0);

    // Also verify on a real Phase 1 generated floor plan!
    const gen = generateOptimalPlan(DEFAULT_GENERATOR_CONFIG, 12);
    assert.equal(gen.ok, true);
    assert.ok(gen.model);
    resetStore(gen.model);
    const genStore = useHouseStore.getState();
    const firstRoom: Room = genStore.model.levels[0].rooms[0];
    assert.ok(firstRoom);
    const genOpenings = genStore.model.levels[0].openings;
    if (genOpenings.length > 0) {
      const host = findOpeningHostWall(genOpenings[0].id, genStore.geometry.levels[0].walls);
      assert.ok(host);
    }
    const span = getOpeningAxisSpan(
      genOpenings[0] ?? { side: 'north', offset: 0.5, width: 3 },
      firstRoom
    );
    assert.ok(Number.isFinite(span.center));
  });

  it('14. keeps BOQ totals, quantities, and contingencies consistent across edits', () => {
    const store = useHouseStore.getState();
    const baseBoq = store.boq;
    assert.equal(baseBoq.contingencyINR, Math.round(baseBoq.subtotalINR * 0.08));
    assert.equal(baseBoq.totalINR, baseBoq.subtotalINR + baseBoq.contingencyINR);

    // Adding a sliding door (6'x8' = 48 sq.ft) must increase glazing area & reduce exterior wall area
    const glzBefore = baseBoq.items.find((i) => i.id === 'boq-glazing')!.quantity;
    const extBefore = baseBoq.items.find((i) => i.id === 'boq-ext-wall')!.quantity;
    assert.equal(store.tryAddOpening('kitchen', 'east', 'sliding_door', 0.5, 6), true);

    const afterBoq = useHouseStore.getState().boq;
    const glzAfter = afterBoq.items.find((i) => i.id === 'boq-glazing')!.quantity;
    const extAfter = afterBoq.items.find((i) => i.id === 'boq-ext-wall')!.quantity;
    assert.equal(glzAfter - glzBefore, 48);
    assert.equal(extBefore - extAfter, 48);
    assert.equal(afterBoq.totalINR, afterBoq.subtotalINR + afterBoq.contingencyINR);

    // Adding a door must increase door count by 1
    const doorsBefore = afterBoq.items.find((i) => i.id === 'boq-doors')!.quantity;
    assert.equal(useHouseStore.getState().tryAddOpening('dining', 'east', 'door', 0.5, 3), true);
    const doorsAfter = useHouseStore.getState().boq.items.find((i) => i.id === 'boq-doors')!.quantity;
    assert.equal(doorsAfter, doorsBefore + 1);

    // Direct pipeline equality check
    const s = useHouseStore.getState();
    const recomputedGeom = computeHouseGeometry(s.model);
    const recomputedBoq = calculateBOQ(s.model, recomputedGeom);
    assert.equal(s.boq.totalINR, recomputedBoq.totalINR);
    assert.equal(s.geometry.totalBuiltUpArea, recomputedGeom.totalBuiltUpArea);
  });
});
