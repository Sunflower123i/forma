import { Download, Redo2, Undo2 } from 'lucide-react';
import { useHouseStore } from '../store/useHouseStore';
import type { WorkspaceView } from '../types/house';

const NAV_ITEMS: Array<{ id: WorkspaceView; label: string }> = [
  { id: 'consult', label: 'Consult' },
  { id: 'studio', label: 'Studio' },
  { id: 'plan', label: 'Plan' },
  { id: '3d', label: '3D' },
  { id: 'dashboard', label: 'Projects' },
  { id: 'budget', label: 'Budget' },
  { id: 'materials', label: 'Materials' },
  { id: 'rules', label: 'Rules' },
  { id: 'export', label: 'Export' },
];

export function TopBar() {
  const {
    model,
    rules,
    view,
    setView,
    undo,
    redo,
    past,
    future,
    unit,
    setUnit,
    currency,
    setCurrency,
  } = useHouseStore();

  const issueCount = rules.filter((r) => r.severity === 'error' || r.severity === 'warning').length;

  return (
    <header className="h-[52px] shrink-0 bg-white/95 backdrop-blur-xl border-b border-[#e5e5ea] flex items-center justify-between px-4 gap-4 z-30">
      {/* Left: Crisp monochrome mark + project title */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          onClick={() => setView('studio')}
          className="flex items-center gap-2 shrink-0 group"
          title="FORMA Studio"
        >
          <div className="w-7 h-7 rounded-lg bg-[#1d1d1f] flex items-center justify-center shadow-xs">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
              <rect x="1.5" y="1.5" width="11" height="11" rx="1.5" stroke="#fff" strokeWidth="1.4" />
              <line x1="1.5" y1="6.5" x2="12.5" y2="6.5" stroke="#fff" strokeWidth="1.2" />
              <line x1="7" y1="6.5" x2="7" y2="12.5" stroke="#fff" strokeWidth="1.2" />
            </svg>
          </div>
          <span className="font-semibold tracking-[0.06em] text-[13px] text-[#1d1d1f]">
            Forma
          </span>
        </button>

        <span className="text-[#d2d2d7] select-none hidden sm:inline">/</span>

        <button
          onClick={() => setView('dashboard')}
          className="hidden sm:flex items-center gap-2 min-w-0 text-left group"
        >
          <span className="text-[12.5px] font-medium text-[#6e6e73] group-hover:text-[#1d1d1f] truncate transition">
            {model.name}
          </span>
          <span className="hidden xl:inline text-[11px] font-mono text-[#9a9aa0] bg-[#f5f5f7] px-1.5 py-0.5 rounded">
            {model.plot.width}×{model.plot.depth}'
          </span>
        </button>
      </div>

      {/* Center: Apple-style light segmented pill */}
      <nav className="flex items-center gap-0.5 bg-[#f2f2f5] p-1 rounded-xl border border-[#e5e5ea] overflow-x-auto no-scrollbar">
        {NAV_ITEMS.map(({ id, label }) => {
          const active = view === id;
          return (
            <button
              key={id}
              onClick={() => setView(id)}
              className={`relative px-3 py-1 rounded-lg text-[12px] font-medium transition whitespace-nowrap ${
                active
                  ? 'bg-white text-[#1d1d1f] shadow-[0_1px_3px_rgba(0,0,0,0.08)]'
                  : 'text-[#6e6e73] hover:text-[#1d1d1f]'
              }`}
            >
              {label}
              {id === 'rules' && issueCount > 0 && (
                <span className="ml-1.5 inline-block w-1.5 h-1.5 rounded-full bg-amber-500 align-middle" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Right: Quiet utility controls */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="flex items-center gap-0.5">
          <button
            onClick={undo}
            disabled={past.length === 0}
            title="Undo (Ctrl+Z)"
            className="p-1.5 rounded-lg text-[#6e6e73] hover:text-[#1d1d1f] hover:bg-[#f2f2f5] disabled:opacity-25 transition"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            onClick={redo}
            disabled={future.length === 0}
            title="Redo (Ctrl+Y)"
            className="p-1.5 rounded-lg text-[#6e6e73] hover:text-[#1d1d1f] hover:bg-[#f2f2f5] disabled:opacity-25 transition"
          >
            <Redo2 className="w-4 h-4" />
          </button>
        </div>

        <div className="h-4 w-px bg-[#e5e5ea] hidden sm:block" />

        <div className="hidden sm:flex items-center rounded-lg border border-[#e5e5ea] bg-[#f7f7f9] p-0.5 text-[11px] font-mono">
          <button
            onClick={() => setUnit(unit === 'ft' ? 'm' : 'ft')}
            className="px-2 py-0.5 rounded-md text-[#6e6e73] hover:text-[#1d1d1f] hover:bg-white transition"
          >
            {unit}
          </button>
          <button
            onClick={() => setCurrency(currency === 'INR' ? 'USD' : 'INR')}
            className="px-2 py-0.5 rounded-md text-[#6e6e73] hover:text-[#1d1d1f] hover:bg-white transition"
          >
            {currency === 'INR' ? '₹' : '$'}
          </button>
        </div>

        <button
          onClick={() => setView('export')}
          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#1d1d1f] text-white font-medium text-[12px] hover:bg-[#333336] transition shadow-xs"
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Export</span>
        </button>
      </div>
    </header>
  );
}
