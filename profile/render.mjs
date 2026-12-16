// Draws every profile card twice (light + dark) into profile/cards/ and writes README.md.
// Everything is squares. Animation is CSS keyframes only; the resting state is always the finished card.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const ROOT = new URL('../', import.meta.url);
const at = (p) => new URL(p, ROOT);
const config = JSON.parse(await readFile(at('profile/config.json'), 'utf8'));

let data = null;
try {
  data = JSON.parse(await readFile(at('profile/data/github.json'), 'utf8'));
} catch {
  /* no fetched data: sample data below */
}
const SAMPLE = !data;
if (SAMPLE) {
  data = sampleData();
  console.log('render: no profile/data/github.json, using sample data (cards are labelled "Sample data").');
}

const FULL = 1280;
const HALF = 630;
const FONT_FILES = {
  400: 'node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2',
  700: 'node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2',
};
const fonts = {
  400: await readFile(at(FONT_FILES[400])),
  700: await readFile(at(FONT_FILES[700])),
};

/* ---------------------------------------------------------------- helpers */

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const unesc = (s) =>
  s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]);
const n2 = (n) => Math.round(n * 100) / 100;
const fmt = (n) => Number(n).toLocaleString('en-US');
const shortHash = (s) => createHash('sha1').update(s).digest('hex').slice(0, 7);
const textWidth = (s, size) => s.length * size * 0.6; // JetBrains Mono advance is 0.6em

function rng(seedText) {
  let h = 1779033703 ^ seedText.length;
  for (let i = 0; i < seedText.length; i++) h = Math.imul(h ^ seedText.charCodeAt(i), 3432918353), (h = (h << 13) | (h >>> 19));
  let a = h >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hexToRgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const rgbToHex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
function mix(a, b, t) {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return rgbToHex(x.map((v, i) => v + (y[i] - v) * t));
}
// n shades spread along the non-empty part of the ramp (index 1..4).
function shades(ramp, n) {
  const stops = ramp.slice(1);
  return Array.from({ length: n }, (_, i) => {
    const p = (i / (n - 1)) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(p));
    return mix(stops[k], stops[k + 1], p - k);
  });
}

const DATE_FMT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const fmtDate = (iso) => DATE_FMT.format(new Date(iso + 'T00:00:00Z'));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/* ------------------------------------------------------------- animation */

// One Anim per card. Every animated element gets a class whose keyframes hold its own delay inside
// a shared cycle, so all squares clear together and the card rebuilds as one.
const STATES = {
  pop: ['opacity:0;transform:scale(.2)', 'opacity:1;transform:scale(1.18)', 'opacity:1;transform:scale(1)'],
  fade: ['opacity:0;transform:translateX(-12px)', null, 'opacity:1;transform:translateX(0)'],
  rise: ['opacity:0;transform:translateY(12px)', null, 'opacity:1;transform:translateY(0)'],
  drop: ['opacity:0;transform:translateY(-90px)', 'opacity:1;transform:translateY(3px)', 'opacity:1;transform:translateY(0)'],
  flip: ['opacity:0;transform:scaleX(0)', 'opacity:1;transform:scaleX(1.08)', 'opacity:1;transform:scaleX(1)'],
  show: ['opacity:0', null, 'opacity:1'],
};

class Anim {
  constructor(period) {
    this.T = period; // ms
    this.clear = [0.9, 0.955]; // clear window, as fractions of the cycle
    this.rules = new Map();
    this.extra = [];
  }
  pct(ms) {
    return n2(Math.min(this.clear[0] * 100 - 0.5, (ms / this.T) * 100));
  }
  // Returns a class attribute value for an element that builds at `delay` ms and takes `dur` ms.
  cls(type, delay, dur = 360) {
    const d = Math.round(delay / 20) * 20;
    const key = `${type}-${d}-${dur}`;
    if (!this.rules.has(key)) {
      const name = `k${this.rules.size.toString(36)}`;
      const [hide, mid, show] = STATES[type];
      const s = this.pct(d);
      const e = Math.max(s + 0.1, this.pct(d + dur));
      const m = n2(s + (e - s) * 0.65);
      const c1 = n2(this.clear[0] * 100);
      const c2 = n2(this.clear[1] * 100);
      const frames = [`0%,${s}%{${hide}}`];
      if (mid) frames.push(`${m}%{${mid}}`);
      frames.push(`${e}%,${c1}%{${show}}`, `${c2}%,100%{${hide}}`);
      this.rules.set(key, {
        name,
        css: `@keyframes ${name}{${frames.join('')}}.${name}{animation:${name} ${this.T}ms cubic-bezier(.25,.8,.35,1) infinite}`,
      });
    }
    return `a ${this.rules.get(key).name}`;
  }
  // A custom keyframe; `frames(p)` receives a ms->percent function.
  custom(name, frames, timing = 'linear') {
    this.extra.push(`@keyframes ${name}{${frames((ms) => this.pct(ms))}}.${name}{animation:${name} ${this.T}ms ${timing} infinite}`);
    return name;
  }
  css() {
    return [...[...this.rules.values()].map((r) => r.css), ...this.extra].join('');
  }
}

/* ----------------------------------------------------------------- fonts */

async function fontFaces(body) {
  const chars = new Set(' ');
  for (const m of body.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)) {
    for (const c of unesc(m[1].replace(/<[^>]+>/g, ''))) chars.add(c);
  }
  const text = [...chars].join('');
  const out = [];
  for (const weight of [400, 700]) {
    const sub = await subsetFont(fonts[weight], text, { targetFormat: 'woff2' });
    out.push(
      `@font-face{font-family:'JBM';font-weight:${weight};src:url(data:font/woff2;base64,${sub.toString('base64')}) format('woff2')}`,
    );
  }
  return out.join('');
}

