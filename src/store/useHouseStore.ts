import { create } from 'zustand';
import { COURTYARD_VILLA, HOUSE_VARIANTS, cloneModel } from '../data/presets';
import { applyAICommand } from '../engine/ai';
import { callExternalAI, loadAIConfig, saveAIConfig, type AIConfig } from '../engine/aiApi';
import { calculateBOQ } from '../engine/boq';
import {
  DEFAULT_GENERATOR_CONFIG,
  generateOptimalPlan,
  toLayoutScore,
  type GeneratorConfig,
  type LayoutCandidate,
  type LayoutConflict,
  type LayoutScore,
} from '../engine/generator';
import { computeHouseGeometry } from '../engine/geometry';
import { checkBuildingRules } from '../engine/rules';
import {
  BUILDING_TYPE_META,
  briefToGeneratorConfig,
  createDefaultConsultationBrief,
  generateConsultationOptions,
  type ConsultationBrief,
  type ConsultationDesignOption,
} from '../engine/consultation';
import {
  DEFAULT_GRID_SPACING,
  buildDefaultOpening,
  cycleSwing,
  validateMultiRoomMove,
  validateOpeningEdit,
  validateRoomRect,
  type Rect,
} from '../engine/cad';
import {
  MIN_ROOM_SIZE,
  clampRectToPlot,
  findFreeRoomSlot,
  hasRoomCollision,
  isFurnitureAllowedInRoom,
  openingOverlapsExisting,
  resolveDisplacements,
  rotateRoomAroundCenter,
  sanitizeHouseModel,
} from '../engine/spatial';
import type {
  BottomTab,
  ChatMessage,
  Currency,
  FinishTier,
  FurnitureType,
  HouseGeometry,
  HouseModel,
  MaterialChoice,
  Opening,
  OpeningType,
  PlanTheme,
  RenderMode,
  Room,
  RoomType,
  Side,
  UnitSystem,
  WorkspaceView,
  BoqSummary,
  RuleIssue,
} from '../types/house';

export type EditorTool = 'select' | 'pan' | 'add_room' | 'add_door' | 'add_window' | 'add_sliding' | 'add_arch' | 'add_shutter';

export interface EditorFeedback {
  severity: 'error' | 'warning';
  message: string;
  suggestion?: string;
  conflictingRoomIds: string[];
  conflictingOpeningIds: string[];
  targetRoomId?: string;
  suggestedRect?: Rect;
}

interface HouseStore {
  model: HouseModel;
  savedProjects: HouseModel[];
  past: HouseModel[];
  future: HouseModel[];

  // Derived (always kept strictly in sync with `model`)
  geometry: HouseGeometry;
  boq: BoqSummary;
  rules: RuleIssue[];
  genConfig: GeneratorConfig;
  lastScore: LayoutScore;
  candidates: LayoutCandidate[];
  selectedCandidateId: string | null;
  layoutConflicts: LayoutConflict[];
  autoGenerate: boolean;
  hasChosenFacing: boolean;

  // Consultation workflow state (kept separate from canonical HouseModel until selected)
  consultationBrief: ConsultationBrief;
  consultationStep: number;
  consultationOptions: ConsultationDesignOption[];
  consultationConflicts: LayoutConflict[];
  consultationEvaluated: number;
  consultationSeed: number;
  selectedOptionId: string | null;

  // UI state
  view: WorkspaceView;
  bottomTab: BottomTab;
  bottomExpanded: boolean;
  activeLevelIndex: number;
  selectedRoomId: string | null;
  selectedRoomIds: string[];
  selectedOpeningId: string | null;
  editorTool: EditorTool;
  planTheme: PlanTheme;
  renderMode: RenderMode;
  unit: UnitSystem;
  currency: Currency;
  sunHour: number; // 6..20
  showRoof: boolean;
  isolateFloor: boolean;
  walkthrough: boolean;
  snapEnabled: boolean;
  gridSpacing: number;
  snapToRooms: boolean;
  syncStairs: boolean;
  showFurniture: boolean;
  showDimensions: boolean;
  editorFeedback: EditorFeedback | null;
  messages: ChatMessage[];
  aiConfig: AIConfig;
  aiLoading: boolean;
  lastToast: string | null;

  // Actions
  setView: (v: WorkspaceView) => void;
  setBottomTab: (t: BottomTab) => void;
  toggleBottom: () => void;
  setActiveLevelIndex: (idx: number) => void;
  selectRoom: (id: string | null) => void;
  toggleSelectRoom: (id: string, additive?: boolean) => void;
  selectOpening: (id: string | null) => void;
  clearSelection: () => void;
  setEditorTool: (tool: EditorTool) => void;
  setPlanTheme: (t: PlanTheme) => void;
  setRenderMode: (m: RenderMode) => void;
  setUnit: (u: UnitSystem) => void;
  setCurrency: (c: Currency) => void;
  setSunHour: (h: number) => void;
  toggleRoof: () => void;
  toggleIsolateFloor: () => void;
  toggleWalkthrough: () => void;
  toggleSnap: () => void;
  setGridSpacing: (spacing: number) => void;
  toggleSnapToRooms: () => void;
  toggleSyncStairs: () => void;
  toggleFurniture: () => void;
  toggleDimensions: () => void;
  clearEditorFeedback: () => void;
  setEditorFeedback: (feedback: EditorFeedback | null) => void;
  clearToast: () => void;

  // Model mutations (push undo snapshot)
  commitModel: (next: HouseModel, toast?: string) => void;
  previewModel: (next: HouseModel) => void;
  pushHistorySnapshot: (snapshot: HouseModel) => void;
  undo: () => void;
  redo: () => void;

