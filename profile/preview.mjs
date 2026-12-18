// Local preview: the README layout in light and dark, side by side, at GitHub's README width.
// Run `npm run render` first, then `npm run preview` and open http://localhost:4400.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 4400);

const COLUMNS = {
  light: { page: '#ffffff', box: '#ffffff', border: '#d1d9e0', text: '#1f2328' },
  dark: { page: '#0d1117', box: '#0d1117', border: '#3d444d', text: '#f0f6fc' },
};

async function page() {
  const { layout, alts } = JSON.parse(await readFile(join(here, 'data', 'layout.json'), 'utf8'));
  const column = (theme) => {
    const c = COLUMNS[theme];
    const rows = layout
      .map((row) => `<p>${row.map(([name, width]) => `<img src="/cards/${name}-${theme}.svg" style="width:${width}" alt="${alts[name].replace(/"/g, '&quot;')}">`).join(' ')}</p>`)
      .join('');
    return `<section style="background:${c.page};color:${c.text}"><h2>${theme}</h2><div class="box" style="background:${c.box};border-color:${c.border}">${rows}</div></section>`;
  };
  return `<!doctype html><html><head><meta charset="utf-8"><title>Profile cards preview</title><style>
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;display:flex;flex-wrap:wrap}
section{flex:1 1 900px;padding:24px;box-sizing:border-box;min-height:100vh}
h2{font-size:14px;font-weight:600;margin:0 auto 12px;max-width:870px;text-transform:uppercase;letter-spacing:.08em;opacity:.7}
.box{max-width:870px;margin:0 auto;border:1px solid;border-radius:6px;padding:24px;box-sizing:border-box}
p{text-align:center;margin:0 0 8px}img{vertical-align:top}
</style></head><body>${column('dark')}${column('light')}</body></html>`;
}

createServer(async (req, res) => {
  try {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(await page());
    }
    const file = normalize(join(here, url));
    if (!file.startsWith(join(here, 'cards')) || extname(file) !== '.svg') throw new Error('not found');
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, () => console.log(`Preview at http://localhost:${port}`));
