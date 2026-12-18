// Draws every profile card (light and dark) into profile/cards/ and writes README.md.
// Everything is made of squares. Cards animate with CSS keyframes only, because
// GitHub loads them as images: no scripts, no hover, no external files.
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';
import { PIXEL_FONT } from './lib/pixel-font.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const cardsDir = join(here, 'cards');
const config = JSON.parse(await readFile(join(here, 'config.json'), 'utf8'));
const THEMES = ['light', 'dark'];
const FULL = 1280;
const HALF = 630;
const RAW_BASE = `https://raw.githubusercontent.com/${config.username}/${config.username}/main/profile/cards`;

// Seven shades of the accent for the face, from the darkest pixel to the brightest.
// Both ramps keep the photo's light and shadow, so the grid always reads as a face.
const FACE = {
  light: ['#120E46', '#231C86', '#3A30C6', '#5452EE', '#7F80F7', '#AEAFFA', '#D6D6FC'],
  dark: ['#25236A', '#2F2D92', '#3C3BBA', '#5051E0', '#7071FB', '#A3A4FF', '#DCDCFF'],
};

// ---------- small helpers ----------

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n2 = (v) => +Number(v).toFixed(2);
const sha = (s) => createHash('sha1').update(s).digest('hex');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const fmtNum = (v) => (v >= 10000 ? `${(v / 1000).toFixed(v >= 100000 ? 0 : 1).replace(/\.0$/, '')}k` : v.toLocaleString('en-US'));

