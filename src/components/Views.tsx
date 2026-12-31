import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FolderOpen,
  Palette,
  Plus,
  Printer,
  ShieldCheck,
  Upload,
  XCircle,
} from 'lucide-react';
import { CATEGORY_LABELS, MATERIAL_CATALOG } from '../data/materials';
import { downloadTextFile, generateBOQCsv, generateDXF, openPrintableSheet } from '../engine/dxf';
import { formatArea, formatMoney, formatRate } from '../lib/units';
import { useHouseStore } from '../store/useHouseStore';
import type { FinishTier, HouseModel, MaterialChoice } from '../types/house';

export function DashboardView() {
  const { savedProjects, model, loadVariant, saveCurrentAsProject, setView, unit, currency, boq } = useHouseStore();

  return (
    <div className="flex-1 overflow-y-auto p-6 lg:p-10 space-y-8 bg-[#f5f5f7]">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#6e6e73]">Workspace</div>
          <h1 className="text-3xl font-semibold tracking-tight text-[#1d1d1f] mt-1">Projects</h1>
          <p className="text-sm text-[#6e6e73] mt-1">One parametric house model powers 2D plans, 3D views, BOQ, rules, and CAD exports.</p>
        </div>
        <button
          onClick={saveCurrentAsProject}
          className="flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1d1d1f] text-white font-medium text-sm hover:bg-[#333336] transition shadow-xs"
        >
          <Plus className="w-4 h-4" />
          Save Snapshot
        </button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'Active Design', value: model.name, sub: `${model.plot.width}'×${model.plot.depth}' plot` },
          { label: 'Saved Models', value: String(savedProjects.length), sub: 'Local parametric graphs' },
          { label: 'Estimate', value: formatMoney(boq.totalINR, currency, true), sub: `${model.finishTier.toUpperCase()} tier` },
          { label: 'Floors', value: String(model.levels.length), sub: `${model.levels.reduce((s, l) => s + l.rooms.length, 0)} rooms total` },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-2xl border border-[#e5e5ea] bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
            <div className="text-[11px] font-medium uppercase tracking-wider text-[#9a9aa0]">{kpi.label}</div>
            <div className="text-lg font-semibold text-[#1d1d1f] mt-1 truncate">{kpi.value}</div>
            <div className="text-xs text-[#6e6e73] mt-0.5">{kpi.sub}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
        {savedProjects.map((p) => {
          const isActive = p.id === model.id;
          const totalArea = p.levels.reduce((s, l) => s + l.rooms.reduce((a, r) => a + r.width * r.depth, 0), 0);
          return (
            <div
              key={p.id}
              className={`rounded-2xl border bg-white p-5 flex flex-col justify-between transition shadow-[0_1px_3px_rgba(0,0,0,0.03)] ${
                isActive ? 'border-[#0071e3] ring-1 ring-[#0071e3]/15' : 'border-[#e5e5ea] hover:border-[#aeaeb2]'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="w-10 h-10 rounded-xl bg-[#f5f5f7] border border-[#e5e5ea] flex items-center justify-center">
                    <FolderOpen className="w-5 h-5 text-[#1d1d1f]" />
                  </div>
                  <span className="text-[10.5px] font-mono uppercase px-2 py-0.5 rounded-full bg-[#f5f5f7] text-[#6e6e73]">
                    {p.style}
                  </span>
                </div>
                <h3 className="text-base font-semibold text-[#1d1d1f] mt-4">{p.name}</h3>
                <p className="text-xs text-[#6e6e73] mt-1">{p.tagline}</p>

                <div className="grid grid-cols-3 gap-2 mt-4 pt-4 border-t border-[#efeff2] text-[11px] font-mono">
                  <div>
                    <div className="text-[#9a9aa0] text-[9.5px]">PLOT</div>
                    <div className="text-[#1d1d1f] font-medium">{p.plot.width}'×{p.plot.depth}'</div>
                  </div>
                  <div>
                    <div className="text-[#9a9aa0] text-[9.5px]">GROSS</div>
                    <div className="text-[#1d1d1f] font-medium">{formatArea(totalArea, unit)}</div>
                  </div>
                  <div>
                    <div className="text-[#9a9aa0] text-[9.5px]">FLOORS</div>
                    <div className="text-[#1d1d1f] font-medium">{p.levels.length}</div>
                  </div>
                </div>
              </div>

              <button
                onClick={() => {
                  loadVariant(p);
                  setView('studio');
                }}
                className={`mt-5 w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-semibold transition ${
                  isActive ? 'bg-[#0071e3] text-white hover:bg-[#0062c4]' : 'bg-[#f4f4f6] text-[#1d1d1f] hover:bg-[#1d1d1f] hover:text-white'
                }`}
              >
                {isActive ? 'Open in Studio' : 'Load into Studio'}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function BudgetView() {
  const { model, geometry, boq, currency, unit, setFinishTier } = useHouseStore();

  return (
    <div className="flex-1 overflow-y-auto p-6 lg:p-10 space-y-6 bg-[#f5f5f7]">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#6e6e73]">Smart Budget</div>
          <h1 className="text-3xl font-semibold tracking-tight text-[#1d1d1f] mt-1">Bill of Quantities</h1>
          <p className="text-sm text-[#6e6e73] mt-1">Calculated live from wall surface areas, slab geometry, openings, and selected materials.</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex bg-[#e9e9ed] p-1 rounded-xl">
            {(['basic', 'standard', 'premium'] as FinishTier[]).map((t) => (
              <button
                key={t}
                onClick={() => setFinishTier(t)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize transition ${
                  model.finishTier === t ? 'bg-white text-[#1d1d1f] shadow-xs' : 'text-[#6e6e73] hover:text-[#1d1d1f]'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
          <button
            onClick={() => downloadTextFile(`${model.id}-boq.csv`, generateBOQCsv(model, boq), 'text/csv')}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-[#e5e5ea] hover:border-[#aeaeb2] text-xs font-medium text-[#1d1d1f] transition"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-[#e5e5ea] bg-white p-6 md:col-span-2 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[#6e6e73]">Grand Total (incl. 8% contingency)</div>
          <div className="text-4xl font-semibold tracking-tight text-[#1d1d1f] mt-1 tabular-nums">{formatMoney(boq.totalINR, currency)}</div>
          <div className="text-xs font-mono text-[#6e6e73] mt-1.5">
            Subtotal {formatMoney(boq.subtotalINR, currency)} · Contingency {formatMoney(boq.contingencyINR, currency)}
          </div>
        </div>
        <div className="rounded-2xl border border-[#e5e5ea] bg-white p-6">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[#9a9aa0]">Rate / Area</div>
          <div className="text-2xl font-semibold text-[#1d1d1f] mt-1 tabular-nums">{formatRate(boq.costPerSqftINR, currency, unit)}</div>
          <div className="text-xs text-[#6e6e73] mt-1">Turnkey estimate</div>
        </div>
        <div className="rounded-2xl border border-[#e5e5ea] bg-white p-6">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[#9a9aa0]">Measured Area</div>
          <div className="text-2xl font-semibold text-[#1d1d1f] mt-1 tabular-nums">{formatArea(geometry.totalBuiltUpArea, unit)}</div>
          <div className="text-xs text-[#6e6e73] mt-1">{geometry.totalDoorCount} doors · {geometry.totalWindowCount} windows</div>
        </div>
      </div>

      <div className="rounded-2xl border border-[#e5e5ea] bg-white p-5 space-y-3">
        <div className="h-3 rounded-full overflow-hidden flex bg-[#f0f0f2]">
          {boq.breakdownByCategory.map((c) => (
            <div key={c.category} style={{ width: `${c.pct}%`, background: c.color }} />
          ))}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
          {boq.breakdownByCategory.map((c) => (
            <div key={c.category}>
              <div className="flex items-center gap-1.5 text-[11px] text-[#6e6e73] font-medium">
                <span className="w-2 h-2 rounded-full" style={{ background: c.color }} />
                {c.category}
              </div>
              <div className="text-xs font-mono font-semibold text-[#1d1d1f] tabular-nums mt-0.5">{formatMoney(c.amountINR, currency, true)}</div>
              <div className="text-[10px] font-mono text-[#9a9aa0]">{c.pct.toFixed(1)}%</div>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-2xl border border-[#e5e5ea] bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[10px] uppercase tracking-wider text-[#6e6e73] bg-[#fafafc] border-b border-[#e5e5ea]">
                <th className="text-left px-4 py-3 font-medium">Category</th>
                <th className="text-left px-4 py-3 font-medium">Item & Spec</th>
                <th className="text-left px-4 py-3 font-medium">Formula</th>
                <th className="text-right px-4 py-3 font-medium">Quantity</th>
                <th className="text-right px-4 py-3 font-medium">Rate</th>
                <th className="text-right px-4 py-3 font-medium">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f0f0f3]">
              {boq.items.map((item) => (
                <tr key={item.id} className="hover:bg-[#fafafc] transition">
                  <td className="px-4 py-3 font-mono text-[10.5px] text-[#6e6e73]">{item.category}</td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-[#1d1d1f]">{item.name}</div>
                    <div className="text-[11px] text-[#6e6e73]">{item.spec}</div>
                  </td>
                  <td className="px-4 py-3 text-[11px] text-[#6e6e73]">{item.formula}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#1d1d1f]">
                    {item.quantity.toLocaleString()} <span className="text-[#9a9aa0]">{item.unit}</span>
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-[#6e6e73]">{formatMoney(item.unitRateINR, currency)}</td>
                  <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-[#1d1d1f]">{formatMoney(item.totalINR, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function MaterialsView() {
  const { model, setMaterial, currency, unit } = useHouseStore();
  const categories = Object.keys(CATEGORY_LABELS) as Array<keyof MaterialChoice>;

  return (
    <div className="flex-1 overflow-y-auto p-6 lg:p-10 space-y-8 bg-[#f5f5f7]">
      <div>
        <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#6e6e73] flex items-center gap-1.5">
          <Palette className="w-3.5 h-3.5" /> Material Studio
        </div>
        <h1 className="text-3xl font-semibold tracking-tight text-[#1d1d1f] mt-1">Finishes & Brands</h1>
        <p className="text-sm text-[#6e6e73] mt-1">Selections update the live 3D textures and Bill of Quantities simultaneously.</p>
      </div>

      <div className="space-y-8">
        {categories.map((cat) => (
          <section key={cat} className="space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-[0.08em] text-[#6e6e73] border-b border-[#e5e5ea] pb-2">
              {CATEGORY_LABELS[cat]}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {MATERIAL_CATALOG.filter((m) => m.category === cat).map((m) => {
                const active = model.materials[cat] === m.id;
                return (
                  <button
                    key={m.id}
                    onClick={() => setMaterial(cat, m.id)}
                    className={`text-left rounded-2xl border bg-white p-4 transition ${
                      active ? 'border-[#0071e3] ring-1 ring-[#0071e3]/20' : 'border-[#e5e5ea] hover:border-[#aeaeb2]'
                    }`}
                  >
                    <div
                      className="h-20 rounded-xl border border-black/8 mb-3 relative overflow-hidden"
                      style={{ background: m.accentColor ? `linear-gradient(135deg, ${m.color} 0%, ${m.accentColor} 100%)` : m.color }}
                    >
                      {active && (
                        <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-white text-[9.5px] font-semibold text-[#0071e3] shadow-xs">
                          Active
                        </span>
                      )}
                    </div>
                    <div className="font-semibold text-sm text-[#1d1d1f]">{m.name}</div>
                    <div className="text-[11px] text-[#6e6e73]">{m.brand}</div>
                    <p className="text-[11px] text-[#6e6e73] mt-1.5 leading-snug">{m.description}</p>
                    <div className="mt-3 pt-2.5 border-t border-[#efeff2] flex items-center justify-between text-[11px] font-mono">
                      <span className="text-[#9a9aa0] uppercase">{m.texture}</span>
                      <span className="text-[#1d1d1f] font-semibold">{formatRate(m.pricePerSqftINR, currency, unit)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

export function RulesView() {
  const { rules, geometry, model, setView, setActiveLevelIndex, selectRoom } = useHouseStore();
  const errors = rules.filter((r) => r.severity === 'error');
  const warnings = rules.filter((r) => r.severity === 'warning');
  const passed = rules.filter((r) => r.severity === 'pass');

  return (
    <div className="flex-1 overflow-y-auto p-6 lg:p-10 space-y-6 bg-[#f5f5f7]">
      <div>
        <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#6e6e73] flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5" /> Compliance
        </div>
        <h1 className="text-3xl font-semibold tracking-tight text-[#1d1d1f] mt-1">Building Rules</h1>
        <p className="text-sm text-[#6e6e73] mt-1">Live validation of setbacks, ground coverage, FAR, room minimums, ventilation, and orientation.</p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[
          { label: 'Errors', value: errors.length, tone: 'text-rose-600' },
          { label: 'Warnings', value: warnings.length, tone: 'text-amber-600' },
          { label: 'Passed', value: passed.length, tone: 'text-emerald-600' },
          { label: 'Coverage', value: `${geometry.groundCoveragePct.toFixed(1)}%`, tone: 'text-[#1d1d1f]' },
          { label: 'FAR / FSI', value: geometry.far.toFixed(2), tone: 'text-[#1d1d1f]' },
        ].map((k) => (
          <div key={k.label} className="rounded-2xl border border-[#e5e5ea] bg-white p-4">
            <div className="text-[10.5px] font-medium uppercase tracking-wider text-[#9a9aa0]">{k.label}</div>
            <div className={`text-2xl font-semibold mt-1 tabular-nums ${k.tone}`}>{k.value}</div>
          </div>
        ))}
      </div>

      <div className="space-y-2.5">
        {rules.map((r) => (
          <div
            key={r.id}
            onClick={() => {
              if (r.roomId) {
                if (r.levelIndex !== undefined) setActiveLevelIndex(r.levelIndex);
                selectRoom(r.roomId);
                setView('studio');
              }
            }}
            className={`rounded-2xl border bg-white p-4 flex items-start gap-3 transition ${
              r.roomId ? 'cursor-pointer hover:border-[#aeaeb2]' : ''
            } ${r.severity === 'error' ? 'border-rose-200' : r.severity === 'warning' ? 'border-amber-200' : 'border-[#e5e5ea]'}`}
          >
            {r.severity === 'error' && <XCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />}
            {r.severity === 'warning' && <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />}
            {r.severity === 'pass' && <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-[#f4f4f6] text-[#6e6e73]">{r.category}</span>
                <span className="font-semibold text-sm text-[#1d1d1f]">{r.title}</span>
              </div>
              <p className="text-xs text-[#6e6e73] mt-1">{r.detail}</p>
            </div>
            {r.roomId && <span className="text-[11px] font-medium text-[#0071e3] shrink-0">Inspect →</span>}
          </div>
        ))}
      </div>

      <div className="text-xs text-[#9a9aa0] font-mono">
        Setbacks: Front {model.setbacks.front}' · Back {model.setbacks.back}' · Left {model.setbacks.left}' · Right {model.setbacks.right}'
      </div>
    </div>
  );
}

export function ExportView() {
  const { model, geometry, boq, loadVariant } = useHouseStore();
  const slug = model.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as HouseModel;
        if (parsed.plot && parsed.levels) loadVariant(parsed);
      } catch {
        alert('Invalid FORMA JSON project file.');
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 lg:p-10 space-y-8 bg-[#f5f5f7]">
      <div>
        <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#6e6e73]">Export Centre</div>
        <h1 className="text-3xl font-semibold tracking-tight text-[#1d1d1f] mt-1">CAD, Print & Data</h1>
        <p className="text-sm text-[#6e6e73] mt-1">Generated directly from your live parametric house graph.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="rounded-2xl border border-[#e5e5ea] bg-white p-6 space-y-4">
          <div className="w-11 h-11 rounded-xl bg-[#f5f5f7] border border-[#e5e5ea] flex items-center justify-center">
            <FileCode2 className="w-5 h-5 text-[#1d1d1f]" />
          </div>
          <div>
            <h3 className="text-xl font-semibold text-[#1d1d1f]">AutoCAD Layered DXF</h3>
            <p className="text-xs text-[#6e6e73] mt-1 leading-relaxed">
              Valid AC1009 ASCII DXF with separate layers: <span className="font-mono text-[#1d1d1f]">PLOT, SETBACKS, WALLS_EXT, WALLS_INT, DOORS, WINDOWS, ROOMS, TEXT, DIMENSIONS</span>.
            </p>
          </div>
          <button
            onClick={() => downloadTextFile(`${slug}.dxf`, generateDXF(model, geometry), 'application/dxf')}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1d1d1f] text-white font-medium text-xs hover:bg-[#333336] transition"
          >
            <Download className="w-4 h-4" />
            Download {slug}.dxf
          </button>
        </div>

        <div className="rounded-2xl border border-[#e5e5ea] bg-white p-6 space-y-4">
          <div className="w-11 h-11 rounded-xl bg-[#f5f5f7] border border-[#e5e5ea] flex items-center justify-center">
            <Printer className="w-5 h-5 text-[#1d1d1f]" />
          </div>
          <div>
            <h3 className="text-xl font-semibold text-[#1d1d1f]">Architectural PDF Sheet</h3>
            <p className="text-xs text-[#6e6e73] mt-1 leading-relaxed">
              Clean vector multi-floor sheet paired with an itemized BOQ summary ready to print or Save as PDF.
            </p>
          </div>
          <button
            onClick={() => openPrintableSheet(model, geometry, boq)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0071e3] text-white font-medium text-xs hover:bg-[#0062c4] transition"
          >
            <Printer className="w-4 h-4" />
            Open Print / PDF Sheet
          </button>
        </div>

        <div className="rounded-2xl border border-[#e5e5ea] bg-white p-6 space-y-4">
          <div className="w-11 h-11 rounded-xl bg-[#f5f5f7] border border-[#e5e5ea] flex items-center justify-center">
            <FileSpreadsheet className="w-5 h-5 text-[#1d1d1f]" />
          </div>
          <div>
            <h3 className="text-xl font-semibold text-[#1d1d1f]">Smart BOQ Spreadsheet</h3>
            <p className="text-xs text-[#6e6e73] mt-1 leading-relaxed">
              Itemized estimate with quantities, material brands, rates, formulas, and 8% contingency in CSV format.
            </p>
          </div>
          <button
            onClick={() => downloadTextFile(`${slug}-boq.csv`, generateBOQCsv(model, boq), 'text/csv')}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#f4f4f6] hover:bg-[#e5e5ea] text-[#1d1d1f] font-medium text-xs transition"
          >
            <Download className="w-4 h-4" />
            Download {slug}-boq.csv
          </button>
        </div>

        <div className="rounded-2xl border border-[#e5e5ea] bg-white p-6 space-y-4">
          <div className="w-11 h-11 rounded-xl bg-[#f5f5f7] border border-[#e5e5ea] flex items-center justify-center">
            <FileJson className="w-5 h-5 text-[#1d1d1f]" />
          </div>
          <div>
            <h3 className="text-xl font-semibold text-[#1d1d1f]">Parametric House JSON</h3>
            <p className="text-xs text-[#6e6e73] mt-1 leading-relaxed">
              Export or re-import the exact single-source-of-truth house graph with all rooms, openings, furniture, and materials.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => downloadTextFile(`${slug}.forma.json`, JSON.stringify(model, null, 2), 'application/json')}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#f4f4f6] hover:bg-[#e5e5ea] text-[#1d1d1f] font-medium text-xs transition"
            >
              <Download className="w-4 h-4" />
              Export JSON
            </button>
            <label className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#d2d2d7] hover:bg-[#f5f5f7] text-[#1d1d1f] font-medium text-xs cursor-pointer transition">
              <Upload className="w-4 h-4" />
              Import JSON
              <input type="file" accept=".json" onChange={handleImportJson} className="hidden" />
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