/* ------------------------------------------------------------ card frame */

async function svgDoc({ w, h, title, th, anim, body }) {
  const faces = await fontFaces(body);
  const css =
    faces +
    `text{font-family:'JBM','JetBrains Mono',ui-monospace,Menlo,Consolas,monospace;fill:${th.text}}` +
    `.b{font-weight:700}.m{fill:${th.muted}}.ac{fill:${th.squares[4]}}` +
    `.a{transform-box:fill-box;transform-origin:center}` +
    anim.css() +
    `@media (prefers-reduced-motion:reduce){.a,.a *{animation:none!important}}`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}">` +
    `<title>${esc(title)}</title><style>${css}</style>` +
    `<rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="18" fill="${th.card}" stroke="${th.border}"/>` +
    body +
    `</svg>\n`
  );
}

function heading(th, anim, x, y, label, sub) {
  let s = '';
  [2, 3, 4].forEach((lv, i) => {
    s += `<rect class="${anim.cls('pop', 80 + i * 90)}" x="${x + i * 14}" y="${y - 16}" width="10" height="10" rx="2" fill="${th.squares[lv]}"/>`;
  });
  s += `<text class="b ${anim.cls('fade', 260)}" x="${x + 52}" y="${y - 6}" font-size="22">${esc(label)}</text>`;
  if (sub) {
    s += `<text class="m ${anim.cls('fade', 380)}" x="${x + 52 + textWidth(label, 22) + 16}" y="${y - 6}" font-size="16">${esc(sub)}</text>`;
  }
  return s;
}

function sampleTag(th, w) {
  if (!SAMPLE) return '';
  const label = 'Sample data';
  const tw = textWidth(label, 14) + 24;
  return (
    `<rect x="${w - 28 - tw}" y="24" width="${tw}" height="28" rx="6" fill="${th.squares[0]}" stroke="${th.border}"/>` +
    `<text class="m" x="${w - 28 - tw / 2}" y="43" font-size="14" text-anchor="middle">${label}</text>`
  );
}

/* ------------------------------------------------------------ pixel font */

const GLYPHS = {
  A: '01110100011000111111100011000110001', B: '11110100011000111110100011000111110',
  C: '01110100011000010000100001000101110', D: '11110100011000110001100011000111110',
  E: '11111100001000011110100001000011111', F: '11111100001000011110100001000010000',
  G: '01110100011000010111100011000101111', H: '10001100011000111111100011000110001',
  I: '01110001000010000100001000010001110', J: '00111000100001000010000101001001100',
  K: '10001100101010011000101001001010001', L: '10000100001000010000100001000011111',
  M: '10001110111010110101100011000110001', N: '10001100011100110101100111000110001',
  O: '01110100011000110001100011000101110', P: '11110100011000111110100001000010000',
  Q: '01110100011000110001101011001001101', R: '11110100011000111110101001001010001',
  S: '01111100001000001110000010000111110', T: '11111001000010000100001000010000100',
  U: '10001100011000110001100011000101110', V: '10001100011000110001100010101000100',
  W: '10001100011000110101101011010101010', X: '10001100010101000100010101000110001',
  Y: '10001100010101000100001000010000100', Z: '11111000010001000100010001000011111',
  0: '01110100011001110101110011000101110', 1: '00100011000010000100001000010001110',
  2: '01110100010000100010001000100011111', 3: '11111000100010000010000011000101110',
  4: '00010001100101010010111110001000010', 5: '11111100001111000001000011000101110',
  6: '00110010001000011110100011000101110', 7: '11111000010001000100010000100001000',
  8: '01110100011000101110100011000101110', 9: '01110100011000101111000010001001100',
  '-': '00000000000000011111000000000000000', ' ': '00000000000000000000000000000000000',
};

/* ================================================================= CARDS */

