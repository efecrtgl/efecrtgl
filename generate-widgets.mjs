// Generates self-hosted SVG widgets for the profile README.
// Usage:  node scripts/generate-widgets.mjs            (live, uses the GitHub API)
//         node scripts/generate-widgets.mjs --fixture scripts/fixture.json   (offline)
// Env:    GITHUB_USER (default efecrtgl), GITHUB_TOKEN (recommended, avoids rate limits)
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const USER = process.env.GITHUB_USER || 'efecrtgl';
const TOKEN = process.env.GITHUB_TOKEN || '';
const fixtureIdx = process.argv.indexOf('--fixture');
const FIXTURE = fixtureIdx > -1 ? process.argv[fixtureIdx + 1] : null;
const OUT = new URL('../assets/', import.meta.url);

const COLORS = {
  JavaScript: '#f1e05a', Rust: '#dea584', EJS: '#c2365f', CSS: '#8d5fd3', 'C#': '#3fb950',
  SQL: '#e38c00', Lua: '#6d7cff', Batchfile: '#c1f12e', Razor: '#7c5cf0', HTML: '#e34c26',
  TypeScript: '#3178c6', Python: '#3572a5', Shell: '#89e051', Other: '#4b5565',
};
const colorOf = (n) => COLORS[n] || '#8aa4ff';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const FONT = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";
const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

async function gh(path, body) {
  const res = await fetch(`https://api.github.com${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'profile-widgets', ...(TOKEN && { Authorization: `Bearer ${TOKEN}` }), ...(body && { 'Content-Type': 'application/json' }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${path} -> ${res.status}`);
  return res.json();
}

async function loadData() {
  if (FIXTURE) return JSON.parse(await readFile(FIXTURE, 'utf8'));
  const user = await gh(`/users/${USER}`);
  const list = await gh(`/users/${USER}/repos?per_page=100&type=owner`);
  const repos = {}; let lastPush = '';
  for (const r of list.filter((r) => !r.fork)) {
    repos[r.name] = await gh(`/repos/${USER}/${r.name}/languages`);
    if (r.pushed_at > lastPush) lastPush = r.pushed_at;
  }
  let days = null;
  try {
    const q = `query($l:String!){user(login:$l){contributionsCollection{contributionCalendar{totalContributions weeks{contributionDays{date contributionCount}}}}}}`;
    const j = await gh('/graphql', { query: q, variables: { l: USER } });
    const cal = j.data.user.contributionsCollection.contributionCalendar;
    days = { total: cal.totalContributions, weeks: cal.weeks.map((w) => w.contributionDays.map((d) => d.contributionCount)) };
  } catch (e) { console.warn('contribution calendar skipped:', e.message); }
  return { user: { login: USER, created_at: user.created_at, public_repos: user.public_repos }, repos, lastPush, days };
}

const card = (w, h, title, inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(title)}">
  <title>${esc(title)}</title>
  <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0b0f14"/><stop offset="1" stop-color="#151b28"/></linearGradient>
  <linearGradient id="ac" x1="0" x2="1"><stop offset="0" stop-color="#8aa4ff"/><stop offset="1" stop-color="#5eead4"/></linearGradient></defs>
  <rect width="${w}" height="${h}" rx="14" fill="url(#bg)"/><rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="13.5" fill="none" stroke="#fff" stroke-opacity=".08"/>
  <text x="24" y="34" font-family="${MONO}" font-size="13" fill="#7d8aa3" letter-spacing=".6">${esc(title.toUpperCase())}</text>
  <rect x="24" y="43" width="28" height="2.5" rx="1.25" fill="url(#ac)"/>
  ${inner}