function fmtDate(iso, withYear = false) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}${withYear ? `, ${y}` : ''}`;
}

function fmtRange(a, b) {
  if (a === b) return fmtDate(a, true);
  const sameYear = a.slice(0, 4) === b.slice(0, 4);
  return `${fmtDate(a, !sameYear)} - ${fmtDate(b, true)}`;
}

function wrap(text, maxChars, maxLines) {
  const lines = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    if ((line + ' ' + word).trim().length > maxChars) {
      lines.push(line);
      line = word;
    } else line = (line + ' ' + word).trim();
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = lines[maxLines - 1].slice(0, maxChars - 3).trimEnd() + '...';
  }
  return lines;
}

// ---------- animation ----------
// Every animated element gets its own keyframes (bucketed by delay), so the
// build ripples across the card while the clear happens almost together.
// The element's own styling is the finished card: that's the resting state.

const KINDS = {
  pop: ['opacity:0;transform:scale(.25)', 'opacity:1;transform:scale(1)'],
  fade: ['opacity:0', 'opacity:1'],
  slide: ['opacity:0;transform:translateX(-14px)', 'opacity:1;transform:translateX(0)'],
  rise: ['opacity:0;transform:translateY(10px)', 'opacity:1;transform:translateY(0)'],
  drop: ['opacity:0;transform:translateY(-70px)', 'opacity:1;transform:translateY(0)'],
  flip: ['opacity:0;transform:scaleX(0)', 'opacity:1;transform:scaleX(1)'],
  grow: ['transform:scaleY(0)', 'transform:scaleY(1)'],
};

class Anim {
  constructor(T) {
    this.T = T;
    this.ids = new Map();
    this.rules = [];
  }

  pct(t) {
    return `${n2(Math.min(100, Math.max(0, (t / this.T) * 100)))}%`;
  }

  cls(kind, delay, dur = 0.4) {
    const d = Math.max(0, Math.round(delay * 20) / 20);
    const key = `${kind}|${d}|${dur}`;
    let id = this.ids.get(key);
    if (!id) {
      id = `k${this.ids.size}`;
      this.ids.set(key, id);
      const [from, to] = KINDS[kind];
      const clear = Math.max(this.T - 1.7 + d * 0.06, d + dur + 0.4);
      const gone = ['opacity:0', ...to.split(';').filter((s) => s && !s.startsWith('opacity'))].join(';');
      this.rules.push(
        `@keyframes ${id}{0%,${this.pct(d)}{${from}}${this.pct(d + dur)},${this.pct(clear)}{${to}}${this.pct(clear + 0.4)},100%{${gone}}}.${id}{animation-name:${id}}`,
      );
    }
    return `a ${id}${kind === 'grow' ? ' top' : ''}`;
  }

  custom(css) {
    this.rules.push(css);
  }

  css() {
    return (
      `.a{transform-box:fill-box;transform-origin:center;animation-duration:${this.T}s;animation-iteration-count:infinite;animation-timing-function:cubic-bezier(.2,.7,.2,1)}` +
      `.top{transform-origin:50% 0}${this.rules.join('')}`
    );
  }
}

// ---------- fonts ----------

const FONT_FILES = {
  400: join(root, 'node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2'),
  700: join(root, 'node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2'),
};
const fontBuffers = Object.fromEntries(await Promise.all(Object.entries(FONT_FILES).map(async ([w, f]) => [w, await readFile(f)])));
const subsetCache = new Map();

async function fontFace(weight, chars) {
  const text = [...new Set(chars)].sort().join('');
  const key = `${weight}|${text}`;
  if (!subsetCache.has(key)) subsetCache.set(key, subsetFont(fontBuffers[weight], text, { targetFormat: 'woff2' }));
  const buf = await subsetCache.get(key);
  return `@font-face{font-family:JBM;font-weight:${weight};src:url(data:font/woff2;base64,${buf.toString('base64')}) format('woff2')}`;
}

// ---------- card context ----------

function makeCtx(theme, T) {
  const th = config.theme[theme];
  const anim = new Anim(T);
  const chars = new Set();
  const weights = new Set();
  const accentText = th.squares[4];

  function text(x, y, content, o = {}) {
    const { size = 16, weight = 400, fill = th.text, anchor = 'start', cls = '' } = o;
    const parts = Array.isArray(content) ? content : [{ t: String(content) }];
    let inner = '';
    for (const p of parts) {
      for (const ch of p.t) chars.add(ch);
      weights.add(p.weight ?? weight);
      inner +=
        p.fill || p.weight
          ? `<tspan${p.fill ? ` fill="${p.fill}"` : ''}${p.weight ? ` font-weight="${p.weight}"` : ''}>${esc(p.t)}</tspan>`
          : esc(p.t);
    }
    return (
      `<text x="${n2(x)}" y="${n2(y)}" font-size="${size}"${weight !== 400 ? ` font-weight="${weight}"` : ''} fill="${fill}"` +
      `${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}${cls ? ` class="${cls}"` : ''} xml:space="preserve">${inner}</text>`
    );
  }

  return { th, theme, anim, chars, weights, text, accentText, a: (k, d, dur) => anim.cls(k, d, dur) };
}

function heading(c, x, y, title, hint) {
  return (
    `<rect x="${x}" y="${y - 12}" width="12" height="12" rx="2" fill="${c.th.squares[3]}" class="${c.a('pop', 0)}"/>` +
    c.text(x + 22, y, title, { size: 17, weight: 700, cls: c.a('fade', 0.05) }) +
    (hint ? c.text(x + 22 + title.length * 10.2 + 14, y, hint, { size: 13, fill: c.th.muted, cls: c.a('fade', 0.15) }) : '')
  );
}

// ---------- data ----------

function sampleData() {
  const rnd = mulberry32(42);
  const end = Date.UTC(2026, 11, 12); // a Saturday, so the sample never changes
  const calendar = [];
  for (let i = 370; i >= 0; i--) {
    const date = new Date(end - i * 86400000).toISOString().slice(0, 10);
    const busy = rnd() < 0.62;
    calendar.push({ date, count: busy ? 1 + Math.floor(rnd() ** 2 * 14) : 0 });
  }
  for (let i = 180; i < 214; i++) calendar[i].count ||= 2 + (i % 5);
  return {
    stats: { commits: 486, prs: 31, issues: 12, stars: 18, repos: 10, followers: 1 },
    languages: { TypeScript: 5200, JavaScript: 2100, Dart: 900, HTML: 800, CSS: 600, PHP: 400 },
    calendar,
    totalContributions: calendar.reduce((s, d) => s + d.count, 0),
  };
}

const dataPath = join(here, 'data', 'github.json');
const real = existsSync(dataPath) ? JSON.parse(await readFile(dataPath, 'utf8')) : null;
const data = real ?? sampleData();
const sample = !real;

function streaks(cal) {
  let longest = { len: 0, start: -1, end: -1 };
  let run = 0;
  let start = 0;
  cal.forEach((d, i) => {
    if (d.count > 0) {
      if (run === 0) start = i;
      run++;
      if (run > longest.len) longest = { len: run, start, end: i };
    } else run = 0;
  });
  let i = cal.length - 1;
  if (i >= 0 && cal[i].count === 0) i--; // today may not have contributions yet
  const end = i;
  let len = 0;
  while (i >= 0 && cal[i].count > 0) {
    len++;
    i--;
  }
  return { longest, current: { len, start: end - len + 1, end } };
}

function contributionLevels(cal) {
  const counts = cal.map((d) => d.count).filter((v) => v > 0).sort((a, b) => a - b);
  const q = (p) => counts[Math.min(counts.length - 1, Math.floor(p * counts.length))] ?? 1;
  const [t1, t2, t3] = [q(0.25), q(0.5), q(0.75)];
  return cal.map((d) => (d.count === 0 ? 0 : d.count <= t1 ? 1 : d.count <= t2 ? 2 : d.count <= t3 ? 3 : 4));
}

function languageShares(langs) {
  const entries = Object.entries(langs).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((s, [, v]) => s + v, 0);
  if (!total) return [];
  let cats = entries.slice(0, 5);
  const rest = entries.slice(5).reduce((s, [, v]) => s + v, 0);
  if (rest > 0) cats.push(['Other', rest]);
  // Largest remainder, so the squares always add up to exactly 100.
  const raw = cats.map(([name, v]) => ({ name, exact: (v / total) * 100 }));
  raw.forEach((r) => (r.squares = Math.floor(r.exact)));
  let left = 100 - raw.reduce((s, r) => s + r.squares, 0);
  [...raw].sort((a, b) => (b.exact % 1) - (a.exact % 1)).forEach((r) => {
    if (left > 0) {
      r.squares++;
      left--;
    }
  });
  return raw.filter((r) => r.squares > 0);
}

// ---------- avatar ----------

async function avatarLevels() {
  const { left, top, size } = config.avatar.crop;
  const { data: px } = await sharp(join(here, config.avatar.file))
    .extract({ left, top, width: size, height: size })
    .resize(40, 40, { fit: 'fill', kernel: 'lanczos3' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const cells = [];
  const lumOf = (i) => (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
  const hasAlpha = [...Array(1600).keys()].some((k) => px[k * 4 + 3] < 250);
  // Without transparency, treat pixels close to the corner colour as plain background.
  const bg = hasAlpha ? null : [0, 39, 1560, 1599].reduce((s, k) => s + lumOf(k * 4), 0) / 4;
  for (let k = 0; k < 1600; k++) {
    const i = k * 4;
    const l = lumOf(i);
    const empty = hasAlpha ? px[i + 3] < 120 : Math.abs(l - bg) < 0.07;
    cells.push(empty ? null : l);
  }
  // Histogram equalisation: each of the 7 shades covers about the same number of
  // squares, so eyes, brows and glasses survive whatever the photo's exposure.
  const lums = cells.filter((v) => v !== null).sort((a, b) => a - b);
  const rank = (v) => {
    let lo = 0;
    let hi = lums.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (lums[mid] < v) lo = mid + 1;
      else hi = mid;
    }
    return lo / lums.length;
  };
  return cells.map((v) => (v === null ? null : Math.min(6, Math.floor(rank(v) * 7))));
}

// ---------- cards ----------

function headerCard(c, levels) {
  const { th } = c;
  let out = '';
  const ramp = FACE[c.theme];
  const rnd = mulberry32(7);
  // Face: 40x40 squares, rippling out from the centre.
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      const lv = levels[y * 40 + x];
      const delay = (Math.hypot(x - 19.5, y - 17) / 27) * 1.5 + rnd() * 0.12;
      out += `<rect x="${44 + x * 9}" y="${30 + y * 9}" width="8" height="8" rx="1.5" fill="${lv === null ? th.squares[0] : ramp[lv]}" class="${c.a('pop', delay, 0.35)}"/>`;
    }
  }

  // Name: a random contribution graph whose name squares light up left to right.
  const letters = [...config.headerName.toUpperCase()].filter((ch) => PIXEL_FONT[ch]).slice(0, 8);
  const cols = letters.length * 6 - 1 + 4;
  const rows = 11;
  const pitch = Math.min(23, Math.floor(772 / cols));
  const sq = pitch - 4;
  const gx = 460;
  const gy = 32;
  const lit = new Set();
  letters.forEach((ch, li) =>
    PIXEL_FONT[ch].forEach((row, r) => [...row].forEach((v, k) => v === '#' && lit.add(`${2 + li * 6 + k},${2 + r}`))),
  );
  let bg = '';
  let on = '';
  let clip = '';
  for (let x = 0; x < cols; x++) {
    for (let y = 0; y < rows; y++) {
      const r = rnd();
      const lv = r < 0.78 ? 0 : r < 0.96 ? 1 : 2;
      const px = gx + x * pitch;
      const py = gy + y * pitch;
      bg += `<rect x="${px}" y="${py}" width="${sq}" height="${sq}" rx="2.5" fill="${th.squares[lv]}" class="${c.a('pop', x * 0.022 + rnd() * 0.35, 0.35)}"/>`;
      if (lit.has(`${x},${y}`)) {
        on += `<rect x="${px}" y="${py}" width="${sq}" height="${sq}" rx="2.5" fill="${th.squares[c.theme === 'dark' ? 4 : 3]}" class="${c.a('fade', 1.4 + x * 0.045 + y * 0.012, 0.3)}"/>`;
        clip += `<rect x="${px}" y="${py}" width="${sq}" height="${sq}" rx="2.5"/>`;
      }
    }
  }
  const W = cols * pitch;
  const T = c.anim.T;
  const [s0, s1] = [1.4 + cols * 0.045 + 0.2, 1.4 + cols * 0.045 + 1.5];
  c.anim.custom(
    `@keyframes sweep{0%,${c.anim.pct(s0)}{transform:translateX(0);opacity:0}${c.anim.pct(s0 + 0.1)}{opacity:1}${c.anim.pct(s1)}{transform:translateX(${W + 240}px);opacity:1}${c.anim.pct(s1 + 0.05)},100%{transform:translateX(${W + 240}px);opacity:0}}` +
      `.sweep{animation:sweep ${T}s cubic-bezier(.4,0,.2,1) infinite;opacity:0}`,
  );
  out +=
    `<defs><clipPath id="name">${clip}</clipPath><linearGradient id="glow" x1="0" x2="1" y1="0" y2="0">` +
    `<stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity="${c.theme === 'dark' ? 0.75 : 0.6}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>` +
    bg +
    on +
    `<g clip-path="url(#name)"><rect class="sweep" x="${gx - 200}" y="${gy}" width="160" height="${rows * pitch}" fill="url(#glow)"/></g>`;

  const ty = gy + rows * pitch + 46;
  const roleSize = config.role.length * 12 > 772 ? 17 : 20;
  out += c.text(gx + 2, ty, config.role, { size: roleSize, weight: 700, cls: c.a('rise', 2.6) });
  out += `<rect x="${gx + 2}" y="${ty + 22}" width="10" height="10" rx="2" fill="${th.squares[3]}" class="${c.a('pop', 2.8)}"/>`;
  out += c.text(gx + 20, ty + 32, config.location, { size: 15, fill: th.muted, cls: c.a('rise', 2.85) });
  return out;
}

