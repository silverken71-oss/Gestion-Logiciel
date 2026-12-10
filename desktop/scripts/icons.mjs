/**
 * Rendu des icônes PNG à partir des SVG maison de `desktop/assets/`, sans dépendance : un
 * sous-ensemble de SVG (éléments `rect` avec `rx`, `circle` ; couleurs pleines `#rrggbb`,
 * `transparent` = découpe) est rastérisé avec anticrénelage (suréchantillonnage 4×4) puis encodé
 * en PNG (zlib de Node). electron-builder dérive ICO (Windows) et ICNS (macOS) du PNG 1024.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { deflateSync } from 'node:zlib';

const SAMPLES = 4;

function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(/([a-z-]+)="([^"]*)"/g)) out[m[1]] = m[2];
  return out;
}

function color(fill) {
  if (fill === 'transparent') return null;
  const m = /^#([0-9a-f]{6})$/i.exec(fill ?? '');
  if (!m) throw new Error(`Couleur non prise en charge : ${fill}`);
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Formes du SVG (sous-ensemble), dans l'ordre de dessin. */
export function parseSvg(text) {
  const view = /viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/.exec(text);
  if (!view) throw new Error('viewBox « 0 0 l h » attendu');
  const body = text.replace(/<!--[\s\S]*?-->/g, '');
  const shapes = [];
  for (const m of body.matchAll(/<(rect|circle)\b[^>]*>/g)) {
    const a = attrs(m[0]);
    if (m[1] === 'rect') {
      shapes.push({
        kind: 'rect',
        x: +a.x,
        y: +a.y,
        w: +a.width,
        h: +a.height,
        r: Math.min(+(a.rx ?? 0), +a.width / 2, +a.height / 2),
        rgb: color(a.fill),
      });
    } else {
      shapes.push({ kind: 'circle', cx: +a.cx, cy: +a.cy, r: +a.r, rgb: color(a.fill) });
    }
  }
  return { width: +view[1], height: +view[2], shapes };
}

function inside(s, x, y) {
  if (s.kind === 'circle') return (x - s.cx) ** 2 + (y - s.cy) ** 2 <= s.r ** 2;
  if (x < s.x || y < s.y || x > s.x + s.w || y > s.y + s.h) return false;
  const dx = Math.max(s.x + s.r - x, 0, x - (s.x + s.w - s.r));
  const dy = Math.max(s.y + s.r - y, 0, y - (s.y + s.h - s.r));
  return dx * dx + dy * dy <= s.r * s.r;
}

/** Rastérise en RGBA (pré-multiplication évitée : composition « source-over » par échantillon). */
export function rasterize(svg, size) {
  const scale = svg.width / size;
  const rgba = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const x = (px + (sx + 0.5) / SAMPLES) * scale;
          const y = (py + (sy + 0.5) / SAMPLES) * scale;
          let c = null;
          for (const s of svg.shapes) if (inside(s, x, y)) c = s.rgb; // null : découpe
          if (c) {
            r += c[0];
            g += c[1];
            b += c[2];
            a += 1;
          }
        }
      }
      const i = (py * size + px) * 4;
      if (a > 0) {
        rgba[i] = Math.round(r / a);
        rgba[i + 1] = Math.round(g / a);
        rgba[i + 2] = Math.round(b / a);
        rgba[i + 3] = Math.round((255 * a) / (SAMPLES * SAMPLES));
      }
    }
  }
  return rgba;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

export function encodePng(rgba, size) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // 8 bits par canal
  header[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filtre « None »
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Écrit chaque cible `{ svg, size, out }`. */
export function renderIcons(targets) {
  const cache = new Map();
  for (const { svg, size, out } of targets) {
    if (!cache.has(svg)) cache.set(svg, parseSvg(readFileSync(svg, 'utf8')));
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, encodePng(rasterize(cache.get(svg), size), size));
  }
}
