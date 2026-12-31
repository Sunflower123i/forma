import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Check, Compass, Loader2, Settings2, Shuffle, SlidersHorizontal, Sparkles } from 'lucide-react';
import type { AIProvider } from '../engine/aiApi';
import type { LayoutGoal } from '../engine/generator';
import { formatArea } from '../lib/units';
import { useHouseStore } from '../store/useHouseStore';
import type { FinishTier, Side } from '../types/house';

export function AISidebar() {
  const {
    model,
    geometry,
    genConfig,
    lastScore,
    candidates,
    selectedCandidateId,
    layoutConflicts,
    autoGenerate,
    toggleAutoGenerate,
    updateGeneratorConfig,
    generateLayout,
    selectCandidate,
    setFacingAndGenerate,
    messages,
    aiConfig,
    aiLoading,
    setAIConfig,
    runAIPrompt,
    updateSetbacks,
    setFinishTier,
    unit,
    saveCurrentAsProject,
  } = useHouseStore();

  const [prompt, setPrompt] = useState('');
  const [tab, setTab] = useState<'math' | 'site' | 'cmd'>('math');
  const [showApiCfg, setShowApiCfg] = useState(true);
  const endRef = useRef<HTMLDivElement | null>(null);

  const handleSubmit = (text?: string) => {
    const val = (text ?? prompt).trim();
    if (!val || aiLoading) return;
    void runAIPrompt(val);
    setPrompt('');
  };

  // Always auto-scroll chat to newest async AI reply
  useEffect(() => {
    if (tab === 'cmd') {
      endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, aiLoading, tab]);

  return (
    <aside className="w-[272px] xl:w-[288px] shrink-0 bg-white border-r border-[#e5e5ea] flex flex-col h-full overflow-hidden">
      {/* Clean segmented tab header */}
      <div className="p-2.5 border-b border-[#efeff2]">
        <div className="grid grid-cols-3 bg-[#f4f4f6] p-0.5 rounded-lg text-[11px] font-medium">
          {[
            { id: 'math' as const, label: 'Solver', icon: Compass },
            { id: 'site' as const, label: 'Site', icon: SlidersHorizontal },
            { id: 'cmd' as const, label: 'AI API', icon: Sparkles },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex items-center justify-center gap-1 py-1.5 rounded-md transition ${
                tab === id
                  ? 'bg-white text-[#1d1d1f] shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                  : 'text-[#6e6e73] hover:text-[#1d1d1f]'
              }`}
            >
              <Icon className="w-3 h-3" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'math' && (
        <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3.5 text-[11.5px]">
          {/* Auto-solve & shuffle row */}
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoGenerate}
                onChange={toggleAutoGenerate}
                className="accent-[#0071e3] w-3.5 h-3.5 rounded"
              />
              <span className="text-[11.5px] font-medium text-[#1d1d1f]">Auto-solve</span>
            </label>
            <button
              onClick={() => generateLayout(16, true)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#f4f4f6] hover:bg-[#e9e9ee] text-[#1d1d1f] text-[11px] font-medium transition border border-[#e5e5ea]"
            >
              <Shuffle className="w-3 h-3" />
              Flip Layout
            </button>
          </div>

          {/* Crisp Facing Compass */}
          <section className="rounded-xl bg-[#f7f7f9] border border-[#ebebef] p-3 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#6e6e73]">
                Road Facing
              </h3>
              <span className="text-[10.5px] font-mono font-semibold text-[#0071e3] uppercase">
                {genConfig.facing}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5 w-36 mx-auto">
              <div />
              {(['north'] as Side[]).map((d) => (
                <button
                  key={d}
                  onClick={() => setFacingAndGenerate(d)}
                  className={`py-1 rounded-lg font-mono text-[11px] font-semibold border transition ${
                    genConfig.facing === d
                      ? 'bg-[#0071e3] text-white border-[#0071e3] shadow-xs'
                      : 'bg-white text-[#6e6e73] border-[#e2e2e7] hover:text-[#1d1d1f]'
                  }`}
                >
                  N
                </button>
              ))}
              <div />
              <button
                onClick={() => setFacingAndGenerate('west')}
                className={`py-1 rounded-lg font-mono text-[11px] font-semibold border transition ${
                  genConfig.facing === 'west'
                    ? 'bg-[#0071e3] text-white border-[#0071e3] shadow-xs'
                    : 'bg-white text-[#6e6e73] border-[#e2e2e7] hover:text-[#1d1d1f]'
                }`}
              >
                W
              </button>
              <div className="flex items-center justify-center">
                <Compass className="w-4 h-4 text-[#aeaeb2]" />
              </div>
              <button
                onClick={() => setFacingAndGenerate('east')}
                className={`py-1 rounded-lg font-mono text-[11px] font-semibold border transition ${
                  genConfig.facing === 'east'
                    ? 'bg-[#0071e3] text-white border-[#0071e3] shadow-xs'
                    : 'bg-white text-[#6e6e73] border-[#e2e2e7] hover:text-[#1d1d1f]'
                }`}
              >
                E
              </button>
              <div />
              <button
                onClick={() => setFacingAndGenerate('south')}
                className={`py-1 rounded-lg font-mono text-[11px] font-semibold border transition ${
                  genConfig.facing === 'south'
                    ? 'bg-[#0071e3] text-white border-[#0071e3] shadow-xs'
                    : 'bg-white text-[#6e6e73] border-[#e2e2e7] hover:text-[#1d1d1f]'
                }`}
              >
                S
              </button>
              <div />
            </div>
          </section>

          {/* Plot Dimensions */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#6e6e73]">Plot Size</h3>
              <span className="text-[11px] font-mono text-[#1d1d1f]">{formatArea(geometry.plotArea, unit)}</span>
            </div>
            <label className="block space-y-1.5">
              <div className="flex justify-between text-[11px]">
                <span className="text-[#6e6e73]">Width</span>
                <span className="font-mono font-medium text-[#1d1d1f] tabular-nums">{genConfig.plotWidth} ft</span>
              </div>
              <input
                type="range"
                min={24}
                max={90}
                step={2}
                value={genConfig.plotWidth}
                onChange={(e) => updateGeneratorConfig({ plotWidth: Number(e.target.value) })}
                className="w-full"
              />
            </label>
            <label className="block space-y-1.5">
              <div className="flex justify-between text-[11px]">
                <span className="text-[#6e6e73]">Depth</span>
                <span className="font-mono font-medium text-[#1d1d1f] tabular-nums">{genConfig.plotDepth} ft</span>
              </div>
              <input
                type="range"
                min={28}
                max={110}
                step={2}
                value={genConfig.plotDepth}
                onChange={(e) => updateGeneratorConfig({ plotDepth: Number(e.target.value) })}
                className="w-full"
              />
            </label>
          </section>

          {/* Program */}
          <section className="space-y-2">
            <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#6e6e73]">Configuration</h3>
            <div className="grid grid-cols-5 gap-1 bg-[#f4f4f6] p-0.5 rounded-lg border border-[#ebebef]">
              {([1, 2, 3, 4, 5] as const).map((n) => (
                <button
                  key={n}
                  onClick={() => updateGeneratorConfig({ bhk: n })}
                  className={`py-1 rounded-md text-[11px] font-medium transition ${
                    genConfig.bhk === n
                      ? 'bg-white text-[#1d1d1f] shadow-xs'
                      : 'text-[#6e6e73] hover:text-[#1d1d1f]'
                  }`}
                >
                  {n}B
                </button>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-1 bg-[#f4f4f6] p-0.5 rounded-lg border border-[#ebebef]">
              {([1, 2, 3] as const).map((n) => (
                <button
                  key={n}
                  onClick={() => updateGeneratorConfig({ floors: n })}
                  className={`py-1 rounded-md text-[11px] font-medium transition ${
                    genConfig.floors === n
                      ? 'bg-white text-[#1d1d1f] shadow-xs'
                      : 'text-[#6e6e73] hover:text-[#1d1d1f]'
                  }`}
                >
                  {n} Floor{n > 1 ? 's' : ''}
                </button>
              ))}
            </div>
          </section>

          {/* Optional Zones */}
          <section className="space-y-2">
            <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#6e6e73]">Zones</h3>
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              {([
                ['includeParking', 'Parking'],
                ['includeCourtyard', 'Courtyard'],
                ['includeStudy', 'Study'],
                ['includeTheatre', 'Theatre'],
                ['includeBalcony', 'Balcony'],
                ['includePooja', 'Sanctuary'],
                ['includeUtility', 'Utility'],
              ] as const).map(([key, label]) => {
                const on = Boolean(genConfig[key]);
                return (
                  <label
                    key={key}
                    className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border cursor-pointer select-none transition ${
                      on
                        ? 'border-[#0071e3]/35 bg-[#0071e3]/[0.06] text-[#1d1d1f]'
                        : 'border-[#e8e8ec] bg-white text-[#6e6e73] hover:border-[#d2d2d7]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => updateGeneratorConfig({ [key]: !on })}
                      className="accent-[#0071e3] w-3.5 h-3.5 rounded shrink-0"
                    />
                    <span className="truncate font-medium">{label}</span>
                  </label>
                );
              })}
            </div>
          </section>

          {/* Compact Optimization Goal */}
          <section className="space-y-1.5">
            <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#6e6e73]">Priority</h3>
            <div className="grid grid-cols-2 gap-1">
              {([
                ['balanced', 'Balanced'],
                ['solar', 'Solar'],
                ['max_area', 'Max Area'],
                ['compact', 'Compact'],
              ] as Array<[LayoutGoal, string]>).map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => updateGeneratorConfig({ goal: id })}
                  className={`py-1.5 rounded-lg text-[11px] font-medium border transition ${
                    genConfig.goal === id
                      ? 'bg-[#1d1d1f] text-white border-[#1d1d1f]'
                      : 'bg-white text-[#6e6e73] border-[#e5e5ea] hover:text-[#1d1d1f]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </section>

          {/* Constraint Conflicts / Warnings */}
          {layoutConflicts.length > 0 && (
            <section className="space-y-1.5">
              {layoutConflicts.map((c, idx) => (
                <div
                  key={`${c.code}-${idx}`}
                  className={`rounded-xl border p-2.5 text-[11px] space-y-0.5 ${
                    c.severity === 'error'
                      ? 'bg-rose-50 border-rose-200 text-rose-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  <div className="font-semibold">{c.title}</div>
                  <div className="opacity-85 leading-snug">{c.detail}</div>
                  <div className="font-mono text-[10px] opacity-80 pt-0.5">{c.suggestion}</div>
                </div>
              ))}
            </section>
          )}

          {/* Candidate Alternatives Comparison */}
          {candidates.length > 1 && (
            <section className="space-y-1.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#6e6e73]">
                  Alternatives ({candidates.length})
                </h3>
              </div>
              <div className="space-y-1">
                {candidates.slice(0, 4).map((cand) => {
                  const active = cand.id === selectedCandidateId;
                  return (
                    <button
                      key={cand.id}
                      onClick={() => selectCandidate(cand.id)}
                      className={`w-full text-left rounded-lg border px-2.5 py-1.5 transition ${
                        active
                          ? 'border-[#0071e3] bg-[#0071e3]/[0.06]'
                          : 'border-[#e5e5ea] bg-white hover:border-[#aeaeb2]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-[#1d1d1f] truncate">
                          {cand.variantLabel}
                        </span>
                        <span className="text-[10.5px] font-mono font-semibold text-[#0071e3] tabular-nums shrink-0">
                          {cand.score.overall}
                        </span>
                      </div>
                      <div className="text-[10px] text-[#6e6e73] truncate mt-0.5">
                        {cand.score.explanation}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Explainable Heuristic Score Card */}
          <section className="rounded-xl bg-[#f7f7f9] border border-[#ebebef] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#6e6e73]">Heuristic Score</span>
                {lastScore.typology && (
                  <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-white border border-[#e5e5ea] text-[#3a3a3c] truncate">
                    {lastScore.typology.replace(/_/g, ' ')}
                  </span>
                )}
              </div>
              <span className="text-[15px] font-semibold text-[#1d1d1f] tabular-nums shrink-0">{lastScore.overall}<span className="text-[11px] text-[#9a9aa0]">/100</span></span>
            </div>

            {lastScore.typologyMetrics && lastScore.typologyMetrics.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {lastScore.typologyMetrics.map((tm) => (
                  <span key={tm.label} className="text-[9.5px] px-1.5 py-0.5 rounded-md bg-white border border-[#e5e5ea] text-[#3a3a3c] font-mono">
                    {tm.label}: {tm.score}
                  </span>
                ))}
              </div>
            )}

            {lastScore.metrics && lastScore.metrics.length > 0 ? (
              <div className="space-y-1.5 text-[10.5px]">
                {lastScore.metrics.map((m) => {
                  const statusColor =
                    m.status === 'good' ? 'text-emerald-700 bg-emerald-50 border-emerald-200' : m.status === 'fair' ? 'text-amber-700 bg-amber-50 border-amber-200' : 'text-red-700 bg-red-50 border-red-200';
                  const barColor = m.status === 'good' ? 'bg-emerald-600' : m.status === 'fair' ? 'bg-amber-500' : 'bg-red-500';
                  return (
                    <details key={m.id} className="group rounded-lg bg-white/70 border border-[#ebebef] px-2 py-1">
                      <summary className="cursor-pointer list-none space-y-1">
                        <div className="flex items-center justify-between gap-1 text-[#3a3a3c]">
                          <span className="truncate font-medium">{m.label}</span>
                          <span className="flex items-center gap-1 shrink-0 font-mono text-[10px]">
                            <span className="text-[#9a9aa0]">{Math.round(m.weight * 100)}%</span>
                            <span className={`px-1 rounded border text-[9px] uppercase ${statusColor}`}>{m.status}</span>
                            <span className="font-semibold text-[#1d1d1f]">{m.score}</span>
                          </span>
                        </div>
                        <div className="h-1 rounded-full bg-[#e5e5ea] overflow-hidden">
                          <div className={`h-full ${barColor} rounded-full transition-all duration-300`} style={{ width: `${m.score}%` }} />
                        </div>
                      </summary>
                      <p className="text-[10px] text-[#6e6e73] leading-snug pt-1">{m.explanation}</p>
                    </details>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[10.5px]">
                {[
                  ['Space', lastScore.spaceUtilization ?? lastScore.packingScore],
                  ['Dims', lastScore.dimensionSuitability ?? lastScore.aspectScore],
                  ['Circ.', lastScore.circulationEfficiency ?? 0],
                  ['Privacy', lastScore.privacy ?? 0],
                  ['Adjac.', lastScore.adjacency ?? 0],
                  ['Ext. Wall', lastScore.exteriorAccess ?? 0],
                  ['Daylight', lastScore.potentialDaylight ?? lastScore.daylightScore],
                  ['Vent.', lastScore.potentialVentilation ?? lastScore.solarScore],
                ].map(([label, val]) => (
                  <div key={label as string} className="space-y-1">
                    <div className="flex justify-between text-[#6e6e73]">
                      <span>{label}</span>
                      <span className="font-mono font-medium text-[#1d1d1f]">{val}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#e5e5ea] overflow-hidden">
                      <div className="h-full bg-[#0071e3] rounded-full transition-all duration-300" style={{ width: `${val}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {lastScore.validationWarnings && lastScore.validationWarnings.length > 0 && (
              <div className="rounded-lg bg-amber-50/80 border border-amber-200 px-2 py-1.5 space-y-1">
                {lastScore.validationWarnings.map((w, idx) => (
                  <div key={`${w.code}-${idx}`} className="text-[10px] text-amber-900 leading-snug">
                    <span className="font-semibold">{w.code.replace(/_/g, ' ')}:</span> {w.message}
                  </div>
                ))}
              </div>
            )}

            {(lastScore.weightRationale || (lastScore.referenceNotes && lastScore.referenceNotes.length > 0) || (lastScore.cons && lastScore.cons.length > 0)) && (
              <details className="rounded-lg bg-white border border-[#e5e5ea] px-2 py-1.5 text-[10px] text-[#6e6e73]">
                <summary className="cursor-pointer font-medium text-[#3a3a3c]">
                  Weight rationale, tradeoffs &amp; references
                </summary>
                <div className="pt-1.5 space-y-1.5 leading-snug">
                  {lastScore.weightRationale && <p>{lastScore.weightRationale}</p>}
                  {lastScore.cons && lastScore.cons.length > 0 && (
                    <div className="space-y-0.5 text-amber-900">
                      {lastScore.cons.map((c) => (
                        <div key={c}>• {c}</div>
                      ))}
                    </div>
                  )}
                  {lastScore.referenceNotes && lastScore.referenceNotes.map((ref) => (
                    <div key={ref.source} className="border-t border-[#efeff2] pt-1 space-y-0.5">
                      <div className="font-semibold text-[#1d1d1f]">{ref.source}</div>
                      {ref.principle && <div><span className="font-medium">Principle:</span> {ref.principle}</div>}
                      {ref.assumption && <div><span className="font-medium">FORMA assumption:</span> {ref.assumption}</div>}
                    </div>
                  ))}
                </div>
              </details>
            )}

            {lastScore.disclaimer && (
              <p className="text-[9.5px] text-[#9a9aa0] leading-snug pt-0.5">
                {lastScore.disclaimer}
              </p>
            )}
          </section>
        </div>
      )}

      {tab === 'site' && (
        <div className="flex-1 overflow-y-auto p-4 space-y-5 text-[12px]">
          <section className="space-y-2.5">
            <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#6e6e73]">Setbacks (ft)</h3>
            <div className="grid grid-cols-2 gap-2">
              {(['front', 'back', 'left', 'right'] as const).map((k) => (
                <label key={k} className="space-y-1 capitalize">
                  <span className="text-[10.5px] text-[#6e6e73]">{k}</span>
                  <input
                    type="number"
                    min={0}
                    max={25}
                    step={0.5}
                    value={model.setbacks[k]}
                    onChange={(e) => updateSetbacks({ [k]: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-full bg-[#f7f7f9] border border-[#e5e5ea] rounded-lg px-2.5 py-1.5 font-mono text-[#1d1d1f] outline-none focus:border-[#0071e3]"
                  />
                </label>
              ))}
            </div>
          </section>

          <section className="space-y-2">
            <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#6e6e73]">Finish Tier</h3>
            <div className="grid grid-cols-3 gap-1 bg-[#f4f4f6] p-0.5 rounded-lg border border-[#ebebef]">
              {(['basic', 'standard', 'premium'] as FinishTier[]).map((t) => (
                <button
                  key={t}
                  onClick={() => setFinishTier(t)}
                  className={`py-1.5 rounded-md text-[11px] capitalize font-medium transition ${
                    model.finishTier === t ? 'bg-white text-[#1d1d1f] shadow-xs' : 'text-[#6e6e73] hover:text-[#1d1d1f]'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </section>

          <button
            onClick={saveCurrentAsProject}
            className="w-full py-2 rounded-lg border border-[#d2d2d7] bg-white hover:bg-[#f5f5f7] text-[#1d1d1f] text-[12px] font-medium transition"
          >
            Save Snapshot
          </button>
        </div>
      )}

      {tab === 'cmd' && (
        <>
          {/* Compact AI Endpoint Config Drawer */}
          <div className="border-b border-[#efeff2] bg-[#fafafc] px-3 py-2.5 space-y-2">
            <button
              onClick={() => setShowApiCfg((v) => !v)}
              className="w-full flex items-center justify-between text-[11px] font-semibold text-[#1d1d1f]"
            >
              <span className="flex items-center gap-1.5">
                <Settings2 className="w-3.5 h-3.5 text-[#0071e3]" />
                Endpoint · {aiConfig.provider.toUpperCase()}
              </span>
              <span className="text-[10px] font-mono text-[#6e6e73]">{showApiCfg ? 'Hide' : 'Edit'}</span>
            </button>

            {showApiCfg && (
              <div className="space-y-1.5 text-[11px]">
                <select
                  value={aiConfig.provider}
                  onChange={(e) => {
                    const p = e.target.value as AIProvider;
                    const defaultModel =
                      p === 'nvidia'
                        ? 'nvidia/nemotron-3.5-lightning-30b-a3b'
                        : p === 'gemini'
                        ? 'gemini-2.5-flash'
                        : p === 'openai'
                        ? 'gpt-4o-mini'
                        : p === 'custom'
                        ? 'llama3.2'
                        : '';
                    const defaultUrl =
                      p === 'nvidia'
                        ? '/api/nvidia/v1'
                        : p === 'openai'
                        ? 'https://api.openai.com/v1'
                        : p === 'custom'
                        ? 'http://127.0.0.1:11434/v1'
                        : '';
                    setAIConfig({ provider: p, model: defaultModel, baseUrl: defaultUrl });
                  }}
                  className="w-full bg-white border border-[#e5e5ea] rounded-lg px-2 py-1.5 text-[#1d1d1f] outline-none focus:border-[#0071e3]"
                >
                  <option value="nvidia">NVIDIA NIM (Server Proxy Ready)</option>
                  <option value="local">Local Parser (No API)</option>
                  <option value="gemini">Google Gemini API</option>
                  <option value="openai">OpenAI API</option>
                  <option value="custom">Custom OpenAI-Compatible</option>
                </select>

                {aiConfig.provider === 'nvidia' && (
                  <div className="space-y-1.5">
                    <select
                      value={aiConfig.model}
                      onChange={(e) => setAIConfig({ model: e.target.value })}
                      className="w-full bg-white border border-[#e5e5ea] rounded-lg px-2 py-1.5 font-mono text-[10.5px] text-[#1d1d1f] outline-none focus:border-[#0071e3]"
                    >
                      <option value="nvidia/nemotron-3.5-lightning-30b-a3b">nvidia/nemotron-3.5-lightning-30b-a3b</option>
                      <option value="qwen/qwen4-35b-a3b">qwen/qwen4-35b-a3b</option>
                    </select>
                    <div className="text-[10px] font-mono text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-2 py-1">
                      Key loaded server-side via .env.local proxy
                    </div>
                  </div>
                )}

                {aiConfig.provider !== 'local' && aiConfig.provider !== 'nvidia' && (
                  <>
                    {(aiConfig.provider === 'custom' || aiConfig.provider === 'openai') && (
                      <input
                        value={aiConfig.baseUrl}
                        onChange={(e) => setAIConfig({ baseUrl: e.target.value })}
                        placeholder="https://api.openai.com/v1"
                        className="w-full bg-white border border-[#e5e5ea] rounded-lg px-2 py-1.5 font-mono text-[10.5px] text-[#1d1d1f] outline-none focus:border-[#0071e3]"
                      />
                    )}
                    <input
                      value={aiConfig.model}
                      onChange={(e) => setAIConfig({ model: e.target.value })}
                      placeholder={aiConfig.provider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini / llama3.2'}
                      className="w-full bg-white border border-[#e5e5ea] rounded-lg px-2 py-1.5 font-mono text-[10.5px] text-[#1d1d1f] outline-none focus:border-[#0071e3]"
                    />
                    <input
                      type="password"
                      value={aiConfig.apiKey}
                      onChange={(e) => setAIConfig({ apiKey: e.target.value })}
                      placeholder={aiConfig.provider === 'custom' ? 'API key (optional for Ollama)' : 'Paste API key (stored locally)'}
                      className="w-full bg-white border border-[#e5e5ea] rounded-lg px-2 py-1.5 font-mono text-[10.5px] text-[#1d1d1f] outline-none focus:border-[#0071e3]"
                    />
                  </>
                )}
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3">
            <p className="text-[11px] text-[#6e6e73] leading-relaxed">
              Responses emit validated JSON ops passed through the collision &amp; sanitizer engine before updating 2D, 3D, and BOQ.
            </p>
            {messages.map((m) => (
              <div key={m.id} className="space-y-1">
                <div className="text-[9.5px] font-semibold uppercase tracking-wider text-[#9a9aa0]">
                  {m.role === 'user' ? 'Prompt' : aiConfig.provider === 'local' ? 'Local Engine' : aiConfig.provider.toUpperCase()}
                </div>
                <p className={`text-[12px] leading-relaxed ${m.role === 'user' ? 'bg-[#f4f4f6] text-[#1d1d1f] rounded-lg px-2.5 py-2' : 'text-[#6e6e73]'}`}>
                  {m.text}
                </p>
                {m.changes && m.changes.map((c, idx) => (
                  <div key={idx} className="flex items-start gap-1.5 text-[10.5px] text-emerald-700 font-mono">
                    <Check className="w-3 h-3 mt-0.5 shrink-0" />
                    <span>{c}</span>
                  </div>
                ))}
              </div>
            ))}
            {aiLoading && (
              <div className="flex items-center gap-2 text-[11px] text-[#0071e3] font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Calling {aiConfig.provider} endpoint…
              </div>
            )}
            <div ref={endRef} />
          </div>
          <div className="p-3 border-t border-[#efeff2]">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSubmit();
              }}
              className="rounded-xl bg-[#f5f5f7] border border-[#e5e5ea] focus-within:border-[#0071e3] focus-within:bg-white p-2.5 transition"
            >
              <textarea
                rows={2}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSubmit();
                  }
                }}
                placeholder='e.g. "Expand kitchen to 13x15 and switch facade to concrete"'
                className="w-full resize-none bg-transparent text-[12px] text-[#1d1d1f] placeholder:text-[#9a9aa0] outline-none"
              />
              <div className="flex items-center justify-between pt-1">
                <span className="text-[10px] font-mono text-[#9a9aa0]">
                  {aiConfig.provider === 'local' ? 'Local' : aiConfig.model || aiConfig.provider}
                </span>
                <button
                  type="submit"
                  disabled={!prompt.trim() || aiLoading}
                  className="w-6 h-6 rounded-full bg-[#1d1d1f] text-white flex items-center justify-center disabled:opacity-25 transition"
                >
                  {aiLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <ArrowUp className="w-3.5 h-3.5" />}
                </button>
              </div>
            </form>
          </div>
        </>
      )}
    </aside>
  );
}
