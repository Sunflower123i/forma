import { formatArea, formatLength } from '../lib/units';
import type { BoqSummary, HouseGeometry, HouseModel } from '../types/house';

function dxfLine(layer: string, x1: number, y1: number, x2: number, y2: number): string {
  return `0\nLINE\n8\n${layer}\n10\n${x1.toFixed(3)}\n20\n${y1.toFixed(3)}\n30\n0.0\n11\n${x2.toFixed(3)}\n21\n${y2.toFixed(3)}\n31\n0.0\n`;
}

function dxfRect(layer: string, x: number, y: number, w: number, h: number): string {
  return (
    dxfLine(layer, x, y, x + w, y) +
    dxfLine(layer, x + w, y, x + w, y + h) +
    dxfLine(layer, x + w, y + h, x, y + h) +
    dxfLine(layer, x, y + h, x, y)
  );
}

function dxfText(layer: string, x: number, y: number, height: number, text: string): string {
  const safe = text.replace(/[^\x20-\x7E]/g, ' ');
  return `0\nTEXT\n8\n${layer}\n10\n${x.toFixed(3)}\n20\n${y.toFixed(3)}\n30\n0.0\n40\n${height.toFixed(2)}\n1\n${safe}\n`;
}

/**
 * Generates a valid AutoCAD-compatible ASCII DXF (R12/AC1009) with layered geometry.
 * Each floor level is placed side-by-side horizontally for instant CAD sheet viewing.
 */
export function generateDXF(model: HouseModel, geom: HouseGeometry): string {
  const layers = [
    { name: 'PLOT', color: 7 },
    { name: 'SETBACKS', color: 8 },
    { name: 'WALLS_EXT', color: 4 },
    { name: 'WALLS_INT', color: 2 },
    { name: 'DOORS', color: 3 },
    { name: 'WINDOWS', color: 5 },
    { name: 'SHUTTERS', color: 1 },
    { name: 'ROOMS', color: 1 },
    { name: 'TEXT', color: 7 },
    { name: 'DIMENSIONS', color: 6 },
  ];

  let out = '';
  out += '0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n9\n$INSUNITS\n70\n2\n0\nENDSEC\n';

  // Layer table
  out += '0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n70\n' + layers.length + '\n';
  for (const l of layers) {
    out += `0\nLAYER\n2\n${l.name}\n70\n0\n62\n${l.color}\n6\nCONTINUOUS\n`;
  }
  out += '0\nENDTAB\n0\nENDSEC\n';

  // Entities
  out += '0\nSECTION\n2\nENTITIES\n';

  const gap = model.plot.width + 18;
  const { width: pw, depth: pd } = model.plot;
  const { front, back, left, right } = model.setbacks;

  geom.levels.forEach((lg, idx) => {
    const ox = idx * gap;
    // Flip Y so North is +Y in CAD coordinate space
    const fy = (y: number) => pd - y;

    // Plot boundary
    out += dxfRect('PLOT', ox, 0, pw, pd);
    // Setback envelope
    out += dxfRect('SETBACKS', ox + left, fy(pd - front), pw - left - right, pd - front - back);

    // Title label
    out += dxfText('TEXT', ox, pd + 3.2, 1.8, `${model.name.toUpperCase()} - ${lg.level.name.toUpperCase()}`);
    out += dxfText('DIMENSIONS', ox, -3.0, 1.1, `PLOT: ${pw}' x ${pd}' | BUILT-UP: ${Math.round(lg.builtUpArea)} SQ.FT`);

    // Walls
    for (const w of lg.walls) {
      const layer = w.isExterior ? 'WALLS_EXT' : 'WALLS_INT';
      out += dxfLine(layer, ox + w.x1, fy(w.y1), ox + w.x2, fy(w.y2));
      const t = w.thickness / 2;
      if (w.orientation === 'horizontal') {
        out += dxfLine(layer, ox + w.x1, fy(w.y1 - t), ox + w.x2, fy(w.y2 - t));
        out += dxfLine(layer, ox + w.x1, fy(w.y1 + t), ox + w.x2, fy(w.y2 + t));
      } else {
        out += dxfLine(layer, ox + w.x1 - t, fy(w.y1), ox + w.x2 - t, fy(w.y2));
        out += dxfLine(layer, ox + w.x1 + t, fy(w.y1), ox + w.x2 + t, fy(w.y2));
      }

      // Openings as double lines / ticks
      for (const item of w.openings) {
        const op = item.opening;
        const layerOp =
          op.type === 'shutter'
            ? 'SHUTTERS'
            : op.type === 'window' || op.type === 'sliding_door'
            ? 'WINDOWS'
            : 'DOORS';
        const half = op.width / 2;
        if (w.orientation === 'horizontal') {
          const cx = w.x1 + item.centerDist;
          out += dxfRect(layerOp, ox + cx - half, fy(w.y1 + 0.35), op.width, 0.7);
        } else {
          const cy = w.y1 + item.centerDist;
          out += dxfRect(layerOp, ox + w.x1 - 0.35, fy(cy + half), 0.7, op.width);
        }
      }
    }

    // Room labels & dimensions
    for (const r of lg.level.rooms) {
      const cx = ox + r.x + r.width / 2;
      const cy = fy(r.y + r.depth / 2);
      out += dxfText('ROOMS', cx - r.name.length * 0.25, cy + 0.5, 0.9, r.name.toUpperCase());
      out += dxfText('DIMENSIONS', cx - 2.2, cy - 1.0, 0.7, `${r.width}' x ${r.depth}' (${Math.round(r.width * r.depth)} SF)`);
    }
  });

  out += '0\nENDSEC\n0\nEOF\n';
  return out;
}

