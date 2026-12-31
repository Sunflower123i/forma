import { create } from 'zustand';
import { COURTYARD_VILLA, HOUSE_VARIANTS, cloneModel } from '../data/presets';
import { applyAICommand } from '../engine/ai';
import { callExternalAI, loadAIConfig, saveAIConfig, type AIConfig } from '../engine/aiApi';
import { calculateBOQ } from '../engine/boq';
import {
  DEFAULT_GENERATOR_CONFIG,
  generateOptimalPlan,
  type GeneratorConfig,
  type LayoutCandidate,
  type LayoutConflict,
  type LayoutScore,
} from '../engine/generator';
import { computeHouseGeometry } from '../engine/geometry';
import { checkBuildingRules } from '../engine/rules';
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

export type EditorTool = 'select' | 'add_room' | 'add_door' | 'add_window' | 'add_sliding';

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

  // UI state
  view: WorkspaceView;
  bottomTab: BottomTab;
  bottomExpanded: boolean;
  activeLevelIndex: number;
  selectedRoomId: string | null;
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
  showFurniture: boolean;
  showDimensions: boolean;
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
  toggleFurniture: () => void;
  toggleDimensions: () => void;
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
  rotateRoom: (roomId: string, cwSteps?: number) => void;
  addRoom: (type: RoomType, name: string, x: number, y: number, width: number, depth: number) => void;
  deleteRoom: (roomId: string) => void;
  addOpening: (roomId: string, side: Side, type: OpeningType, offset?: number) => void;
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

  view: 'studio',
  bottomTab: 'rooms',
  bottomExpanded: false,
  activeLevelIndex: 0,
  selectedRoomId: null,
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
  showFurniture: true,
  showDimensions: true,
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
    set({ activeLevelIndex: Math.max(0, Math.min(len - 1, idx)), selectedRoomId: null });
  },
  selectRoom: (selectedRoomId) => set({ selectedRoomId }),
  setEditorTool: (editorTool) => set({ editorTool }),
  setPlanTheme: (planTheme) => set({ planTheme }),
  setRenderMode: (renderMode) => set({ renderMode }),
  setUnit: (unit) => set({ unit }),
  setCurrency: (currency) => set({ currency }),
  setSunHour: (sunHour) => set({ sunHour }),
  toggleRoof: () => set((s) => ({ showRoof: !s.showRoof })),
  toggleIsolateFloor: () => set((s) => ({ isolateFloor: !s.isolateFloor })),
  toggleWalkthrough: () => set((s) => ({ walkthrough: !s.walkthrough })),
  toggleSnap: () => set((s) => ({ snapEnabled: !s.snapEnabled })),
  toggleFurniture: () => set((s) => ({ showFurniture: !s.showFurniture })),
  toggleDimensions: () => set((s) => ({ showDimensions: !s.showDimensions })),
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
    set({
      model: prev,
      past: past.slice(0, -1),
      future: [cloneModel(model), ...future.slice(0, 29)],
      ...derived,
      activeLevelIndex: Math.min(get().activeLevelIndex, prev.levels.length - 1),
      lastToast: 'Undid last change',
    });
  },

  redo: () => {
    const { past, future, model } = get();
    if (future.length === 0) return;
    const next = future[0];
    const derived = deriveAll(next);
    set({
      model: next,
      past: [...past, cloneModel(model)],
      future: future.slice(1),
      ...derived,
      activeLevelIndex: Math.min(get().activeLevelIndex, next.levels.length - 1),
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

  rotateRoom: (roomId, cwSteps = 1) => {
    const curr = cloneModel(get().model);
    const lvlIdx = curr.levels.findIndex((l) => l.rooms.some((r) => r.id === roomId));
    if (lvlIdx === -1) return;
    const res = rotateRoomAroundCenter(curr.levels[lvlIdx], roomId, curr.plot.width, curr.plot.depth, cwSteps);
    if (res.ok) {
      curr.levels[lvlIdx] = res.level;
      get().commitModel(curr, `Rotated room ${(cwSteps * 90) % 360}°`);
      return;
    }
    // If rotation collides in a tightly packed floor plan, swap W/D and reflow neighbors cleanly!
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
    set({ selectedRoomId: id, editorTool: 'select' });
  },

  deleteRoom: (roomId) => {
    const next = cloneModel(get().model);
    for (const lvl of next.levels) {
      const exists = lvl.rooms.some((r) => r.id === roomId);
      if (exists && lvl.rooms.length > 1) {
        lvl.rooms = lvl.rooms.filter((r) => r.id !== roomId);
        lvl.openings = lvl.openings.filter((o) => o.roomId !== roomId);
        lvl.furniture = lvl.furniture.filter((f) => f.roomId !== roomId);
        get().commitModel(next, 'Removed room & updated BOQ');
        set({ selectedRoomId: null });
        return;
      }
    }
  },

  addOpening: (roomId, side, type, offset = 0.5) => {
    const next = cloneModel(get().model);
    const lvl = next.levels[get().activeLevelIndex];
    if (!lvl) return;
    const room = lvl.rooms.find((r) => r.id === roomId);
    if (!room) return;
    if (room.openToSky || room.isBalcony) {
      set({ lastToast: 'Open zones do not accept enclosed doors/windows' });
      return;
    }
    const edgeLen = side === 'north' || side === 'south' ? room.width : room.depth;
    if (edgeLen < 3.2) {
      set({ lastToast: 'Wall is too short for an opening' });
      return;
    }
    const existingOnEdge = lvl.openings.filter((o) => o.roomId === roomId && o.side === side);
    if (existingOnEdge.length >= 2) {
      set({ lastToast: `Maximum 2 openings allowed on ${room.name} ${side} wall` });
      return;
    }
    const width =
      type === 'sliding_door'
        ? Math.min(8, Math.max(4, Math.min(edgeLen - 1.2, edgeLen * 0.55)))
        : type === 'window'
        ? Math.min(5.5, Math.max(2.4, Math.min(edgeLen - 1.2, edgeLen * 0.45)))
        : Math.min(3.4, Math.max(2.6, Math.min(edgeLen - 1.2, edgeLen * 0.35)));

    const minOff = Math.min(0.45, (width / 2 + 0.35) / edgeLen);
    const safeOffset = Math.max(minOff, Math.min(1 - minOff, offset));
    const candidate = { roomId, side, offset: safeOffset, width: +width.toFixed(1) };
    if (openingOverlapsExisting(candidate, room, lvl.openings, 0.3)) {
      set({ lastToast: 'Opening overlaps an existing door/window on this wall' });
      return;
    }

    lvl.openings.push({
      id: uid('op'),
      type,
      roomId,
      side,
      offset: +safeOffset.toFixed(3),
      width: +width.toFixed(1),
      height: type === 'window' ? 5 : type === 'sliding_door' ? 8 : 7.5,
      sillHeight: type === 'window' ? 2.5 : 0,
    });
    get().commitModel(next, `Added ${type.replace('_', ' ')} on ${side} wall`);
  },

  deleteOpening: (openingId) => {
    const next = cloneModel(get().model);
    for (const lvl of next.levels) {
      lvl.openings = lvl.openings.filter((o) => o.id !== openingId);
    }
    get().commitModel(next, 'Removed opening');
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
      lastScore: {
        overall: s.overall,
        aspectScore: s.aspectScore,
        packingScore: s.packingScore,
        solarScore: s.solarScore,
        daylightScore: s.daylightScore,
        candidatesEvaluated: state.lastScore.candidatesEvaluated,
        algorithm: state.lastScore.algorithm,
        spaceUtilization: s.spaceUtilization,
        dimensionSuitability: s.dimensionSuitability,
        circulationEfficiency: s.circulationEfficiency,
        privacy: s.privacy,
        adjacency: s.adjacency,
        exteriorAccess: s.exteriorAccess,
        potentialDaylight: s.potentialDaylight,
        potentialVentilation: s.potentialVentilation,
        explanation: s.explanation,
        disclaimer: s.disclaimer,
      },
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
}));
