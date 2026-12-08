import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { suggestMatches, pairKey, productCategory, CATEGORY_ORDER } from '../src/match.js';
import { openDb, createStore } from '../src/db.js';
import { createApp } from '../src/server.js';

// Names as the two shops really write them (Zalando: model name; Answear: Czech description).
const perryZ = { id: 1, brand: 'Tory Burch', name: 'PERRY MINI TOTE', color: 'black', shops: ['Zalando'] };
const perryA = { id: 2, brand: 'Tory Burch', name: 'Kožená kabelka Tory Burch Perry', color: 'černá', shops: ['Answear'] };
const perryRed = { id: 3, brand: 'Tory Burch', name: 'PERRY TOTE', color: 'dark carmine', shops: ['Zalando'] };
const romyA = { id: 4, brand: 'Tory Burch', name: 'Taška dámská kožená Romy Small', color: 'hnědá', shops: ['Answear'] };
const beltA = { id: 5, brand: 'Tory Burch', name: 'Oboustranný pásek dámský kožený', color: 'černá', shops: ['Answear'] };
const beltZ = { id: 6, brand: 'Tory Burch', name: 'Pásek', color: 'black', shops: ['Zalando'] };
const kiraA = { id: 7, brand: 'Tory Burch', name: 'Kožená kabelka Tory Burch Kira Croc Mini Top', color: 'červená', shops: ['Answear'] };
const kiraCase = { id: 8, brand: 'Tory Burch', name: 'KIRA DIAMOND QUILT DISTRESSED SMALL ZIP CARD CASE', color: 'dark carmine', shops: ['Zalando'] };
const brooklynZ = { id: 9, brand: 'COACH', name: 'BROOKLYN 39', color: 'dark stone', shops: ['Zalando'] };
const brooklynA = { id: 10, brand: 'Coach', name: 'Kožená kabelka Coach Brooklyn Shoulder Bag 39', color: 'hnědá', shops: ['Answear'] };

test('suggests the same model at two shops, written differently, with matching colours', () => {
  const pairs = suggestMatches([perryZ, perryA, brooklynZ, brooklynA]);
  assert.deepEqual(pairs.map((p) => [p.a, p.b, p.shared]), [[1, 2, ['perry']], [9, 10, ['brooklyn', '39']]]);
});

test('does not suggest pairs that are clearly different', () => {
  assert.deepEqual(suggestMatches([perryRed, perryA]), [], 'red and black');
  assert.deepEqual(suggestMatches([perryZ, { ...perryRed, color: 'black' }]), [], 'two products of the same shop');
  assert.deepEqual(suggestMatches([beltA, beltZ]), [], 'only words like "pásek" (belt) in common');
  assert.deepEqual(suggestMatches([kiraA, kiraCase]), [], 'one shared word out of many');
  assert.deepEqual(suggestMatches([perryZ, romyA]), [], 'different model');
  assert.deepEqual(suggestMatches([perryZ, { ...perryA, brand: 'Coach' }]), [], 'different brand');
  assert.deepEqual(suggestMatches([perryZ, perryA], new Set([pairKey(2, 1)])), [], 'said "not the same" before');
});

async function app(t) {
  const server = http.createServer(createApp(createStore(openDb(':memory:')), { uploadDir: mkdtempSync(join(tmpdir(), 'match-')) }));
  await new Promise((r) => server.listen(0, r));
  t.after(() => server.close()); // also when a test fails, so the run never hangs
  const call = (method, path, body, profile = 'nasta') => fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, { method, headers: { 'content-type': 'application/json', 'x-profile': profile }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: r.status === 204 ? null : await r.json() }));
  return { call };
}

