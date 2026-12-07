import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseSearchResults, searchUrl } from '../src/search.js';
import { searchQuery } from '../src/match.js';
import { openDb, createStore } from '../src/db.js';
import { createApp } from '../src/server.js';

// Trimmed copies of real search pages for "coach brooklyn 39" (3 result cards each).
const zalandoPage = readFileSync(new URL('./fixtures/search-zalando.html', import.meta.url), 'utf8');
const answearPage = readFileSync(new URL('./fixtures/search-answear.html', import.meta.url), 'utf8');

test('reads result cards from both shops\' search pages', () => {
  const z = parseSearchResults('Zalando', zalandoPage);
  assert.deepEqual(z.map((r) => [r.brand, r.name, r.color, r.price]), [['COACH', 'BROOKLYN 39', 'maple', 11550], ['COACH', 'BROOKLYN 39', 'dark stone', 11898], ['COACH', 'BROOKLYN 39', 'black', 11550]]);
  assert.ok(z.every((r) => r.url.startsWith('https://www.zalando.cz/') && r.image_url.startsWith('https://')));
  const a = parseSearchResults('Answear', answearPage);
  // The colour comes from the link; the current price, not the usual one, is taken.
  assert.deepEqual(a.map((r) => [r.brand, r.name, r.color, r.price]), [
    ['Coach', 'Taška dámská Brooklyn Shoulder Bag 39', 'béžová', 9990],
    ['Coach', 'Kožená kabelka Coach Brooklyn Shoulder Bag 39', 'hnědá', 10399],
    ['Coach', 'Baguette kabelka dámská kožená Brooklyn Shoulder Bag 26', 'černá', 5999],
  ]);
  assert.ok(a.every((r) => r.url.startsWith('https://answear.cz/p/') && r.image_url.startsWith('https://')));
  assert.deepEqual(parseSearchResults('Zalando', '<html></html>'), []);
});

test('search words are the brand and model name, never just "belt" or "bag"', () => {
  assert.equal(searchQuery({ brand: 'Coach', name: 'Kožená kabelka Coach Brooklyn Shoulder Bag 39' }), 'coach brooklyn 39');
  assert.equal(searchQuery({ brand: 'Tory Burch', name: 'PERRY MINI TOTE' }), 'tory burch perry');
  assert.equal(searchQuery({ brand: 'Tory Burch', name: 'Pásek' }), '');
  assert.equal(searchUrl('Answear', 'coach brooklyn 39'), 'https://answear.cz/k/ona?q=coach%20brooklyn%2039');
});

async function app(t, fetchFn) {
  const server = http.createServer(createApp(createStore(openDb(':memory:')), { uploadDir: mkdtempSync(join(tmpdir(), 'search-')), fetchFn }));
  await new Promise((r) => server.listen(0, r));
  t.after(() => server.close());
  return (method, path, body) => fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, { method, headers: { 'content-type': 'application/json', 'x-profile': 'nasta' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: await r.json() }));
}
// The shops, as the app sees them: one search page each. Every request is recorded.
const shops = (asked, zalando = () => new Response(zalandoPage, { status: 200 })) => async (u) => {
  asked.push(String(u));
  return String(u).includes('zalando.cz') ? zalando() : new Response(answearPage, { status: 200 });
};

test('an Answear product is looked up on Zalando only, same colour first, clashing colours left out', async (t) => {
  const asked = [];
  const call = await app(t, shops(asked));
  const item = (await call('POST', 'items', { name: 'Kožená kabelka Coach Brooklyn Shoulder Bag 39', brand: 'Coach', color: 'black', sources: [{ shop: 'Answear', price: 10399, url: 'https://answear.cz/p/b39' }] })).json;
  const r = (await call('POST', `items/${item.id}/search-other-shops`)).json;
  assert.equal(r.query, 'coach brooklyn 39');
  assert.deepEqual(r.shops.map((s) => s.shop), ['Zalando']);
  assert.deepEqual(r.shops[0].results.map((x) => [x.color, x.same_colour]), [['black', true], ['maple', false], ['dark stone', false]]);
  assert.equal(asked.length, 1, 'one search page, nothing else');
  assert.match(asked[0], /zalando\.cz\/katalog\/\?q=coach%20brooklyn%2039$/);

  const brown = (await call('POST', 'items', { name: 'Kožená kabelka Coach Brooklyn Shoulder Bag 39', brand: 'Coach', color: 'hnědá', sources: [{ shop: 'Answear', price: 10399, url: 'https://answear.cz/p/b39b' }] })).json;
  const r2 = (await call('POST', `items/${brown.id}/search-other-shops`)).json;
  assert.deepEqual(r2.shops[0].results.map((x) => x.color), ['maple', 'dark stone'], 'black is not brown; cheaper first');
});