// 1. Header: pixel portrait + name on a contribution grid.
async function headerCard(th, portrait) {
  const W = FULL;
  const H = 420;
  const anim = new Anim(12000);
  const rand = rng(config.username + 'header');
  let s = '';

  // Portrait: 40x40 squares, 7 shades. Light pixels of the photo stay light in both themes.
  const cell = 9;
  const ox = 40;
  const oy = 30;
  const tones = shades(th.squares, 7);
  const dark = th === config.colors.dark;
  let empties = '';
  let filled = '';
  portrait.forEach((tone, i) => {
    const c = i % 40;
    const r = Math.floor(i / 40);
    const x = ox + c * cell;
    const y = oy + r * cell;
    empties += `<rect x="${x}" y="${y}" width="7.4" height="7.4" rx="1.6"/>`;
    if (tone < 0) return;
    const fill = tones[dark ? tone : 6 - tone];
    const delay = 120 + (c + r) * 26 + rand() * 120;
    filled += `<rect class="${anim.cls('pop', delay, 300)}" x="${x}" y="${y}" width="7.4" height="7.4" rx="1.6" fill="${fill}"/>`;
  });
  s += `<g fill="${th.squares[0]}">${empties}</g>${filled}`;

  // Name in a 5x7 pixel font, on a 7-row contribution grid.
  const name = config.name.toUpperCase().slice(0, 8);
  const nameCols = name.length * 6 - 1;
  const gx = 450;
  const gw = W - gx - 40;
  const pitch = Math.min(30, gw / (nameCols + 2));
  const cols = Math.floor(gw / pitch);
  const gy = 98;
  const sq = n2(pitch * 0.8);
  const lit = new Set();
  [...name].forEach((ch, li) => {
    const g = GLYPHS[ch] || GLYPHS[' '];
    for (let i = 0; i < 35; i++) if (g[i] === '1') lit.add(`${1 + li * 6 + (i % 5)},${Math.floor(i / 5)}`);
  });
  const nameStart = 1700;
  const perCol = 70;
  let grid = '';
  let lights = '';
  let clip = '';
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < 7; r++) {
      const x = n2(gx + c * pitch);
      const y = n2(gy + r * pitch);
      const v = rand();
      const lv = v < 0.55 ? 0 : v < 0.88 ? 1 : 2; // kept low so the name reads
      grid += `<rect class="${anim.cls('pop', 200 + c * 22 + r * 18, 280)}" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="3" fill="${th.squares[lv]}"/>`;
      if (lit.has(`${c},${r}`)) {
        lights += `<rect class="${anim.cls('pop', nameStart + c * perCol + r * 12, 320)}" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="3" fill="${th.squares[4]}"/>`;
        clip += `<rect x="${x}" y="${y}" width="${sq}" height="${sq}" rx="3"/>`;
      }
    }
  }
  const sweepAt = nameStart + (nameCols + 1) * perCol + 400;
  const sweep = anim.custom(
    'sweep',
    (p) =>
      `0%,${p(sweepAt)}%{opacity:0;transform:translateX(0)}${p(sweepAt + 120)}%{opacity:1}` +
      `${p(sweepAt + 1500)}%{opacity:1;transform:translateX(${n2(nameCols * pitch + 260)}px)}` +
      `${p(sweepAt + 1600)}%,100%{opacity:0;transform:translateX(${n2(nameCols * pitch + 260)}px)}`,
    'ease-in-out',
  );
  s +=
    `<defs><clipPath id="nameclip">${clip}</clipPath>` +
    `<linearGradient id="sheen" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/>` +
    `<stop offset=".5" stop-color="#fff" stop-opacity="${dark ? 0.55 : 0.5}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>` +
    grid +
    lights +
    `<g clip-path="url(#nameclip)"><rect class="${sweep}" x="${gx - 220}" y="${gy}" width="180" height="${7 * pitch}" fill="url(#sheen)" opacity="0"/></g>`;

  s += `<text class="m ${anim.cls('fade', 100)}" x="${gx}" y="${gy - 28}" font-size="18">~/${esc(config.username)} $ whoami</text>`;
  const ty = gy + 7 * pitch + 58;
  const roleSize = Math.max(18, Math.min(24, gw / (config.role.length * 0.6)));
  const roleLines = wrap(config.role, Math.floor(gw / (roleSize * 0.6))).slice(0, 2);
  roleLines.forEach((line, i) => {
    s += `<text class="b ${anim.cls('fade', sweepAt - 600 + i * 120)}" x="${gx}" y="${n2(ty + i * roleSize * 1.3)}" font-size="${n2(roleSize)}">${esc(line)}</text>`;
  });
  const ly = n2(ty + (roleLines.length - 1) * roleSize * 1.3);
  s += `<rect class="${anim.cls('pop', sweepAt - 400)}" x="${gx}" y="${ly + 22}" width="12" height="12" rx="2.5" fill="${th.squares[3]}"/>`;
  s += `<text class="m ${anim.cls('fade', sweepAt - 350)}" x="${gx + 22}" y="${ly + 34}" font-size="18">${esc(config.location)}</text>`;

  return svgDoc({ w: W, h: H, th, anim, title: `${config.name}: ${config.role}, ${config.location}`, body: s });
}

// 2. About: git log --graph.
async function aboutCard(th) {
  const items = config.about.slice(0, 6);
  const rowH = 62;
  const top = 116;
  const W = FULL;
  const H = top + items.length * rowH + 20;
  const anim = new Anim(12000);
  let s = '';
  // terminal bar
  [3, 2, 1].forEach((lv, i) => {
    s += `<rect class="${anim.cls('pop', 60 + i * 80)}" x="${32 + i * 22}" y="28" width="14" height="14" rx="3" fill="${th.squares[lv]}"/>`;
  });
  s += `<text class="m ${anim.cls('fade', 200)}" x="${W / 2}" y="41" font-size="16" text-anchor="middle">about.log</text>`;
  s += `<line x1="1" x2="${W - 1}" y1="62" y2="62" stroke="${th.border}"/>`;
  s += `<text class="${anim.cls('fade', 300)}" x="40" y="96" font-size="19"><tspan class="ac b">$</tspan> git log --graph --oneline</text>`;

  const bx = 52;
  const step = 700;
  const start = 700;
  const lineStep = 12;
  items.forEach((it, i) => {
    const y = top + i * rowH + 24; // text baseline
    const cy = y - 7; // node centre
    const t = start + i * step;
    const lv = [4, 3, 3, 2, 2, 1][i];
    s += `<rect class="${anim.cls('pop', t, 320)}" x="${bx - 9}" y="${cy - 9}" width="18" height="18" rx="4" fill="${th.squares[lv]}"/>`;
    if (i < items.length - 1) {
      const n = Math.floor((rowH - 26) / lineStep);
      for (let k = 0; k < n; k++) {
        const yy = cy + 15 + k * lineStep;
        s += `<rect class="${anim.cls('pop', t + 120 + k * ((step - 200) / n), 200)}" x="${bx - 3.5}" y="${yy}" width="7" height="7" rx="1.5" fill="${th.squares[1]}"/>`;
      }
    }
    const hash = shortHash(it.message);
    let x = 92;
    s += `<text class="${anim.cls('fade', t + 80)}" x="${x}" y="${y}" font-size="19"><tspan class="m">${hash}</tspan></text>`;
    x += textWidth(hash + ' ', 19) + 8;
    let line = '';
    if (i === 0) line += `<tspan class="ac b">(HEAD -&gt; main)</tspan> `;
    line += esc(it.message);
    s += `<text class="${anim.cls('fade', t + 160)}" x="${x}" y="${y}" font-size="19">${line}</text>`;
    s += `<text class="m ${anim.cls('fade', t + 240)}" x="${W - 40}" y="${y}" font-size="17" text-anchor="end">${esc(it.date)}</text>`;
  });
  const alt = 'About, as a git log: ' + items.map((it) => `${it.message} (${it.date})`).join('; ');
  return svgDoc({ w: W, h: H, th, anim, title: alt, body: s });
}

