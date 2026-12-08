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
  assert.deepEqual([serp.searchParams.get('engine'), serp.searchParams.get('gl'), serp.searchParams.get('q')], ['google_shopping', 'cz', 'Coach Brooklyn Shoulder Bag 39'], 'the product name as the brand writes it, without Czech describing words');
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

test('Google results must name the same product type, carry the model number or style code, and be new', async (t) => {
  const json = { shopping_results: [
    { title: 'Tory Burch Women\'s Miller Wedge', source: 'StyleMe', price: '7 047 Kč', extracted_price: 7047, product_link: 'https://www.google.com/shopping/product/a' },
    { title: 'Tory Burch Miller Reversible Belt Black', source: 'Belt Shop', price: '4 100 Kč', extracted_price: 4100, product_link: 'https://www.google.com/shopping/product/b' },
    { title: 'Tory Burch Miller Reversible Belt - used', source: 'eBay', price: '1 500 Kč', extracted_price: 1500, product_link: 'https://www.google.com/shopping/product/c' },
    { title: 'Tory Burch 拖鞋 MILLER 全新【二手】', source: 'ZenLuxe.jp', price: '5 134 Kč', extracted_price: 5134, product_link: 'https://www.google.com/shopping/product/d' },
    { title: 'Tory Burch Miller Reversible', source: 'Unknown Type Shop', price: '3 900 Kč', extracted_price: 3900, product_link: 'https://www.google.com/shopping/product/e' },
  ] };
  const call = await app(t, async (u) => (String(u).includes('serpapi.com') ? new Response(JSON.stringify(json), { status: 200 }) : new Response('<html></html>', { status: 200 })), 'test-key');
  const belt = (await call('POST', 'items', { name: 'Oboustranný kožený pásek Tory Burch 1" Miller Reversible', brand: 'Tory Burch', color: 'černá', sources: [{ shop: 'Answear', price: 6299, url: 'https://answear.cz/p/oboustranny-kozeny-pasek-tory-burch-miller-reversible-cerna-1' }] })).json;
  const google = (await call('POST', `items/${belt.id}/search-other-shops`)).json.shops.find((s) => s.shop === 'Google Shopping');
  // Sandals: wrong type. "used" and "二手": second-hand. No type named in a noisy title: left out.
  assert.deepEqual(google.results.map((x) => x.shop), ['Belt Shop']);

  const codeJson = { shopping_results: [
    { title: 'kabelka Ženy Coach Brooklyn CU044', source: 'cz.wardow.com', price: '9 900 Kč', extracted_price: 9900, product_link: 'https://www.google.com/shopping/product/f' },
    { title: 'Coach Ženy Plážová taška Brooklyn', source: 'Gomez.cz', price: '7 399 Kč', extracted_price: 7399, product_link: 'https://www.google.com/shopping/product/g' },
  ] };
  const call2 = await app(t, async (u) => (String(u).includes('serpapi.com') ? new Response(JSON.stringify(codeJson), { status: 200 }) : new Response('<html></html>', { status: 200 })), 'test-key');
  const bag = (await call2('POST', 'items', { ...brooklyn, sources: [{ shop: 'Answear', price: 10399, url: 'https://answear.cz/p/kozena-kabelka-coach-brooklyn-shoulder-bag-39-hneda-barva-cu044-1363865' }] })).json;
  const g2 = (await call2('POST', `items/${bag.id}/search-other-shops`)).json.shops.find((s) => s.shop === 'Google Shopping');
  // Style code CU044 = this exact bag. The beach bag names no model number 39: left out.
  assert.deepEqual(g2.results.map((x) => x.shop), ['cz.wardow.com']);
});

test('a result with the product\'s style number is the exact item; the rest of the line is only similar', async (t) => {
  const json = { shopping_results: [
    { title: 'Kabelka Tory Burch Perry 175544', source: 'Gomez.cz', price: '6 399 Kč', extracted_price: 6399, product_link: 'https://www.google.com/shopping/product/p1' },
    { title: 'Tory Burch Perry Mini Tote Bag', source: 'eBay', price: '4 601 Kč', extracted_price: 4601, product_link: 'https://www.google.com/shopping/product/p2' },
    { title: 'Tory Burch Perry Satchel Bag', source: 'Espace Cannelle', price: '12 320 Kč', extracted_price: 12320, product_link: 'https://www.google.com/shopping/product/p3' },
  ] };
  const call = await app(t, async (u) => (String(u).includes('serpapi.com') ? new Response(JSON.stringify(json), { status: 200 }) : new Response('<html></html>', { status: 200 })), 'test-key');
  const perry = (await call('POST', 'items', { name: 'Kožená kabelka Tory Burch Perry', brand: 'Tory Burch', color: 'černá', sources: [{ shop: 'Answear', price: 10990, url: 'https://answear.cz/p/kozena-kabelka-tory-burch-perry-cerna-barva-175544-001-1545277' }] })).json;
  const google = (await call('POST', `items/${perry.id}/search-other-shops`)).json.shops.find((s) => s.shop === 'Google Shopping');
  assert.deepEqual(google.results.map((x) => [x.shop, x.price]), [['Gomez.cz', 6399]]);
  assert.deepEqual(google.similar.map((x) => x.shop), ['eBay', 'Espace Cannelle']);
});