function aboutCard(c) {
  const { th } = c;
  const rows = config.about;
  let out = heading(c, 40, 52, 'about', 'git log --graph');
  const y0 = 100;
  const step = 42;
  out += `<rect x="59" y="${y0}" width="2" height="${(rows.length - 1) * step}" fill="${th.squares[3]}" class="${c.a('grow', 0.35, rows.length * 0.38)}"/>`;
  rows.forEach((row, i) => {
    const y = y0 + i * step;
    const d = 0.35 + i * 0.38;
    out +=
      i === 0
        ? `<rect x="53" y="${y - 6}" width="12" height="12" rx="2" fill="${th.bg}" stroke="${th.squares[3]}" stroke-width="2.5" class="${c.a('pop', d)}"/>`
        : `<rect x="53" y="${y - 6}" width="12" height="12" rx="2" fill="${th.squares[3]}" class="${c.a('pop', d)}"/>`;
    const parts = [{ t: `${sha(row.message).slice(0, 7)} `, fill: th.muted }];
    if (i === 0) parts.push({ t: '(HEAD -> main) ', fill: c.accentText, weight: 700 });
    parts.push({ t: row.message });
    out += c.text(88, y + 5, parts, { size: 15, cls: c.a('slide', d + 0.08) });
    out += c.text(1240, y + 5, row.date, { size: 13, fill: th.muted, anchor: 'end', cls: c.a('fade', d + 0.15) });
  });
  return out;
}