// Icons: simple-icons when available, otherwise a simple line icon.
const LINE_ICONS = {
  linkedin:
    '<rect x="2.5" y="2.5" width="19" height="19" rx="3"/><path d="M7.5 10.5v6M7.5 7.3v.2M11.5 16.5v-6M11.5 13.2c0-1.6 1-2.7 2.4-2.7s2.1 1 2.1 2.6v3.4"/>',
  globe: '<circle cx="12" cy="12" r="9.5"/><path d="M2.5 12h19M12 2.5c3 3 3 16 0 19M12 2.5c-3 3-3 16 0 19"/>',
  mail: '<rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M3 6l9 7 9-7"/>',
  instagram: '<rect x="2.5" y="2.5" width="19" height="19" rx="5.5"/><circle cx="12" cy="12" r="4.5"/><path d="M17.5 6.3v.2"/>',
  code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/>',
};
function icon(slug, x, y, size, color) {
  const key = 'si' + slug.charAt(0).toUpperCase() + slug.slice(1);
  const si = simpleIcons[key];
  const k = size / 24;
  if (si) return `<g transform="translate(${n2(x)} ${n2(y)}) scale(${n2(k)})"><path d="${si.path}" fill="${color}"/></g>`;
  const line = LINE_ICONS[slug] || LINE_ICONS.code;
  return `<g transform="translate(${n2(x)} ${n2(y)}) scale(${n2(k)})" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${line}</g>`;
}

// 3. Stack: 8 tiles per row.
async function stackCard(th) {
  const items = config.stack.slice(0, 16);
  const per = 8;
  const gap = 16;
  const pad = 40;
  const tile = (FULL - pad * 2 - gap * (per - 1)) / per;
  const rows = Math.ceil(items.length / per);
  const top = 84;
  const W = FULL;
  const H = top + rows * tile + (rows - 1) * gap + 36;
  const anim = new Anim(12000);
  let s = heading(th, anim, 40, 56, 'stack', `${items.length} tools I use`);
  items.forEach((it, i) => {
    const c = i % per;
    const r = Math.floor(i / per);
    const x = pad + c * (tile + gap);
    const y = top + r * (tile + gap);
    const fs = Math.min(16, (tile - 16) / (it.name.length * 0.6));
    s +=
      `<g class="${anim.cls('flip', 400 + i * 120, 480)}">` +
      `<rect x="${n2(x)}" y="${n2(y)}" width="${n2(tile)}" height="${n2(tile)}" rx="10" fill="${th.squares[0]}" stroke="${th.border}"/>` +
      icon(it.icon, x + tile / 2 - 22, y + 26, 44, th.text) +
      `<text x="${n2(x + tile / 2)}" y="${n2(y + tile - 22)}" font-size="${n2(fs)}" text-anchor="middle">${esc(it.name)}</text>` +
      `</g>`;
  });
  return svgDoc({ w: W, h: H, th, anim, title: 'Stack: ' + items.map((i) => i.name).join(', '), body: s });
}

// 4. Stats: towers of blocks on a log scale.
async function statsCard(th) {
  const W = HALF;
  const H = 400;
  const anim = new Anim(12000);
  const t = data.totals;
  const stats = [
    ['commits', t.commits],
    ['PRs', t.pullRequests],
    ['issues', t.issues],
    ['stars', t.stars],
    ['repos', t.repos],
  ];
  const MAXB = 8;
  const maxV = Math.max(10, ...stats.map(([, v]) => v));
  const blocks = (v) => (v > 0 ? 1 + Math.round((Math.log10(v) / Math.log10(maxV)) * (MAXB - 1)) : 0);
  let s = heading(th, anim, 32, 56, 'stats', 'all time') + sampleTag(th, W);
  const base = 330;
  const bs = 20;
  const bp = 24;
  const colW = (W - 64) / stats.length;
  stats.forEach(([label, v], i) => {
    const cx = 32 + colW * (i + 0.5);
    const n = blocks(v);
    const t0 = 400 + i * 380;
    for (let k = 0; k < n; k++) {
      const lv = 1 + Math.min(3, Math.floor((k * 4) / MAXB));
      for (let j = 0; j < 2; j++) {
        s += `<rect class="${anim.cls('drop', t0 + k * 110 + j * 30, 420)}" x="${n2(cx - bp + j * bp + 2)}" y="${base - (k + 1) * bp}" width="${bs}" height="${bs}" rx="3.5" fill="${th.squares[lv]}"/>`;
      }
    }
    if (n === 0) {
      s += `<rect x="${n2(cx - bp + 2)}" y="${base - bp}" width="${bp + bs}" height="${bs}" rx="3.5" fill="none" stroke="${th.border}" stroke-dasharray="3 3"/>`;
    }
    const top = base - Math.max(1, n) * bp;
    s += `<text class="b ${anim.cls('rise', t0 + n * 110 + 300)}" x="${n2(cx)}" y="${top - 14}" font-size="22" text-anchor="middle">${fmt(v)}</text>`;
    s += `<text class="m ${anim.cls('fade', 300 + i * 80)}" x="${n2(cx)}" y="${base + 36}" font-size="17" text-anchor="middle">${label}</text>`;
  });
  s += `<line x1="32" x2="${W - 32}" y1="${base + 6}" y2="${base + 6}" stroke="${th.border}" stroke-width="2"/>`;
  const alt = `GitHub stats${SAMPLE ? ' (sample data)' : ''}: ` + stats.map(([l, v]) => `${fmt(v)} ${l}`).join(', ');
  return svgDoc({ w: W, h: H, th, anim, title: alt, body: s });
}