export function generateBOQCsv(model: HouseModel, boq: BoqSummary): string {
  const rows = [
    ['Project', model.name],
    ['Finish Tier', model.finishTier.toUpperCase()],
    ['Category', 'Item', 'Specification', 'Quantity', 'Unit', 'Unit Rate (INR)', 'Total (INR)', 'Formula'],
    ...boq.items.map((i) => [
      i.category,
      `"${i.name.replace(/"/g, '""')}"`,
      `"${i.spec.replace(/"/g, '""')}"`,
      String(i.quantity),
      i.unit,
      String(i.unitRateINR),
      String(i.totalINR),
      `"${i.formula}"`,
    ]),
    ['', 'Subtotal', '', '', '', '', String(boq.subtotalINR), ''],
    ['', 'Contingency (8%)', '', '', '', '', String(boq.contingencyINR), ''],
    ['', 'Grand Total', '', '', '', '', String(boq.totalINR), ''],
  ];
  return rows.map((r) => r.join(',')).join('\n');
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function openPrintableSheet(model: HouseModel, geom: HouseGeometry, boq: BoqSummary): void {
  const win = window.open('', '_blank', 'width=1100,height=820');
  if (!win) return;

  const { width: pw, depth: pd } = model.plot;
  const scale = Math.min(480 / pw, 420 / pd);

  const floorSvgs = geom.levels
    .map((lg) => {
      const rooms = lg.level.rooms
        .map(
          (r) => `
        <rect x="${r.x * scale}" y="${r.y * scale}" width="${r.width * scale}" height="${r.depth * scale}" fill="${r.isBalcony || r.openToSky ? '#f0fdf4' : '#f8fafc'}" stroke="#0f172a" stroke-width="1.5"/>
        <text x="${(r.x + r.width / 2) * scale}" y="${(r.y + r.depth / 2) * scale - 4}" text-anchor="middle" font-size="10" font-weight="600" fill="#0f172a">${r.name}</text>
        <text x="${(r.x + r.width / 2) * scale}" y="${(r.y + r.depth / 2) * scale + 9}" text-anchor="middle" font-size="8.5" fill="#475569">${formatLength(r.width, 'ft')} × ${formatLength(r.depth, 'ft')}</text>`
        )
        .join('');
      return `
      <div style="page-break-inside:avoid;margin-bottom:24px;">
        <h3 style="margin:0 0 8px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#334155;">${lg.level.name} — ${formatArea(lg.builtUpArea, 'ft')}</h3>
        <svg width="${pw * scale + 2}" height="${pd * scale + 2}" style="border:1.5px solid #0f172a;background:#fff;">
          <rect x="${model.setbacks.left * scale}" y="${model.setbacks.back * scale}" width="${(pw - model.setbacks.left - model.setbacks.right) * scale}" height="${(pd - model.setbacks.front - model.setbacks.back) * scale}" fill="none" stroke="#94a3b8" stroke-dasharray="4 3"/>
          ${rooms}
        </svg>
      </div>`;
    })
    .join('');

  const boqRows = boq.items
    .map(
      (i) =>
        `<tr><td>${i.category}</td><td><b>${i.name}</b><br><span style="color:#64748b;font-size:10px">${i.spec}</span></td><td style="text-align:right">${i.quantity.toLocaleString()} ${i.unit}</td><td style="text-align:right">₹${i.totalINR.toLocaleString('en-IN')}</td></tr>`
    )
    .join('');

  win.document.write(`<!doctype html><html><head><title>${model.name} — Architectural Sheet</title>
  <style>body{font-family:Inter,system-ui,sans-serif;color:#0f172a;padding:32px;max-width:960px;margin:0 auto;}table{width:100%;border-collapse:collapse;font-size:11.5px;}th,td{border-bottom:1px solid #e2e8f0;padding:7px 8px;text-align:left;}th{background:#f1f5f9;text-transform:uppercase;font-size:10px;letter-spacing:.06em;}</style>
  </head><body>
  <div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #0f172a;padding-bottom:12px;margin-bottom:24px;">
    <div><div style="font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:#0284c7;font-weight:700;">FORMA ARCHITECTURAL STUDIO</div><h1 style="margin:4px 0 0;font-size:26px;">${model.name}</h1><p style="margin:4px 0 0;color:#475569;font-size:12px;">${model.tagline}</p></div>
    <div style="text-align:right;font-size:11.5px;color:#334155;">Plot: <b>${pw}' × ${pd}'</b> (${Math.round(geom.plotArea)} sq.ft)<br>Built-up: <b>${Math.round(geom.totalBuiltUpArea).toLocaleString()} sq.ft</b> · FAR: <b>${geom.far.toFixed(2)}</b><br>Est. Budget: <b>₹${Math.round(boq.totalINR).toLocaleString('en-IN')}</b></div>
  </div>
  <div style="display:flex;flex-wrap:wrap;gap:28px;">${floorSvgs}</div>
  <h2 style="font-size:14px;text-transform:uppercase;letter-spacing:.08em;border-bottom:1px solid #cbd5e1;padding-bottom:6px;margin-top:20px;">Bill of Quantities Summary (${model.finishTier.toUpperCase()})</h2>
  <table><thead><tr><th>Category</th><th>Item</th><th style="text-align:right">Qty</th><th style="text-align:right">Total (INR)</th></tr></thead><tbody>${boqRows}
  <tr><td colspan="3" style="text-align:right"><b>Grand Total (incl. 8% contingency)</b></td><td style="text-align:right"><b>₹${Math.round(boq.totalINR).toLocaleString('en-IN')}</b></td></tr></tbody></table>
  <script>window.onload=()=>setTimeout(()=>window.print(),350);</script></body></html>`);
  win.document.close();
}