function simpleIcon(slug) {
  const key = `si${slug[0].toUpperCase()}${slug.slice(1)}`;
  return simpleIcons[key] ?? null;
}

// Line icons for the tools and links simple-icons doesn't carry.
const LINE_ICONS = {
  code: '<path d="M8 6 2 12l6 6M16 6l6 6-6 6"/>',
  globe: '<circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4.2" ry="9.5"/><path d="M2.5 12h19"/>',
  mail: '<rect x="2.5" y="5" width="19" height="14" rx="1.5"/><path d="m3 6.5 9 6.5 9-6.5"/>',
  linkedin: '<rect x="2.5" y="2.5" width="19" height="19" rx="2.5"/><path d="M7.5 10.5v6.5M11.5 17v-6.5M11.5 13.5c0-2 1.3-3 2.8-3s2.7 1 2.7 3V17"/><circle cx="7.5" cy="7.3" r=".6" fill="currentColor"/>',
};

function iconMarkup(c, name, x, y, size, tileBg) {
  const s = size / 24;
  const icon = name in LINE_ICONS ? null : simpleIcon(name);
  if (!icon) {
    const body = LINE_ICONS[name] ?? LINE_ICONS.code;
    return `<g transform="translate(${n2(x)} ${n2(y)}) scale(${n2(s)})" fill="none" stroke="${c.th.text}" color="${c.th.text}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</g>`;
  }
  let color = `#${icon.hex}`;
  if (contrast(color, tileBg) < 1.8) color = c.th.text; // black logos on dark tiles, white logos on light ones
  return `<g transform="translate(${n2(x)} ${n2(y)}) scale(${n2(s)})"><path d="${icon.path}" fill="${color}"/></g>`;
}

