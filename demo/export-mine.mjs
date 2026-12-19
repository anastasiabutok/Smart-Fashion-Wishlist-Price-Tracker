// Makes demo/mine/ (public: it is committed and shown in the demo) from your own app: chosen products
// with their photos and price history. Not copied: email address, sizes, targets, codes, notes or keys.
// Run: node demo/export-mine.mjs, then: npm run build:demo
import { execFileSync } from 'node:child_process';
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
// In the order shown. Every ninth one is large on the page.
const PICK = [
  118, 262, 430, 82, 228, 507, 24, 47, 187,
  44, 93, 283, 86, 99, 238, 50, 20, 416,
  380, 85, 16, 316, 61, 209, 177, 443, 22,
  43, 48, 87, 288, 368, 101, 15, 183, 208,
  227, 317, 353, 159, 410, 199, 529, 500, 530,
  505, 460, 463, 102, 66,
];
// "ROMY PEBBLED TOTE" -> "Romy Pebbled Tote"
const calm = (name) => (/[a-z]/.test(name) ? name : name.toLowerCase().replace(/(^|[\s/-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\bId\b/g, 'ID'));
const TARGETS = { 262: 10000, 430: 6500, 228: 7000, 82: 6500 }; // sample targets, not yours
const WATCHED = [262, 187];

const db = new DatabaseSync(`${root}/data.sqlite`, { readOnly: true });
const all = (sql, ...a) => db.prepare(sql).all(...a);
const last = all('select max(date) d from price_history')[0].d;
const ago = (date) => Math.round((Date.parse(last) - Date.parse(date)) / 86400000);

await rm(`${root}/demo/mine`, { recursive: true, force: true });
await mkdir(`${root}/demo/mine/photos`, { recursive: true });
const products = [];
for (const id of PICK) {
  const i = all('select * from items where id = ?', id)[0];
  if (!i) { console.log('missing', id); continue; }
  const photo = /^\/uploads\/([\w.]+)$/.exec(i.image_url ?? '')?.[1];
  if (photo) execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '78', '-Z', '1100', `${root}/uploads/${photo}`, '--out', `${root}/demo/mine/photos/${id}.jpg`], { stdio: 'ignore' });
  const cache = all('select entry from google_cache where item_id = ?', id)[0];
  const strip = ({ go, ...r }) => r; // lookup tokens only work in your own app
  const entry = cache && JSON.parse(cache.entry);
  products.push({
    brand: i.brand, name: calm(i.name), color: i.color, image: photo ? `/demo/photos/${id}.jpg` : null, target: TARGETS[id], watched: WATCHED.includes(id),
    src: all('select * from sources where item_id = ?', id).map((s) => [s.shop, s.price, { url: s.url, usual: s.regular_price, stock: s.availability ?? 'available', was: all('select date, price from price_history where source_id = ? order by date, id', s.id).map((h) => [ago(h.date), h.price]) }]),
    compare: entry ? { ...entry, results: entry.results.map(strip), similar: (entry.similar ?? []).map(strip), other_colours: (entry.other_colours ?? []).map(strip) } : null,
  });
}
await writeFile(`${root}/demo/mine/data.js`, `// Made by demo/export-mine.mjs from your own app on ${last}.\nexport { shopHome } from './shops.js';\nexport const CODES = []; // sample codes would change real prices\nexport const REAL = true;\nexport const PRODUCTS = ${JSON.stringify(products, null, 1)};\n`);
await cp(`${root}/demo/shops.js`, `${root}/demo/mine/shops.js`);
console.log(`${products.length} products, ${products.filter((p) => p.compare).length} with a saved comparison`);