test('same brand and type without the model name is shown as similar, never as a match', async (t) => {
  const asked = [];
  const json = { shopping_results: [
    { title: 'Tory Burch Double-sided Belt Dámské', source: 'Tory Burch Germany', price: '3 050 Kč', extracted_price: 3050, product_link: 'https://www.google.com/shopping/product/s1' },
    { title: 'Tory Burch Women\'s Miller Sandal', source: 'BlackTree', price: '7 114 Kč', extracted_price: 7114, product_link: 'https://www.google.com/shopping/product/s2' },
    { title: 'Kožený opasek černý', source: 'Opasky.biz', price: '499 Kč', extracted_price: 499, product_link: 'https://www.google.com/shopping/product/s3' },
  ] };
  const call = await app(t, async (u) => { asked.push(decodeURIComponent(String(u))); return String(u).includes('serpapi.com') ? new Response(JSON.stringify(json), { status: 200 }) : new Response('<html></html>', { status: 200 }); }, 'test-key');
  const belt = (await call('POST', 'items', { name: 'Oboustranný kožený pásek Tory Burch 1" Miller Reversible', brand: 'Tory Burch', color: 'černá', sources: [{ shop: 'Answear', price: 6299, url: 'https://answear.cz/p/oboustranny-kozeny-pasek-tory-burch-miller-reversible-cerna-1' }] })).json;
  const google = (await call('POST', `items/${belt.id}/search-other-shops`)).json.shops.find((s) => s.shop === 'Google Shopping');
  assert.equal(google.query, 'Tory Burch 1" Miller Reversible belt', 'keeps 1" and adds the type in English');
  assert.deepEqual(google.results, []);
  // A Tory Burch belt is similar; sandals are another type; a belt of another brand is not shown.
  assert.deepEqual(google.similar.map((x) => [x.shop, x.price]), [['Tory Burch Germany', 3050]]);
  assert.equal(asked.filter((u) => u.includes('serpapi.com')).length, 1, 'stops once something is found');
});

test('with Google, a describing word alone ("reversible") is not a match; the main model name is needed', async (t) => {
  const json = { shopping_results: [
    { title: 'TORY BURCH Dámský pásek Reversible Logo Belt 56644', source: 'Outlet Americas', price: '8 267 Kč', extracted_price: 8267, product_link: 'https://www.google.com/shopping/product/r1' },
    { title: 'Tory Burch Miller Reversible Belt', source: 'Belt Shop', price: '4 100 Kč', extracted_price: 4100, product_link: 'https://www.google.com/shopping/product/r2' },
  ] };
  const call = await app(t, async (u) => (String(u).includes('serpapi.com') ? new Response(JSON.stringify(json), { status: 200 }) : new Response('<html></html>', { status: 200 })), 'test-key');
  const belt = (await call('POST', 'items', { name: 'Oboustranný kožený pásek Tory Burch 1" Miller Reversible', brand: 'Tory Burch', color: 'černá', sources: [{ shop: 'Answear', price: 6299, url: 'https://answear.cz/p/oboustranny-kozeny-pasek-miller-reversible-cerna-1' }] })).json;
  const google = (await call('POST', `items/${belt.id}/search-other-shops`)).json.shops.find((s) => s.shop === 'Google Shopping');
  assert.deepEqual(google.results.map((x) => x.shop), ['Belt Shop']);
  assert.deepEqual(google.similar.map((x) => x.shop), ['Outlet Americas']);
});

