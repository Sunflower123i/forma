import { useState } from 'react';
import { ArrowRight, Compass } from 'lucide-react';
import { useHouseStore } from '../store/useHouseStore';
import type { Side } from '../types/house';

const DIRECTIONS: Array<{ id: Side; label: string; hint: string }> = [
  { id: 'north', label: 'North', hint: 'Balanced diffused light' },
  { id: 'east', label: 'East', hint: 'Morning sun · popular entry' },
  { id: 'south', label: 'South', hint: 'Warm midday frontage' },
  { id: 'west', label: 'West', hint: 'Sunset facade frontage' },
];

export function FacingPrompt() {
  const { hasChosenFacing, genConfig, updateGeneratorConfig, setFacingAndGenerate } = useHouseStore();
  const [selected, setSelected] = useState<Side>(genConfig.facing);

  if (hasChosenFacing) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-[#141416] border border-white/[0.11] p-6 shadow-2xl space-y-6">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-[10.5px] font-mono uppercase tracking-[0.16em] text-zinc-500">
            <Compass className="w-3.5 h-3.5" />
            Parametric Solver · Local Math
          </div>
          <h2 className="text-xl font-semibold tracking-tight text-white">
            Which direction does your plot face?
          </h2>
          <p className="text-[12.5px] text-zinc-400 leading-relaxed">
            Pick the road-facing side. FORMA applies a <span className="font-mono text-zinc-300">D₄</span> rigid transform and weighted BSP solver to orient entry, living, glazing, and parking automatically.
          </p>
        </div>

        {/* Interactive Cardinal Compass Selector */}
        <div className="grid grid-cols-2 gap-2.5">
          {DIRECTIONS.map((d) => {
            const active = selected === d.id;
            return (
              <button
                key={d.id}
                onClick={() => setSelected(d.id)}
                className={`text-left rounded-xl border p-3.5 transition ${
                  active
                    ? 'border-zinc-100 bg-white/[0.09] text-white'
                    : 'border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:border-white/[0.2] hover:text-zinc-200'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold">{d.label}</span>
                  <span className={`font-mono text-[11px] ${active ? 'text-white' : 'text-zinc-600'}`}>
                    {d.id[0].toUpperCase()}
                  </span>
                </div>
                <div className="text-[11px] text-zinc-500 mt-1">{d.hint}</div>
              </button>
            );
          })}
        </div>

        {/* Quick Plot + BHK + Floors */}
        <div className="grid grid-cols-4 gap-2 text-[11px]">
          <label className="space-y-1">
            <span className="text-[10px] text-zinc-500">Width (ft)</span>
            <input
              type="number"
              min={22}
              max={120}
              value={genConfig.plotWidth}
              onChange={(e) => updateGeneratorConfig({ plotWidth: Math.max(22, Number(e.target.value) || 40) }, false)}
              className="w-full bg-[#1b1b1f] border border-white/[0.09] rounded-lg px-2 py-1.5 font-mono text-zinc-100 outline-none"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[10px] text-zinc-500">Depth (ft)</span>
            <input
              type="number"
              min={24}
              max={150}
              value={genConfig.plotDepth}
              onChange={(e) => updateGeneratorConfig({ plotDepth: Math.max(24, Number(e.target.value) || 60) }, false)}
              className="w-full bg-[#1b1b1f] border border-white/[0.09] rounded-lg px-2 py-1.5 font-mono text-zinc-100 outline-none"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[10px] text-zinc-500">BHK</span>
            <select
              value={genConfig.bhk}
              onChange={(e) => updateGeneratorConfig({ bhk: Number(e.target.value) as 1 | 2 | 3 | 4 | 5 }, false)}
              className="w-full bg-[#1b1b1f] border border-white/[0.09] rounded-lg px-2 py-1.5 font-mono text-zinc-100 outline-none"
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>{n}BHK</option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[10px] text-zinc-500">Floors</span>
            <select
              value={genConfig.floors}
              onChange={(e) => updateGeneratorConfig({ floors: Number(e.target.value) as 1 | 2 | 3 }, false)}
              className="w-full bg-[#1b1b1f] border border-white/[0.09] rounded-lg px-2 py-1.5 font-mono text-zinc-100 outline-none"
            >
              {[1, 2, 3].map((n) => (
                <option key={n} value={n}>{n}F</option>
              ))}
            </select>
          </label>
        </div>

        <button
          onClick={() => setFacingAndGenerate(selected)}
          className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-[#2563eb] text-white font-semibold text-sm hover:bg-[#1d4ed8] transition"
        >
          Generate {selected[0].toUpperCase() + selected.slice(1)}-Facing Plan
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