// Percentages that add up to exactly 100 (largest remainder).
function percentages(langs, slots = 5) {
  const total = langs.reduce((n, l) => n + l.size, 0) || 1;
  let list = langs.slice(0, slots);
  const rest = langs.slice(slots).reduce((n, l) => n + l.size, 0);
  if (rest > 0) list = [...list, { name: 'Other', size: rest }];
  const raw = list.map((l) => (l.size / total) * 100);
  const out = raw.map(Math.floor);
  let left = 100 - out.reduce((a, b) => a + b, 0);
  raw
    .map((v, i) => [v - Math.floor(v), i])
    .sort((a, b) => b[0] - a[0])
    .forEach(([, i]) => left-- > 0 && out[i]++);
  return list.map((l, i) => ({ ...l, pct: out[i], exact: raw[i] }));
}

// 5. Languages: 10x10, one square per percent.
async function languagesCard(th) {
  const W = HALF;
  const H = 400;
  const anim = new Anim(12000);
  const langs = percentages(data.languages).filter((l) => l.pct > 0);
  const palette = [th.squares[4], th.squares[3], th.squares[2], th.squares[1], th.muted, th.border];
  let s = heading(th, anim, 32, 56, 'languages', 'by code size') + sampleTag(th, W);
  const gx = 36;
  const gy = 88;
  const p = 27;
  let colors = [];
  langs.forEach((l, i) => (colors = colors.concat(Array(l.pct).fill(palette[i]))));
  let empty = '';
  let fill = '';
  for (let i = 0; i < 100; i++) {
    const c = i % 10;
    const r = Math.floor(i / 10);
    const x = gx + c * p;
    const y = gy + r * p;
    empty += `<rect x="${x}" y="${y}" width="23" height="23" rx="4"/>`;
    if (colors[i]) fill += `<rect class="${anim.cls('pop', 400 + i * 32, 260)}" x="${x}" y="${y}" width="23" height="23" rx="4" fill="${colors[i]}"/>`;
  }
  s += `<g fill="${th.squares[0]}">${empty}</g>${fill}`;
  const lx = 352;
  langs.forEach((l, i) => {
    const y = 108 + i * 44;
    const t = 400 + langs.slice(0, i).reduce((n, x) => n + x.pct, 0) * 32;
    s += `<rect class="${anim.cls('pop', t)}" x="${lx}" y="${y - 15}" width="18" height="18" rx="4" fill="${palette[i]}"/>`;
    s += `<text class="${anim.cls('fade', t + 80)}" x="${lx + 30}" y="${y}" font-size="18">${esc(l.name)}</text>`;
    s += `<text class="m ${anim.cls('fade', t + 120)}" x="${W - 32}" y="${y}" font-size="18" text-anchor="end">${l.pct}%</text>`;
  });
  const alt = `Languages by code size${SAMPLE ? ' (sample data)' : ''}: ` + langs.map((l) => `${l.name} ${l.pct}%`).join(', ');
  return svgDoc({ w: W, h: H, th, anim, title: alt, body: s });
}

// Streaks from the calendar days.
function streaks(days) {
  let longest = { len: 0, start: null, end: null };
  let run = 0;
  let runStart = null;
  days.forEach((d) => {
    if (d.count > 0) {
      if (run === 0) runStart = d.date;
      run++;
      if (run > longest.len) longest = { len: run, start: runStart, end: d.date };
    } else run = 0;
  });
  // Current streak: counting back from the last day; an empty today does not break it yet.
  let i = days.length - 1;
  if (i >= 0 && days[i].count === 0) i--;
  let cur = { len: 0, start: null, end: null };
  while (i >= 0 && days[i].count > 0) {
    cur = { len: cur.len + 1, start: days[i].date, end: cur.end || days[i].date };
    i--;
  }
  return { longest, current: cur };
}

