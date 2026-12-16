// Checks every card: parses as SVG (librsvg via sharp), has a <title>, no scripts or outside files,
// keeps a reduced-motion rule, and has a light and a dark version.
import { readdir, readFile } from 'node:fs/promises';
import sharp from 'sharp';

const dir = new URL('cards/', import.meta.url);
const files = (await readdir(dir)).filter((f) => f.endsWith('.svg')).sort();
let bad = 0;
for (const f of files) {
  const svg = await readFile(new URL(f, dir), 'utf8');
  const problems = [];
  try {
    await sharp(Buffer.from(svg)).png().toBuffer();
  } catch (e) {
    problems.push('does not parse: ' + e.message);
  }
  if (!/<title>[^<]+<\/title>/.test(svg)) problems.push('no <title>');
  if (/<script|on[a-z]+="|<foreignObject/i.test(svg)) problems.push('script or event handler');
  if (/(href|src)="(?!#|data:)|url\((?!#|data:)/.test(svg)) problems.push('outside file reference');
  if (!svg.includes('prefers-reduced-motion')) problems.push('no reduced-motion rule');
  const twin = f.endsWith('-light.svg') ? f.replace('-light', '-dark') : f.replace('-dark', '-light');
  if (!files.includes(twin)) problems.push('missing ' + twin);
  if (problems.length) bad++;
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${f} (${(svg.length / 1024).toFixed(0)} KB)${problems.length ? ': ' + problems.join('; ') : ''}`);
}
console.log(bad ? `\n${bad} card(s) failed` : `\nall ${files.length} cards valid`);
process.exit(bad ? 1 : 0);