test('a vague Google product is opened: its shops\' own titles confirm the model, and Google grouped them all', async (t) => {
  const asked = [];
  const search = { shopping_results: [
    { title: 'Belt Dámské TORY BURCH', source: 'farfetch.com', price: '5 611 Kč', extracted_price: 5611, product_link: 'https://www.google.com/shopping/product/g1', multiple_sources: true, immersive_product_page_token: 'tok-1' },
    { title: 'Tory Burch Double-sided Belt Dámské', source: 'Tory Burch Germany', price: '3 050 Kč', extracted_price: 3050, product_link: 'https://www.google.com/shopping/product/g2', immersive_product_page_token: 'tok-2' },
  ] };
  // Shaped like SerpApi's google_immersive_product answer for the first product.
  const page = { product_results: { title: 'Belt Dámské TORY BURCH', thumbnails: ['https://encrypted-tbn3.gstatic.com/shopping?q=x'], stores: [
    { name: 'farfetch.com', link: 'https://www.farfetch.com/cz/shopping/men/tory-burch-1-miller-reversible-belt-item-19050520', title: 'Tory Burch - Unisex - 1" Miller Reversible Belt - Black - Calf Leather - L', price: '5 612,63 Kč', extracted_price: 5612.63, shipping: '+ 292,84 Kč', shipping_extracted: 292.84 },
    { name: 'Federico.cz', link: 'https://federico.cz/pasek-tory-burch-black-3253853', title: 'Pásek Tory Burch Black 3253853', price: '8 282 Kč', extracted_price: 8282 },
  ] } };
  const call = await app(t, async (u) => {
    const url = String(u);
    asked.push(url);
    if (url.includes('engine=google_shopping')) return new Response(JSON.stringify(search), { status: 200 });
    if (url.includes('engine=google_immersive_product') && url.includes('page_token=tok-1')) return new Response(JSON.stringify(page), { status: 200 });
    if (url.includes('engine=google_immersive_product')) return new Response(JSON.stringify({ product_results: { stores: [] } }), { status: 200 });
    return new Response('<html></html>', { status: 200 });
  }, 'test-key');
  const belt = (await call('POST', 'items', { name: 'Oboustranný kožený pásek Tory Burch 1" Miller Reversible', brand: 'Tory Burch', color: 'černá', sources: [{ shop: 'Answear', price: 6299, url: 'https://answear.cz/p/oboustranny-kozeny-pasek-miller-reversible-cerna-1' }] })).json;
  // The normal click: one search, nothing exact in Google's vague titles, so "Search harder" is offered.
  const quick = (await call('POST', `items/${belt.id}/search-other-shops`)).json.shops.find((s) => s.shop === 'Google Shopping');
  assert.equal(asked.filter((u) => u.includes('serpapi.com')).length, 1, 'one search per click');
  assert.deepEqual(quick.results, []);
  assert.equal(quick.can_search_harder, true);
  // "Search harder": Google's page for the vague product names the model at each shop.
  const google = (await call('POST', `items/${belt.id}/search-other-shops?deep=1`)).json.shops.find((s) => s.shop === 'Google Shopping');
  assert.ok(asked.filter((u) => u.includes('serpapi.com')).length <= 1 + 3, 'at most 3 more');
  assert.equal(google.can_search_harder, false);
  assert.deepEqual(google.results.map((x) => [x.shop, Math.round(x.price), x.delivery == null ? null : Math.round(x.delivery)]), [['Farfetch', 5613, 293], ['Federico.cz', 8282, null]]);
  assert.equal(google.results[0].url, 'https://www.farfetch.com/cz/shopping/men/tory-burch-1-miller-reversible-belt-item-19050520', 'the shop\'s own link');
  assert.ok(google.results.every((x) => !('token' in x)));
  const serpCalls = asked.filter((u) => u.includes('serpapi.com'));
  assert.ok(serpCalls.every((u) => new URL(u).searchParams.get('location') === 'Prague,Prague,Czechia'), 'searched as from Prague');

  // Clicking again within 7 days (even after a restart, it is saved): same answer, no more searches.
  const before = asked.filter((u) => u.includes('serpapi.com')).length;
  const again = (await call('POST', `items/${belt.id}/search-other-shops`)).json.shops.find((s) => s.shop === 'Google Shopping');
  assert.equal(again.from_cache, true);
  assert.equal(asked.filter((u) => u.includes('serpapi.com')).length, before);
  assert.deepEqual(again.results.map((x) => x.shop), ['Farfetch', 'Federico.cz']);
});