// 6. Streak: the year graph and the longest streak lighting up.
async function streakCard(th) {
  const W = FULL;
  const H = 340;
  const anim = new Anim(14000);
  const days = data.calendar.days;
  const { longest, current } = streaks(days);
  let s = heading(th, anim, 40, 56, 'contributions', 'the last year') + sampleTag(th, W);
  const gx = 40;
  const gy = 112;
  const p = 17;
  const sq = 13.5;
  const firstDow = new Date(days[0].date + 'T00:00:00Z').getUTCDay();
  const pos = (i) => {
    const k = i + firstDow;
    return [gx + Math.floor(k / 7) * p, gy + (k % 7) * p, Math.floor(k / 7)];
  };
  let empty = '';
  let cells = '';
  let lastMonth = -1;
  let months = '';
  days.forEach((d, i) => {
    const [x, y, col] = pos(i);
    const m = new Date(d.date + 'T00:00:00Z').getUTCMonth();
    if ((i + firstDow) % 7 === 0 && m !== lastMonth) {
      const late = col === 0 && Number(d.date.slice(8)) > 14; // too close to the next label
      if (!late && col < 51) months += `<text class="m ${anim.cls('fade', 150 + col * 26)}" x="${x}" y="${gy - 12}" font-size="14">${MONTHS[m]}</text>`;
      lastMonth = m;
    }
    empty += `<rect x="${x}" y="${y}" width="${sq}" height="${sq}" rx="3"/>`;
    if (d.level > 0) cells += `<rect class="${anim.cls('pop', 200 + col * 26 + (i % 7) * 10, 260)}" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="3" fill="${th.squares[d.level]}"/>`;
  });
  s += months + `<g fill="${th.squares[0]}">${empty}</g>` + cells;

  // Longest streak, one day at a time.
  let glow = '';
  if (longest.len > 0) {
    const si = days.findIndex((d) => d.date === longest.start);
    const stepMs = Math.min(120, 3000 / longest.len);
    for (let k = 0; k < longest.len; k++) {
      const [x, y] = pos(si + k);
      glow += `<rect class="${anim.cls('pop', 2400 + k * stepMs, 300)}" x="${x - 1.5}" y="${y - 1.5}" width="${sq + 3}" height="${sq + 3}" rx="4" fill="${th.squares[3]}" stroke="${th.text}" stroke-width="1.5"/>`;
    }
  }
  s += glow;

  // Legend
  const ly = gy + 7 * p + 30;
  s += `<text class="m" x="${gx}" y="${ly}" font-size="14">less</text>`;
  [0, 1, 2, 3, 4].forEach((lv, i) => {
    s += `<rect x="${gx + 46 + i * p}" y="${ly - 12}" width="${sq}" height="${sq}" rx="3" fill="${th.squares[lv]}"/>`;
  });
  s += `<text class="m" x="${gx + 46 + 5 * p + 6}" y="${ly}" font-size="14">more</text>`;
  s += `<rect x="${gx + 230}" y="${ly - 13.5}" width="${sq + 3}" height="${sq + 3}" rx="4" fill="${th.squares[3]}" stroke="${th.text}" stroke-width="1.5"/>`;
  s += `<text class="m" x="${gx + 256}" y="${ly}" font-size="14">longest streak</text>`;

  // Numbers
  const sx = 1000;
  const range = (a, b) => (a ? (a === b ? fmtDate(a) : `${fmtDate(a).replace(/, \d{4}$/, a.slice(0, 4) === b.slice(0, 4) ? '' : '$&')} - ${fmtDate(b)}`) : 'no streak yet');
  const blocks = [
    [fmt(data.calendar.total), 'contributions', range(days[0].date, days[days.length - 1].date)],
    [`${current.len} ${current.len === 1 ? 'day' : 'days'}`, 'current streak', range(current.start, current.end)],
    [`${longest.len} ${longest.len === 1 ? 'day' : 'days'}`, 'longest streak', range(longest.start, longest.end)],
  ];
  blocks.forEach(([big, label, sub], i) => {
    const y = 96 + i * 78;
    const t = 600 + i * 300;
    s += `<rect class="${anim.cls('pop', t)}" x="${sx}" y="${y - 22}" width="6" height="58" rx="2" fill="${th.squares[i === 2 ? 3 : 2]}"/>`;
    s += `<text class="b ${anim.cls('fade', t + 60)}" x="${sx + 20}" y="${y}" font-size="24">${big}<tspan class="m" font-weight="400" font-size="15"> ${label}</tspan></text>`;
    s += `<text class="m ${anim.cls('fade', t + 140)}" x="${sx + 20}" y="${y + 26}" font-size="14">${sub}</text>`;
  });
  const alt =
    `Contribution graph${SAMPLE ? ' (sample data)' : ''}: ${fmt(data.calendar.total)} contributions in the last year, ` +
    `current streak ${current.len} days, longest streak ${longest.len} days` +
    (longest.start ? ` (${fmtDate(longest.start)} to ${fmtDate(longest.end)})` : '');
  return svgDoc({ w: W, h: H, th, anim, title: alt, body: s });
}

// 7a. Projects heading.
async function projectsHeadCard(th) {
  const W = FULL;
  const H = 110;
  const anim = new Anim(12000);
  const rand = rng(config.username + 'projects');
  let s = heading(th, anim, 40, 64, 'projects', `${config.projects.length} repositories worth a look`);
  for (let c = 0; c < 26; c++) {
    for (let r = 0; r < 4; r++) {
      const v = rand();
      const lv = v < 0.35 ? 0 : v < 0.6 ? 1 : v < 0.8 ? 2 : v < 0.93 ? 3 : 4;
      s += `<rect class="${anim.cls('pop', 200 + c * 40 + r * 25, 260)}" x="${W - 40 - 26 * 16 + c * 16}" y="${24 + r * 16}" width="12" height="12" rx="2.5" fill="${th.squares[lv]}"/>`;
    }
  }
  return svgDoc({ w: W, h: H, th, anim, title: 'Projects', body: s });
}