function stackCard(c) {
  const { th } = c;
  const items = config.stack.slice(0, 16);
  let out = heading(c, 40, 52, 'stack', `ls ~/stack | wc -l   ${items.length}`);
  const tile = 120;
  const gap = 16;
  const perRow = 8;
  const x0 = (FULL - (perRow * tile + (perRow - 1) * gap)) / 2;
  items.forEach((item, i) => {
    const x = x0 + (i % perRow) * (tile + gap);
    const y = 84 + Math.floor(i / perRow) * (tile + gap);
    out +=
      `<g class="${c.a('flip', 0.25 + i * 0.14, 0.45)}"><rect x="${x}" y="${y}" width="${tile}" height="${tile}" rx="3" fill="${th.squares[0]}" stroke="${th.border}"/>` +
      iconMarkup(c, item.icon, x + tile / 2 - 22, y + 22, 44, th.squares[0]) +
      c.text(x + tile / 2, y + tile - 20, item.name, { size: 13, weight: 700, anchor: 'middle' }) +
      '</g>';
  });
  return out;
}

function statsCard(c) {
  const { th } = c;
  const s = data.stats;
  const metrics = [
    ['commits', s.commits],
    ['PRs', s.prs],
    ['issues', s.issues],
    ['stars', s.stars],
    ['repos', s.repos],
  ];
  let out = heading(c, 36, 50, 'stats', 'last 12 months');
  const ref = Math.max(1000, ...metrics.map(([, v]) => v));
  const maxBlocks = 8;
  const block = 24;
  const step = 27;
  const base = 296;
  const colW = (HALF - 72) / metrics.length;
  metrics.forEach(([label, v], i) => {
    const cx = 36 + colW * i + colW / 2;
    const blocks = v <= 0 ? 0 : Math.max(1, Math.round((Math.log10(v + 1) / Math.log10(ref + 1)) * maxBlocks));
    const td = 0.3 + i * 0.28;
    if (blocks === 0) {
      out += `<rect x="${n2(cx - block / 2)}" y="${base - block}" width="${block}" height="${block}" rx="2.5" fill="none" stroke="${th.border}" stroke-dasharray="3 3"/>`;
    }
    for (let b = 0; b < blocks; b++) {
      const shade = th.squares[Math.min(4, 2 + Math.floor((b / maxBlocks) * 3))];
      out += `<rect x="${n2(cx - block / 2)}" y="${base - (b + 1) * step + 3}" width="${block}" height="${block}" rx="2.5" fill="${shade}" class="${c.a('drop', td + b * 0.1, 0.45)}"/>`;
    }
    const top = base - Math.max(1, blocks) * step - 10;
    out += c.text(cx, top, fmtNum(v), { size: 20, weight: 700, anchor: 'middle', cls: c.a('rise', td + blocks * 0.1 + 0.2) });
    out += c.text(cx, base + 26, label, { size: 13, fill: th.muted, anchor: 'middle', cls: c.a('fade', td) });
  });
  out += `<rect x="36" y="${base + 6}" width="${HALF - 72}" height="1" fill="${th.border}"/>`;
  return out;
}

function languagesCard(c) {
  const { th } = c;
  const shares = languageShares(data.languages);
  const colors = config.theme.languageColors[c.theme];
  let out = heading(c, 36, 50, 'languages', '1 square = 1%');
  const cell = 22;
  const pitch = 26;
  const gx = 36;
  const gy = 76;
  let idx = 0;
  shares.forEach((sh, si) => {
    for (let k = 0; k < sh.squares; k++, idx++) {
      const x = gx + (idx % 10) * pitch;
      const y = gy + Math.floor(idx / 10) * pitch;
      out += `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2.5" fill="${colors[si % colors.length]}" class="${c.a('pop', 0.3 + idx * 0.026, 0.3)}"/>`;
    }
  });
  for (; idx < 100; idx++) {
    out += `<rect x="${gx + (idx % 10) * pitch}" y="${gy + Math.floor(idx / 10) * pitch}" width="${cell}" height="${cell}" rx="2.5" fill="${th.squares[0]}"/>`;
  }
  const lx = 330;
  shares.forEach((sh, si) => {
    const y = 96 + si * 38;
    const d = 0.4 + si * 0.2;
    out += `<rect x="${lx}" y="${y - 12}" width="14" height="14" rx="2.5" fill="${colors[si % colors.length]}" class="${c.a('pop', d)}"/>`;
    out += c.text(lx + 26, y, sh.name, { size: 15, weight: 700, cls: c.a('slide', d + 0.05) });
    out += c.text(HALF - 36, y, `${sh.squares}%`, { size: 15, fill: th.muted, anchor: 'end', cls: c.a('fade', d + 0.1) });
  });
  if (!shares.length) out += c.text(lx, 100, 'no public code yet', { size: 14, fill: th.muted });
  return out;
}

