import { ChevronDown, ChevronUp } from 'lucide-react';
import { CATEGORY_LABELS, MATERIAL_CATALOG } from '../data/materials';
import { HOUSE_VARIANTS } from '../data/presets';
import { ROOM_META, formatArea, formatLengthPair, formatMoney } from '../lib/units';
import { useHouseStore } from '../store/useHouseStore';
import type { BottomTab, MaterialChoice } from '../types/house';

export function BottomDock() {
  const {
    model,
    geometry,
    boq,
    rules,
    bottomTab,
    setBottomTab,
    bottomExpanded,
    toggleBottom,
    activeLevelIndex,
    setActiveLevelIndex,
    selectedRoomId,
    selectRoom,
    updateRoom,
    unit,
    currency,
    setMaterial,
    loadVariant,
  } = useHouseStore();

  const warnCount = rules.filter((r) => r.severity === 'warning' || r.severity === 'error').length;
  const roomCount = model.levels.reduce((s, l) => s + l.rooms.length, 0);

  const tabs: Array<{ id: BottomTab; label: string }> = [
    { id: 'rooms', label: `Rooms (${roomCount})` },
    { id: 'budget', label: 'Budget' },
    { id: 'rules', label: warnCount > 0 ? `Rules (${warnCount})` : 'Rules' },
    { id: 'materials', label: 'Materials' },
    { id: 'variants', label: 'Variants' },
  ];

  return (
    <section
      className={`shrink-0 border-t border-[#e5e5ea] bg-white flex flex-col transition-all duration-200 z-20 ${
        bottomExpanded ? 'h-52' : 'h-10'
      }`}
    >
      <div className="h-10 shrink-0 px-4 flex items-center justify-between gap-4 border-b border-[#f0f0f3]">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {tabs.map(({ id, label }) => {
            const active = bottomTab === id && bottomExpanded;
            return (
              <button
                key={id}
                onClick={() => setBottomTab(id)}
                className={`px-2.5 py-1 rounded-lg text-[11.5px] font-medium whitespace-nowrap transition ${
                  active ? 'bg-[#f2f2f5] text-[#1d1d1f]' : 'text-[#6e6e73] hover:text-[#1d1d1f]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-4 text-[11.5px] font-mono tabular-nums text-[#6e6e73] shrink-0">
          <span className="hidden md:inline">
            <span className="text-[#9a9aa0] mr-1">BUILT</span>
            <span className="text-[#1d1d1f]">{formatArea(geometry.totalBuiltUpArea, unit)}</span>
          </span>
          <span className="hidden lg:inline">
            <span className="text-[#9a9aa0] mr-1">COV</span>
            <span className="text-[#1d1d1f]">{geometry.groundCoveragePct.toFixed(0)}%</span>
          </span>
          <span className="hidden lg:inline">
            <span className="text-[#9a9aa0] mr-1">FAR</span>
            <span className="text-[#1d1d1f]">{geometry.far.toFixed(2)}</span>
          </span>
          <span className="text-[#1d1d1f] font-semibold">
            {formatMoney(boq.totalINR, currency, true)}
          </span>
          <button
            onClick={toggleBottom}
            className="p-1 text-[#6e6e73] hover:text-[#1d1d1f] rounded-md hover:bg-[#f2f2f5] transition"
            title={bottomExpanded ? 'Collapse' : 'Expand'}
          >
            {bottomExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {bottomExpanded && (
        <div className="flex-1 overflow-y-auto px-4 py-2.5 bg-[#fafafc]">
          {bottomTab === 'rooms' && (
            <table className="w-full text-[11.5px] border-collapse">
              <thead>
                <tr className="text-[10px] uppercase tracking-wider text-[#9a9aa0] border-b border-[#e5e5ea]">
                  <th className="text-left py-1.5 pr-4 font-medium">Floor</th>
                  <th className="text-left py-1.5 pr-4 font-medium">Space</th>
                  <th className="text-left py-1.5 pr-4 font-medium">Program</th>
                  <th className="text-right py-1.5 pr-4 font-medium">Dimensions</th>
                  <th className="text-right py-1.5 pr-4 font-medium">Area</th>
                  <th className="text-right py-1.5 font-medium">Adjust (ft)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#efeff2]">
                {model.levels.flatMap((lvl, lIdx) =>
                  lvl.rooms.map((r) => {
                    const sel = r.id === selectedRoomId && lIdx === activeLevelIndex;
                    return (
                      <tr
                        key={r.id}
                        onClick={() => {
                          setActiveLevelIndex(lIdx);
                          selectRoom(r.id);
                        }}
                        className={`cursor-pointer transition ${
                          sel ? 'bg-[#0071e3]/[0.06] text-[#1d1d1f]' : 'text-[#3a3a3c] hover:bg-white'
                        }`}
                      >
                        <td className="py-1.5 pr-4 font-mono text-[10.5px] text-[#9a9aa0]">{lvl.name.replace(' Floor', 'F')}</td>
                        <td className="py-1.5 pr-4 font-medium">{r.name}</td>
                        <td className="py-1.5 pr-4 text-[#6e6e73]">{ROOM_META[r.type].label}</td>
                        <td className="py-1.5 pr-4 text-right font-mono tabular-nums">{formatLengthPair(r.width, r.depth, unit)}</td>
                        <td className="py-1.5 pr-4 text-right font-mono tabular-nums text-[#6e6e73]">{formatArea(r.width * r.depth, unit)}</td>
                        <td className="py-1.5 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center gap-1">
                            <input type="number" step={0.5} value={r.width} onChange={(e) => updateRoom(r.id, { width: Number(e.target.value) || 4 })} className="w-12 bg-white border border-[#d2d2d7] rounded px-1.5 py-0.5 text-right font-mono text-[10.5px]" />
                            <span className="text-[#9a9aa0]">×</span>
                            <input type="number" step={0.5} value={r.depth} onChange={(e) => updateRoom(r.id, { depth: Number(e.target.value) || 4 })} className="w-12 bg-white border border-[#d2d2d7] rounded px-1.5 py-0.5 text-right font-mono text-[10.5px]" />
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}

          {bottomTab === 'budget' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <div className="lg:col-span-3 space-y-1.5 pt-1">
                <div className="text-[10px] uppercase tracking-wider text-[#9a9aa0]">Estimate · {model.finishTier}</div>
                <div className="text-2xl font-semibold tracking-tight text-[#1d1d1f] tabular-nums">{formatMoney(boq.totalINR, currency)}</div>
                <div className="text-[11px] font-mono text-[#6e6e73]">{formatMoney(boq.costPerSqftINR, currency)}/sq.ft</div>
                <div className="h-1.5 rounded-full overflow-hidden flex bg-[#e5e5ea] mt-2">
                  {boq.breakdownByCategory.map((c) => (
                    <div key={c.category} style={{ width: `${c.pct}%`, background: c.color }} />
                  ))}
                </div>
              </div>
              <div className="lg:col-span-9 overflow-x-auto">
                <table className="w-full text-[11px]">
                  <tbody className="divide-y divide-[#efeff2]">
                    {boq.items.slice(0, 7).map((item) => (
                      <tr key={item.id}>
                        <td className="py-1.5 pr-3 text-[#1d1d1f] font-medium">{item.name}</td>
                        <td className="py-1.5 pr-3 text-right font-mono text-[#6e6e73] tabular-nums">{item.quantity.toLocaleString()} {item.unit}</td>
                        <td className="py-1.5 text-right font-mono text-[#1d1d1f] font-medium tabular-nums">{formatMoney(item.totalINR, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {bottomTab === 'rules' && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
              {rules.map((r) => (
                <button
                  key={r.id}
                  onClick={() => {
                    if (r.levelIndex !== undefined) setActiveLevelIndex(r.levelIndex);
                    if (r.roomId) selectRoom(r.roomId);
                  }}
                  className="text-left px-3 py-2 rounded-lg border border-[#e5e5ea] bg-white hover:border-[#d2d2d7] transition"
                >
                  <div className="flex items-center gap-2">
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${r.severity === 'error' ? 'bg-rose-500' : r.severity === 'warning' ? 'bg-amber-500' : 'bg-emerald-500'}`} />
                    <span className="text-[11.5px] font-medium text-[#1d1d1f] truncate">{r.title}</span>
                  </div>
                  <p className="text-[10.5px] text-[#6e6e73] mt-0.5 line-clamp-1 pl-3.5">{r.detail}</p>
                </button>
              ))}
            </div>
          )}

          {bottomTab === 'materials' && (
            <div className="flex gap-5 overflow-x-auto pb-1">
              {(['exteriorWall', 'flooring', 'woodAccent', 'roof', 'glazing'] as Array<keyof MaterialChoice>).map((cat) => (
                <div key={cat} className="shrink-0 space-y-2">
                  <div className="text-[10px] uppercase tracking-wider text-[#6e6e73] font-medium">{CATEGORY_LABELS[cat]}</div>
                  <div className="flex gap-1.5">
                    {MATERIAL_CATALOG.filter((m) => m.category === cat).map((m) => {
                      const active = model.materials[cat] === m.id;
                      return (
                        <button
                          key={m.id}
                          onClick={() => setMaterial(cat, m.id)}
                          title={`${m.name} — ${m.brand}`}
                          className={`p-1 rounded-lg border transition ${active ? 'border-[#0071e3] bg-[#0071e3]/[0.06]' : 'border-[#e5e5ea] bg-white hover:border-[#aeaeb2]'}`}
                        >
                          <span className="block w-8 h-8 rounded-md border border-black/10" style={{ background: m.color }} />
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {bottomTab === 'variants' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {HOUSE_VARIANTS.map((v) => {
                const active = model.id === v.model.id;
                return (
                  <button
                    key={v.id}
                    onClick={() => loadVariant(v.model)}
                    className={`text-left px-3.5 py-2.5 rounded-xl border bg-white transition ${
                      active ? 'border-[#0071e3] ring-1 ring-[#0071e3]/20' : 'border-[#e5e5ea] hover:border-[#aeaeb2]'
                    }`}
                  >
                    <div className="text-[12px] font-semibold text-[#1d1d1f]">{v.name}</div>
                    <div className="text-[10.5px] text-[#6e6e73] mt-0.5">{v.subtitle}</div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
