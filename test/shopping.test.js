import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseShoppingResults, shopName } from '../src/shopping.js';
import { openDb, createStore } from '../src/db.js';
import { createApp } from '../src/server.js';

// A Google Shopping response in SerpApi's format (made-up offers for a Coach Brooklyn 39).
const shopping = JSON.parse(readFileSync(new URL('./fixtures/serpapi-shopping.json', import.meta.url), 'utf8'));
const noShopPages = () => new Response('<html></html>', { status: 200 });

test('reads shop, price, link and photo from Google Shopping results, in CZK', async () => {
  const r = await parseShoppingResults(shopping, { ratesFn: async () => ({ EUR: 24.36 }) });
  assert.deepEqual(r.map((x) => [x.shop, x.price]), [['Farfetch', 9800], ['Mytheresa', 10450], ['Zalando', 8990], ['Answear', 10399], ['Hodinky365', 4990], ['Some Shop', 2990], ['Farfetch', 9800], ['Vitkac', 9476]]);
  const vitkac = r.find((x) => x.shop === 'Vitkac');
  assert.deepEqual([vitkac.foreign_price, vitkac.foreign_currency], [389, 'EUR'], 'a euro price is converted and remembered');
  assert.equal(r[0].url, 'https://www.farfetch.com/cz/shopping/women/coach-brooklyn-39-item-1.aspx', 'the shop link when Google gives one');
  assert.equal(r[1].url, 'https://www.google.com/shopping/product/2', 'otherwise the Google offer page');
  assert.ok(r.every((x) => x.via === 'Google Shopping'));
  const noRate = await parseShoppingResults(shopping, { ratesFn: async () => null });
  assert.ok(!noRate.some((x) => x.shop === 'Vitkac'), 'no rate: left out rather than shown with a wrong price');
  assert.equal(shopName('ZALANDO.cz'), 'Zalando');
  assert.equal(shopName('Hodinky365'), 'Hodinky365');
});

async function app(t, fetchFn, key) {
  const before = process.env.SERPAPI_KEY;
  if (key) process.env.SERPAPI_KEY = key; else delete process.env.SERPAPI_KEY;
  t.after(() => { if (before === undefined) delete process.env.SERPAPI_KEY; else process.env.SERPAPI_KEY = before; });
  const server = http.createServer(createApp(createStore(openDb(':memory:')), { uploadDir: mkdtempSync(join(tmpdir(), 'shop-')), fetchFn, ratesFn: async () => ({ EUR: 24.36 }) }));
  await new Promise((r) => server.listen(0, r));
  t.after(() => server.close());
  return (method, path, body) => fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, { method, headers: { 'content-type': 'application/json', 'x-profile': 'nasta' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: await r.json() }));
}
const brooklyn = { name: 'Kožená kabelka Coach Brooklyn Shoulder Bag 39', brand: 'Coach', color: 'hnědá', sources: [{ shop: 'Answear', price: 10399, url: 'https://answear.cz/p/kozena-kabelka-coach-brooklyn-shoulder-bag-39-hneda-barva-1' }] };

test('Compare prices adds Google Shopping shops, with the same checks as everywhere else', async (t) => {
  const asked = [];
  const call = await app(t, async (u) => {
    asked.push(String(u));
    return String(u).startsWith('https://serpapi.com/') ? new Response(JSON.stringify(shopping), { status: 200 }) : noShopPages();
  }, 'test-key');
  const item = (await call('POST', 'items', brooklyn)).json;
  const r = (await call('POST', `items/${item.id}/search-other-shops`)).json;
  assert.equal(r.google_shopping, true);
  const google = r.shops.find((s) => s.shop === 'Google Shopping');
  // Farfetch: same bag, brown, once. Answear: already on the product. Brooklyn 28: other model.
  // Watch: other product type. No brand in the title, or no link: left out. Vitkac's euro price is
  // converted (389 € × 24.36); its title names no colour, so it is a possible match, not 'same colour'.
  assert.deepEqual(google.results.map((x) => [x.shop, x.price, x.same_colour]), [['Vitkac', 9476, false], ['Farfetch', 9800, true]]);
  assert.deepEqual(google.other_colours.map((x) => [x.shop, x.price]), [['Mytheresa', 10450]], 'black is listed apart');
  const serp = new URL(asked.find((u) => u.startsWith('https://serpapi.com/')));
  assert.deepEqual([serp.searchParams.get('engine'), serp.searchParams.get('gl'), serp.searchParams.get('q')], ['google_shopping', 'cz', 'coach brooklyn 39']);
  assert.equal(asked.filter((u) => u.startsWith('https://serpapi.com/')).length, 1, 'one Google search when it finds the model');

  const added = (await call('POST', `items/${item.id}/sources`, { shop: 'Farfetch', price: 9800, url: google.results[1].url })).json;
  assert.deepEqual(added.sources.map((s) => [s.shop, s.price, Boolean(s.cheapest)]), [['Farfetch', 9800, true], ['Answear', 10399, false]]);
});

test('without a key Google Shopping is skipped; a SerpApi error is shown without the key', async (t) => {
  const asked = [];
  const call = await app(t, async (u) => { asked.push(String(u)); return noShopPages(); });
  const item = (await call('POST', 'items', brooklyn)).json;
  const r = (await call('POST', `items/${item.id}/search-other-shops`)).json;
  assert.equal(r.google_shopping, false);
  assert.ok(!r.shops.some((s) => s.shop === 'Google Shopping'));
  assert.ok(!asked.some((u) => u.includes('serpapi.com')));
});

test('a SerpApi problem (used-up searches, wrong key) is explained, never with the key in it', async (t) => {
  const call = await app(t, async (u) => (String(u).includes('serpapi.com')
    ? new Response(JSON.stringify({ error: 'Invalid API key. Your API key should be here: secret-123' }), { status: 401 })
    : noShopPages()), 'secret-123');
  const item = (await call('POST', 'items', brooklyn)).json;
  const google = (await call('POST', `items/${item.id}/search-other-shops`)).json.shops.find((s) => s.shop === 'Google Shopping');
  assert.match(google.error, /Invalid API key/);
  assert.ok(!google.error.includes('secret-123'));
});