</svg>`;

function languagesSvg(data) {
  const tot = {};
  for (const l of Object.values(data.repos)) for (const [k, v] of Object.entries(l)) tot[k] = (tot[k] || 0) + v;
  const sum = Object.values(tot).reduce((a, b) => a + b, 0) || 1;
  let rows = Object.entries(tot).sort((a, b) => b[1] - a[1]);
  const top = rows.slice(0, 6); const rest = rows.slice(6).reduce((a, [, v]) => a + v, 0);
  if (rest) top.push(['Other', rest]);
  const W = 520, BAR = W - 48; let x = 24, bar = '';
  top.forEach(([n, v], i) => {
    const w = Math.max((v / sum) * BAR, 2);
    bar += `<rect x="${x.toFixed(1)}" y="64" width="${w.toFixed(1)}" height="10" fill="${colorOf(n)}" ${i === 0 ? 'rx="5"' : ''}/>`; x += w;
  });
  const clip = `<clipPath id="c"><rect x="24" y="64" width="${BAR}" height="10" rx="5"/></clipPath>`;
  let legend = '';
  top.forEach(([n, v], i) => {
    const cx = 24 + (i % 2) * 240, cy = 104 + Math.floor(i / 2) * 28;
    legend += `<circle cx="${cx + 5}" cy="${cy - 4}" r="5" fill="${colorOf(n)}"/><text x="${cx + 18}" y="${cy}" font-family="${FONT}" font-size="14" fill="#e6ebf5">${esc(n)}</text><text x="${cx + 200}" y="${cy}" text-anchor="end" font-family="${MONO}" font-size="13" fill="#8b96ab">${((v / sum) * 100).toFixed(1)}%</text>`;
  });
  const H = 104 + Math.ceil(top.length / 2) * 28 + 6;
  return card(W, H, 'Languages across my repos', `${clip}<g clip-path="url(#c)">${bar.replace(/ rx="5"/g, '')}</g>${legend}`);
}

function overviewSvg(data) {
  const repos = Object.keys(data.repos).length;
  const langs = new Set(Object.values(data.repos).flatMap((l) => Object.keys(l))).size;
  const bytes = Object.values(data.repos).flatMap((l) => Object.values(l)).reduce((a, b) => a + b, 0);
  const years = ((Date.now() - new Date(data.user.created_at)) / 31557600000).toFixed(1);
  const kb = bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.round(bytes / 1e3)} KB`;
  const items = [[repos, 'own repositories'], [langs, 'languages'], [kb, 'of source code'], [years, 'years on GitHub']];
  const body = items.map(([v, l], i) => {
    const cx = 24 + (i % 2) * 150, cy = 92 + Math.floor(i / 2) * 62;
    return `<text x="${cx}" y="${cy}" font-family="${FONT}" font-size="30" font-weight="700" fill="#f2f5fa">${esc(v)}</text><text x="${cx}" y="${cy + 20}" font-family="${FONT}" font-size="12.5" fill="#8b96ab">${esc(l)}</text>`;
  }).join('');
  return card(330, 220, 'Overview', body);
}

function activitySvg(data) {
  if (!data.days) return null;
  const weeks = data.days.weeks.slice(-53), cell = 11, gap = 3, W = 24 + weeks.length * (cell + gap) + 21;
  const max = Math.max(1, ...weeks.flat());
  const lvl = (n) => (n === 0 ? '#1b2231' : ['#1f4b4a', '#2a7f78', '#3fb8ab', '#5eead4'][Math.min(3, Math.ceil((n / max) * 4) - 1)]);
  let g = '';
  weeks.forEach((w, i) => w.forEach((n, j) => { g += `<rect x="${24 + i * (cell + gap)}" y="${62 + j * (cell + gap)}" width="${cell}" height="${cell}" rx="2.5" fill="${lvl(n)}"><title>${n} contributions</title></rect>`; }));
  return card(W, 62 + 7 * (cell + gap) + 22, `${data.days.total} contributions in the last year`, g);
}

await mkdir(OUT, { recursive: true });
const data = await loadData();
const files = { 'languages.svg': languagesSvg(data), 'overview.svg': overviewSvg(data), 'activity.svg': activitySvg(data) };
for (const [name, svg] of Object.entries(files)) {
  if (svg) { await writeFile(new URL(name, OUT), svg); console.log('wrote assets/' + name); }
  else console.log('skipped assets/' + name + ' (no data; existing file kept)');
}
