import { useMemo } from 'react';
import { getMaterial } from '../data/materials';
import { useHouseStore } from '../store/useHouseStore';

/**
 * Pure mathematical Isometric / Axonometric 3D SVG renderer.
 * Used automatically whenever WebGL is disabled or unavailable so 3D ALWAYS works.
 */
export function IsometricFallback3D({ reason }: { reason?: string }) {
  const { model, geometry, showRoof, isolateFloor, activeLevelIndex } = useHouseStore();

  const extColor = getMaterial(model.materials.exteriorWall, 'exteriorWall').color;
  const roofColor = getMaterial(model.materials.roof, 'roof').color;
  const glassColor = getMaterial(model.materials.glazing, 'glazing').color;
  const woodColor = getMaterial(model.materials.woodAccent, 'woodAccent').color;
  const deckColor = getMaterial(model.materials.deck, 'deck').color;

  const { faces, viewBox } = useMemo(() => {
    const cos = Math.cos(Math.PI / 6);
    const sin = Math.sin(Math.PI / 6);
    const iso = (x: number, y: number, z: number) => ({
      sx: (x - y) * cos * 7,
      sy: ((x + y) * sin - z * 0.92) * 7,
    });

    const polys: Array<{ points: string; fill: string; stroke: string; opacity?: number; depth: number }> = [];
    const pw = model.plot.width;
    const pd = model.plot.depth;

    const pushQuad = (
      p1: [number, number, number],
      p2: [number, number, number],
      p3: [number, number, number],
      p4: [number, number, number],
      fill: string,
      stroke = 'rgba(0,0,0,0.22)',
      opacity = 1
    ) => {
      const a = iso(...p1);
      const b = iso(...p2);
      const c = iso(...p3);
      const d = iso(...p4);
      const depth = (p1[0] + p2[0] + p3[0] + p4[0]) / 4 + (p1[1] + p2[1] + p3[1] + p4[1]) / 4 + (p1[2] + p2[2] + p3[2] + p4[2]) * 0.08;
      polys.push({
        points: `${a.sx.toFixed(1)},${a.sy.toFixed(1)} ${b.sx.toFixed(1)},${b.sy.toFixed(1)} ${c.sx.toFixed(1)},${c.sy.toFixed(1)} ${d.sx.toFixed(1)},${d.sy.toFixed(1)}`,
        fill,
        stroke,
        opacity,
        depth,
      });
    };

    // Plot pad
    pushQuad([0, 0, -0.2], [pw, 0, -0.2], [pw, pd, -0.2], [0, pd, -0.2], '#d4d3cd', '#9ca3af');

    let z0 = 0;
    geometry.levels.forEach((lg, idx) => {
      if (isolateFloor && idx !== activeLevelIndex) {
        z0 += lg.level.ceilingHeight + 0.7;
        return;
      }
      const H = lg.level.ceilingHeight;
      const isTop = idx === geometry.levels.length - 1;

      for (const r of lg.level.rooms) {
        const x1 = r.x;
        const y1 = r.y;
        const x2 = r.x + r.width;
        const y2 = r.y + r.depth;
        const rh = r.isBalcony || r.openToSky ? 3.2 : r.wallHeight ?? H;
        const isDeck = r.isBalcony || r.type === 'balcony' || r.type === 'terrace';

        // Floor slab
        pushQuad([x1, y1, z0], [x2, y1, z0], [x2, y2, z0], [x1, y2, z0], r.openToSky ? '#7e9472' : isDeck ? deckColor : '#e5e2dc');

        if (!r.openToSky) {
          // South face (brighter)
          pushQuad([x1, y2, z0], [x2, y2, z0], [x2, y2, z0 + rh], [x1, y2, z0 + rh], isDeck ? glassColor : extColor, 'rgba(0,0,0,0.18)', isDeck ? 0.55 : 0.96);
          // East face (shaded)
          pushQuad([x2, y1, z0], [x2, y2, z0], [x2, y2, z0 + rh], [x2, y1, z0 + rh], isDeck ? glassColor : '#bdb8ae', 'rgba(0,0,0,0.2)', isDeck ? 0.55 : 0.96);

          // Window bands hint
          if (!isDeck && r.type !== 'garage' && r.width > 5) {
            pushQuad([x1 + 1.2, y2 + 0.05, z0 + 2.4], [x2 - 1.2, y2 + 0.05, z0 + 2.4], [x2 - 1.2, y2 + 0.05, z0 + 7.2], [x1 + 1.2, y2 + 0.05, z0 + 7.2], glassColor, '#1f2937', 0.72);
          }

          // Roof cap
          if (!isDeck && (showRoof || !isTop)) {
            const ov = isTop ? 0.9 : 0.2;
            pushQuad([x1 - ov, y1 - ov, z0 + rh], [x2 + ov, y1 - ov, z0 + rh], [x2 + ov, y2 + ov, z0 + rh], [x1 - ov, y2 + ov, z0 + rh], isTop ? roofColor : '#3f434a', 'rgba(255,255,255,0.08)');
            if (isTop) {
              pushQuad([x1 - ov, y2 + ov, z0 + rh - 0.5], [x2 + ov, y2 + ov, z0 + rh - 0.5], [x2 + ov, y2 + ov, z0 + rh], [x1 - ov, y2 + ov, z0 + rh], woodColor);
            }
          }
        }
      }
      z0 += H + 0.7;
    });

    polys.sort((a, b) => a.depth - b.depth);
    return {
      faces: polys,
      viewBox: `${-pd * 7.2} ${-z0 * 9 - 80} ${(pw + pd) * 7.2} ${(pw + pd) * 4.8 + z0 * 9 + 120}`,
    };
  }, [model, geometry, showRoof, isolateFloor, activeLevelIndex, extColor, roofColor, glassColor, woodColor, deckColor]);

  return (
    <div className="relative h-full w-full bg-gradient-to-b from-[#b9cadc] via-[#dde5ee] to-[#eef2f6] flex items-center justify-center overflow-hidden">
      <svg viewBox={viewBox} className="w-full h-full max-w-full max-h-full">
        {faces.map((f, i) => (
          <polygon key={i} points={f.points} fill={f.fill} stroke={f.stroke} strokeWidth="1" opacity={f.opacity} />
        ))}
      </svg>
      <div className="absolute top-3 left-3 px-2.5 py-1 rounded-md bg-[#141416]/85 text-[10.5px] font-mono text-zinc-200 border border-white/10">
        Axonometric 3D {reason ? '· WebGL fallback' : ''}
      </div>
    </div>
  );
}
