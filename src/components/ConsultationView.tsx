import React from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Compass,
  PenTool,
  RefreshCw,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import {
  BUILDING_TYPE_META,
  CONSULTATION_STAGES,
  UNIT_LABEL,
  analyzeConsultationPlot,
  computeSizingFeasibility,
  estimateConsultationBudget,
  fromFeet,
  getActiveFollowUps,
  getConsultantMessage,
  toFeet,
  type BuildingType,
  type ConsultationBrief,
  type ConsultationDesignOption,
  type ConsultationUnit,
  type FollowUpPrompt,
  type SizableRoomKey,
  type SizeTier,
  type SizingPriority,
} from '../engine/consultation';
import { northAngleForRoadSide } from '../engine/plot';
import { ROOM_META, formatMoney } from '../lib/units';
import { useHouseStore } from '../store/useHouseStore';
import type { FinishTier, Side } from '../types/house';

const CARD = 'rounded-2xl border border-[#e5e5ea] bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)]';
const INPUT =
  'w-full rounded-xl border border-[#d2d2d7] bg-white px-3 py-2 text-sm text-[#1d1d1f] outline-none focus:border-[#0071e3] focus:ring-2 focus:ring-[#0071e3]/15 transition';
const LABEL = 'block text-[11px] font-medium uppercase tracking-wider text-[#6e6e73] mb-1.5';

const SIZABLE_ROOMS: Array<{ key: SizableRoomKey; label: string }> = [
  { key: 'living', label: 'Living Room' },
  { key: 'dining', label: 'Dining Area' },
  { key: 'kitchen', label: 'Kitchen' },
  { key: 'master_bedroom', label: 'Master Bedroom' },
  { key: 'bedroom', label: 'Other Bedrooms' },
  { key: 'balcony', label: 'Balcony' },
];

const ROOM_TOGGLES: Array<{ key: keyof ConsultationBrief['rooms']; label: string }> = [
  { key: 'guestBedroom', label: 'Guest Bedroom' },
  { key: 'familyLoungeUpstairs', label: 'Family Lounge' },
  { key: 'pooja', label: 'Pooja Room' },
  { key: 'study', label: 'Study Room' },
  { key: 'homeOffice', label: 'Home Office' },
  { key: 'utility', label: 'Utility Area' },
  { key: 'storeRoom', label: 'Store Room' },
  { key: 'balcony', label: 'Balcony' },
  { key: 'gardenCourtyard', label: 'Garden / Courtyard' },
  { key: 'theatre', label: 'Home Theatre' },
];

const BUDGET_PRESETS = [2500000, 4500000, 6500000, 10000000, 15000000];

function pillCls(active: boolean) {
  return `rounded-xl border px-3 py-2 text-xs font-medium transition text-left ${
    active
      ? 'border-[#0071e3] bg-[#0071e3]/8 text-[#005bb5]'
      : 'border-[#e5e5ea] bg-[#fafafa] text-[#3a3a3c] hover:border-[#aeaeb2] hover:bg-white'
  }`;
}

