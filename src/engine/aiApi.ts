import type { HouseModel, Room } from '../types/house';
import { clampRectToPlot, resolveDisplacements, sanitizeHouseModel } from './spatial';

export type AIProvider = 'nvidia' | 'local' | 'gemini' | 'openai' | 'custom';

export interface AIConfig {
  provider: AIProvider;
  apiKey: string;
  baseUrl: string;
  model: string;
}

export const DEFAULT_AI_CONFIG: AIConfig = {
  provider: 'nvidia',
  apiKey: '',
  baseUrl: '/api/nvidia/v1',
  model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
};

const STORAGE_KEY = 'forma_ai_config_v2';

export function loadAIConfig(): AIConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_AI_CONFIG };
    const parsed = JSON.parse(raw) as Partial<AIConfig>;
    return { ...DEFAULT_AI_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_AI_CONFIG };
  }
}

export function saveAIConfig(cfg: AIConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage quota errors
  }
}

interface AIPatchResponse {
  summary: string;
  changes?: string[];
  ops?: Array<
    | { op: 'resize_room'; roomNameOrType: string; width?: number; depth?: number; deltaW?: number; deltaD?: number }
    | { op: 'add_room'; levelIndex: number; name: string; type: Room['type']; x: number; y: number; width: number; depth: number }
    | { op: 'remove_room'; roomNameOrType: string }
    | { op: 'set_material'; category: keyof HouseModel['materials']; materialId: string }
    | { op: 'set_finish_tier'; tier: HouseModel['finishTier'] }
    | { op: 'set_plot'; width: number; depth: number }
  >;
}

const SYSTEM_PROMPT = `You are FORMA, an architectural parametric geometry engine.
Given the current HouseModel JSON and a user instruction, return ONLY valid JSON matching:
{
  "summary": "short 1-sentence explanation",
  "changes": ["bullet 1", "bullet 2"],
  "ops": [
    { "op": "resize_room", "roomNameOrType": "Kitchen", "width": 12, "depth": 14 },
    { "op": "add_room", "levelIndex": 1, "name": "Home Theatre", "type": "theatre", "x": 10, "y": 10, "width": 14, "depth": 12 },
    { "op": "remove_room", "roomNameOrType": "Study" },
    { "op": "set_material", "category": "exteriorWall", "materialId": "ext-concrete" },
    { "op": "set_finish_tier", "tier": "premium" },
    { "op": "set_plot", "width": 50, "depth": 70 }
  ]
}
Valid room types: living, dining, kitchen, master_bedroom, bedroom, bathroom, foyer, staircase, balcony, terrace, theatre, study, garage, utility, courtyard, pooja, walk_in.
Valid exteriorWall materialIds: ext-plaster-warm, ext-travertine, ext-concrete, ext-charcoal, ext-terracotta.
Valid flooring materialIds: flr-marble-calacatta, flr-oak, flr-terrazzo, flr-vitrified.
Valid woodAccent materialIds: wood-walnut, wood-teak, wood-ebony.
Valid roof materialIds: roof-obsidian, roof-limestone, roof-terracotta.
Valid glazing materialIds: glz-low-e-teal, glz-clear, glz-bronze.
Rules: Keep all rooms inside plot bounds, non-overlapping, architecturally realistic. Respond with ONLY the raw JSON object.`;

function extractJson(text: string): AIPatchResponse {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();

  // Fast path: whole response is valid JSON
  try {
    const direct = JSON.parse(cleaned) as AIPatchResponse;
    if (direct && typeof direct === 'object') return direct;
  } catch {
    // continue to balanced brace scan
  }

  // Balanced-brace scanner: finds the LAST valid JSON object containing `ops` or `summary`
  const candidates: AIPatchResponse[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i] !== '{') continue;
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let j = i; j < cleaned.length; j++) {
      const ch = cleaned[j];
      if (esc) { esc = false; continue; }
      if (ch === '\\' && inStr) { esc = true; continue; }
      if (ch === '"') { inStr = !inStr; continue; }
      if (inStr) continue;
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          try {
            const parsed = JSON.parse(cleaned.slice(i, j + 1)) as AIPatchResponse;
            if (parsed && typeof parsed === 'object' && ('ops' in parsed || 'summary' in parsed)) {
              candidates.push(parsed);
            }
          } catch {
            // keep scanning
          }
          break;
        }
      }
    }
  }
  if (candidates.length > 0) return candidates[candidates.length - 1];
  throw new Error('Model did not return valid JSON.');
}

