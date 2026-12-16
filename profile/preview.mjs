// Local preview: README.md in light and dark, side by side, at GitHub's README width.
// node profile/preview.mjs  ->  http://localhost:4173
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';

const ROOT = new URL('../', import.meta.url);
const PORT = Number(process.env.PORT) || 4173;
const TYPES = { '.svg': 'image/svg+xml', '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png' };

async function page() {
  const readme = (await readFile(new URL('README.md', ROOT), 'utf8')).replace(/<source[^>]*>/g, '');
  const theme = (mode) => readme.replaceAll('-light.svg', `-${mode}.svg`);
  return `<!doctype html><html><head><meta charset="utf-8"><title>Profile README preview</title><style>
  body{margin:0;font:14px -apple-system,Segoe UI,Helvetica,Arial,sans-serif;display:flex;flex-wrap:wrap;gap:0}
  section{flex:1 1 860px;padding:24px 0 48px}
  section.light{background:#fff;color:#1f2328}
  section.dark{background:#0d1117;color:#e6edf3}
  h2{max-width:830px;margin:0 auto 12px;font-size:13px;opacity:.6;font-weight:600;text-transform:uppercase;letter-spacing:.08em}
  article{max-width:830px;box-sizing:border-box;margin:0 auto;padding:32px;border:1px solid #d1d9e0;border-radius:6px}
  .dark article{border-color:#3d444d}
  article p{margin:0 0 16px}
  img{max-width:100%;vertical-align:middle}
  </style></head><body>
  <section class="light"><h2>Light, README width (830px)</h2><article>${theme('light')}</article></section>
  <section class="dark"><h2>Dark, README width (830px)</h2><article>${theme('dark')}</article></section>
  </body></html>`;
}

createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/') {
      res.writeHead(200, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-store' });
      return res.end(await page());
    }
    if (!path.startsWith('/profile/') || path.includes('..')) throw new Error('not found');
    const body = await readFile(new URL('.' + path, ROOT));
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
}).listen(PORT, () => console.log(`preview: http://localhost:${PORT}`));
