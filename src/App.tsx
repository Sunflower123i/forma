import { useEffect } from 'react';
import { AISidebar } from './components/AISidebar';
import { BottomDock } from './components/BottomDock';
import { ConsultationView } from './components/ConsultationView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FacingPrompt } from './components/FacingPrompt';
import { HouseViewer3D } from './components/HouseViewer3D';
import { PlanEditor2D } from './components/PlanEditor2D';
import { TopBar } from './components/TopBar';
import { BudgetView, DashboardView, ExportView, MaterialsView, RulesView } from './components/Views';
import { useHouseStore } from './store/useHouseStore';

export default function App() {
  const {
    view,
    undo,
    redo,
    rotateRoom,
    selectedRoomId,
    selectedRoomIds,
    selectedOpeningId,
    gridSpacing,
    model,
    activeLevelIndex,
    toggleRoomLock,
    setRoomsLocked,
    tryMoveSelectedRooms,
    tryDeleteSelection,
    tryUpdateOpening,
    flipOpeningSwing,
    clearSelection,
    setEditorTool,
    lastToast,
    clearToast,
  } = useHouseStore();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
      if (inInput) return;

      const key = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && key === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (key === 'escape') {
        clearSelection();
        setEditorTool('select');
      } else if (key === 'r' && selectedRoomId) {
        e.preventDefault();
        rotateRoom(selectedRoomId, 1);
      } else if (key === 'l' && selectedRoomIds.length > 0) {
        e.preventDefault();
        if (selectedRoomIds.length === 1) toggleRoomLock(selectedRoomIds[0]);
        else {
          const lvl = model.levels[activeLevelIndex];
          const allLocked = lvl
            ? selectedRoomIds.every((id) => lvl.rooms.find((r) => r.id === id)?.locked)
            : false;
          setRoomsLocked(selectedRoomIds, !allLocked);
        }
      } else if (key === 'f' && selectedOpeningId) {
        e.preventDefault();
        flipOpeningSwing(selectedOpeningId, 'cycle');
      } else if (key === 'delete' || key === 'backspace') {
        if (selectedOpeningId || selectedRoomIds.length > 0) {
          e.preventDefault();
          tryDeleteSelection();
        }
      } else if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(key)) {
        const step = e.shiftKey ? 0.25 : gridSpacing;
        if (selectedRoomIds.length > 0) {
          e.preventDefault();
          const dx = key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0;
          const dy = key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0;
          tryMoveSelectedRooms(dx, dy);
        } else if (selectedOpeningId) {
          const lvl = model.levels[activeLevelIndex];
          const op = lvl?.openings.find((o) => o.id === selectedOpeningId);
          const room = op ? lvl?.rooms.find((r) => r.id === op.roomId) : undefined;
          if (op && room) {
            e.preventDefault();
            const isH = op.side === 'north' || op.side === 'south';
            const edgeLen = isH ? room.width : room.depth;
            const dir =
              isH && key === 'arrowleft'
                ? -1
                : isH && key === 'arrowright'
                ? 1
                : !isH && key === 'arrowup'
                ? -1
                : !isH && key === 'arrowdown'
                ? 1
                : 0;
            if (dir !== 0 && edgeLen > 0) {
              tryUpdateOpening(op.id, { offset: +(op.offset + (dir * step) / edgeLen).toFixed(3) });
            }
          }
        }
      } else if (view === 'studio' || view === 'plan') {
        if (key === 'v') setEditorTool('select');
        else if (key === 'h') setEditorTool('pan');
        else if (key === 'd') setEditorTool('add_door');
        else if (key === 'w') setEditorTool('add_window');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    view,
    undo,
    redo,
    rotateRoom,
    selectedRoomId,
    selectedRoomIds,
    selectedOpeningId,
    gridSpacing,
    model,
    activeLevelIndex,
    toggleRoomLock,
    setRoomsLocked,
    tryMoveSelectedRooms,
    tryDeleteSelection,
    tryUpdateOpening,
    flipOpeningSwing,
    clearSelection,
    setEditorTool,
  ]);

  useEffect(() => {
    if (!lastToast) return;
    const t = setTimeout(clearToast, 2600);
    return () => clearTimeout(t);
  }, [lastToast, clearToast]);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#f5f5f7] text-[#1d1d1f] overflow-hidden">
      <TopBar />
      <FacingPrompt />

      {view === 'consult' && <ConsultationView />}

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