test('combining a pair gives one product with both shops and their price history', async (t) => {
  const { call } = await app(t);
  const z = (await call('POST', 'items', { name: 'PERRY MINI TOTE', brand: 'Tory Burch', color: 'black', sizes: 'One Size', sources: [{ shop: 'Zalando', price: 7920, url: 'https://www.zalando.cz/perry' }] })).json;
  const a = (await call('POST', 'items', { name: 'Kožená kabelka Tory Burch Perry', brand: 'Tory Burch', color: 'černá', target_price: 7000, sources: [{ shop: 'Answear', price: 10990, url: 'https://answear.cz/p/perry' }] })).json;
  const pairs = (await call('GET', 'matches')).json;
  assert.deepEqual(pairs.map((p) => [p.a.id, p.b.id]), [[z.id, a.id]]);

  assert.equal((await call('POST', 'matches/merge', { keep: z.id, merge: a.id }, 'mom')).status, 404, 'not another profile');
  const merged = (await call('POST', 'matches/merge', { keep: z.id, merge: a.id })).json;
  assert.deepEqual(merged.sources.map((s) => [s.shop, s.price, Boolean(s.cheapest)]), [['Zalando', 7920, true], ['Answear', 10990, false]]);
  assert.equal(merged.name, 'PERRY MINI TOTE');
  assert.equal(merged.target_price, 7000, 'empty details are filled from the other product');
  assert.equal((await call('GET', `items/${a.id}`)).status, 404);
  assert.deepEqual((await call('GET', `items/${z.id}`)).json.history.map((h) => [h.shop, h.price]), [['Zalando', 7920], ['Answear', 10990]]);
  assert.deepEqual((await call('GET', 'matches')).json, [], 'a combined product is not suggested again');
});

test('"Not the same" hides a pair for good', async (t) => {
  const { call } = await app(t);
  const z = (await call('POST', 'items', { name: 'BROOKLYN 39', brand: 'Coach', color: 'dark stone', sources: [{ shop: 'Zalando', price: 11898, url: 'https://www.zalando.cz/b' }] })).json;
  const a = (await call('POST', 'items', { name: 'Kožená kabelka Coach Brooklyn Shoulder Bag 39', brand: 'Coach', color: 'hnědá', sources: [{ shop: 'Answear', price: 10399, url: 'https://answear.cz/p/b' }] })).json;
  assert.equal((await call('GET', 'matches')).json.length, 1);
  assert.equal((await call('POST', 'matches/dismiss', { a: a.id, b: z.id })).status, 204);
  assert.deepEqual((await call('GET', 'matches')).json, []);
  assert.equal((await call('GET', 'matches', null, 'mom')).json.length, 0);
  assert.equal((await call('POST', 'matches/dismiss', { a: a.id, b: 9999 })).status, 404);
  assert.equal((await call('GET', 'items')).json.length, 2, 'nothing is deleted');
});

test('a different model number is a different item', () => {
  const b26 = { id: 11, brand: 'Coach', name: 'Baguette kabelka dámská kožená Brooklyn Shoulder Bag 26', color: 'černá', shops: ['Answear'] };
  assert.deepEqual(suggestMatches([brooklynZ, b26]), []);
});

test('categories come from the name and the shop links (Czech type words)', () => {
  const cat = (name, url) => productCategory({ name, urls: [url] });
  assert.equal(cat('ROMY TOTE', 'https://www.zalando.cz/tory-burch-romy-tote-velka-kabelka-dark-cocoa-t0751h0vv-o11.html'), 'Bags');
  assert.equal(cat('Kožená kabelka Tory Burch Kira Croc Mini Top', 'https://answear.cz/p/kira'), 'Bags', 'a bag called "Top" is a bag');
  assert.equal(cat('HEBO', 'https://www.zalando.cz/vivienne-westwood-hebo-jednoduche-tricko-white-vw921d00y-a11.html'), 'Clothing');
  assert.equal(cat('SIONA', 'https://www.zalando.cz/by-malene-birger-siona-sortky-blackwhite-by121s00i-c11.html'), 'Clothing');
  assert.equal(cat('Oboustranný pásek dámský kožený', 'https://answear.cz/p/x'), 'Belts');
  assert.equal(cat('Polobotky', 'https://www.zalando.cz/tory-burch-polobotky-perfect-black-t0711e03d-q11.html'), 'Shoes');
  assert.equal(cat('GO CRUSH STRING 3 PACK', 'https://www.zalando.cz/sloggi-go-crush-3-pack-tanga-cameo-brown-sl281r0up-o11.html'), 'Lingerie, swim & nightwear');
  assert.equal(cat('THE ALL DAY SLIM BOTTLE', 'https://www.zalando.cz/stanley-all-day-slim-bottle-sportovni-lahev.html'), 'Other');
  assert.equal(CATEGORY_ORDER.at(-1), 'Other');
});