  loadVariant: (model: HouseModel) => void;
  saveCurrentAsProject: () => void;
  updatePlot: (patch: Partial<HouseModel['plot']>) => void;
  updateSetbacks: (patch: Partial<HouseModel['setbacks']>) => void;
  setFinishTier: (tier: FinishTier) => void;
  setMaterial: (category: keyof MaterialChoice, materialId: string) => void;
  updateRoom: (roomId: string, patch: Partial<Room>, pushHistory?: boolean) => void;
  tryUpdateRoomRect: (roomId: string, rect: Rect) => boolean;
  tryMoveSelectedRooms: (dx: number, dy: number) => boolean;
  applySuggestedEdit: () => boolean;
  toggleRoomLock: (roomId: string) => void;
  setRoomsLocked: (roomIds: string[], locked: boolean) => void;
  rotateRoom: (roomId: string, cwSteps?: number) => void;
  addRoom: (type: RoomType, name: string, x: number, y: number, width: number, depth: number) => void;
  deleteRoom: (roomId: string) => void;
  tryDeleteSelection: () => boolean;
  addOpening: (roomId: string, side: Side, type: OpeningType, offset?: number) => void;
  tryAddOpening: (roomId: string, side: Side, type: OpeningType, offset?: number, width?: number) => boolean;
  tryUpdateOpening: (openingId: string, patch: Partial<Omit<Opening, 'id' | 'roomId'>>, pushHistory?: boolean) => boolean;
  flipOpeningSwing: (openingId: string, mode?: 'cycle' | 'hinge' | 'side') => boolean;
  deleteOpening: (openingId: string) => void;
  addFurniture: (roomId: string, type: FurnitureType) => void;
  rotateFurniture: (furnitureId: string, deltaDeg?: number) => void;
  runAIPrompt: (prompt: string) => Promise<void>;
  setAIConfig: (patch: Partial<AIConfig>) => void;
  addFloor: () => void;
  updateGeneratorConfig: (patch: Partial<GeneratorConfig>, autoRun?: boolean) => void;
  generateLayout: (candidates?: number, nextSeed?: boolean) => void;
  selectCandidate: (candidateId: string) => void;
  setFacingAndGenerate: (facing: Side) => void;
  toggleAutoGenerate: () => void;

  // Consultation actions
  startConsultation: (reset?: boolean) => void;
  setConsultationStep: (step: number) => void;
  updateConsultationBrief: (updater: (brief: ConsultationBrief) => ConsultationBrief) => void;
  setConsultationField: (fieldPath: string, value: string | number | boolean) => void;
  generateConsultationDesigns: (nextSeed?: boolean) => void;
  selectConsultationOption: (optionId: string, targetView?: 'plan' | 'studio') => void;
  clearConsultationResults: () => void;
}

function deriveAll(model: HouseModel) {
  const geometry = computeHouseGeometry(model);
  const boq = calculateBOQ(model, geometry);
  const rules = checkBuildingRules(model, geometry);
  return { geometry, boq, rules };
}

const initialGenerated = generateOptimalPlan(DEFAULT_GENERATOR_CONFIG, 16);
const initialModel = initialGenerated.model ?? cloneModel(COURTYARD_VILLA);
const initialDerived = deriveAll(initialModel);

const uid = (p: string) => `${p}-${Math.random().toString(36).slice(2, 8)}`;

