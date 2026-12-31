import { useEffect } from 'react';
import { AISidebar } from './components/AISidebar';
import { BottomDock } from './components/BottomDock';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FacingPrompt } from './components/FacingPrompt';
import { HouseViewer3D } from './components/HouseViewer3D';
import { PlanEditor2D } from './components/PlanEditor2D';
import { TopBar } from './components/TopBar';
import { BudgetView, DashboardView, ExportView, MaterialsView, RulesView } from './components/Views';
import { useHouseStore } from './store/useHouseStore';

export default function App() {
  const { view, undo, redo, rotateRoom, selectedRoomId, lastToast, clearToast } = useHouseStore();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
      if (inInput) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (!e.metaKey && !e.ctrlKey && e.key.toLowerCase() === 'r' && selectedRoomId) {
        e.preventDefault();
        rotateRoom(selectedRoomId, 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, rotateRoom, selectedRoomId]);

  useEffect(() => {
    if (!lastToast) return;
    const t = setTimeout(clearToast, 2600);
    return () => clearTimeout(t);
  }, [lastToast, clearToast]);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#f5f5f7] text-[#1d1d1f] overflow-hidden">
      <TopBar />
      <FacingPrompt />

      {view === 'studio' && (
        <main className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="flex-1 flex min-h-0 overflow-hidden">
            <AISidebar />

            <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 min-w-0 min-h-0 divide-x divide-[#e5e5ea]">
              <div className="min-w-0 min-h-0 h-full">
                <ErrorBoundary fallbackTitle="2D Plan Error">
                  <PlanEditor2D />
                </ErrorBoundary>
              </div>
              <div className="min-w-0 min-h-0 h-full hidden lg:block">
                <ErrorBoundary fallbackTitle="3D Studio Error">
                  <HouseViewer3D />
                </ErrorBoundary>
              </div>
            </div>
          </div>

          <BottomDock />
        </main>
      )}

      {view === 'plan' && (
        <main className="flex-1 flex min-h-0 overflow-hidden">
          <AISidebar />
          <div className="flex-1 flex flex-col min-w-0 min-h-0">
            <div className="flex-1 min-h-0">
              <PlanEditor2D />
            </div>
            <BottomDock />
          </div>
        </main>
      )}

      {view === '3d' && (
        <main className="flex-1 flex min-h-0 overflow-hidden">
          <AISidebar />
          <div className="flex-1 min-w-0 min-h-0">
            <ErrorBoundary fallbackTitle="3D Studio Error">
              <HouseViewer3D />
            </ErrorBoundary>
          </div>
        </main>
      )}

      {view === 'dashboard' && <DashboardView />}
      {view === 'budget' && <BudgetView />}
      {view === 'materials' && <MaterialsView />}
      {view === 'rules' && <RulesView />}
      {view === 'export' && <ExportView />}

      {lastToast && (
        <div className="fixed bottom-14 right-5 z-50 px-3.5 py-2 rounded-xl studio-glass text-[12px] font-medium text-[#1d1d1f] pointer-events-none">
          {lastToast}
        </div>
      )}
    </div>
  );
}
