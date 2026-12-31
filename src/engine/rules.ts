import { ROOM_META } from '../lib/units';
import type { HouseGeometry, HouseModel, RuleIssue } from '../types/house';

export function checkBuildingRules(model: HouseModel, geom: HouseGeometry): RuleIssue[] {
  const issues: RuleIssue[] = [];
  const { width: pw, depth: pd } = model.plot;
  const { front, back, left, right } = model.setbacks;

  // 1. Setbacks per room
  let setbackViolations = 0;
  for (const level of model.levels) {
    for (const r of level.rooms) {
      if (r.x < left - 0.1) {
        setbackViolations++;
        issues.push({
          id: `sb-l-${level.index}-${r.id}`,
          severity: r.x < 0 ? 'error' : 'warning',
          category: 'Setback',
          title: `${r.name} encroaches left setback`,
          detail: `Starts at ${r.x.toFixed(1)}' from west boundary; required setback is ${left}'.`,
          levelIndex: level.index,
          roomId: r.id,
        });
      }
      if (r.x + r.width > pw - right + 0.1) {
        setbackViolations++;
        issues.push({
          id: `sb-r-${level.index}-${r.id}`,
          severity: r.x + r.width > pw ? 'error' : 'warning',
          category: 'Setback',
          title: `${r.name} encroaches right setback`,
          detail: `Ends at ${(r.x + r.width).toFixed(1)}' vs allowed ${(pw - right).toFixed(1)}' (${right}' setback).`,
          levelIndex: level.index,
          roomId: r.id,
        });
      }
      if (r.y < back - 0.1) {
        setbackViolations++;
        issues.push({
          id: `sb-b-${level.index}-${r.id}`,
          severity: r.y < 0 ? 'error' : 'warning',
          category: 'Setback',
          title: `${r.name} encroaches north setback`,
          detail: `Starts at ${r.y.toFixed(1)}' from north line; minimum setback is ${back}'.`,
          levelIndex: level.index,
          roomId: r.id,
        });
      }
      if (r.y + r.depth > pd - front + 0.1) {
        setbackViolations++;
        issues.push({
          id: `sb-f-${level.index}-${r.id}`,
          severity: r.y + r.depth > pd ? 'error' : 'warning',
          category: 'Setback',
          title: `${r.name} encroaches south setback`,
          detail: `Extends to ${(r.y + r.depth).toFixed(1)}' vs allowed ${(pd - front).toFixed(1)}' (${front}' front setback).`,
          levelIndex: level.index,
          roomId: r.id,
        });
      }
    }
  }
  if (setbackViolations === 0) {
    issues.push({
      id: 'sb-ok',
      severity: 'pass',
      category: 'Setback',
      title: 'All setbacks compliant',
      detail: `Building envelope fits cleanly inside ${left}'/${right}' side and ${back}'/${front}' front-rear setbacks.`,
    });
  }

  // 2. Ground coverage
  const cov = geom.groundCoveragePct;
  issues.push({
    id: 'cov-check',
    severity: cov > 75 ? 'error' : cov > 65 ? 'warning' : 'pass',
    category: 'Coverage',
    title: `Ground coverage at ${cov.toFixed(1)}%`,
    detail:
      cov > 75
        ? 'Exceeds typical 65–70% residential ground coverage cap. Consider shifting area upstairs.'
        : cov > 65
        ? 'Near upper residential coverage limit (65–70%).'
        : 'Healthy open-to-built ratio leaving daylight & drainage margins.',
  });

  // 3. FAR / FSI
  issues.push({
    id: 'far-check',
    severity: geom.far > 2.25 ? 'warning' : 'pass',
    category: 'FAR',
    title: `FAR / FSI is ${geom.far.toFixed(2)}`,
    detail:
      geom.far > 2.25
        ? 'Above standard low-rise residential FAR (1.75–2.25). Verify local zoning permit.'
        : `Well within typical urban residential envelope (${Math.round(geom.totalBuiltUpArea).toLocaleString()} / ${Math.round(geom.plotArea).toLocaleString()} sq.ft).`,
  });

  // 4. Room min dimensions & areas + ventilation
  for (const level of model.levels) {
    for (const r of level.rooms) {
      const meta = ROOM_META[r.type];
      const minSide = Math.min(r.width, r.depth);
      const area = r.width * r.depth;
      if (minSide < meta.minWidth - 0.1) {
        issues.push({
          id: `dim-${r.id}`,
          severity: 'warning',
          category: 'Room Size',
          title: `${r.name} is narrower than recommended`,
          detail: `Smallest side is ${minSide.toFixed(1)}'; recommended minimum for ${meta.label} is ${meta.minWidth}'.`,
          levelIndex: level.index,
          roomId: r.id,
        });
      }
      if (area < meta.minArea - 2) {
        issues.push({
          id: `area-${r.id}`,
          severity: 'warning',
          category: 'Room Size',
          title: `${r.name} area is compact (${Math.round(area)} sq.ft)`,
          detail: `Recommended minimum area for ${meta.label} is ${meta.minArea} sq.ft.`,
          levelIndex: level.index,
          roomId: r.id,
        });
      }

      // Daylight / ventilation check on habitable rooms
      if (['living', 'bedroom', 'master_bedroom', 'kitchen', 'dining'].includes(r.type)) {
        const winArea = level.openings
          .filter((o) => o.roomId === r.id && (o.type === 'window' || o.type === 'sliding_door'))
          .reduce((s, o) => s + o.width * o.height, 0);
        const ratio = winArea / Math.max(1, area);
        if (ratio < 0.08) {
          issues.push({
            id: `vent-${r.id}`,
            severity: 'warning',
            category: 'Ventilation',
            title: `${r.name} needs more daylight glazing`,
            detail: `Window-to-floor ratio is ${(ratio * 100).toFixed(1)}% (code recommends ≥ 10%). Add a window in 2D Studio.`,
            levelIndex: level.index,
            roomId: r.id,
          });
        }
      }
    }
  }

  // 5. Orientation check (balcony / morning light)
  const balconies = model.levels.flatMap((l) => l.rooms.filter((r) => r.isBalcony || r.type === 'balcony' || r.type === 'terrace'));
  const eastBalcony = balconies.some((b) => b.x + b.width >= model.plot.width - model.setbacks.right - 3);
  if (balconies.length > 0) {
    issues.push({
      id: 'orient-balcony',
      severity: eastBalcony ? 'pass' : 'warning',
      category: 'Orientation',
      title: eastBalcony ? 'East-facing balcony captures morning sun' : 'Consider east-facing balcony alignment',
      detail: eastBalcony
        ? 'Primary balcony/terrace sits along the eastern facade for morning daylight and lower evening heat.'
        : 'Balcony is not positioned along the eastern setback. Try: "Keep the balcony facing east" in AI Architect.',
    });
  }

  // 6. Vertical circulation
  if (model.levels.length > 1) {
    const missingStair = model.levels.some((l) => !l.rooms.some((r) => r.type === 'staircase'));
    issues.push({
      id: 'circ-stair',
      severity: missingStair ? 'error' : 'pass',
      category: 'Circulation',
      title: missingStair ? 'Missing staircase on a floor level' : 'Vertical circulation connected',
      detail: missingStair
        ? 'Multi-story buildings require a staircase core linking every floor level.'
        : `Staircase core spans all ${model.levels.length} floor levels cleanly.`,
    });
  }

  return issues;
}