const LANG_COLORS = { JavaScript: '#f1e05a', TypeScript: '#3178c6', Rust: '#dea584', HTML: '#e34c26', CSS: '#663399', Lua: '#000080', 'C#': '#178600', Python: '#3572A5' };

function wrap(text, max) {
  const lines = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    if (line && (line + ' ' + word).length > max) {
      lines.push(line);
      line = word;
    } else line = line ? line + ' ' + word : word;
  }
  if (line) lines.push(line);
  return lines;
}

// 7b. One project.
async function projectCard(th, p, idx) {
  const W = HALF;
  const H = 250;
  const anim = new Anim(12000);
  let s = '';
  // repo glyph: 2x2 squares
  [[0, 0, 4], [1, 0, 2], [0, 1, 3], [1, 1, 1]].forEach(([c, r, lv], i) => {
    s += `<rect class="${anim.cls('pop', 100 + i * 80)}" x="${32 + c * 13}" y="${36 + r * 13}" width="10" height="10" rx="2" fill="${th.squares[lv]}"/>`;
  });
  s += `<text class="b ${anim.cls('fade', 300)}" x="72" y="56" font-size="24">${esc(p.name)}</text>`;
  s += `<text class="m ${anim.cls('fade', 380)}" x="${W - 32}" y="56" font-size="15" text-anchor="end">${String(idx + 1).padStart(2, '0')}</text>`;
  wrap(p.description, 50)
    .slice(0, 3)
    .forEach((line, i) => {
      s += `<text class="${anim.cls('fade', 500 + i * 140)}" x="32" y="${100 + i * 27}" font-size="18">${esc(line)}</text>`;
    });
  const by = 212;
  const langColor = (data.languages.find((l) => l.name === p.language) || {}).color || LANG_COLORS[p.language] || th.muted;
  s += `<rect class="${anim.cls('pop', 1000)}" x="32" y="${by - 13}" width="14" height="14" rx="3" fill="${langColor}"/>`;
  s += `<text class="m ${anim.cls('fade', 1060)}" x="54" y="${by}" font-size="16">${esc(p.language)}</text>`;
  let x = 54 + textWidth(p.language, 16) + 22;
  (p.tags || []).slice(0, 3).forEach((tag, i) => {
    const w = textWidth(tag, 14) + 20;
    s +=
      `<g class="${anim.cls('pop', 1200 + i * 140)}"><rect x="${n2(x)}" y="${by - 20}" width="${n2(w)}" height="28" rx="6" fill="${th.squares[0]}" stroke="${th.border}"/>` +
      `<text x="${n2(x + w / 2)}" y="${by - 1}" font-size="14" text-anchor="middle">${esc(tag)}</text></g>`;
    x += w + 10;
  });
  const title = `${p.name}: ${p.description} (${p.language}; ${(p.tags || []).join(', ')})`;
  return svgDoc({ w: W, h: H, th, anim, title, body: s });
}

// 8. Link button.
async function linkCard(th, l, idx) {
  const W = 300;
  const H = 92;
  const anim = new Anim(12000);
  let s = '';
  s += `<g class="${anim.cls('pop', 200 + idx * 150, 400)}">${icon(l.icon, 26, 28, 36, th.text)}</g>`;
  s += `<text class="b ${anim.cls('fade', 350 + idx * 150)}" x="82" y="${l.sub ? 44 : 54}" font-size="22">${esc(l.label)}</text>`;
  if (l.sub) s += `<text class="m ${anim.cls('fade', 450 + idx * 150)}" x="82" y="68" font-size="15">${esc(l.sub)}</text>`;
  [4, 3, 2].forEach((lv, i) => {
    s += `<rect class="${anim.cls('pop', 600 + idx * 150 + i * 90)}" x="${W - 30}" y="${22 + i * 18}" width="10" height="10" rx="2" fill="${th.squares[lv]}"/>`;
  });
  return svgDoc({ w: W, h: H, th, anim, title: `${l.label}${l.sub ? ': ' + l.sub : ''}`, body: s });
}

// 9. Footer: git push.
async function footerCard(th) {
  const W = FULL;
  const H = 250;
  const anim = new Anim(12000);
  let s = '';
  const cmd = 'git push origin main';
  const fs = 22;
  s += `<text class="ac b ${anim.cls('show', 200, 100)}" x="40" y="64" font-size="${fs}">$</text>`;
  let typedEnd = 0;
  [...cmd].forEach((ch, i) => {
    if (ch === ' ') return;
    typedEnd = 400 + i * 65;
    s += `<text class="${anim.cls('show', typedEnd, 60)}" x="${n2(40 + textWidth('$ ' + cmd.slice(0, i), fs))}" y="64" font-size="${fs}">${esc(ch)}</text>`;
  });
  const n = 56;
  const p = 20;
  const barStart = typedEnd + 400;
  for (let i = 0; i < n; i++) {
    s += `<rect x="${40 + i * p}" y="98" width="16" height="16" rx="3.5" fill="${th.squares[0]}"/>`;
    const lv = 1 + Math.min(3, Math.floor((i / n) * 4));
    s += `<rect class="${anim.cls('pop', barStart + i * 40, 220)}" x="${40 + i * p}" y="98" width="16" height="16" rx="3.5" fill="${th.squares[lv]}"/>`;
  }
  const doneAt = barStart + n * 40 + 200;
  s += `<text class="m ${anim.cls('fade', doneAt)}" x="40" y="158" font-size="18">To github.com/${esc(config.username)}/${esc(config.username)}.git</text>`;
  s += `<text class="ac b ${anim.cls('fade', doneAt + 300)}" x="40" y="196" font-size="${fs}">Everything up-to-date</text>`;
  s += `<text class="m ${anim.cls('fade', doneAt + 600)}" x="${W - 40}" y="196" font-size="16" text-anchor="end">thanks for stopping by</text>`;
  return svgDoc({ w: W, h: H, th, anim, title: 'git push origin main: Everything up-to-date. Thanks for stopping by.', body: s });
}