function FollowUpCards({
  prompts,
  onChange,
}: {
  prompts: FollowUpPrompt[];
  onChange: (fieldPath: string, value: string | number | boolean) => void;
}) {
  if (prompts.length === 0) return null;
  return (
    <div className="space-y-3 pt-2">
      <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#0071e3] flex items-center gap-1.5">
        <Sparkles className="w-3.5 h-3.5" />
        Tailored Follow-up Questions
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {prompts.map((p) => (
          <div key={p.id} className="rounded-2xl border border-[#dbeafe] bg-[#f8fbff] p-4 space-y-2.5">
            <div>
              <div className="text-[13px] font-semibold text-[#1d1d1f] leading-snug">{p.question}</div>
              <div className="text-[11.5px] text-[#6e6e73] mt-1">{p.reason}</div>
            </div>
            {p.kind === 'number' ? (
              <input
                type="number"
                min={1}
                max={8}
                value={Number(p.value)}
                onChange={(e) => onChange(p.fieldPath, Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
                className={INPUT + ' max-w-[120px] font-mono'}
              />
            ) : (
              <div className="flex flex-wrap gap-2">
                {(
                  p.options ?? [
                    { value: 'true', label: 'Yes' },
                    { value: 'false', label: 'No' },
                  ]
                ).map((opt) => {
                  const selected = String(p.value) === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        onChange(
                          p.fieldPath,
                          p.kind === 'boolean' ? opt.value === 'true' : opt.value
                        )
                      }
                      className={pillCls(selected)}
                    >
                      <div>{opt.label}</div>
                      {opt.hint && <div className="text-[10.5px] font-normal text-[#6e6e73] mt-0.5">{opt.hint}</div>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function PlotPreviewSvg({
  widthFt,
  depthFt,
  setbacksFt,
  roadSide,
}: {
  widthFt: number;
  depthFt: number;
  setbacksFt: { front: number; back: number; left: number; right: number };
  roadSide: Side;
}) {
  const safeW = Math.max(1, widthFt);
  const safeD = Math.max(1, depthFt);
  const pad = 22;
  const maxBox = 156;
  const scale = Math.min(maxBox / safeW, maxBox / safeD);
  const pw = safeW * scale;
  const ph = safeD * scale;
  const ox = (210 - pw) / 2;
  const oy = (196 - ph) / 2;

  const bx = ox + Math.max(0, setbacksFt.left) * scale;
  const by = oy + Math.max(0, setbacksFt.back) * scale;
  const bw = Math.max(0, (safeW - setbacksFt.left - setbacksFt.right) * scale);
  const bh = Math.max(0, (safeD - setbacksFt.front - setbacksFt.back) * scale);

  const roadLine =
    roadSide === 'north'
      ? { x1: ox, y1: oy - 6, x2: ox + pw, y2: oy - 6, tx: ox + pw / 2, ty: oy - 11 }
      : roadSide === 'south'
      ? { x1: ox, y1: oy + ph + 6, x2: ox + pw, y2: oy + ph + 6, tx: ox + pw / 2, ty: oy + ph + 16 }
      : roadSide === 'west'
      ? { x1: ox - 6, y1: oy, x2: ox - 6, y2: oy + ph, tx: ox - 12, ty: oy + ph / 2 }
      : { x1: ox + pw + 6, y1: oy, x2: ox + pw + 6, y2: oy + ph, tx: ox + pw + 12, ty: oy + ph / 2 };

  return (
    <svg viewBox="0 0 210 196" className="w-full max-w-[230px] h-auto mx-auto">
      <rect x={ox} y={oy} width={pw} height={ph} rx={3} fill="#f5f5f7" stroke="#8e8e93" strokeDasharray="4 3" strokeWidth={1.2} />
      {bw > 1 && bh > 1 && (
        <rect x={bx} y={by} width={bw} height={bh} rx={2} fill="#dbeafe" stroke="#0071e3" strokeWidth={1.4} />
      )}
      <line x1={roadLine.x1} y1={roadLine.y1} x2={roadLine.x2} y2={roadLine.y2} stroke="#1d1d1f" strokeWidth={3} strokeLinecap="round" />
      <text
        x={roadLine.tx}
        y={roadLine.ty}
        textAnchor="middle"
        dominantBaseline="middle"
        fontSize={8}
        fontFamily="JetBrains Mono, monospace"
        fill="#1d1d1f"
        fontWeight={600}
      >
        ROAD
      </text>
      {bw > 24 && bh > 16 && (
        <text
          x={bx + bw / 2}
          y={by + bh / 2}
          textAnchor="middle"
          dominantBaseline="middle"
          fontSize={8.5}
          fontFamily="JetBrains Mono, monospace"
          fill="#005bb5"
          fontWeight={600}
        >
          BUILDABLE
        </text>
      )}
      <text x={ox + pw / 2} y={Math.max(10, oy - pad + 12)} textAnchor="middle" fontSize={7.5} fontFamily="JetBrains Mono, monospace" fill="#6e6e73">
        N↑
      </text>
    </svg>
  );
}

function FloorThumbSvg({ option }: { option: ConsultationDesignOption }) {
  const model = option.candidate.model;
  const ground = model.levels[0];
  if (!ground) return null;
  const pw = Math.max(1, model.plot.width);
  const pd = Math.max(1, model.plot.depth);
  const pad = 10;
  const viewW = 240;
  const viewH = 160;
  const scale = Math.min((viewW - pad * 2) / pw, (viewH - pad * 2) / pd);
  const ox = (viewW - pw * scale) / 2;
  const oy = (viewH - pd * scale) / 2;

  return (
    <svg viewBox={`0 0 ${viewW} ${viewH}`} className="w-full h-36 rounded-xl bg-[#fafafa] border border-[#efeff2]">
      <rect
        x={ox}
        y={oy}
        width={pw * scale}
        height={pd * scale}
        fill="#f2f2f5"
        stroke="#aeaeb2"
        strokeDasharray="3 2"
        strokeWidth={0.9}
      />
      {ground.rooms.map((r) => {
        const meta = ROOM_META[r.type];
        const rx = ox + r.x * scale;
        const ry = oy + r.y * scale;
        const rw = r.width * scale;
        const rh = r.depth * scale;
        return (
          <g key={r.id}>
            <rect
              x={rx}
              y={ry}
              width={rw}
              height={rh}
              fill={meta?.colorPaper ?? '#ffffff'}
              stroke="#3a3a3c"
              strokeWidth={0.85}
            />
            {rw > 26 && rh > 14 && (
              <text
                x={rx + rw / 2}
                y={ry + rh / 2}
                textAnchor="middle"
                dominantBaseline="middle"
                fontSize={Math.min(7.5, Math.max(5.5, rw / 8))}
                fill="#1d1d1f"
                fontFamily="Inter, sans-serif"
              >
                {r.name.length > 10 ? r.name.slice(0, 9) + '…' : r.name}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function ConsultationView() {
  const {
    consultationBrief: brief,
    consultationStep: step,
    consultationOptions: options,
    consultationConflicts: conflicts,
    consultationEvaluated: evaluated,
    setConsultationStep,
    updateConsultationBrief,
    setConsultationField,
    generateConsultationDesigns,
    selectConsultationOption,
    startConsultation,
    setView,
    currency,
  } = useHouseStore();

  const plotSummary = analyzeConsultationPlot(brief.land);
  const sizing = computeSizingFeasibility(brief);
  const budgetEst = estimateConsultationBudget(brief, plotSummary);
  const followUps = getActiveFollowUps(brief);
  const unitLbl = UNIT_LABEL[brief.land.unit];
  const isCommercial = BUILDING_TYPE_META[brief.building.type].isCommercial;

  const switchUnit = (nextUnit: ConsultationUnit) => {
    if (nextUnit === brief.land.unit) return;
    updateConsultationBrief((b) => {
      const old = b.land.unit;
      b.land.width = fromFeet(toFeet(b.land.width, old), nextUnit);
      b.land.depth = fromFeet(toFeet(b.land.depth, old), nextUnit);
      b.land.setbacks = {
        front: fromFeet(toFeet(b.land.setbacks.front, old), nextUnit),
        back: fromFeet(toFeet(b.land.setbacks.back, old), nextUnit),
        left: fromFeet(toFeet(b.land.setbacks.left, old), nextUnit),
        right: fromFeet(toFeet(b.land.setbacks.right, old), nextUnit),
      };
      b.land.unit = nextUnit;
      return b;
    });
  };

  const budgetFitBadge = (fit: ConsultationDesignOption['budgetFit']) => {
    if (fit === 'within') return { label: 'Within Budget', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    if (fit === 'tight') return { label: 'Tight Fit', cls: 'bg-amber-50 text-amber-700 border-amber-200' };
    if (fit === 'over') return { label: 'Above Budget', cls: 'bg-rose-50 text-rose-700 border-rose-200' };
    return { label: 'Estimate Only', cls: 'bg-[#f4f4f6] text-[#6e6e73] border-[#e5e5ea]' };
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#f5f5f7]">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* Header + Skip / Reset */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#6e6e73] flex items-center gap-1.5">
              <Compass className="w-3.5 h-3.5 text-[#0071e3]" />
              Architectural Consultation
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-[#1d1d1f] mt-0.5">
              Plan Your Building Brief
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => startConsultation(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#e5e5ea] bg-white text-xs font-medium text-[#6e6e73] hover:text-[#1d1d1f] transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>
            <button
              type="button"
              onClick={() => setView('studio')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#e5e5ea] bg-white text-xs font-medium text-[#1d1d1f] hover:bg-[#f2f2f5] transition"
            >
              Skip to Studio
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Stepper */}
        <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
          {CONSULTATION_STAGES.map((st, idx) => {
            const active = idx === step;
            const done = idx < step;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => setConsultationStep(idx)}
                className={`rounded-xl px-2 py-2 text-left border transition ${
                  active
                    ? 'bg-[#1d1d1f] text-white border-[#1d1d1f]'
                    : done
                    ? 'bg-white text-[#1d1d1f] border-[#d2d2d7] hover:border-[#0071e3]'
                    : 'bg-white/70 text-[#6e6e73] border-[#e5e5ea] hover:bg-white'
                }`}
              >
                <div className={`text-[9.5px] font-mono ${active ? 'text-white/70' : 'text-[#9a9aa0]'}`}>
                  0{idx + 1}
                </div>
                <div className="text-[11.5px] font-semibold truncate">{st.title}</div>
              </button>
            );
          })}
        </div>

        {/* Conversational Architect Prompt */}
        <div className="rounded-2xl border border-[#e5e5ea] bg-white px-5 py-4 flex items-start gap-3.5 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
          <div className="w-9 h-9 rounded-xl bg-[#0071e3] text-white flex items-center justify-center shrink-0">
            <Building2 className="w-4.5 h-4.5" />
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6e6e73]">
              FORMA Architect · {CONSULTATION_STAGES[step].subtitle}
            </div>
            <p className="text-sm text-[#1d1d1f] mt-1 leading-relaxed">
              {getConsultantMessage(step, brief)}
            </p>
          </div>
        </div>

        {/* Step 0: Land */}
        {step === 0 && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className={`${CARD} lg:col-span-2 space-y-5`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#1d1d1f]">Plot Dimensions & Orientation</h2>
                <div className="flex bg-[#f2f2f5] p-0.5 rounded-lg text-[11px] font-mono">
                  {(['ft', 'm', 'yd'] as ConsultationUnit[]).map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => switchUnit(u)}
                      className={`px-2.5 py-1 rounded-md transition ${
                        brief.land.unit === u ? 'bg-white text-[#1d1d1f] shadow-xs' : 'text-[#6e6e73]'
                      }`}
                    >
                      {u}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label>
                  <span className={LABEL}>Width ({unitLbl})</span>
                  <input
                    type="number"
                    min={1}
                    step="0.5"
                    value={brief.land.width}
                    onChange={(e) =>
                      updateConsultationBrief((b) => {
                        b.land.width = Math.max(0, Number(e.target.value) || 0);
                        return b;
                      })
                    }
                    className={INPUT + ' font-mono'}
                  />
                </label>
                <label>
                  <span className={LABEL}>Length / Depth ({unitLbl})</span>
                  <input
                    type="number"
                    min={1}
                    step="0.5"
                    value={brief.land.depth}
                    onChange={(e) =>
                      updateConsultationBrief((b) => {
                        b.land.depth = Math.max(0, Number(e.target.value) || 0);
                        return b;
                      })
                    }
                    className={INPUT + ' font-mono'}
                  />
                </label>
                <label>
                  <span className={LABEL}>North Angle (°)</span>
                  <input
                    type="number"
                    min={0}
                    max={359}
                    value={brief.land.northAngle}
                    onChange={(e) =>
                      updateConsultationBrief((b) => {
                        b.land.northAngle = ((Number(e.target.value) || 0) % 360 + 360) % 360;
                        return b;
                      })
                    }
                    className={INPUT + ' font-mono'}
                  />
                </label>
              </div>

              <div>
                <span className={LABEL}>Road-Facing Direction</span>
                <div className="grid grid-cols-4 gap-2">
                  {(['north', 'east', 'south', 'west'] as Side[]).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() =>
                        updateConsultationBrief((b) => {
                          b.land.roadSide = s;
                          b.land.northAngle = northAngleForRoadSide(s);
                          return b;
                        })
                      }
                      className={pillCls(brief.land.roadSide === s) + ' text-center capitalize'}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label>
                  <span className={LABEL}>Plot Location / City</span>
                  <input
                    type="text"
                    placeholder="e.g. Bengaluru, India"
                    value={brief.land.location}
                    onChange={(e) =>
                      updateConsultationBrief((b) => {
                        b.land.location = e.target.value;
                        return b;
                      })
                    }
                    className={INPUT}
                  />
                </label>
                <label>
                  <span className={LABEL}>Plot Shape / Condition</span>
                  <select
                    value={brief.land.plotCondition}
                    onChange={(e) =>
                      updateConsultationBrief((b) => {
                        b.land.plotCondition = e.target.value as ConsultationBrief['land']['plotCondition'];
                        return b;
                      })
                    }
                    className={INPUT}
                  >
                    <option value="empty">Regular Empty Plot</option>
                    <option value="corner">Corner Plot</option>
                    <option value="irregular">Irregular Shape</option>
                    <option value="existing_structure">Existing Structure</option>
                  </select>
                </label>
              </div>

              <div className="space-y-3 pt-2 border-t border-[#efeff2]">
                <label className="flex items-center gap-2 text-xs font-medium text-[#1d1d1f] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={brief.land.useCustomSetbacks}
                    onChange={(e) =>
                      updateConsultationBrief((b) => {
                        b.land.useCustomSetbacks = e.target.checked;
                        if (e.target.checked) {
                          const s = plotSummary.setbacksFt;
                          b.land.setbacks = {
                            front: fromFeet(s.front, b.land.unit),
                            back: fromFeet(s.back, b.land.unit),
                            left: fromFeet(s.left, b.land.unit),
                            right: fromFeet(s.right, b.land.unit),
                          };
                        }
                        return b;
                      })
                    }
                    className="accent-[#0071e3] w-4 h-4 rounded"
                  />
                  Specify custom setbacks (otherwise recommended defaults are applied)
                </label>
                {brief.land.useCustomSetbacks && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {(['back', 'front', 'left', 'right'] as const).map((edge) => (
                      <label key={edge}>
                        <span className={LABEL}>
                          {edge === 'back' ? 'North' : edge === 'front' ? 'South' : edge === 'left' ? 'West' : 'East'} ({unitLbl})
                        </span>
                        <input
                          type="number"
                          min={0}
                          step="0.5"
                          value={brief.land.setbacks[edge]}
                          onChange={(e) =>
                            updateConsultationBrief((b) => {
                              b.land.setbacks[edge] = Math.max(0, Number(e.target.value) || 0);
                              return b;
                            })
                          }
                          className={INPUT + ' font-mono'}
                        />
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Live Plot Summary */}
            <div className={`${CARD} flex flex-col justify-between space-y-4`}>
              <div>
                <h2 className="text-sm font-semibold text-[#1d1d1f]">Plot Envelope</h2>
                <div className="mt-3">
                  <PlotPreviewSvg
                    widthFt={plotSummary.widthFt}
                    depthFt={plotSummary.depthFt}
                    setbacksFt={plotSummary.setbacksFt}
                    roadSide={brief.land.roadSide}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3 mt-4 text-xs">
                  <div className="rounded-xl bg-[#f5f5f7] p-3">
                    <div className="text-[10px] uppercase text-[#6e6e73]">Plot Area</div>
                    <div className="text-base font-semibold font-mono text-[#1d1d1f] mt-0.5">
                      {plotSummary.plotAreaSqft.toLocaleString()} sq.ft
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#f0f7ff] p-3">
                    <div className="text-[10px] uppercase text-[#005bb5]">Buildable / Floor</div>
                    <div className="text-base font-semibold font-mono text-[#005bb5] mt-0.5">
                      {plotSummary.buildableAreaSqft.toLocaleString()} sq.ft
                    </div>
                  </div>
                </div>
                <div className="text-[11px] font-mono text-[#6e6e73] mt-2">
                  Footprint ratio: {plotSummary.footprintPct}% · {plotSummary.widthFt.toFixed(1)}' × {plotSummary.depthFt.toFixed(1)}'
                </div>
              </div>

              {(plotSummary.errors.length > 0 || plotSummary.warnings.length > 0) && (
                <div className="space-y-1.5">
                  {plotSummary.errors.map((err) => (
                    <div key={err} className="text-[11.5px] rounded-xl bg-rose-50 border border-rose-200 text-rose-700 p-2.5 flex gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{err}</span>
                    </div>
                  ))}
                  {plotSummary.warnings.map((w) => (
                    <div key={w} className="text-[11.5px] rounded-xl bg-amber-50 border border-amber-200 text-amber-800 p-2.5">
                      {w}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Step 1: Building */}
        {step === 1 && (
          <div className={`${CARD} space-y-6`}>
            <div>
              <span className={LABEL}>Building Type</span>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {(Object.entries(BUILDING_TYPE_META) as Array<[BuildingType, (typeof BUILDING_TYPE_META)[BuildingType]]>).map(
                  ([id, meta]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setConsultationField('building.type', id)}
                      className={pillCls(brief.building.type === id) + ' p-3.5'}
                    >
                      <div className="text-[13px] font-semibold text-[#1d1d1f]">{meta.label}</div>
                      <div className="text-[11px] font-normal text-[#6e6e73] mt-0.5">{meta.subtitle}</div>
                    </button>
                  )
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <span className={LABEL}>Number of Floors</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {([1, 2, 3] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setConsultationField('building.floors', f)}
                      className={pillCls(brief.building.floors === f) + ' text-center font-mono'}
                    >
                      {f}F
                    </button>
                  ))}
                </div>
              </div>
              {brief.building.floors > 1 && (
                <>
                  <label>
                    <span className={LABEL}>Floor Connection</span>
                    <select
                      value={brief.building.floorConnection}
                      onChange={(e) => setConsultationField('building.floorConnection', e.target.value)}
                      className={INPUT}
                    >
                      <option value="open_atrium">Open / internal duplex</option>
                      <option value="landing_door">Landing with door</option>
                      <option value="independent_access">Independent external access</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-2 pt-6 text-xs font-medium text-[#1d1d1f] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={brief.building.liftRequired}
                      onChange={(e) => setConsultationField('building.liftRequired', e.target.checked)}
                      className="accent-[#0071e3] w-4 h-4 rounded"
                    />
                    Reserve space for a lift shaft
                  </label>
                </>
              )}
            </div>

            <FollowUpCards prompts={followUps.filter((f) => f.stage === 1)} onChange={setConsultationField} />
          </div>
        )}

        {/* Step 2: Rooms */}
        {step === 2 && (
          <div className={`${CARD} space-y-6`}>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <span className={LABEL}>Bedrooms</span>
                <div className="grid grid-cols-5 gap-1">
                  {([1, 2, 3, 4, 5] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() =>
                        updateConsultationBrief((b) => {
                          b.rooms.bedrooms = n;
                          b.rooms.childrenBedrooms = Math.min(b.rooms.childrenBedrooms, Math.max(0, n - 1));
                          return b;
                        })
                      }
                      className={pillCls(brief.rooms.bedrooms === n) + ' text-center px-1 font-mono'}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
              <label>
                <span className={LABEL}>Children's Beds</span>
                <input
                  type="number"
                  min={0}
                  max={Math.max(0, brief.rooms.bedrooms - 1)}
                  value={brief.rooms.childrenBedrooms}
                  onChange={(e) =>
                    setConsultationField(
                      'rooms.childrenBedrooms',
                      Math.max(0, Math.min(brief.rooms.bedrooms - 1, Number(e.target.value) || 0))
                    )
                  }
                  className={INPUT + ' font-mono'}
                />
              </label>
              <label>
                <span className={LABEL}>Bathrooms</span>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={brief.rooms.bathrooms}
                  onChange={(e) =>
                    setConsultationField('rooms.bathrooms', Math.max(1, Math.min(8, Number(e.target.value) || 1)))
                  }
                  className={INPUT + ' font-mono'}
                />
              </label>
              <div>
                <span className={LABEL}>Kitchen Type</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['open', 'closed'] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setConsultationField('rooms.kitchenType', k)}
                      className={pillCls(brief.rooms.kitchenType === k) + ' text-center capitalize'}
                    >
                      {k}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <span className={LABEL}>Additional Spaces (Living, Dining & Kitchen included by default)</span>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
                {ROOM_TOGGLES.map(({ key, label }) => {
                  const active = Boolean(brief.rooms[key]);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setConsultationField(`rooms.${key}`, !active)}
                      className={pillCls(active) + ' flex items-center justify-between gap-1.5'}
                    >
                      <span className="truncate">{label}</span>
                      {active && <CheckCircle2 className="w-3.5 h-3.5 text-[#0071e3] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <FollowUpCards prompts={followUps.filter((f) => f.stage === 2)} onChange={setConsultationField} />
          </div>
        )}

        {/* Step 3: Sizing */}
        {step === 3 && (
          <div className={`${CARD} space-y-6`}>
            <div>
              <span className={LABEL}>Which space would you prefer to be the largest?</span>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {(
                  [
                    { id: 'balanced', label: 'Balanced' },
                    { id: 'living_spacious', label: 'Larger Living' },
                    { id: 'bedrooms_spacious', label: 'Larger Bedrooms' },
                    { id: 'kitchen_spacious', label: 'Larger Kitchen' },
                    { id: 'parking_circulation', label: 'Parking & Flow' },
                  ] as Array<{ id: SizingPriority; label: string }>
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setConsultationField('sizing.priority', p.id)}
                    className={pillCls(brief.sizing.priority === p.id) + ' text-center'}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              <span className={LABEL}>Per-Room Size Preference (Custom dimensions in ft)</span>
              <div className="divide-y divide-[#efeff2] rounded-xl border border-[#e5e5ea] overflow-hidden">
                {SIZABLE_ROOMS.map(({ key, label }) => {
                  const pref = brief.sizing.rooms[key];
                  return (
                    <div key={key} className="p-3 bg-white flex flex-wrap items-center justify-between gap-3">
                      <span className="text-[13px] font-medium text-[#1d1d1f] w-36">{label}</span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(['compact', 'standard', 'spacious', 'custom'] as SizeTier[]).map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() =>
                              updateConsultationBrief((b) => {
                                b.sizing.rooms[key] =
                                  t === 'custom'
                                    ? {
                                        tier: 'custom',
                                        widthFt: b.sizing.rooms[key].widthFt ?? 12,
                                        depthFt: b.sizing.rooms[key].depthFt ?? 14,
                                      }
                                    : { tier: t };
                                return b;
                              })
                            }
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium capitalize border transition ${
                              pref.tier === t
                                ? 'border-[#0071e3] bg-[#0071e3]/10 text-[#005bb5]'
                                : 'border-[#e5e5ea] text-[#6e6e73] hover:text-[#1d1d1f]'
                            }`}
                          >
                            {t}
                          </button>
                        ))}
                        {pref.tier === 'custom' && (
                          <div className="flex items-center gap-1 ml-2 font-mono text-xs">
                            <input
                              type="number"
                              min={4}
                              max={40}
                              value={pref.widthFt ?? 12}
                              onChange={(e) =>
                                updateConsultationBrief((b) => {
                                  b.sizing.rooms[key].widthFt = Math.max(4, Number(e.target.value) || 4);
                                  return b;
                                })
                              }
                              className="w-16 rounded-lg border border-[#d2d2d7] px-2 py-1 text-xs"
                            />
                            <span className="text-[#9a9aa0]">×</span>
                            <input
                              type="number"
                              min={4}
                              max={40}
                              value={pref.depthFt ?? 14}
                              onChange={(e) =>
                                updateConsultationBrief((b) => {
                                  b.sizing.rooms[key].depthFt = Math.max(4, Number(e.target.value) || 4);
                                  return b;
                                })
                              }
                              className="w-16 rounded-lg border border-[#d2d2d7] px-2 py-1 text-xs"
                            />
                            <span className="text-[#9a9aa0]">ft</span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div
              className={`rounded-xl border p-4 text-xs space-y-1.5 ${
                sizing.status === 'comfortable'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : sizing.status === 'tight'
                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              <div className="font-semibold">
                Feasibility: {sizing.status.toUpperCase()} — est. ground footprint {sizing.estimatedGroundPreferredSqft} sq.ft vs {sizing.buildableAreaSqft} sq.ft buildable ({Math.round(sizing.ratio * 100)}%)
              </div>
              {sizing.tradeOffs.map((t) => (
                <div key={t}>• {t}</div>
              ))}
            </div>
          </div>
        )}

        {/* Step 4: Parking */}
        {step === 4 && (
          <div className={`${CARD} space-y-6`}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div className="space-y-3 rounded-xl border border-[#e5e5ea] p-4">
                <label className="flex items-center gap-2 text-sm font-semibold text-[#1d1d1f] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={brief.parking.needCarParking}
                    onChange={(e) => setConsultationField('parking.needCarParking', e.target.checked)}
                    className="accent-[#0071e3] w-4 h-4 rounded"
                  />
                  Car Parking Required
                </label>
                {brief.parking.needCarParking && (
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <label>
                      <span className={LABEL}>Cars</span>
                      <input
                        type="number"
                        min={1}
                        max={4}
                        value={brief.parking.carCount}
                        onChange={(e) =>
                          setConsultationField('parking.carCount', Math.max(1, Math.min(4, Number(e.target.value) || 1)))
                        }
                        className={INPUT + ' font-mono'}
                      />
                    </label>
                    <label className="flex items-center gap-2 pt-5 text-xs text-[#1d1d1f] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={brief.parking.coveredParking}
                        onChange={(e) => setConsultationField('parking.coveredParking', e.target.checked)}
                        className="accent-[#0071e3] w-4 h-4 rounded"
                      />
                      Covered Bay
                    </label>
                  </div>
                )}
              </div>

              <div className="space-y-3 rounded-xl border border-[#e5e5ea] p-4">
                <label className="flex items-center gap-2 text-sm font-semibold text-[#1d1d1f] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={brief.parking.needTwoWheeler}
                    onChange={(e) => setConsultationField('parking.needTwoWheeler', e.target.checked)}
                    className="accent-[#0071e3] w-4 h-4 rounded"
                  />
                  Two-Wheeler Parking
                </label>
                {brief.parking.needTwoWheeler && (
                  <label className="block max-w-[140px]">
                    <span className={LABEL}>Vehicles</span>
                    <input
                      type="number"
                      min={1}
                      max={8}
                      value={brief.parking.twoWheelerCount}
                      onChange={(e) =>
                        setConsultationField(
                          'parking.twoWheelerCount',
                          Math.max(1, Math.min(8, Number(e.target.value) || 1))
                        )
                      }
                      className={INPUT + ' font-mono'}
                    />
                  </label>
                )}
              </div>
            </div>

            <FollowUpCards prompts={followUps.filter((f) => f.stage === 4)} onChange={setConsultationField} />
          </div>
        )}

        {/* Step 5: Style & Environment */}
        {step === 5 && (
          <div className={`${CARD} space-y-5`}>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              <div>
                <span className={LABEL}>Architectural Style</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['modern', 'contemporary', 'traditional', 'minimalist'] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setConsultationField('design.style', s)}
                      className={pillCls(brief.design.style === s) + ' capitalize text-center'}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className={LABEL}>Roof Preference</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['flat', 'sloped'] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setConsultationField('design.roofType', r)}
                      className={pillCls(brief.design.roofType === r) + ' capitalize text-center'}
                    >
                      {r} roof
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className={LABEL}>Balcony Size</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['none', 'compact', 'generous'] as const).map((b) => (
                    <button
                      key={b}
                      type="button"
                      onClick={() => setConsultationField('design.balconyPref', b)}
                      className={pillCls(brief.design.balconyPref === b) + ' capitalize text-center px-1'}
                    >
                      {b}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className={LABEL}>Window Placement</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['standard', 'large', 'floor_to_ceiling'] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setConsultationField('design.windowPref', w)}
                      className={pillCls(brief.design.windowPref === w) + ' text-center px-1'}
                    >
                      {w === 'floor_to_ceiling' ? 'Full Height' : w === 'large' ? 'Large' : 'Standard'}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className={LABEL}>Daylight & Ventilation</span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConsultationField('design.naturalLight', brief.design.naturalLight === 'high' ? 'standard' : 'high')}
                    className={pillCls(brief.design.naturalLight === 'high') + ' text-center'}
                  >
                    High Daylight
                  </button>
                  <button
                    type="button"
                    onClick={() => setConsultationField('design.crossVentilation', brief.design.crossVentilation === 'high' ? 'standard' : 'high')}
                    className={pillCls(brief.design.crossVentilation === 'high') + ' text-center'}
                  >
                    Cross-Vent
                  </button>
                </div>
              </div>
              <div>
                <span className={LABEL}>Privacy Level</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['open', 'balanced', 'high'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setConsultationField('design.privacy', p)}
                      className={pillCls(brief.design.privacy === p) + ' capitalize text-center px-1'}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-[#e5e5ea] bg-[#fafafa] p-4 flex flex-wrap items-start justify-between gap-3">
              <div>
                <label className="flex items-center gap-2 text-sm font-semibold text-[#1d1d1f] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={brief.design.vastu}
                    onChange={(e) => setConsultationField('design.vastu', e.target.checked)}
                    className="accent-[#0071e3] w-4 h-4 rounded"
                  />
                  Include optional Vastu orientation notes
                </label>
                <p className="text-[11.5px] text-[#6e6e73] mt-1">
                  Vastu remains strictly optional and never overrides safety, practical planning, or building regulations.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Step 6: Budget */}
        {step === 6 && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className={`${CARD} lg:col-span-2 space-y-5`}>
              <label className="block">
                <span className={LABEL}>Approximate Budget (INR ₹)</span>
                <input
                  type="number"
                  min={0}
                  step={100000}
                  value={brief.budget.amountINR ?? ''}
                  onChange={(e) =>
                    updateConsultationBrief((b) => {
                      const val = Number(e.target.value);
                      b.budget.amountINR = e.target.value === '' ? null : Math.max(0, val);
                      return b;
                    })
                  }
                  placeholder="Optional — e.g. 6500000"
                  className={INPUT + ' font-mono max-w-xs'}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                {BUDGET_PRESETS.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setConsultationField('budget.amountINR', amt)}
                    className={pillCls(brief.budget.amountINR === amt) + ' font-mono'}
                  >
                    {formatMoney(amt, 'INR', true)}
                  </button>
                ))}
              </div>

              <div>
                <span className={LABEL}>Finish Tier</span>
                <div className="grid grid-cols-3 gap-2">
                  {(['basic', 'standard', 'premium'] as FinishTier[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setConsultationField('budget.finishTier', t)}
                      className={pillCls(brief.budget.finishTier === t) + ' capitalize text-center'}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className={LABEL}>Budget Priority</span>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'cost_control', label: 'Cost Control' },
                      { id: 'balanced', label: 'Balanced' },
                      { id: 'premium_finish', label: 'Premium Finish' },
                    ] as const
                  ).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setConsultationField('budget.priority', p.id)}
                      className={pillCls(brief.budget.priority === p.id) + ' text-center'}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className={`${CARD} space-y-3`}>
              <div className="text-sm font-semibold text-[#1d1d1f]">Preliminary Cost Band</div>
              <div className="text-[11px] font-mono text-[#6e6e73]">
                Est. built-up: ~{budgetEst.estimatedBuiltUpSqft.toLocaleString()} sq.ft
              </div>
              <div className="rounded-xl bg-[#f5f5f7] p-3.5 space-y-1 font-mono">
                <div className="text-lg font-semibold text-[#1d1d1f]">
                  {formatMoney(budgetEst.lowINR, currency, true)} – {formatMoney(budgetEst.highINR, currency, true)}
                </div>
                <div className="text-[11px] text-[#6e6e73]">
                  Midpoint: {formatMoney(budgetEst.midINR, currency, true)} · Rec. tier: {budgetEst.recommendedTier.toUpperCase()}
                </div>
              </div>
              <p className="text-xs text-[#1d1d1f] leading-relaxed">{budgetEst.guidance}</p>
              <p className="text-[10.5px] text-[#9a9aa0]">{budgetEst.disclaimer}</p>
            </div>
          </div>
        )}

        {/* Step 7: Review & Generate */}
        {step === 7 && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {[
                {
                  stepIdx: 0,
                  title: 'Plot',
                  body: `${brief.land.width}×${brief.land.depth} ${unitLbl} · ${brief.land.roadSide.toUpperCase()} road · ${plotSummary.buildableAreaSqft.toLocaleString()} sq.ft buildable`,
                },
                {
                  stepIdx: 1,
                  title: 'Building',
                  body: `${BUILDING_TYPE_META[brief.building.type].label} · ${brief.building.floors}F · ${brief.building.staircaseType} stair (${brief.building.staircaseLocation})${brief.building.liftRequired ? ' · lift' : ''}${isCommercial ? ` · ${brief.building.shopCount} shop(s)` : ''}`,
                },
                {
                  stepIdx: 2,
                  title: 'Program & Budget',
                  body: `${brief.rooms.bedrooms} bed / ${brief.rooms.bathrooms} bath · ${brief.rooms.kitchenType} kitchen · ${brief.budget.finishTier} tier`,
                },
              ].map((sum) => (
                <div key={sum.title} className="rounded-2xl border border-[#e5e5ea] bg-white p-4 flex justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6e6e73]">{sum.title}</div>
                    <div className="text-xs text-[#1d1d1f] mt-1 leading-relaxed">{sum.body}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setConsultationStep(sum.stepIdx)}
                    className="text-[11px] font-medium text-[#0071e3] hover:underline shrink-0 h-fit"
                  >
                    Edit
                  </button>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => generateConsultationDesigns(false)}
                disabled={!plotSummary.valid}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0071e3] text-white text-sm font-semibold hover:bg-[#0062c4] disabled:opacity-40 transition shadow-xs"
              >
                <Sparkles className="w-4 h-4" />
                {options.length > 0 ? 'Refresh Alternatives' : 'Generate Floor Plan Alternatives'}
              </button>
              {options.length > 0 && (
                <button
                  type="button"
                  onClick={() => generateConsultationDesigns(true)}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#d2d2d7] bg-white text-sm font-medium text-[#1d1d1f] hover:bg-[#f2f2f5] transition"
                >
                  <RefreshCw className="w-4 h-4" />
                  New Variations
                </button>
              )}
              {evaluated > 0 && (
                <span className="text-xs font-mono text-[#6e6e73]">
                  Evaluated {evaluated} plot-aware candidates
                </span>
              )}
            </div>

            {conflicts.length > 0 && (
              <div className="space-y-2">
                {conflicts.map((c, idx) => (
                  <div key={`${c.code}-${idx}`} className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 space-y-1">
                    <div className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4" />
                      {c.title}
                    </div>
                    <div>{c.detail}</div>
                    <div className="text-rose-700">Suggestion: {c.suggestion}</div>
                  </div>
                ))}
              </div>
            )}

            {options.length > 0 && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {options.map((opt) => {
                  const badge = budgetFitBadge(opt.budgetFit);
                  return (
                    <div key={opt.id} className={`${CARD} flex flex-col justify-between gap-4`}>
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="inline-block text-[10px] font-mono uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#0071e3]/10 text-[#005bb5]">
                              {opt.focusTag}
                            </span>
                            <h3 className="text-base font-semibold text-[#1d1d1f] mt-1">{opt.title}</h3>
                          </div>
                          <div className="text-right">
                            <div className="text-lg font-semibold font-mono text-[#1d1d1f]">
                              {opt.candidate.score.overall}
                              <span className="text-xs text-[#9a9aa0]">/100</span>
                            </div>
                            <span className={`inline-block text-[10px] border rounded-full px-2 py-0.5 mt-0.5 ${badge.cls}`}>
                              {badge.label}
                            </span>
                          </div>
                        </div>

                        <FloorThumbSvg option={opt} />

                        <p className="text-xs text-[#3a3a3c] leading-relaxed">{opt.whyRecommended}</p>

                        <div className="grid grid-cols-4 gap-2 text-[11px] font-mono">
                          <div className="rounded-lg bg-[#f5f5f7] p-2">
                            <div className="text-[9px] text-[#9a9aa0]">LIVING</div>
                            <div className="font-semibold text-[#1d1d1f]">{opt.keyRoomStats.livingSqft} ft²</div>
                          </div>
                          <div className="rounded-lg bg-[#f5f5f7] p-2">
                            <div className="text-[9px] text-[#9a9aa0]">BEDS</div>
                            <div className="font-semibold text-[#1d1d1f]">{opt.keyRoomStats.bedroomsSqft} ft²</div>
                          </div>
                          <div className="rounded-lg bg-[#f5f5f7] p-2">
                            <div className="text-[9px] text-[#9a9aa0]">KITCHEN</div>
                            <div className="font-semibold text-[#1d1d1f]">{opt.keyRoomStats.kitchenSqft} ft²</div>
                          </div>
                          <div className="rounded-lg bg-[#f5f5f7] p-2">
                            <div className="text-[9px] text-[#9a9aa0]">EST.</div>
                            <div className="font-semibold text-[#1d1d1f]">{formatMoney(opt.boq.totalINR, currency, true)}</div>
                          </div>
                        </div>

                        <div className="text-[11px] text-[#6e6e73] space-y-1">
                          <div>{opt.parkingSummary}</div>
                          <div>{opt.floorAreas.map((fa) => `${fa.name}: ${fa.areaSqft} sq.ft`).join(' · ')}</div>
                        </div>

                        {opt.scopeNotes.length > 0 && (
                          <div className="rounded-xl bg-[#fafafa] border border-[#efeff2] p-2.5 text-[11px] text-[#6e6e73] space-y-1">
                            {opt.scopeNotes.map((n) => (
                              <div key={n}>• {n}</div>
                            ))}
                          </div>
                        )}

                        {opt.vastuNotes.length > 0 && (
                          <div className="rounded-xl bg-amber-50/60 border border-amber-200/70 p-2.5 text-[11px] text-amber-900 space-y-1">
                            {opt.vastuNotes.map((n) => (
                              <div key={n}>• {n}</div>
                            ))}
                          </div>
                        )}

                        {opt.candidate.score.metrics && opt.candidate.score.metrics.length > 0 && (
                          <details className="rounded-xl bg-[#fafafa] border border-[#efeff2] p-2.5 text-[11px] text-[#6e6e73]">
                            <summary className="cursor-pointer font-medium text-[#1d1d1f]">
                              Architectural Score Breakdown ({opt.candidate.score.overall}/100)
                            </summary>
                            <div className="pt-2 space-y-1.5">
                              {opt.candidate.score.weightRationale && (
                                <p className="text-[10.5px] leading-snug">{opt.candidate.score.weightRationale}</p>
                              )}
                              <div className="space-y-1">
                                {opt.candidate.score.metrics.map((m) => (
                                  <div key={m.id} className="flex items-start justify-between gap-2 text-[10.5px]">
                                    <div>
                                      <span className="font-medium text-[#1d1d1f]">{m.label}</span>
                                      <span className="text-[#9a9aa0]"> ({Math.round(m.weight * 100)}%)</span>
                                      <div className="text-[10px] text-[#6e6e73]">{m.explanation}</div>
                                    </div>
                                    <span className="font-mono font-semibold text-[#1d1d1f] shrink-0">
                                      {m.score} · {m.status}
                                    </span>
                                  </div>
                                ))}
                              </div>
                              {opt.candidate.validation.issues.filter((i) => i.severity === 'warning').map((w, idx) => (
                                <div key={`${w.code}-${idx}`} className="text-[10px] text-amber-900 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                                  {w.message}
                                </div>
                              ))}
                              {opt.candidate.score.referenceNotes?.map((ref) => (
                                <div key={ref.source} className="text-[10px] border-t border-[#efeff2] pt-1 space-y-0.5">
                                  <div className="font-semibold text-[#1d1d1f]">{ref.source}</div>
                                  {ref.principle && <div>Principle: {ref.principle}</div>}
                                  {ref.assumption && <div>FORMA assumption: {ref.assumption}</div>}
                                </div>
                              ))}
                              <p className="text-[9.5px] text-[#9a9aa0]">{opt.candidate.score.disclaimer}</p>
                            </div>
                          </details>
                        )}
                      </div>

                      <div className="flex gap-2 pt-2 border-t border-[#efeff2]">
                        <button
                          type="button"
                          onClick={() => selectConsultationOption(opt.id, 'studio')}
                          className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#1d1d1f] text-white text-xs font-semibold hover:bg-[#333336] transition"
                        >
                          Open in Studio
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => selectConsultationOption(opt.id, 'plan')}
                          className="flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-[#d2d2d7] bg-white text-xs font-semibold text-[#1d1d1f] hover:bg-[#f2f2f5] transition"
                        >
                          <PenTool className="w-3.5 h-3.5" />
                          2D CAD
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Footer Navigation */}
        <div className="flex items-center justify-between pt-2 pb-6 border-t border-[#e5e5ea]">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => setConsultationStep(step - 1)}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#d2d2d7] bg-white text-xs font-semibold text-[#1d1d1f] disabled:opacity-35 hover:bg-[#f2f2f5] transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Previous
          </button>
          <span className="text-[11px] font-mono text-[#9a9aa0]">
            Step {step + 1} of {CONSULTATION_STAGES.length}
          </span>
          {step < CONSULTATION_STAGES.length - 1 ? (
            <button
              type="button"
              onClick={() => setConsultationStep(step + 1)}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1d1d1f] text-white text-xs font-semibold hover:bg-[#333336] transition"
            >
              Next: {CONSULTATION_STAGES[step + 1].title}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => generateConsultationDesigns(false)}
              disabled={!plotSummary.valid}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0071e3] text-white text-xs font-semibold hover:bg-[#0062c4] disabled:opacity-40 transition"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Generate Plans
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