function streakCard(c) {
  const { th } = c;
  const cal = data.calendar;
  const levels = contributionLevels(cal);
  const { longest, current } = streaks(cal);
  let out = heading(c, 40, 46, 'streak', 'contributions in the last year');
  const pitch = 15;
  const sq = 12;
  const gx = 40;
  const gy = 84;
  const firstDow = cal.length ? new Date(`${cal[0].date}T00:00:00Z`).getUTCDay() : 0;
  const pos = (i) => ({ col: Math.floor((i + firstDow) / 7), row: (i + firstDow) % 7 });
  let lastLabelCol = -9;
  cal.forEach((d, i) => {
    const { col, row } = pos(i);
    const x = gx + col * pitch;
    const y = gy + row * pitch;
    if (d.date.endsWith('-01') || i === 0) {
      if (col - lastLabelCol >= 4 && !(i === 0 && Number(d.date.slice(8)) > 20)) {
        out += c.text(x, gy - 10, MONTHS[Number(d.date.slice(5, 7)) - 1], { size: 11, fill: th.muted });
        lastLabelCol = col;
      }
    }
    out += `<rect x="${x}" y="${y}" width="${sq}" height="${sq}" rx="2" fill="${th.squares[levels[i]]}" class="${c.a('pop', 0.2 + col * 0.028, 0.3)}"/>`;
  });
  if (longest.len > 0) {
    const stepT = Math.min(0.12, 4 / longest.len);
    for (let i = longest.start; i <= longest.end; i++) {
      const { col, row } = pos(i);
      out += `<rect x="${gx + col * pitch - 1}" y="${gy + row * pitch - 1}" width="${sq + 2}" height="${sq + 2}" rx="2.5" fill="${th.squares[4]}" stroke="${th.text}" stroke-opacity=".55" class="${c.a('pop', 2.0 + (i - longest.start) * stepT, 0.25)}"/>`;
    }
  }
  // Legend
  const ly = gy + 7 * pitch + 24;
  out += c.text(gx, ly, 'Less', { size: 11, fill: th.muted });
  th.squares.forEach((col, k) => (out += `<rect x="${gx + 36 + k * 15}" y="${ly - 10}" width="12" height="12" rx="2" fill="${col}"/>`));
  out += c.text(gx + 36 + 5 * 15 + 6, ly, 'More', { size: 11, fill: th.muted });
  out += `<rect x="${gx + 200}" y="${ly - 10}" width="12" height="12" rx="2.5" fill="${th.squares[4]}" stroke="${th.text}" stroke-opacity=".55"/>`;
  out += c.text(gx + 220, ly, 'longest streak', { size: 11, fill: th.muted });

  const sx = 900;
  const blocks = [
    ['total contributions', fmtNum(data.totalContributions), cal.length ? `${fmtDate(cal[0].date, true)} - ${fmtDate(cal.at(-1).date, true)}` : ''],
    ['current streak', `${current.len} day${current.len === 1 ? '' : 's'}`, current.len ? fmtRange(cal[current.start].date, cal[current.end].date) : 'starts with the next commit'],
    ['longest streak', `${longest.len} day${longest.len === 1 ? '' : 's'}`, longest.len ? fmtRange(cal[longest.start].date, cal[longest.end].date) : '-'],
  ];
  blocks.forEach(([label, value, sub], i) => {
    const y = 54 + i * 72;
    const d = 0.6 + i * 0.3;
    out += `<rect x="${sx}" y="${y - 10}" width="10" height="10" rx="2" fill="${th.squares[i === 2 ? 4 : 3]}" class="${c.a('pop', d)}"/>`;
    out += c.text(sx + 18, y, label, { size: 13, fill: th.muted, cls: c.a('fade', d) });
    out += c.text(sx, y + 28, value, { size: 24, weight: 700, cls: c.a('rise', d + 0.1) });
    out += c.text(sx, y + 47, sub, { size: 12, fill: th.muted, cls: c.a('fade', d + 0.2) });
  });
  return out;
}

function projectsHeadingCard(c) {
  let out = heading(c, 40, 52, 'projects', 'ls ~/repos --pinned');
  for (let i = 0; i < 12; i++) {
    out += `<rect x="${1240 - 12 - i * 16}" y="40" width="12" height="12" rx="2" fill="${c.th.squares[i % 5]}" class="${c.a('pop', 0.2 + (11 - i) * 0.06)}"/>`;
  }
  return out;
}