export const useHouseStore = create<HouseStore>((set, get) => ({
  model: initialModel,
  savedProjects: [cloneModel(initialModel), ...HOUSE_VARIANTS.map((v) => cloneModel(v.model))],
  past: [],
  future: [],
  ...initialDerived,
  genConfig: { ...DEFAULT_GENERATOR_CONFIG },
  lastScore: initialGenerated.score,
  candidates: initialGenerated.candidates,
  selectedCandidateId: initialGenerated.candidates[0]?.id ?? null,
  layoutConflicts: initialGenerated.conflicts,
  autoGenerate: true,
  hasChosenFacing: true,

  consultationBrief: createDefaultConsultationBrief(),
  consultationStep: 0,
  consultationOptions: [],
  consultationConflicts: [],
  consultationEvaluated: 0,
  consultationSeed: 1042,
  selectedOptionId: null,

  view: 'consult',
  bottomTab: 'rooms',
  bottomExpanded: false,
  activeLevelIndex: 0,
  selectedRoomId: null,
  selectedRoomIds: [],
  selectedOpeningId: null,
  editorTool: 'select',
  planTheme: 'paper',
  renderMode: 'realistic',
  unit: 'ft',
  currency: 'INR',
  sunHour: 15.25,
  showRoof: true,
  isolateFloor: false,
  walkthrough: false,
  snapEnabled: true,
  gridSpacing: DEFAULT_GRID_SPACING,
  snapToRooms: true,
  syncStairs: false,
  showFurniture: true,
  showDimensions: true,
  editorFeedback: null,
  aiConfig: loadAIConfig(),
  aiLoading: false,
  lastToast: null,
  messages: [
    {
      id: 'm-welcome',
      role: 'assistant',
      text: 'FORMA Architect ready. One parametric house graph drives your 2D CAD plan, live 3D model, BOQ estimate, building rules, and DXF export. Try modifying the villa below.',
      changes: [`Loaded ${initialModel.name} (${initialModel.plot.width}'×${initialModel.plot.depth}', ${initialModel.levels.length} floor${initialModel.levels.length > 1 ? 's' : ''})`],
      timestamp: Date.now(),
    },
  ],

  setView: (view) => set({ view }),
  setBottomTab: (bottomTab) => set({ bottomTab, bottomExpanded: true }),
  toggleBottom: () => set((s) => ({ bottomExpanded: !s.bottomExpanded })),
  setActiveLevelIndex: (idx) => {
    const len = get().model.levels.length;
    set({
      activeLevelIndex: Math.max(0, Math.min(len - 1, idx)),
      selectedRoomId: null,
      selectedRoomIds: [],
      selectedOpeningId: null,
      editorFeedback: null,
    });
  },
  selectRoom: (selectedRoomId) =>
    set({
      selectedRoomId,
      selectedRoomIds: selectedRoomId ? [selectedRoomId] : [],
      selectedOpeningId: null,
    }),
  toggleSelectRoom: (id, additive = false) => {
    if (!additive) {
      set({ selectedRoomId: id, selectedRoomIds: [id], selectedOpeningId: null });
      return;
    }
    const curr = get().selectedRoomIds;
    const exists = curr.includes(id);
    const nextIds = exists ? curr.filter((x) => x !== id) : [...curr, id];
    set({
      selectedRoomIds: nextIds,
      selectedRoomId: nextIds[0] ?? null,
      selectedOpeningId: null,
    });
  },
  selectOpening: (selectedOpeningId) =>
    set({
      selectedOpeningId,
      selectedRoomId: null,
      selectedRoomIds: [],
    }),
  clearSelection: () =>
    set({
      selectedRoomId: null,
      selectedRoomIds: [],
      selectedOpeningId: null,
      editorFeedback: null,
    }),
  setEditorTool: (editorTool) => set({ editorTool, editorFeedback: null }),
  setPlanTheme: (planTheme) => set({ planTheme }),
  setRenderMode: (renderMode) => set({ renderMode }),
  setUnit: (unit) => set({ unit }),
  setCurrency: (currency) => set({ currency }),
  setSunHour: (sunHour) => set({ sunHour }),
  toggleRoof: () => set((s) => ({ showRoof: !s.showRoof })),
  toggleIsolateFloor: () => set((s) => ({ isolateFloor: !s.isolateFloor })),
  toggleWalkthrough: () => set((s) => ({ walkthrough: !s.walkthrough })),
  toggleSnap: () => set((s) => ({ snapEnabled: !s.snapEnabled })),
  setGridSpacing: (gridSpacing) => set({ gridSpacing: Math.max(0.1, Math.min(4, gridSpacing)) }),
  toggleSnapToRooms: () => set((s) => ({ snapToRooms: !s.snapToRooms })),
  toggleSyncStairs: () => set((s) => ({ syncStairs: !s.syncStairs })),
  toggleFurniture: () => set((s) => ({ showFurniture: !s.showFurniture })),
  toggleDimensions: () => set((s) => ({ showDimensions: !s.showDimensions })),
  clearEditorFeedback: () => set({ editorFeedback: null }),
  setEditorFeedback: (editorFeedback) => set({ editorFeedback }),
  clearToast: () => set({ lastToast: null }),

  commitModel: (next, toast) => {
    const prev = get().model;
    const clean = sanitizeHouseModel(next);
    const derived = deriveAll(clean);
    set((s) => ({
      model: { ...clean, updatedAt: new Date().toISOString() },
      past: [...s.past.slice(-29), cloneModel(prev)],
      future: [],
      ...derived,
      editorFeedback: null,
      lastToast: toast ?? s.lastToast,
    }));
  },

  previewModel: (next) => {
    const clean = sanitizeHouseModel(next);
    const derived = deriveAll(clean);
    set({ model: clean, ...derived });
  },

  pushHistorySnapshot: (snapshot) => {
    set((s) => ({
      past: [...s.past.slice(-29), snapshot],
      future: [],
    }));
  },

  undo: () => {
    const { past, future, model } = get();
    if (past.length === 0) return;
    const prev = past[past.length - 1];
    const derived = deriveAll(prev);
    const lvlIdx = Math.min(get().activeLevelIndex, prev.levels.length - 1);
    const lvl = prev.levels[lvlIdx];
    const validRoomIds = get().selectedRoomIds.filter((id) => lvl?.rooms.some((r) => r.id === id));
    const validOpId = lvl?.openings.some((o) => o.id === get().selectedOpeningId) ? get().selectedOpeningId : null;
    set({
      model: prev,
      past: past.slice(0, -1),
      future: [cloneModel(model), ...future.slice(0, 29)],
      ...derived,
      activeLevelIndex: lvlIdx,
      selectedRoomIds: validRoomIds,
      selectedRoomId: validRoomIds[0] ?? null,
      selectedOpeningId: validOpId,
      editorFeedback: null,
      lastToast: 'Undid last change',
    });
  },

  redo: () => {
    const { past, future, model } = get();
    if (future.length === 0) return;
    const next = future[0];
    const derived = deriveAll(next);
    const lvlIdx = Math.min(get().activeLevelIndex, next.levels.length - 1);
    const lvl = next.levels[lvlIdx];
    const validRoomIds = get().selectedRoomIds.filter((id) => lvl?.rooms.some((r) => r.id === id));
    const validOpId = lvl?.openings.some((o) => o.id === get().selectedOpeningId) ? get().selectedOpeningId : null;
    set({
      model: next,
      past: [...past, cloneModel(model)],
      future: future.slice(1),
      ...derived,
      activeLevelIndex: lvlIdx,
      selectedRoomIds: validRoomIds,
      selectedRoomId: validRoomIds[0] ?? null,
      selectedOpeningId: validOpId,
      editorFeedback: null,
      lastToast: 'Redid change',
    });
  },

  loadVariant: (model) => {
    const cloned = cloneModel(model);
    const derived = deriveAll(cloned);
    set({
      model: cloned,
      past: [],
      future: [],
      activeLevelIndex: 0,
      selectedRoomId: cloned.levels[0]?.rooms[0]?.id ?? null,
      selectedRoomIds: cloned.levels[0]?.rooms[0]?.id ? [cloned.levels[0].rooms[0].id] : [],
      selectedOpeningId: null,
      editorFeedback: null,
      ...derived,
      messages: [
        {
          id: uid('msg'),
          role: 'assistant',
          text: `Switched workspace to ${cloned.name}. All geometry, 3D meshes, BOQ quantities, and rules recalculated.`,
          changes: [`Plot ${cloned.plot.width}'×${cloned.plot.depth}' · ${cloned.levels.length} floor(s)`],
          timestamp: Date.now(),
        },
      ],
      lastToast: `Loaded ${cloned.name}`,
    });
  },

  saveCurrentAsProject: () => {
    const { model, savedProjects } = get();
    const copy = cloneModel({ ...model, id: uid('proj'), name: `${model.name} (Copy)`, updatedAt: new Date().toISOString() });
    set({ savedProjects: [copy, ...savedProjects], lastToast: `Saved snapshot "${copy.name}"` });
  },

  updatePlot: (patch) => {
    const next = cloneModel(get().model);
    next.plot = { ...next.plot, ...patch };
    get().commitModel(next, 'Plot geometry updated');
  },

  updateSetbacks: (patch) => {
    const next = cloneModel(get().model);
    next.setbacks = { ...next.setbacks, ...patch };
    get().commitModel(next, 'Setbacks recalculated');
  },

  setFinishTier: (tier) => {
    const next = cloneModel(get().model);
    next.finishTier = tier;
    get().commitModel(next, `Switched finish tier to ${tier.toUpperCase()}`);
  },

  setMaterial: (category, materialId) => {
    const next = cloneModel(get().model);
    next.materials = { ...next.materials, [category]: materialId };
    get().commitModel(next, `Updated ${category} material`);
  },

  updateRoom: (roomId, patch, pushHistory = true) => {
    const next = cloneModel(get().model);
    const pw = next.plot.width;
    const pd = next.plot.depth;
    let updated = false;

    for (let li = 0; li < next.levels.length; li++) {
      const lvl = next.levels[li];
      const idx = lvl.rooms.findIndex((x) => x.id === roomId);
      if (idx === -1) continue;
      const orig = lvl.rooms[idx];
      if (orig.locked && (patch.x !== undefined || patch.y !== undefined || patch.width !== undefined || patch.depth !== undefined)) {
        set({
          editorFeedback: {
            severity: 'error',
            message: `${orig.name} is locked. Unlock it before editing dimensions or position.`,
            conflictingRoomIds: [orig.id],
            conflictingOpeningIds: [],
          },
          lastToast: `${orig.name} is locked`,
        });
        return;
      }
      const merged: Room = { ...orig, ...patch };
      const clamped = clampRectToPlot(merged, pw, pd, MIN_ROOM_SIZE);
      merged.x = clamped.x;
      merged.y = clamped.y;
      merged.width = clamped.width;
      merged.depth = clamped.depth;

      lvl.rooms[idx] = merged;

      // If resizing/moving hits a neighbor, automatically displace neighbors instead of blocking dead!
      if (hasRoomCollision(merged, lvl.rooms, 0.2)) {
        next.levels[li] = resolveDisplacements(lvl, [merged.id], pw, pd, 24, next.setbacks);
      }
      updated = true;
      break;
    }

    if (!updated) return;
    if (pushHistory) get().commitModel(next);
    else get().previewModel(next);
  },

  tryUpdateRoomRect: (roomId, rect) => {
    const { model, activeLevelIndex, syncStairs } = get();
    const levelIndex = model.levels[activeLevelIndex]?.rooms.some((r) => r.id === roomId)
      ? activeLevelIndex
      : model.levels.findIndex((l) => l.rooms.some((r) => r.id === roomId));
    if (levelIndex === -1) return false;

    const validation = validateRoomRect(model, levelIndex, roomId, rect, { syncStairs });
    if (!validation.ok) {
      const primary = validation.errors[0];
      set({
        editorFeedback: {
          severity: 'error',
          message: primary.message,
          suggestion: primary.suggestion,
          conflictingRoomIds: validation.conflictingRoomIds,
          conflictingOpeningIds: primary.conflictingOpeningIds ?? [],
          targetRoomId: roomId,
          suggestedRect: validation.suggestedRect,
        },
        lastToast: primary.message,
      });
      return false;
    }

    const next = cloneModel(model);
    const lvl = next.levels[levelIndex];
    const room = lvl.rooms.find((r) => r.id === roomId);
    if (!room) return false;
    room.x = validation.rect.x;
    room.y = validation.rect.y;
    room.width = validation.rect.width;
    room.depth = validation.rect.depth;

    if (room.type === 'staircase' && syncStairs && next.levels.length > 1) {
      for (const otherLvl of next.levels) {
        if (otherLvl.index === levelIndex) continue;
        const st = otherLvl.rooms.find((r) => r.type === 'staircase');
        if (st && !st.locked) {
          st.x = validation.rect.x;
          st.y = validation.rect.y;
          st.width = validation.rect.width;
          st.depth = validation.rect.depth;
        }
      }
    }

    get().commitModel(next, `Updated ${room.name} (${validation.rect.width}'×${validation.rect.depth}')`);
    if (validation.warnings.length > 0) {
      set({
        editorFeedback: {
          severity: 'warning',
          message: validation.warnings[0].message,
          conflictingRoomIds: [],
          conflictingOpeningIds: validation.warnings[0].conflictingOpeningIds ?? [],
          targetRoomId: roomId,
        },
      });
    }
    return true;
  },

  tryMoveSelectedRooms: (dx, dy) => {
    const { model, activeLevelIndex, selectedRoomIds } = get();
    if (selectedRoomIds.length === 0) return false;
    if (selectedRoomIds.length === 1) {
      const r = model.levels[activeLevelIndex]?.rooms.find((x) => x.id === selectedRoomIds[0]);
      if (!r) return false;
      return get().tryUpdateRoomRect(r.id, {
        x: r.x + dx,
        y: r.y + dy,
        width: r.width,
        depth: r.depth,
      });
    }

    const res = validateMultiRoomMove(model, activeLevelIndex, selectedRoomIds, dx, dy);
    if (!res.ok) {
      const primary = res.errors[0];
      set({
        editorFeedback: {
          severity: 'error',
          message: primary.message,
          suggestion: primary.suggestion,
          conflictingRoomIds: res.conflictingRoomIds,
          conflictingOpeningIds: [],
        },
        lastToast: primary.message,
      });
      return false;
    }

    const next = cloneModel(model);
    const lvl = next.levels[activeLevelIndex];
    for (const r of lvl.rooms) {
      const nr = res.nextRects[r.id];
      if (nr) {
        r.x = nr.x;
        r.y = nr.y;
      }
    }
    get().commitModel(next, `Moved ${selectedRoomIds.length} rooms`);
    return true;
  },

  applySuggestedEdit: () => {
    const fb = get().editorFeedback;
    if (!fb?.targetRoomId || !fb.suggestedRect) return false;
    return get().tryUpdateRoomRect(fb.targetRoomId, fb.suggestedRect);
  },

  toggleRoomLock: (roomId) => {
    const next = cloneModel(get().model);
    for (const lvl of next.levels) {
      const r = lvl.rooms.find((x) => x.id === roomId);
      if (r) {
        r.locked = !r.locked;
        get().commitModel(next, r.locked ? `Locked ${r.name}` : `Unlocked ${r.name}`);
        return;
      }
    }
  },

  setRoomsLocked: (roomIds, locked) => {
    if (roomIds.length === 0) return;
    const idSet = new Set(roomIds);
    const next = cloneModel(get().model);
    let count = 0;
    for (const lvl of next.levels) {
      for (const r of lvl.rooms) {
        if (idSet.has(r.id) && Boolean(r.locked) !== locked) {
          r.locked = locked;
          count++;
        }
      }
    }
    if (count > 0) {
      get().commitModel(next, `${locked ? 'Locked' : 'Unlocked'} ${count} room${count > 1 ? 's' : ''}`);
    }
  },

  rotateRoom: (roomId, cwSteps = 1) => {
    const curr = cloneModel(get().model);
    const lvlIdx = curr.levels.findIndex((l) => l.rooms.some((r) => r.id === roomId));
    if (lvlIdx === -1) return;
    const target = curr.levels[lvlIdx].rooms.find((x) => x.id === roomId);
    if (target?.locked) {
      set({
        editorFeedback: {
          severity: 'error',
          message: `${target.name} is locked. Unlock it before rotating.`,
          conflictingRoomIds: [target.id],
          conflictingOpeningIds: [],
        },
        lastToast: `${target.name} is locked`,
      });
      return;
    }
    const res = rotateRoomAroundCenter(curr.levels[lvlIdx], roomId, curr.plot.width, curr.plot.depth, cwSteps);
    if (res.ok) {
      curr.levels[lvlIdx] = res.level;
      get().commitModel(curr, `Rotated room ${(cwSteps * 90) % 360}°`);
      return;
    }
    // Check if rotation collides with any locked room before reflowing
    const hasLocked = curr.levels[lvlIdx].rooms.some((r) => r.id !== roomId && r.locked);
    if (hasLocked) {
      set({
        editorFeedback: {
          severity: 'error',
          message: res.reason ?? 'Cannot rotate room due to locked neighbors.',
          conflictingRoomIds: [],
          conflictingOpeningIds: [],
        },
        lastToast: res.reason ?? 'Rotation blocked',
      });
      return;
    }
    // Safe fallback only when no locked rooms block: swap W/D and validate
    const lvl = curr.levels[lvlIdx];
    const r = lvl.rooms.find((x) => x.id === roomId);
    if (!r) return;
    const steps = ((cwSteps % 4) + 4) % 4;
    if (steps % 2 === 1) {
      const cx = r.x + r.width / 2;
      const cy = r.y + r.depth / 2;
      const nw = Math.min(curr.plot.width, r.depth);
      const nd = Math.min(curr.plot.depth, r.width);
      const clamped = clampRectToPlot({ x: cx - nw / 2, y: cy - nd / 2, width: nw, depth: nd }, curr.plot.width, curr.plot.depth, MIN_ROOM_SIZE);
      r.x = clamped.x;
      r.y = clamped.y;
      r.width = clamped.width;
      r.depth = clamped.depth;
    }
    curr.levels[lvlIdx] = resolveDisplacements(lvl, [roomId], curr.plot.width, curr.plot.depth, 24, curr.setbacks);
    get().commitModel(curr, `Rotated ${r.name} & reflowed neighbors`);
  },

  addRoom: (type, name, x, y, width, depth) => {
    const next = cloneModel(get().model);
    const lvl = next.levels[get().activeLevelIndex];
    if (!lvl) return;
    const slot = findFreeRoomSlot(lvl.rooms, x, y, Math.max(4, width), Math.max(4, depth), next.plot.width, next.plot.depth);
    if (!slot) {
      set({ lastToast: 'No free space left on this floor for a new room' });
      return;
    }
    const id = uid('r');
    lvl.rooms.push({
      id,
      name,
      type,
      ...slot,
      isBalcony: type === 'balcony' || type === 'terrace',
      openToSky: type === 'courtyard',
      wallHeight: type === 'balcony' || type === 'terrace' || type === 'courtyard' ? 3.5 : undefined,
    });
    get().commitModel(next, `Added ${name} (${slot.width}'×${slot.depth}')`);
    set({ selectedRoomId: id, selectedRoomIds: [id], selectedOpeningId: null, editorTool: 'select' });
  },

  deleteRoom: (roomId) => {
    const next = cloneModel(get().model);
    for (const lvl of next.levels) {
      const target = lvl.rooms.find((r) => r.id === roomId);
      if (!target) continue;
      if (target.locked) {
        set({
          editorFeedback: {
            severity: 'error',
            message: `${target.name} is locked. Unlock it before deleting.`,
            conflictingRoomIds: [target.id],
            conflictingOpeningIds: [],
          },
          lastToast: `${target.name} is locked`,
        });
        return;
      }
      if (lvl.rooms.length > 1) {
        lvl.rooms = lvl.rooms.filter((r) => r.id !== roomId);
        lvl.openings = lvl.openings.filter((o) => o.roomId !== roomId);
        lvl.furniture = lvl.furniture.filter((f) => f.roomId !== roomId);
        get().commitModel(next, `Removed ${target.name} & updated BOQ`);
        const remaining = get().selectedRoomIds.filter((id) => id !== roomId);
        set({ selectedRoomIds: remaining, selectedRoomId: remaining[0] ?? null });
        return;
      }
    }
  },

  tryDeleteSelection: () => {
    const { selectedOpeningId, selectedRoomIds, model, activeLevelIndex } = get();
    if (selectedOpeningId) {
      get().deleteOpening(selectedOpeningId);
      set({ selectedOpeningId: null });
      return true;
    }
    if (selectedRoomIds.length === 0) return false;
    const next = cloneModel(model);
    const lvl = next.levels[activeLevelIndex];
    if (!lvl) return false;
    const locked = lvl.rooms.filter((r) => selectedRoomIds.includes(r.id) && r.locked);
    if (locked.length > 0) {
      set({
        editorFeedback: {
          severity: 'error',
          message: `${locked.map((r) => r.name).join(', ')} locked — unlock before deleting.`,
          conflictingRoomIds: locked.map((r) => r.id),
          conflictingOpeningIds: [],
        },
        lastToast: 'Unlock room before deleting',
      });
      return false;
    }
    const delSet = new Set(selectedRoomIds);
    if (lvl.rooms.length - delSet.size < 1) {
      set({
        editorFeedback: {
          severity: 'error',
          message: 'Cannot delete the last remaining room on a floor.',
          conflictingRoomIds: [],
          conflictingOpeningIds: [],
        },
        lastToast: 'Floor must keep at least 1 room',
      });
      return false;
    }
    lvl.rooms = lvl.rooms.filter((r) => !delSet.has(r.id));
    lvl.openings = lvl.openings.filter((o) => !delSet.has(o.roomId));
    lvl.furniture = lvl.furniture.filter((f) => !delSet.has(f.roomId));
    get().commitModel(next, `Removed ${delSet.size} room${delSet.size > 1 ? 's' : ''} & updated BOQ`);
    set({ selectedRoomIds: [], selectedRoomId: null });
    return true;
  },

  addOpening: (roomId, side, type, offset = 0.5) => {
    get().tryAddOpening(roomId, side, type, offset);
  },

  tryAddOpening: (roomId, side, type, offset = 0.5, width) => {
    const next = cloneModel(get().model);
    const lvl = next.levels[get().activeLevelIndex];
    if (!lvl) return false;
    const room = lvl.rooms.find((r) => r.id === roomId);
    if (!room) return false;

    const draft = buildDefaultOpening(uid('op'), room, side, type, offset, width);
    const check = validateOpeningEdit(lvl, {
      roomId: draft.roomId,
      side: draft.side,
      type: draft.type,
      offset: draft.offset,
      width: draft.width,
      height: draft.height,
      sillHeight: draft.sillHeight,
      swing: draft.swing,
    });

    if (!check.ok) {
      const primary = check.errors[0];
      set({
        editorFeedback: {
          severity: 'error',
          message: primary.message,
          suggestion: primary.suggestion,
          conflictingRoomIds: check.conflictingRoomIds,
          conflictingOpeningIds: check.conflictingOpeningIds,
        },
        lastToast: primary.message,
      });
      return false;
    }

    lvl.openings.push(draft);
    get().commitModel(next, `Added ${type.replace('_', ' ')} (${draft.width}'×${draft.height}') on ${room.name} ${side}`);
    set({ selectedOpeningId: draft.id, selectedRoomId: null, selectedRoomIds: [] });
    return true;
  },

  tryUpdateOpening: (openingId, patch, pushHistory = true) => {
    const next = cloneModel(get().model);
    let targetLvlIdx = -1;
    let targetIdx = -1;
    for (let li = 0; li < next.levels.length; li++) {
      const oi = next.levels[li].openings.findIndex((o) => o.id === openingId);
      if (oi !== -1) {
        targetLvlIdx = li;
        targetIdx = oi;
        break;
      }
    }
    if (targetLvlIdx === -1) return false;

    const lvl = next.levels[targetLvlIdx];
    const orig = lvl.openings[targetIdx];
    const merged: Opening = { ...orig, ...patch };
    if (merged.type !== 'door') merged.swing = undefined;
    else if (!merged.swing) merged.swing = orig.swing ?? 'in-left';

    const check = validateOpeningEdit(lvl, merged);
    if (!check.ok) {
      const primary = check.errors[0];
      set({
        editorFeedback: {
          severity: 'error',
          message: primary.message,
          suggestion: primary.suggestion,
          conflictingRoomIds: check.conflictingRoomIds,
          conflictingOpeningIds: check.conflictingOpeningIds,
        },
        lastToast: primary.message,
      });
      return false;
    }

    lvl.openings[targetIdx] = merged;
    if (pushHistory) get().commitModel(next, `Updated ${merged.type.replace('_', ' ')}`);
    else get().previewModel(next);
    return true;
  },

  flipOpeningSwing: (openingId, mode = 'cycle') => {
    const { model } = get();
    for (const lvl of model.levels) {
      const op = lvl.openings.find((o) => o.id === openingId);
      if (!op || op.type !== 'door') continue;
      const nextSwing = cycleSwing(op.swing, mode);
      return get().tryUpdateOpening(openingId, { swing: nextSwing }, true);
    }
    return false;
  },

  deleteOpening: (openingId) => {
    const next = cloneModel(get().model);
    let removed = false;
    for (const lvl of next.levels) {
      const before = lvl.openings.length;
      lvl.openings = lvl.openings.filter((o) => o.id !== openingId);
      if (lvl.openings.length !== before) removed = true;
    }
    if (!removed) return;
    get().commitModel(next, 'Removed opening');
    if (get().selectedOpeningId === openingId) {
      set({ selectedOpeningId: null });
    }
  },

  addFurniture: (roomId, type) => {
    const next = cloneModel(get().model);
    const lvl = next.levels[get().activeLevelIndex];
    if (!lvl) return;
    const room = lvl.rooms.find((r) => r.id === roomId);
    if (!room) return;
    if (!isFurnitureAllowedInRoom(type, room.type)) {
      set({ lastToast: `${type.replace('_', ' ')} is not valid inside ${room.name}` });
      return;
    }
    const defaults: Record<FurnitureType, [number, number]> = {
      sofa: [7.5, 3],
      l_sofa: [9, 6],
      bed_king: [6.5, 6.8],
      bed_queen: [5.5, 6.4],
      dining_table: [6, 3.4],
      coffee_table: [4, 2.2],
      kitchen_counter: [2.3, 8],
      island: [2.3, 5.5],
      tv_unit: [1.4, 6.5],
      wardrobe: [2, 6],
      desk: [5, 2.4],
      car: [13, 5],
      wc: [1.6, 2.2],
      vanity: [3, 1.8],
      theatre_seating: [8.5, 5],
      plant: [2.5, 2.5],
      stairs_mesh: [6, 10],
      lounger: [3.2, 6],
    };
    const [width, depth] = defaults[type];
    lvl.furniture.push({
      id: uid('f'),
      type,
      roomId,
      relX: 0.5,
      relY: 0.5,
      width: Math.min(width, room.width - 0.8),
      depth: Math.min(depth, room.depth - 0.8),
      rotation: 0,
    });
    get().commitModel(next, `Placed ${type.replace('_', ' ')}`);
  },

  rotateFurniture: (furnitureId, deltaDeg = 90) => {
    const next = cloneModel(get().model);
    for (const lvl of next.levels) {
      const f = lvl.furniture.find((item) => item.id === furnitureId);
      if (f) {
        f.rotation = (((f.rotation ?? 0) + deltaDeg) % 360 + 360) % 360;
        get().commitModel(next, `Rotated object to ${f.rotation}°`);
        return;
      }
    }
  },

  setAIConfig: (patch) => {
    const next = { ...get().aiConfig, ...patch };
    saveAIConfig(next);
    set({ aiConfig: next, lastToast: `AI endpoint set to ${next.provider.toUpperCase()}` });
  },

  runAIPrompt: async (prompt) => {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    const userMsg: ChatMessage = {
      id: uid('u'),
      role: 'user',
      text: trimmed,
      timestamp: Date.now(),
    };
    set((s) => ({ messages: [...s.messages, userMsg] }));

    const cfg = get().aiConfig;
    const useExternal =
      cfg.provider === 'nvidia' ||
      (cfg.provider !== 'local' &&
        (cfg.provider === 'custom' ? Boolean(cfg.baseUrl.trim()) : Boolean(cfg.apiKey.trim())));

    if (useExternal) {
      set({ aiLoading: true });
      try {
        const result = await callExternalAI(trimmed, get().model, cfg);
        const botMsg: ChatMessage = {
          id: uid('a'),
          role: 'assistant',
          text: result.reply,
          changes: result.changes,
          timestamp: Date.now() + 1,
        };
        if (result.changes.length > 0) {
          get().commitModel(result.model, result.changes[0]);
        }
        set((s) => ({ messages: [...s.messages, botMsg], aiLoading: false }));
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'AI endpoint error';
        const errBot: ChatMessage = {
          id: uid('a'),
          role: 'assistant',
          text: `${msg} — fell back to local parser.`,
          timestamp: Date.now() + 1,
        };
        set((s) => ({ messages: [...s.messages, errBot], aiLoading: false }));
      }
    }

    const result = applyAICommand(trimmed, get().model);
    const botMsg: ChatMessage = {
      id: uid('a'),
      role: 'assistant',
      text: result.reply,
      changes: result.changes,
      timestamp: Date.now() + 1,
    };
    if (result.changes.length > 0) {
      get().commitModel(result.model, result.changes[0]);
      if (result.changes.some((c) => /First Floor|Floor 2/.test(c)) && result.model.levels.length > 1) {
        set({ activeLevelIndex: result.model.levels.length - 1 });
      }
    }
    set((s) => ({ messages: [...s.messages, botMsg] }));
  },

  addFloor: () => {
    const current = get().model;
    if (current.levels.length >= 4) return;
    const next = cloneModel(current);
    const idx = next.levels.length;
    const base = next.levels[0];
    next.levels.push({
      id: uid('lvl'),
      name: idx === 1 ? 'First Floor' : idx === 2 ? 'Second Floor' : `Level ${idx}`,
      index: idx,
      ceilingHeight: 10.5,
      rooms: base.rooms
        .filter((r) => r.type !== 'garage' && r.type !== 'foyer')
        .map((r) => ({ ...r, id: uid('r') })),
      openings: [],
      furniture: [],
    });
    get().commitModel(next, `Added Floor ${idx + 1}`);
    set({ activeLevelIndex: idx });
  },

  updateGeneratorConfig: (patch, autoRun) => {
    const nextCfg: GeneratorConfig = { ...get().genConfig, ...patch };
    set({ genConfig: nextCfg });
    const shouldRun = autoRun ?? get().autoGenerate;
    if (!shouldRun) return;

    const res = generateOptimalPlan(nextCfg, 16);
    if (!res.ok || !res.model) {
      set({
        candidates: [],
        selectedCandidateId: null,
        layoutConflicts: res.conflicts,
        lastToast: res.conflicts[0]?.title ?? 'No valid layout for current constraints',
      });
      return;
    }

    const derived = deriveAll(res.model);
    const prev = cloneModel(get().model);
    set((s) => ({
      model: res.model!,
      past: [...s.past.slice(-29), prev],
      future: [],
      lastScore: res.score,
      candidates: res.candidates,
      selectedCandidateId: res.candidates[0]?.id ?? null,
      layoutConflicts: res.conflicts,
      ...derived,
      activeLevelIndex: Math.min(get().activeLevelIndex, res.model!.levels.length - 1),
      selectedRoomId: null,
      lastToast: `Auto-solved ${nextCfg.plotWidth}'×${nextCfg.plotDepth}' ${nextCfg.facing.toUpperCase()} (${res.candidates.length} alt · ${res.score.overall}/100)`,
    }));
  },

  generateLayout: (candidates = 16, nextSeed = true) => {
    const curr = get().genConfig;
    const cfg: GeneratorConfig = nextSeed ? { ...curr, seed: curr.seed + 131 } : curr;
    const res = generateOptimalPlan(cfg, candidates);
    if (!res.ok || !res.model) {
      set({
        genConfig: cfg,
        candidates: [],
        selectedCandidateId: null,
        layoutConflicts: res.conflicts,
        lastToast: res.conflicts[0]?.title ?? 'No valid layout for current constraints',
      });
      return;
    }

    const derived = deriveAll(res.model);
    const prev = cloneModel(get().model);
    set((s) => ({
      genConfig: cfg,
      model: res.model!,
      lastScore: res.score,
      candidates: res.candidates,
      selectedCandidateId: res.candidates[0]?.id ?? null,
      layoutConflicts: res.conflicts,
      past: [...s.past.slice(-29), prev],
      future: [],
      ...derived,
      activeLevelIndex: Math.min(get().activeLevelIndex, res.model!.levels.length - 1),
      selectedRoomId: null,
      lastToast: `Solved ${res.candidates.length} valid alt · Top score ${res.score.overall}/100`,
    }));
  },

  selectCandidate: (candidateId) => {
    const candidate = get().candidates.find((c) => c.id === candidateId);
    if (!candidate) return;
    const next = cloneModel(candidate.model);
    const derived = deriveAll(next);
    const prev = cloneModel(get().model);
    const s = candidate.score;
    set((state) => ({
      model: next,
      past: [...state.past.slice(-29), prev],
      future: [],
      selectedCandidateId: candidate.id,
      lastScore: toLayoutScore(candidate, state.lastScore.candidatesEvaluated, state.lastScore.algorithm),
      ...derived,
      activeLevelIndex: Math.min(state.activeLevelIndex, next.levels.length - 1),
      selectedRoomId: null,
      lastToast: `Loaded ${candidate.variantLabel} (${s.overall}/100)`,
    }));
  },

  setFacingAndGenerate: (facing) => {
    const cfg: GeneratorConfig = { ...get().genConfig, facing };
    const res = generateOptimalPlan(cfg, 16);
    if (!res.ok || !res.model) {
      set({
        genConfig: cfg,
        hasChosenFacing: true,
        candidates: [],
        selectedCandidateId: null,
        layoutConflicts: res.conflicts,
        lastToast: res.conflicts[0]?.title ?? 'No valid layout for selected facing',
      });
      return;
    }

    const derived = deriveAll(res.model);
    const prev = cloneModel(get().model);
    set((s) => ({
      genConfig: cfg,
      hasChosenFacing: true,
      model: res.model!,
      past: [...s.past.slice(-29), prev],
      future: [],
      lastScore: res.score,
      candidates: res.candidates,
      selectedCandidateId: res.candidates[0]?.id ?? null,
      layoutConflicts: res.conflicts,
      ...derived,
      activeLevelIndex: 0,
      selectedRoomId: null,
      lastToast: `Oriented ${facing.toUpperCase()}-facing · ${res.candidates.length} alt (${res.score.overall}/100)`,
    }));
  },

  toggleAutoGenerate: () => set((s) => ({ autoGenerate: !s.autoGenerate })),

  startConsultation: (reset = false) =>
    set((s) => ({
      view: 'consult',
      consultationStep: 0,
      consultationBrief: reset ? createDefaultConsultationBrief() : s.consultationBrief,
      consultationOptions: reset ? [] : s.consultationOptions,
      consultationConflicts: reset ? [] : s.consultationConflicts,
      selectedOptionId: reset ? null : s.selectedOptionId,
    })),

  setConsultationStep: (step) =>
    set({ consultationStep: Math.max(0, Math.min(7, step)) }),

  updateConsultationBrief: (updater) =>
    set((s) => {
      const next = updater(structuredClone(s.consultationBrief));
      // Keep dependent flags coherent without discarding unrelated answers
      if (next.building.type === 'single_floor') next.building.floors = 1;
      if (next.building.type === 'three_floor') next.building.floors = 3;
      if (next.building.floors === 1) next.rooms.masterFloor = 'ground';
      next.rooms.parking = next.parking.needCarParking;
      return { consultationBrief: next };
    }),

  setConsultationField: (fieldPath, value) => {
    get().updateConsultationBrief((brief) => {
      const [section, key] = fieldPath.split('.') as [keyof ConsultationBrief, string];
      if (!section || !key || !(section in brief)) return brief;
      const target = brief[section] as Record<string, unknown>;
      if (key in target) {
        if (typeof target[key] === 'boolean') target[key] = value === true || value === 'true';
        else if (typeof target[key] === 'number') target[key] = Number(value);
        else target[key] = value;
      }
      if (section === 'rooms' && key === 'parking') {
        brief.parking.needCarParking = Boolean(target[key]);
      } else if (section === 'parking' && key === 'needCarParking') {
        brief.rooms.parking = Boolean(target[key]);
      }
      if (section === 'building' && key === 'type') {
        const meta = BUILDING_TYPE_META[value as ConsultationBrief['building']['type']];
        if (meta) brief.building.floors = meta.defaultFloors;
      }
      return brief;
    });
  },

  generateConsultationDesigns: (nextSeed = false) => {
    const seed = nextSeed ? get().consultationSeed + 131 : get().consultationSeed;
    const res = generateConsultationOptions(get().consultationBrief, seed);
    set({
      consultationSeed: seed,
      consultationOptions: res.options,
      consultationConflicts: res.conflicts,
      consultationEvaluated: res.evaluatedCount,
      selectedOptionId: res.options[0]?.id ?? null,
      lastToast: res.ok
        ? `Generated ${res.options.length} personalized design alternative${res.options.length > 1 ? 's' : ''}`
        : res.conflicts[0]?.title ?? 'Adjust requirements to generate valid designs',
    });
  },

  selectConsultationOption: (optionId, targetView = 'studio') => {
    const { consultationOptions, consultationBrief, consultationSeed } = get();
    const opt = consultationOptions.find((o) => o.id === optionId);
    if (!opt) return;
    const chosen = cloneModel(opt.candidate.model);
    const derived = deriveAll(chosen);
    const nextCfg = briefToGeneratorConfig(consultationBrief, { seed: consultationSeed });

    set({
      model: chosen,
      past: [],
      future: [],
      ...derived,
      genConfig: nextCfg,
      candidates: consultationOptions.map((o) => o.candidate),
      selectedCandidateId: opt.candidate.id,
      selectedOptionId: opt.id,
      lastScore: toLayoutScore(
        opt.candidate,
        get().consultationEvaluated,
        'Constraint-Based Multi-Archetype Core Solver + Consultation Brief'
      ),
      activeLevelIndex: 0,
      selectedRoomId: null,
      selectedRoomIds: [],
      selectedOpeningId: null,
      editorFeedback: null,
      hasChosenFacing: true,
      view: targetView,
      lastToast: `Opened ${opt.title} in ${targetView === 'plan' ? '2D CAD Editor' : 'Studio'}`,
      messages: [
        {
          id: uid('msg'),
          role: 'assistant',
          text: `Loaded ${opt.title} (${opt.focusTag}) tailored from your consultation brief: ${opt.whyRecommended}`,
          changes: opt.designDecisions,
          timestamp: Date.now(),
        },
      ],
    });
  },

  clearConsultationResults: () =>
    set({ consultationOptions: [], consultationConflicts: [], selectedOptionId: null }),
}));
