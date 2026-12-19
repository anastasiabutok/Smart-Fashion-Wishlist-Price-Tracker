// Builds the public demo into dist/: static files only, from the list below. The server, the database,
// uploaded photos and .env are never copied. Run: npm run build:demo
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist');
// --mine: real products from demo/mine/ (see export-mine.mjs). Without it: made-up products with free
// Unsplash photos.
const mine = process.argv.includes('--mine');
const data = mine ? 'demo/mine/data.js' : 'demo/data.js';
const { PRODUCTS } = await import(`../${data}`);

const FILES = {
  'public/app.js': 'app.js', 'public/icon.svg': 'icon.svg', 'public/sw.js': 'sw.js', 'demo/theme.css': 'styles.css',
  // app.js loads /delivery.js; the shared logic loads ../public/delivery.js.
  'public/delivery.js': ['delivery.js', 'public/delivery.js'],
  'src/pricing.js': 'src/pricing.js', 'src/match.js': 'src/match.js', 'src/text.js': 'src/text.js', 'src/alerts.js': 'src/alerts.js',
  'demo/start.js': 'demo/start.js', 'demo/api.js': 'demo/api.js', 'demo/shops.js': 'demo/shops.js', [data]: 'demo/data.js',
};

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
for (const [from, to] of Object.entries(FILES)) for (const t of [to].flat()) await cp(join(root, from), join(out, t));
if (mine) await cp(join(root, 'demo/mine/photos'), join(out, 'demo/photos'), { recursive: true });
const people = [...new Set(PRODUCTS.filter((p) => p.photo).map((p) => p.photo[1]))].sort();
const credits = people.map((by) => `<a href="https://unsplash.com/@${by}" target="_blank" rel="noopener">${by}</a>`).join(', ');
let html = await readFile(join(root, 'demo/index.html'), 'utf8');
if (mine) html = html.replace('Demo with made-up products and prices.', 'Demo with prices recorded in December 2026.').replace(/  <footer>.*<\/footer>\n/, '');
await writeFile(join(out, 'index.html'), html.replace('<!-- credits -->', credits));
await writeFile(join(out, '_headers'), '/*\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n  Referrer-Policy: no-referrer\n');
console.log(`Demo built in dist/ (${PRODUCTS.length} sample products)`);