test('adding a found result gives the product a second shop', async (t) => {
  const call = await app(t, shops([]));
  const item = (await call('POST', 'items', { name: 'BROOKLYN 39', brand: 'COACH', color: 'dark stone', sources: [{ shop: 'Zalando', price: 11898, url: 'https://www.zalando.cz/b39' }] })).json;
  const found = (await call('POST', `items/${item.id}/search-other-shops`)).json.shops[0];
  assert.equal(found.shop, 'Answear');
  // Cheapest first; the cheaper Brooklyn 26 is a different (smaller) bag, so it is not listed at all.
  // "dark stone" proves nothing about colour, so both 39s are possible matches.
  assert.deepEqual(found.results.map((x) => [x.name.slice(-6), x.price]), [['Bag 39', 9990], ['Bag 39', 10399]]);
  assert.deepEqual(found.other_colours, []);
  const pick = found.results[1];
  const after = (await call('POST', `items/${item.id}/sources`, { shop: pick.shop, price: pick.price, url: pick.url })).json;
  assert.deepEqual(after.sources.map((s) => [s.shop, s.price, Boolean(s.cheapest)]), [['Answear', 10399, true], ['Zalando', 11898, false]]);
  const again = (await call('POST', `items/${item.id}/search-other-shops`)).json;
  assert.deepEqual(again.shops, [], 'both shops are there now, nothing to search');
});

test('a shop that says "slow down", or a product with no model name, gives a clear message', async (t) => {
  const call = await app(t, shops([], () => new Response('', { status: 429 })));
  const item = (await call('POST', 'items', { name: 'Kožená kabelka Coach Brooklyn Shoulder Bag 39', brand: 'Coach', sources: [{ shop: 'Answear', price: 1, url: 'https://answear.cz/p/x' }] })).json;
  const r = (await call('POST', `items/${item.id}/search-other-shops`)).json;
  assert.deepEqual(r.shops[0].results, []);
  assert.match(r.shops[0].error, /slow down/);
  const belt = (await call('POST', 'items', { name: 'Pásek', brand: 'Tory Burch', sources: [{ shop: 'Answear', price: 1, url: 'https://answear.cz/p/y' }] })).json;
  const r2 = await call('POST', `items/${belt.id}/search-other-shops`);
  assert.equal(r2.status, 200);
  assert.deepEqual(r2.json.shops, [], 'no search without a model name');
  assert.match(r2.json.note, /model name/);
});

test('a belt is never matched to a watch or sandals of the same model line', async (t) => {
  const watches = '<html><body>'
    + '<article><a href="https://www.zalando.cz/tory-burch-the-miller-hodinky-gold-coloured-t0751m00a-f11.html">x</a><span>Tory Burch</span><h3>THE MILLER - Hodinky - gold-coloured</h3><span>2 932,00 Kč</span></article>'
    + '<article><a href="https://www.zalando.cz/tory-burch-miller-jelly-sandaly-black-t0711a00b-q11.html">x</a><span>Tory Burch</span><h3>MILLER JELLY - Sandály - black</h3><span>3 790,00 Kč</span></article>'
    + '<article><a href="https://www.zalando.cz/tory-burch-miller-reversible-belt-pasek-black-t0751d00c-q11.html">x</a><span>Tory Burch</span><h3>MILLER REVERSIBLE BELT - Pásek - black</h3><span>4 352,00 Kč</span></article>'
    + '</body></html>';
  const call = await app(t, async () => new Response(watches, { status: 200 }));
  const belt = (await call('POST', 'items', { name: 'Oboustranný kožený pásek Tory Burch 1" Miller Reversible', brand: 'Tory Burch', color: 'černá', sources: [{ shop: 'Answear', price: 6299, url: 'https://answear.cz/p/oboustranny-kozeny-pasek-tory-burch-miller-reversible-cerna-1' }] })).json;
  const r = (await call('POST', `items/${belt.id}/search-other-shops`)).json.shops[0];
  assert.deepEqual(r.results.map((x) => x.name), ['MILLER REVERSIBLE BELT']);
  assert.deepEqual(r.other_colours, []);
});

test('your own products at another shop are listed too', async (t) => {
  const call = await app(t, async () => new Response('<html></html>', { status: 200 }));
  const a = (await call('POST', 'items', { name: 'Oboustranný kožený pásek Tory Burch 1" Miller Reversible', brand: 'Tory Burch', color: 'černá', sources: [{ shop: 'Answear', price: 6299, url: 'https://answear.cz/p/oboustranny-kozeny-pasek-miller-reversible-cerna-1' }] })).json;
  const z = (await call('POST', 'items', { name: 'MILLER REVERSIBLE BELT', brand: 'Tory Burch', color: 'gray heron/black', sources: [{ shop: 'Zalando', price: 4352, url: 'https://www.zalando.cz/tory-burch-miller-reversible-belt-pasek-t0751d00c-q11.html' }] })).json;
  await call('POST', 'items', { name: 'THE MILLER', brand: 'Tory Burch', color: 'gold-coloured', sources: [{ shop: 'Zalando', price: 2932, url: 'https://www.zalando.cz/tory-burch-the-miller-hodinky-t0751m00a-f11.html' }] });
  const r = (await call('POST', `items/${a.id}/search-other-shops`)).json;
  assert.deepEqual(r.in_app.map((x) => [x.item_id, x.shop, x.price]), [[z.id, 'Zalando', 4352]], 'the watch is not the belt');
});