function projectCard(c, p, index) {
  const { th } = c;
  let out = '';
  const d0 = 0.2 + index * 0.15;
  [0, 1, 2, 3].forEach((k) => {
    out += `<rect x="${32 + (k % 2) * 11}" y="${34 + Math.floor(k / 2) * 11}" width="9" height="9" rx="1.5" fill="${th.squares[k === 0 ? 3 : k === 3 ? 4 : 2]}" class="${c.a('pop', d0 + k * 0.08)}"/>`;
  });
  out += c.text(66, 53, p.name, { size: 21, weight: 700, cls: c.a('slide', d0 + 0.2) });
  wrap(p.description, 60, 2).forEach((line, i) => {
    out += c.text(32, 96 + i * 24, line, { size: 15, fill: th.muted, cls: c.a('fade', d0 + 0.35 + i * 0.1) });
  });
  const by = 170;
  out += `<rect x="32" y="${by - 11}" width="12" height="12" rx="2" fill="${th.squares[3]}" class="${c.a('pop', d0 + 0.6)}"/>`;
  out += c.text(52, by, p.language, { size: 14, cls: c.a('fade', d0 + 0.6) });
  let tx = 52 + p.language.length * 8.4 + 22;
  (p.tags ?? []).slice(0, 3).forEach((tag, i) => {
    const w = tag.length * 7.8 + 20;
    if (tx + w > HALF - 28) return;
    out +=
      `<g class="${c.a('pop', d0 + 0.75 + i * 0.1)}"><rect x="${n2(tx)}" y="${by - 17}" width="${n2(w)}" height="24" rx="3" fill="${th.squares[0]}" stroke="${th.border}"/>` +
      c.text(tx + w / 2, by, tag, { size: 13, fill: th.muted, anchor: 'middle' }) +
      '</g>';
    tx += w + 8;
  });
  out += c.text(HALF - 32, 53, '->', { size: 16, fill: th.muted, anchor: 'end', cls: c.a('fade', d0 + 0.3) });
  return out;
}

function linkCard(c, link, index) {
  const d = 0.2 + index * 0.18;
  return (
    `<g class="${c.a('pop', d)}">${iconMarkup(c, link.icon, 30, 29, 30, c.th.bg)}</g>` +
    c.text(78, 54, link.label, { size: 22, weight: 700, cls: c.a('slide', d + 0.1) }) +
    `<rect x="${300 - 32}" y="38" width="10" height="10" rx="2" fill="${c.th.squares[3]}" class="${c.a('pop', d + 0.25)}"/>`
  );
}

function footerCard(c) {
  const { th } = c;
  let out = c.text(40, 52, [{ t: '$ ', fill: c.accentText, weight: 700 }, { t: 'git push origin main' }], { size: 17, cls: c.a('slide', 0.1) });
  const n = 60;
  const pitch = 19.6;
  for (let i = 0; i < n; i++) {
    const x = 40 + i * pitch;
    out += `<rect x="${n2(x)}" y="74" width="15" height="15" rx="2.5" fill="${th.squares[0]}"/>`;
    out += `<rect x="${n2(x)}" y="74" width="15" height="15" rx="2.5" fill="${th.squares[i % 9 === 8 ? 4 : 3]}" class="${c.a('pop', 0.6 + i * 0.04, 0.25)}"/>`;
  }
  out += c.text(40, 124, `Writing objects: 100% (${n}/${n}), done.`, { size: 13, fill: th.muted, cls: c.a('fade', 0.6 + n * 0.04) });
  out += c.text(40, 152, 'Everything up-to-date', { size: 17, weight: 700, fill: c.accentText, cls: c.a('rise', 0.9 + n * 0.04) });
  return out;
}

// ---------- assemble ----------

async function finish({ c, w, h, alt, body, usesData }) {
  let label = '';
  if (usesData && sample) {
    label =
      `<rect x="${w - 118}" y="20" width="9" height="9" rx="2" fill="${c.th.squares[3]}"/>` +
      c.text(w - 24, 29, 'Sample data', { size: 12, fill: c.th.muted, anchor: 'end' });
  }
  const chars = [...c.chars];
  const faces = (await Promise.all([...c.weights].sort().map((w8) => fontFace(w8, chars)))).join('');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(alt)}">` +
    `<title>${esc(alt)}</title>` +
    `<style>${faces}text{font-family:JBM,ui-monospace,SFMono-Regular,Menlo,monospace}${c.anim.css()}` +
    `@media (prefers-reduced-motion:reduce){.a,.sweep{animation:none!important}.sweep{opacity:0}}</style>` +
    `<rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" fill="${c.th.bg}" stroke="${c.th.border}"/>` +
    body +
    label +
    '</svg>\n'
  );
}

const levels = await avatarLevels();
const { longest, current } = streaks(data.calendar);
const shares = languageShares(data.languages);
const s = data.stats;