function findRoomByNameOrType(model: HouseModel, query: string): { lvlIdx: number; room: Room } | null {
  const q = query.toLowerCase();
  for (let i = 0; i < model.levels.length; i++) {
    const exact = model.levels[i].rooms.find((r) => r.name.toLowerCase() === q || r.name.toLowerCase().includes(q));
    if (exact) return { lvlIdx: i, room: exact };
  }
  for (let i = 0; i < model.levels.length; i++) {
    const byType = model.levels[i].rooms.find((r) => r.type.toLowerCase() === q || r.type.replace('_', ' ').includes(q));
    if (byType) return { lvlIdx: i, room: byType };
  }
  return null;
}

function applyOps(current: HouseModel, patch: AIPatchResponse): { model: HouseModel; changes: string[] } {
  const next: HouseModel = JSON.parse(JSON.stringify(current));
  const applied: string[] = [];
  const anchorsByLevel = new Map<number, string[]>();
  const addAnchor = (lvlIdx: number, roomId: string) => {
    const arr = anchorsByLevel.get(lvlIdx) ?? [];
    arr.push(roomId);
    anchorsByLevel.set(lvlIdx, arr);
  };

  for (const op of patch.ops ?? []) {
    if (op.op === 'resize_room') {
      const hit = findRoomByNameOrType(next, op.roomNameOrType);
      if (hit) {
        const oldW = hit.room.width;
        const oldD = hit.room.depth;
        const maxW = Math.max(8, next.plot.width - next.setbacks.left - next.setbacks.right);
        const maxD = Math.max(8, next.plot.depth - next.setbacks.front - next.setbacks.back);
        if (typeof op.width === 'number') hit.room.width = Math.min(maxW, Math.max(4, op.width));
        if (typeof op.depth === 'number') hit.room.depth = Math.min(maxD, Math.max(4, op.depth));
        if (typeof op.deltaW === 'number') hit.room.width = Math.min(maxW, Math.max(4, hit.room.width + op.deltaW));
        if (typeof op.deltaD === 'number') hit.room.depth = Math.min(maxD, Math.max(4, hit.room.depth + op.deltaD));
        const clamped = clampRectToPlot(hit.room, next.plot.width, next.plot.depth, 4);
        Object.assign(hit.room, clamped);
        addAnchor(hit.lvlIdx, hit.room.id);
        applied.push(`Resized ${hit.room.name} (${oldW}'×${oldD}' → ${hit.room.width.toFixed(1)}'×${hit.room.depth.toFixed(1)}')`);
      }
    } else if (op.op === 'add_room') {
      const idx = Math.max(0, Math.min(next.levels.length - 1, op.levelIndex ?? 0));
      const id = `ai-${Math.random().toString(36).slice(2, 8)}`;
      const clamped = clampRectToPlot(
        { x: op.x, y: op.y, width: op.width, depth: op.depth },
        next.plot.width,
        next.plot.depth,
        4
      );
      next.levels[idx].rooms.push({
        id,
        name: op.name,
        type: op.type,
        ...clamped,
        isBalcony: op.type === 'balcony' || op.type === 'terrace',
        openToSky: op.type === 'courtyard',
        wallHeight: op.type === 'balcony' || op.type === 'terrace' || op.type === 'courtyard' ? 3.5 : undefined,
      });
      addAnchor(idx, id);
      applied.push(`Added ${op.name} (${clamped.width}'×${clamped.depth}') on ${next.levels[idx].name}`);
    } else if (op.op === 'remove_room') {
      const hit = findRoomByNameOrType(next, op.roomNameOrType);
      if (hit && next.levels[hit.lvlIdx].rooms.length > 1) {
        const lvl = next.levels[hit.lvlIdx];
        lvl.rooms = lvl.rooms.filter((r) => r.id !== hit.room.id);
        lvl.openings = lvl.openings.filter((o) => o.roomId !== hit.room.id);
        lvl.furniture = lvl.furniture.filter((f) => f.roomId !== hit.room.id);
        applied.push(`Removed ${hit.room.name}`);
      }
    } else if (op.op === 'set_material') {
      next.materials[op.category] = op.materialId;
      applied.push(`Updated ${op.category} → ${op.materialId}`);
    } else if (op.op === 'set_finish_tier') {
      next.finishTier = op.tier;
      applied.push(`Finish tier → ${op.tier.toUpperCase()}`);
    } else if (op.op === 'set_plot') {
      next.plot.width = Math.max(20, Math.min(140, op.width));
      next.plot.depth = Math.max(24, Math.min(160, op.depth));
      applied.push(`Plot → ${next.plot.width}'×${next.plot.depth}'`);
    }
  }

  // Displace & reflow neighboring rooms on every modified floor so ZERO overlaps remain!
  let displacedCount = 0;
  for (const [lvlIdx, anchorIds] of anchorsByLevel.entries()) {
    const before = new Map(next.levels[lvlIdx].rooms.map((r) => [r.id, `${r.x},${r.y},${r.width},${r.depth}`]));
    next.levels[lvlIdx] = resolveDisplacements(next.levels[lvlIdx], anchorIds, next.plot.width, next.plot.depth, 28, next.setbacks);
    for (const r of next.levels[lvlIdx].rooms) {
      if (!anchorIds.includes(r.id) && before.get(r.id) !== `${r.x},${r.y},${r.width},${r.depth}`) {
        displacedCount++;
      }
    }
  }
  if (displacedCount > 0) {
    applied.push(`Reflowed ${displacedCount} neighboring room${displacedCount > 1 ? 's' : ''} (0 overlaps)`);
  }

  return {
    model: sanitizeHouseModel(next),
    changes: applied.length > 0 ? applied : patch.changes ?? [],
  };
}