test('a Google result that only links to Google\'s page opens the shop\'s own page via /go, looked up once', async (t) => {
  const asked = [];
  const search = { shopping_results: [
    { title: 'Kožená kabelka Coach Brooklyn Shoulder Bag 39 hnědá', source: 'StyleMe', price: '9 000 Kč', extracted_price: 9000, product_link: 'https://www.google.cz/search?ibp=oshop&q=x&prds=catalogid:1', immersive_product_page_token: 'tok-go' },
  ] };
  const page = { product_results: { stores: [
    { name: 'Other Shop', link: 'https://other.test/p', title: 'Coach Brooklyn 39', price: '9 500 Kč', extracted_price: 9500 },
    { name: 'StyleMe', link: 'https://styleme.test/coach-brooklyn-39', title: 'Coach Brooklyn 39', price: '9 000 Kč', extracted_price: 9000 },
  ] } };
  const before = process.env.SERPAPI_KEY;
  process.env.SERPAPI_KEY = 'test-key';
  t.after(() => { if (before === undefined) delete process.env.SERPAPI_KEY; else process.env.SERPAPI_KEY = before; });
  const server = http.createServer(createApp(createStore(openDb(':memory:')), { uploadDir: mkdtempSync(join(tmpdir(), 'shop-')), ratesFn: async () => ({ EUR: 25 }), fetchFn: async (u) => {
    const url = String(u);
    asked.push(url);
    if (url.includes('engine=google_shopping')) return new Response(JSON.stringify(search), { status: 200 });
    if (url.includes('engine=google_immersive_product')) return new Response(JSON.stringify(page), { status: 200 });
    return new Response('<html></html>', { status: 200 });
  } }));
  await new Promise((r) => server.listen(0, r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, path, body) => fetch(`${base}/api/${path}`, { method, headers: { 'content-type': 'application/json', 'x-profile': 'nasta' }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());
  const item = await call('POST', 'items', brooklyn);
  const google = (await call('POST', `items/${item.id}/search-other-shops`)).shops.find((s) => s.shop === 'Google Shopping');
  const row = google.results[0];
  assert.equal(row.go, 'tok-go');
  const immersive = () => asked.filter((u) => u.includes('google_immersive_product')).length;
  const searchesBefore = immersive();
  const go = (q) => fetch(`${base}/go?${new URLSearchParams(q)}`, { redirect: 'manual' });
  const first = await go({ t: 'tok-go', shop: 'StyleMe', q: row.name });
  assert.equal(first.status, 302);
  assert.equal(first.headers.get('location'), 'https://styleme.test/coach-brooklyn-39', 'the shop\'s own page');
  await go({ t: 'tok-go', shop: 'StyleMe', q: row.name });
  assert.equal(immersive() - searchesBefore, 1, 'looked up once, then remembered');
  // "add to item" saves the shop's own link (already looked up, so no new search).
  const added = await call('POST', `items/${item.id}/sources`, { shop: row.shop, price: row.price, url: row.url, go: row.go, name: row.name });
  assert.ok(added.sources.some((x) => x.url === 'https://styleme.test/coach-brooklyn-39'));
  assert.equal(immersive() - searchesBefore, 1);
  // A token the app never handed out is not looked up: a Google search for the shop and product instead.
  const other = await go({ t: 'made-up', shop: 'StyleMe', q: 'Coach Brooklyn' });
  assert.match(other.headers.get('location'), /^https:\/\/www\.google\.com\/search\?q=StyleMe\+Coach\+Brooklyn/);
  assert.equal(immersive() - searchesBefore, 1);
});

test('saved Google results survive a restart, Refresh searches again, and every search is counted', async (t) => {
  const before = process.env.SERPAPI_KEY;
  process.env.SERPAPI_KEY = 'test-key';
  t.after(() => { if (before === undefined) delete process.env.SERPAPI_KEY; else process.env.SERPAPI_KEY = before; });
  let searches = 0;
  const json = { shopping_results: [{ title: 'Coach Brooklyn Shoulder Bag 39 hnědá', source: 'StyleMe', link: 'https://styleme.test/b39', price: '9 000 Kč', extracted_price: 9000 }] };
  const fetchFn = async (u) => { if (String(u).includes('serpapi.com/search')) { searches++; return new Response(JSON.stringify(json), { status: 200 }); } return new Response('<html></html>', { status: 200 }); };
  const dbFile = join(mkdtempSync(join(tmpdir(), 'cache-')), 'db.sqlite');
  const start = async () => {
    const store = createStore(openDb(dbFile));
    const server = http.createServer(createApp(store, { uploadDir: mkdtempSync(join(tmpdir(), 'shop-')), fetchFn, ratesFn: async () => ({ EUR: 25 }) }));
    await new Promise((r) => server.listen(0, r));
    t.after(() => server.close());
    const call = (method, path, body) => fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, { method, headers: { 'content-type': 'application/json', 'x-profile': 'nasta' }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());
    return { store, call };
  };
  const one = await start();
  const item = await one.call('POST', 'items', brooklyn);
  const google = (r) => r.shops.find((s) => s.shop === 'Google Shopping');
  assert.equal(google(await one.call('POST', `items/${item.id}/search-other-shops`)).from_cache, undefined);
  assert.equal(searches, 1);
  // "Restart": a new app on the same database file.
  const two = await start();
  const saved = google(await two.call('POST', `items/${item.id}/search-other-shops`));
  assert.equal(saved.from_cache, true);
  assert.ok(saved.searched_at);
  assert.equal(searches, 1, 'no search after a restart');
  await two.call('POST', `items/${item.id}/search-other-shops?refresh=1`);
  assert.equal(searches, 2, 'Refresh searches again');
  assert.equal(two.store.usage().click, 2);
});