test('another size, material or style of the same model line is only similar (Romy Pebbled Tote)', async () => {
  const { variantDiffers, sameItemScore } = await import('../src/match.js');
  const tote = { brand: 'Tory Burch', name: 'ROMY PEBBLED TOTE', color: 'deep brown' };
  const v = (name) => variantDiffers(tote, { name });
  assert.deepEqual(v('Taška dámská kožená Romy Small'), ['size', 'unnamed']);
  assert.deepEqual(v('Semišová kabelka Tory Burch Romy'), ['material', 'unnamed']);
  assert.deepEqual(v('Crossbody kabelka dámská vlněná Romy'), ['material', 'style']);
  assert.deepEqual(v("Tory Burch Women's Romy Half Moon Shoulder Bag"), ['style']);
  assert.deepEqual(v('Tory Burch Romy Bauletto Kabelka'), ['style']);
  // Only a result that also says "tote" is this item; a plain "Romy" bag may be any of the line's bags.
  assert.deepEqual(v("Tory Burch Women's Romy tote bag"), []);
  assert.deepEqual(v('Tote taška dámská kožená Romy'), []);
  assert.deepEqual(v('Kožená kabelka Tory Burch Romy'), ['unnamed']);
  assert.deepEqual(v('TORY BURCH Romy Pebbled Leather Shoulder Bag with Double T Logo'), ['unnamed']);
  // An item that does not name its kind accepts any.
  assert.deepEqual(variantDiffers({ name: 'Kožená kabelka Romy' }, { name: 'Romy tote bag' }), []);
  // sameItemScore marks it, so Compare prices lists it under "Similar".
  assert.deepEqual(sameItemScore(tote, { brand: 'Tory Burch', name: 'Romy Small Tote', color: 'brown' }).variant, ['size']);
  assert.equal(sameItemScore(tote, { brand: 'Tory Burch', name: 'Romy tote bag', color: 'brown' }).variant, undefined);
  assert.deepEqual(sameItemScore(tote, { brand: 'Tory Burch', name: 'Romy bag', color: 'brown' }).variant, ['unnamed']);
  // Two of your own products: only a clear clash counts, since shops often leave the size out.
  assert.deepEqual(variantDiffers({ name: 'PERRY MINI TOTE' }, { name: 'Kožená kabelka Perry' }, { clash: true }), []);
  assert.deepEqual(variantDiffers({ name: 'Perry Small' }, { name: 'Perry Large' }, { clash: true }), ['size']);
});

test('English product names (Shopbop) get their category too', async () => {
  const { productCategory } = await import('../src/match.js');
  const cat = (name) => productCategory({ name, urls: ['https://www.shopbop.com/x/vp/v=1/1.htm'] });
  assert.equal(cat('Eyelet Tank'), 'Clothing');
  assert.equal(cat('Maya Quilted Vest'), 'Clothing');
  assert.equal(cat('Braddock Pants'), 'Clothing');
  assert.equal(cat('Veda Sundress'), 'Clothing');
  assert.equal(cat('August Booties'), 'Shoes');
  assert.equal(cat('Romy Stud Mary Jane Flats'), 'Shoes');
  assert.equal(cat('Romy Zip Card Case'), 'Wallets');
  assert.equal(cat('Beaded Baroque Pearl Choker'), 'Jewellery');
  assert.equal(cat('Strawberry Keychain'), 'Accessories');
  assert.equal(cat('Lido Triangle Bikini Top'), 'Lingerie, swim & nightwear');
});