/* ------------------------------------------------------------- portrait */

async function loadPortrait() {
  const { file, crop, backgroundThreshold = 0.7 } = config.photo;
  const { data: px } = await sharp(await readFile(at(file)))
    .extract(crop)
    .resize(40, 40, { fit: 'cover', kernel: 'lanczos3' })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const lum = [...px].map((v) => v / 255);
  const subject = lum.filter((v) => v < backgroundThreshold);
  const lo = Math.min(...subject);
  const hi = backgroundThreshold;
  // -1 = background (empty square); 0..6 = darkest..lightest part of the subject.
  return lum.map((v) => (v >= hi ? -1 : Math.min(6, Math.floor(((v - lo) / (hi - lo)) * 7))));
}

/* ------------------------------------------------------------- sample data */

function sampleData() {
  const rand = rng('sample');
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const days = [];
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - 364 - start.getUTCDay());
  for (let d = new Date(start); d <= today; d.setUTCDate(d.getUTCDate() + 1)) {
    const v = rand();
    const busy = Math.sin(days.length / 19) > -0.2;
    const count = busy ? (v < 0.2 ? 0 : Math.floor(v * v * 14)) : v < 0.7 ? 0 : Math.floor(v * 4);
    days.push({ date: d.toISOString().slice(0, 10), count });
  }
  const nz = days.map((d) => d.count).filter(Boolean).sort((a, b) => a - b);
  const q = (f) => nz[Math.floor(f * (nz.length - 1))] || 1;
  days.forEach((d) => (d.level = d.count === 0 ? 0 : d.count <= q(0.25) ? 1 : d.count <= q(0.5) ? 2 : d.count <= q(0.75) ? 3 : 4));
  return {
    totals: { commits: 1240, pullRequests: 38, issues: 12, stars: 9, repos: 12 },
    calendar: { total: days.reduce((n, d) => n + d.count, 0), days },
    languages: [
      { name: 'Rust', color: '#dea584', size: 520000 },
      { name: 'JavaScript', color: '#f1e05a', size: 410000 },
      { name: 'CSS', color: '#663399', size: 90000 },
      { name: 'HTML', color: '#e34c26', size: 50000 },
      { name: 'Lua', color: '#000080', size: 22000 },
      { name: 'Shell', color: '#89e051', size: 6000 },
    ],
  };
}

/* ------------------------------------------------------------------ main */

const portrait = await loadPortrait();
const cards = [];
const add = (id, w, build, extra = {}) => cards.push({ id, w, build, ...extra });

add('header', FULL, (th) => headerCard(th, portrait));
add('about', FULL, aboutCard);
add('stack', FULL, stackCard);
add('stats', HALF, statsCard);
add('languages', HALF, languagesCard);
add('streak', FULL, streakCard);
add('projects', FULL, projectsHeadCard);
config.projects.slice(0, 4).forEach((p, i) => add(`project-${i + 1}`, HALF, (th) => projectCard(th, p, i), { href: p.url }));
config.links.slice(0, 4).forEach((l, i) => add(`link-${i + 1}`, 300, (th) => linkCard(th, l, i), { href: l.url }));
add('footer', FULL, footerCard);

await mkdir(at('profile/cards/'), { recursive: true });
const alts = {};
for (const card of cards) {
  for (const mode of ['light', 'dark']) {
    const svg = await card.build(config.colors[mode]);
    alts[card.id] = alts[card.id] || unesc(svg.match(/<title>([\s\S]*?)<\/title>/)[1]);
    await writeFile(at(`profile/cards/${card.id}-${mode}.svg`), svg);
  }
}

// README
const byId = Object.fromEntries(cards.map((c) => [c.id, c]));
function pic(id, width) {
  const c = byId[id];
  const src = (m) => `profile/cards/${id}-${m}.svg`;
  const img =
    `<picture>` +
    `<source media="(prefers-color-scheme: dark)" srcset="${src('dark')}">` +
    `<source media="(prefers-color-scheme: light)" srcset="${src('light')}">` +
    `<img src="${src('light')}" width="${width}" alt="${esc(alts[id])}">` +
    `</picture>`;
  return c.href ? `<a href="${esc(c.href)}">${img}</a>` : img;
}
const row = (ids, width) => `<p align="center">\n${ids.map((id) => '  ' + pic(id, width)).join('\n')}\n</p>`;
const readme = [
  '<!-- Generated by profile/render.mjs. Edit profile/config.json, not this file. -->',
  row(['header'], '100%'),
  row(['about'], '100%'),
  row(['stack'], '100%'),
  row(['stats', 'languages'], '49%'),
  row(['streak'], '100%'),
  row(['projects'], '100%'),
  row(['project-1', 'project-2'], '49%'),
  row(['project-3', 'project-4'], '49%'),
  row(cards.filter((c) => c.id.startsWith('link-')).map((c) => c.id), '23%'),
  row(['footer'], '100%'),
  '',
].join('\n\n');
await writeFile(at('README.md'), readme);
console.log(`render: wrote ${cards.length * 2} cards to profile/cards/ and README.md${SAMPLE ? ' (sample data)' : ''}`);