// Each card: file name, size, loop length, alt text, builder.
const CARDS = [
  { name: 'header', w: FULL, h: 420, T: 13, alt: `${config.fullName}: ${config.role}. ${config.location}.`, build: (c) => headerCard(c, levels) },
  { name: 'about', w: FULL, h: 100 + (config.about.length - 1) * 42 + 44, T: 12, alt: `About: ${config.about.map((r) => `${r.message} (${r.date})`).join('; ')}`, build: aboutCard },
  { name: 'stack', w: FULL, h: 84 + Math.ceil(Math.min(16, config.stack.length) / 8) * 136 + 20, T: 12, alt: `Stack: ${config.stack.map((t) => t.name).join(', ')}`, build: stackCard },
  { name: 'stats', w: HALF, h: 350, T: 12, usesData: true, alt: `GitHub stats, last 12 months: ${s.commits} commits, ${s.prs} pull requests, ${s.issues} issues, ${s.stars} stars, ${s.repos} public repos`, build: statsCard },
  { name: 'languages', w: HALF, h: 350, T: 12, usesData: true, alt: `Languages: ${shares.map((x) => `${x.name} ${x.squares}%`).join(', ')}`, build: languagesCard },
  { name: 'streak', w: FULL, h: 278, T: 13, usesData: true, alt: `${data.totalContributions} contributions in the last year. Current streak ${current.len} days, longest streak ${longest.len} days`, build: streakCard },
  { name: 'projects', w: FULL, h: 84, T: 11, alt: 'Projects', build: projectsHeadingCard },
  ...config.projects.slice(0, 4).map((p, i) => ({ name: `project-${i + 1}`, w: HALF, h: 210, T: 12, alt: `${p.name}: ${p.description}`, url: p.url, build: (c) => projectCard(c, p, i) })),
  ...config.links.slice(0, 4).map((l, i) => ({ name: `link-${l.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, w: 300, h: 88, T: 10, alt: l.label, url: l.url, build: (c) => linkCard(c, l, i) })),
  { name: 'footer', w: FULL, h: 180, T: 11, alt: 'git push origin main: Everything up-to-date', build: footerCard },
];

await mkdir(cardsDir, { recursive: true });
for (const f of await readdir(cardsDir)) if (f.endsWith('.svg')) await rm(join(cardsDir, f));

// Content hash per file: README image URLs change whenever a card changes, so
// GitHub's CDN and browsers can't keep showing a stale version.
const versions = {};
for (const card of CARDS) {
  for (const theme of THEMES) {
    const c = makeCtx(theme, card.T);
    const svg = await finish({ c, w: card.w, h: card.h, alt: card.alt, body: card.build(c), usesData: card.usesData });
    await writeFile(join(cardsDir, `${card.name}-${theme}.svg`), svg);
    versions[`${card.name}-${theme}`] = sha(svg).slice(0, 10);
  }
}

// ---------- README ----------

const byName = Object.fromEntries(CARDS.map((card) => [card.name, card]));
const pic = (name, width) => {
  const card = byName[name];
  const img =
    `<picture><source media="(prefers-color-scheme: dark)" srcset="${RAW_BASE}/${name}-dark.svg?v=${versions[`${name}-dark`]}">` +
    `<img src="${RAW_BASE}/${name}-light.svg?v=${versions[`${name}-light`]}" width="${width}" alt="${esc(card.alt)}"></picture>`;
  return card.url ? `<a href="${esc(card.url)}">${img}</a>` : img;
};

// Rows of the page, shared with the local preview.
const layout = [
  [['header', '100%']],
  [['about', '100%']],
  [['stack', '100%']],
  [['stats', '49%'], ['languages', '49%']],
  [['streak', '100%']],
  [['projects', '100%']],
  ...[0, 2].map((i) => CARDS.filter((card) => card.name.startsWith('project-')).slice(i, i + 2).map((card) => [card.name, '49%'])).filter((r) => r.length),
  CARDS.filter((card) => card.name.startsWith('link-')).map((card) => [card.name, '23%']),
  [['footer', '100%']],
];

const readme =
  `<!-- Generated by profile/render.mjs from profile/config.json. Edit the config, not this file. -->\n\n` +
  layout.map((row) => `<p align="center">\n${row.map(([name, width]) => pic(name, width)).join('\n')}\n</p>`).join('\n\n') +
  '\n';
await writeFile(join(root, 'README.md'), readme);
await mkdir(join(here, 'data'), { recursive: true });
await writeFile(join(here, 'data', 'layout.json'), JSON.stringify({ layout, alts: Object.fromEntries(CARDS.map((card) => [card.name, card.alt])) }, null, 2));

console.log(`Rendered ${CARDS.length * 2} cards (${sample ? 'sample data' : `GitHub data from ${real.fetchedAt}`}) and README.md.`);