test('the same model in a clearly different colour is listed apart, not as a match', async (t) => {
  const call = await app(t, shops([]));
  const item = (await call('POST', 'items', { name: 'Kožená kabelka Coach Brooklyn Shoulder Bag 39', brand: 'Coach', color: 'hnědá', sources: [{ shop: 'Answear', price: 10399, url: 'https://answear.cz/p/b39' }] })).json;
  const zalando = (await call('POST', `items/${item.id}/search-other-shops`)).json.shops[0];
  assert.deepEqual(zalando.results.map((x) => x.color), ['maple', 'dark stone']);
  assert.deepEqual(zalando.other_colours.map((x) => x.color), ['black']);
});

test('results are listed cheapest first, and a different model number is never a match', async (t) => {
  const call = await app(t, shops([]));
  const item = (await call('POST', 'items', { name: 'Kožená kabelka Coach Brooklyn Shoulder Bag 39', brand: 'Coach', sources: [{ shop: 'Answear', price: 10399, url: 'https://answear.cz/p/b39' }] })).json;
  const r = (await call('POST', `items/${item.id}/search-other-shops`)).json.shops[0];
  const prices = r.results.map((x) => x.price);
  assert.deepEqual(prices, [...prices].sort((a, b) => a - b));
  assert.deepEqual(prices, [11550, 11550, 11898]);
});

test('when the full search finds nothing of the model, one shorter search is tried', async (t) => {
  const asked = [];
  const empty = '<html><body><article><a href="https://www.zalando.cz/lacoste-cap-la122a00x-q11.html">x</a><span>LACOSTE</span><h3>Čepice - noir</h3><span>998,00 Kč</span></article></body></html>';
  const call = await app(t, async (u) => {
    asked.push(decodeURIComponent(String(u)));
    return new Response(String(u).includes('reversible') ? empty : zalandoPage, { status: 200 });
  });
  const item = (await call('POST', 'items', { name: 'Kožená kabelka Coach Brooklyn Reversible 39', brand: 'Coach', sources: [{ shop: 'Answear', price: 1, url: 'https://answear.cz/p/r' }] })).json;
  const r = (await call('POST', `items/${item.id}/search-other-shops`)).json.shops[0];
  assert.deepEqual(asked.map((u) => u.split('q=')[1]), ['coach brooklyn reversible 39', 'coach brooklyn']);
  assert.equal(r.query, 'coach brooklyn');
  assert.ok(r.results.length > 0);
});

test('a pasted link from any shop is added under its web address; a blocked page names the shop for typing the price', async (t) => {
  const page = '<script type="application/ld+json">{"@type":"Product","name":"Brooklyn 39","brand":{"name":"Coach"},"offers":{"price":"9500","priceCurrency":"CZK"}}</script>';
  const call = await app(t, async (u) => (String(u).includes('blocked') ? new Response('', { status: 403 }) : new Response(page, { status: 200 })));
  const item = (await call('POST', 'items', { name: 'BROOKLYN 39', brand: 'Coach', sources: [{ shop: 'Zalando', price: 11898, url: 'https://www.zalando.cz/b' }] })).json;
  const ok = await call('POST', `items/${item.id}/sources/from-link`, { url: 'https://8.8.8.8/p/brooklyn-39' });
  assert.equal(ok.status, 201);
  assert.deepEqual(ok.json.item.sources.map((s) => [s.shop, s.price]), [['8.8.8.8', 9500], ['Zalando', 11898]]);
  const blocked = await call('POST', `items/${item.id}/sources/from-link`, { url: 'https://8.8.4.4/blocked' });
  assert.equal(blocked.status, 502);
  assert.equal(blocked.json.shop, '8.8.4.4');
});

test('a product comes with search words for opening Lyst in the browser', async (t) => {
  const call = await app(t, async () => new Response('<html></html>', { status: 200 }));
  const perry = (await call('POST', 'items', { name: 'Kožená kabelka Tory Burch Perry', brand: 'Tory Burch', sources: [{ shop: 'Answear', price: 1, url: 'https://answear.cz/p/perry' }] })).json;
  assert.equal((await call('GET', `items/${perry.id}`)).json.search_query, 'tory burch perry');
  const belt = (await call('POST', 'items', { name: 'Pásek', brand: 'Tory Burch', sources: [{ shop: 'Zalando', price: 1, url: 'https://www.zalando.cz/x' }] })).json;
  assert.equal((await call('GET', `items/${belt.id}`)).json.search_query, 'Tory Burch Pásek', 'no model name: brand and name');
});
