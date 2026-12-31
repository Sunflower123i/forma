import * as THREE from 'three';
import type { MaterialSpec } from '../types/house';

const cache = new Map<string, THREE.CanvasTexture>();

export function getProceduralTexture(spec: MaterialSpec): THREE.CanvasTexture | null {
  if (spec.texture === 'smooth' || spec.texture === 'glass') return null;
  if (cache.has(spec.id)) return cache.get(spec.id)!;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = spec.color;
  ctx.fillRect(0, 0, size, size);

  const accent = spec.accentColor ?? '#00000022';

  if (spec.texture === 'travertine') {
    for (let y = 0; y < size; y += 3) {
      ctx.fillStyle = y % 9 === 0 ? accent : 'rgba(255,255,255,0.08)';
      ctx.globalAlpha = 0.16 + Math.random() * 0.18;
      ctx.fillRect(0, y, size, 1 + Math.random() * 2.5);
    }
    ctx.globalAlpha = 0.18;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5;
    for (let y = 0; y < size; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }
  } else if (spec.texture === 'concrete') {
    for (let i = 0; i < 1600; i++) {
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.07)';
      ctx.fillRect(Math.random() * size, Math.random() * size, 2, 2);
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.16)';
    ctx.lineWidth = 1.5;
    for (let y = 0; y < size; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }
    for (let x = 0; x < size; x += 128) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, size);
      ctx.stroke();
    }
    // Tie-rod holes
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    for (let y = 32; y < size; y += 64) {
      for (let x = 32; x < size; x += 64) {
        ctx.beginPath();
        ctx.arc(x, y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (spec.texture === 'brick') {
    const bh = 32;
    const bw = 64;
    for (let row = 0; row < size / bh; row++) {
      const offset = row % 2 === 0 ? 0 : bw / 2;
      for (let col = -1; col <= size / bw; col++) {
        ctx.fillStyle = Math.random() > 0.4 ? spec.color : accent;
        ctx.fillRect(col * bw + offset + 2, row * bh + 2, bw - 4, bh - 4);
      }
    }
    ctx.strokeStyle = 'rgba(225,215,200,0.4)';
    ctx.lineWidth = 2;
    for (let y = 0; y < size; y += bh) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }
  } else if (spec.texture === 'wood' || spec.texture === 'deck') {
    const planks = spec.texture === 'deck' ? 12 : 8;
    const pw = size / planks;
    for (let p = 0; p < planks; p++) {
      ctx.fillStyle = p % 2 === 0 ? spec.color : accent;
      ctx.globalAlpha = 0.25;
      ctx.fillRect(p * pw, 0, pw, size);
      ctx.globalAlpha = 0.22;
      ctx.strokeStyle = '#1b1108';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(p * pw, 0);
      ctx.lineTo(p * pw, size);
      ctx.stroke();
      for (let g = 0; g < 18; g++) {
        ctx.globalAlpha = 0.08;
        ctx.fillStyle = g % 2 === 0 ? '#000' : '#fff';
        ctx.fillRect(p * pw + Math.random() * pw, 0, 1.5, size);
      }
    }
  } else if (spec.texture === 'marble') {
    ctx.globalAlpha = 0.28;
    ctx.strokeStyle = accent;
    for (let v = 0; v < 7; v++) {
      ctx.lineWidth = 0.8 + Math.random() * 2.2;
      ctx.beginPath();
      let x = Math.random() * size;
      let y = 0;
      ctx.moveTo(x, y);
      for (let s = 0; s < 10; s++) {
        x += (Math.random() - 0.35) * 42;
        y += size / 10;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  } else if (spec.texture === 'terrazzo') {
    const flecks = ['#6b655e', '#a9a29a', '#ded8d0', '#484540', '#8c7a6b'];
    for (let i = 0; i < 420; i++) {
      ctx.fillStyle = flecks[i % flecks.length];
      ctx.globalAlpha = 0.5;
      const r = 1.2 + Math.random() * 3.8;
      ctx.beginPath();
      ctx.arc(Math.random() * size, Math.random() * size, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (spec.texture === 'tile' || spec.texture === 'slate') {
    const step = 64;
    ctx.strokeStyle = 'rgba(0,0,0,0.22)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i <= size; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }
    for (let i = 0; i < 700; i++) {
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.05)';
      ctx.fillRect(Math.random() * size, Math.random() * size, 3, 3);
    }
  } else if (spec.texture === 'plaster') {
    for (let i = 0; i < 1200; i++) {
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.035)';
      ctx.fillRect(Math.random() * size, Math.random() * size, 2, 2);
    }
  }

  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.repeat.set(2, 2);
  cache.set(spec.id, tex);
  return tex;
}