export async function callExternalAI(
  prompt: string,
  model: HouseModel,
  config: AIConfig
): Promise<{ model: HouseModel; reply: string; changes: string[] }> {
  const compactModel = {
    plot: model.plot,
    setbacks: model.setbacks,
    finishTier: model.finishTier,
    materials: model.materials,
    levels: model.levels.map((l) => ({
      name: l.name,
      index: l.index,
      rooms: l.rooms.map((r) => ({ id: r.id, name: r.name, type: r.type, x: r.x, y: r.y, width: r.width, depth: r.depth })),
    })),
  };

  const userPayload = `Current HouseModel:\n${JSON.stringify(compactModel)}\n\nUser request: ${prompt}`;
  let rawText = '';

  if (config.provider === 'gemini') {
    if (!config.apiKey.trim()) throw new Error('Gemini API key is required.');
    const modelName = config.model.trim() || 'gemini-2.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(config.apiKey.trim())}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: userPayload }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Gemini API ${res.status}: ${errText.slice(0, 180)}`);
    }
    const data = await res.json();
    rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  } else {
    // NVIDIA NIM (proxied via /api/nvidia/v1 with server-side key), OpenAI, or Custom
    const defaultBase =
      config.provider === 'nvidia'
        ? '/api/nvidia/v1'
        : config.provider === 'openai'
        ? 'https://api.openai.com/v1'
        : 'http://127.0.0.1:11434/v1';
    const base = (config.baseUrl.trim() || defaultBase).replace(/\/+$/, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    // For NVIDIA, server proxy injects NVIDIA_API_KEY automatically unless overridden here
    if (config.apiKey.trim()) headers.Authorization = `Bearer ${config.apiKey.trim()}`;

    const defaultModel =
      config.provider === 'nvidia'
        ? 'nvidia/nemotron-3.5-lightning-30b-a3b'
        : config.provider === 'openai'
        ? 'gpt-4o-mini'
        : 'llama3.2';

    const payload: Record<string, unknown> = {
      model: config.model.trim() || defaultModel,
      temperature: 0.15,
      max_tokens: 1200,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPayload },
      ],
    };
    if (config.provider === 'nvidia') {
      // Disable reasoning trace so NVIDIA returns fast, pure JSON in `message.content`
      payload.chat_template_kwargs = { enable_thinking: false };
    }

    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`AI API ${res.status}: ${errText.slice(0, 180)}`);
    }
    const data = await res.json();
    const msg = data?.choices?.[0]?.message;
    rawText = (msg?.content && String(msg.content).trim()) || String(msg?.reasoning_content ?? '');
    if (!rawText) {
      throw new Error('Model returned an empty response. Try again or switch model.');
    }
  }

  const parsed = extractJson(rawText);
  const { model: nextModel, changes } = applyOps(model, parsed);
  return {
    model: nextModel,
    reply: parsed.summary || 'Applied AI mutations to the parametric model.',
    changes,
  };
}
