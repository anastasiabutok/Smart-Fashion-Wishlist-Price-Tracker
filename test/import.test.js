import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, createStore } from '../src/db.js';
import { createApp } from '../src/server.js';
import { productLinks, productCards, unavailableCards } from '../extension/collect.js';

test('productLinks keeps only product pages of the same shop, without duplicates or tracking', () => {
  const hrefs = [
    '/tory-burch-eleanor-slim-shoulder-bag-t0751h0s6-g11.html?utm=1',
    'https://www.zalando.cz/tory-burch-eleanor-slim-shoulder-bag-t0751h0s6-g11.html',
    '/damske-tasky/', '/wishlist/', 'https://evil.example/x-t0751h0s6-g11.html', 'mailto:a@b.c',
  ];
  assert.deepEqual(productLinks(hrefs, 'https://www.zalando.cz/wishlist/'), ['https://www.zalando.cz/tory-burch-eleanor-slim-shoulder-bag-t0751h0s6-g11.html']);
  assert.deepEqual(productLinks(['/p/x-1'], 'https://answear.cz/wishlist'), ['https://answear.cz/p/x-1']);
  assert.deepEqual(productLinks(['/a'], 'https://unknown-shop.example/'), []);
});

test('POST /api/import adds products, skips ones already saved, reports failures', async () => {
  const good = '<meta property="og:title" content="Acme COAT - Plášť - black - Shop.cz"><meta name="twitter:data1" content="1 000 Kč">';
  const fetchFn = async (u) => (String(u).includes('bad') ? new Response('', { status: 404 }) : new Response(good, { status: 200 }));
  const server = http.createServer(createApp(createStore(openDb(':memory:')), { uploadDir: mkdtempSync(join(tmpdir(), 'imp-')), fetchFn, importDelayMs: 0 }));
  await new Promise((r) => server.listen(0, r));
  const call = (profile, urls) => fetch(`http://127.0.0.1:${server.address().port}/api/import`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-profile': profile }, body: JSON.stringify({ urls }) }).then(async (r) => ({ status: r.status, json: await r.json() }));
  const urls = ['https://8.8.8.8/a', 'https://8.8.8.8/bad'];
  const first = await call('nasta', urls);
  assert.deepEqual(first.json.results.map((r) => r.status), ['added', 'failed']);
  const again = await call('nasta', urls);
  assert.equal(again.json.results[0].status, 'already in your list');
  const other = await call('mom', ['https://8.8.8.8/a']);
  assert.equal(other.json.results[0].status, 'added'); // another profile has its own list
  assert.equal((await call('nasta', [])).status, 400);
  server.close();
});

const page = '<meta property="og:title" content="Acme COAT - Plášť - black - Shop.cz"><meta name="twitter:data1" content="1 000 Kč">';
async function startImport(fetchFn, importDelayMs) {
  const server = http.createServer(createApp(createStore(openDb(':memory:')), { uploadDir: mkdtempSync(join(tmpdir(), 'imp-')), fetchFn, importDelayMs }));
  await new Promise((r) => server.listen(0, r));
  const send = (urls) => fetch(`http://127.0.0.1:${server.address().port}/api/import`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-profile': 'nasta' }, body: JSON.stringify({ urls }) }).then((r) => r.json());
  return { server, send };
}

test('import stops at the first "too many requests" and can continue later', async () => {
  let asked = 0;
  let limited = true;
  const { server, send } = await startImport(async (u) => {
    asked += 1;
    return limited && String(u).includes('/b') ? new Response('', { status: 429 }) : new Response(page, { status: 200 });
  }, 0);
  const urls = ['https://8.8.8.8/a', 'https://8.8.8.8/b', 'https://8.8.8.8/c', 'https://8.8.8.8/d'];
  const first = await send(urls);
  assert.equal(first.rate_limited, true);
  assert.deepEqual(first.results.map((r) => r.status), ['added', 'not tried', 'not tried', 'not tried']);
  assert.equal(asked, 2); // the shop is not asked again after it said stop
  limited = false;
  const second = await send(urls);
  assert.equal(second.rate_limited, false);
  assert.deepEqual(second.results.map((r) => r.status), ['already in your list', 'added', 'added', 'added']);
  server.close();
});

test('import waits between shop pages, but not for links it already has', async () => {
  const { server, send } = await startImport(async () => new Response(page, { status: 200 }), 60);
  const urls = ['https://8.8.8.8/a', 'https://8.8.8.8/b'];
  let start = Date.now();
  await send(urls);
  assert.ok(Date.now() - start >= 60);
  start = Date.now();
  await send(urls);
  assert.ok(Date.now() - start < 60);
  server.close();
});

// Cards shaped like the real Zalando wishlist page (product names changed).
const wishlistCards = JSON.parse(readFileSync(new URL('./fixtures/zalando-wishlist-cards.json', import.meta.url), 'utf8'));

test('productCards reads brand, name, colour, current price, size and photo from wishlist cards', () => {
  const cards = productCards(wishlistCards, 'https://www.zalando.cz/boards/favorites');
  assert.deepEqual(cards, [
    { url: 'https://www.zalando.cz/acme-hebo-jednoduche-tricko-white-ac121d00y-a11.html', brand: 'Acme', name: 'HEBO', color: 'white', price_text: '2 665,00 Kč', size: 'S', image_url: 'https://img01.ztat.net/article/spp-media-p1/aaa/bbb.jpg?imwidth=300', sold_out: true, availability: 'sold_out', regular_price_text: '4 100,00 Kč' },
    { url: 'https://www.zalando.cz/acme-top-pearl-ac121e035-b11.html', brand: 'Acme', name: 'TOP MITZI', color: 'pearl', price_text: '3 000,00 Kč', size: '34', image_url: 'https://img01.ztat.net/article/spp-media-p1/ccc/ddd.jpg?imwidth=300', sold_out: false, availability: 'available', regular_price_text: '5 000,00 Kč' },
    // No model name: "Pásek - nero" is type and colour. A photo that is not a web address is dropped.
    { url: 'https://www.zalando.cz/acme-pasek-nero-ac151d01t-k11.html', brand: 'Acme', name: 'Pásek', color: 'nero', price_text: '1 999,00 Kč', size: null, image_url: null, sold_out: false, availability: 'available', regular_price_text: null },
  ]);
  assert.deepEqual(productCards(wishlistCards, 'https://unknown-shop.example/'), []);
  assert.deepEqual(productCards(null, 'https://www.zalando.cz/'), []);
});

test('POST /api/import-cards saves wishlist cards without opening product pages', async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
  const asked = [];
  const { server, send } = await (async () => {
    const app = http.createServer(createApp(createStore(openDb(':memory:')), { uploadDir: mkdtempSync(join(tmpdir(), 'imp-')), importDelayMs: 0, ratesFn: async () => ({ EUR: 25 }), fetchFn: async (u) => { asked.push(String(u)); return new Response(jpeg, { status: 200 }); } }));
    await new Promise((r) => app.listen(0, r));
    const post = (body) => fetch(`http://127.0.0.1:${app.address().port}/api/import-cards`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-profile': 'nasta' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }));
    return { server: app, send: post };
  })();
  const cards = productCards(wishlistCards, 'https://www.zalando.cz/boards/favorites');
  const first = await send({ cards: [...cards, { url: 'javascript:alert(1)', name: 'x' }, { url: 'https://www.zalando.cz/x-ab1234567-a11.html', name: '' }, { ...cards[0], url: 'https://www.zalando.cz/y-ab1234567-b11.html', price_text: '99 €' }] });
  assert.equal(first.status, 200);
  assert.deepEqual(first.json.results.map((r) => r.status), ['added', 'added', 'added', 'failed', 'failed', 'added']);
  assert.deepEqual(first.json.results.map((r) => r.price), [2665, 3000, 1999, undefined, undefined, 2475]); // other currencies at the bank's rate (99 € × 25)
  assert.deepEqual(first.json.results.map((r) => r.photo), [true, true, false, undefined, undefined, true]);
  assert.ok(asked.every((u) => u.startsWith('https://img01.ztat.net/')), 'only photos are fetched, never product pages');
  const again = await send({ cards });
  assert.deepEqual(again.json.results.map((r) => r.status), ['already in your list', 'already in your list', 'already in your list']);
  assert.equal((await send({ cards: [] })).status, 400);
  server.close();
});

test('two imports of the same card at the same time save it once', async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
  const uploadDir = mkdtempSync(join(tmpdir(), 'imp-'));
  // A slow photo copy keeps both requests "in flight" at the same time, like a closed popup plus a new click.
  const fetchFn = async () => { await new Promise((r) => setTimeout(r, 80)); return new Response(jpeg, { status: 200 }); };
  const store = createStore(openDb(':memory:'));
  const server = http.createServer(createApp(store, { uploadDir, fetchFn, importDelayMs: 0 }));
  await new Promise((r) => server.listen(0, r));
  const post = () => fetch(`http://127.0.0.1:${server.address().port}/api/import-cards`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-profile': 'nasta' }, body: JSON.stringify({ cards: productCards(wishlistCards, 'https://www.zalando.cz/boards/favorites').slice(0, 1) }) }).then((r) => r.json());
  const [a, b] = await Promise.all([post(), post()]);
  assert.deepEqual([a.results[0].status, b.results[0].status].sort(), ['added', 'already in your list']);
  assert.equal(store.listItems('nasta').length, 1);
  assert.equal(readdirSync(uploadDir).length, 1); // the second photo copy is removed again
  server.close();
});

test('productCards reads Answear wishlist cards, including prices and sizes written on one line', () => {
  const raw = JSON.parse(readFileSync(new URL('./fixtures/answear-wishlist-cards.json', import.meta.url), 'utf8'));
  assert.deepEqual(productCards(raw, 'https://answear.cz/wishlist'), [
    { url: 'https://answear.cz/p/acme-reformer-bezova-rfm00001-17-1000001', brand: 'Acme', name: 'Reformer', color: 'béžová', price_text: '2899 Kč', size: 'One Size', sold_out: false, image_url: 'https://img2.ans-media.com/i/474x717/AW26-AAAA-99X_F1.avif?v=1', availability: 'last_piece', regular_price_text: null },
    // Discount badges come before the brand; the current price comes before the usual one.
    { url: 'https://answear.cz/p/acme-oboustranny-pasek-damsky-kozeny-cerny-1000002', brand: 'Acme', name: 'Oboustranný pásek dámský kožený', color: 'černá', price_text: '3899 Kč', size: 'S', sold_out: false, image_url: 'https://img2.ans-media.com/i/474x717/AW26-BBBB-99X_F1.avif?v=1', availability: 'last_piece', regular_price_text: '6299 Kč' },
    { url: 'https://answear.cz/p/acme-rukavice-damske-kozene-cerne-1000003', brand: 'Acme', name: 'Rukavice dámské kožené', color: 'černá', price_text: '3 699 Kč', size: 'M', sold_out: true, image_url: null, availability: 'sold_out', regular_price_text: '5 799 Kč' },
  ]);
});

test('products you only viewed are never imported: a card needs a "remove from wishlist" button', () => {
  const viewed = { href: 'https://answear.cz/p/acme-saty-bila-1000009', headings: [], lines: ['Acme', 'Šaty lněné', '3599 Kč', 'Přidat k oblíbeným'], image: '' };
  assert.deepEqual(productCards([viewed], 'https://answear.cz/oblibene'), []);
  assert.deepEqual(productCards([{ ...viewed, onWishlist: false }], 'https://answear.cz/oblibene'), []);
  assert.equal(productCards([{ ...viewed, onWishlist: true }], 'https://answear.cz/oblibene').length, 1);
});

// A running app for the wishlist tests, with photos that copy instantly.
async function wishlistApp() {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
  const uploadDir = mkdtempSync(join(tmpdir(), 'imp-'));
  const server = http.createServer(createApp(createStore(openDb(':memory:')), { uploadDir, importDelayMs: 0, fetchFn: async () => new Response(jpeg, { status: 200 }) }));
  await new Promise((r) => server.listen(0, r));
  const call = (method, path, body, profile = 'nasta') => fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, { method, headers: { 'content-type': 'application/json', 'x-profile': profile }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: r.status === 204 ? null : await r.json() }));
  return { server, call, uploadDir };
}
const zalandoPage = 'https://www.zalando.cz/boards/favorites';
const zip = { url: 'https://www.zalando.cz/acme-zip-trousers-ac121a00z-q11.html', brand: 'Acme', name: 'ZIP TROUSERS', color: 'black', price_text: '999,00 Kč', image_url: 'https://img01.ztat.net/zip.jpg' };

test('sending the wishlist again records new prices for products already in the app', async () => {
  const { server, call } = await wishlistApp();
  const [card] = productCards(wishlistCards, zalandoPage);
  const first = await call('POST', 'import-cards', { cards: [card] });
  const id = first.json.results[0].id;
  const cheaper = await call('POST', 'import-cards', { cards: [{ ...card, price_text: '2 500,00 Kč' }] });
  assert.deepEqual(cheaper.json.results.map((r) => [r.status, r.old_price, r.price]), [['price changed', 2665, 2500]]);
  const same = await call('POST', 'import-cards', { cards: [{ ...card, price_text: '2 500,00 Kč' }] });
  assert.equal(same.json.results[0].status, 'already in your list');
  const item = await call('GET', `items/${id}`);
  assert.equal(item.json.sources[0].price, 2500);
  assert.deepEqual(item.json.history.map((h) => h.price), [2665, 2500]); // the same price twice in a day is not repeated
  server.close();
});

test('products no longer on the wishlist are listed, and removed only when asked', async () => {
  const { server, call, uploadDir } = await wishlistApp();
  const [a, b, c] = productCards(wishlistCards, zalandoPage);
  const imported = await call('POST', 'import-cards', { cards: [a, b, c, zip] });
  const ids = Object.fromEntries(imported.json.results.map((r) => [r.url, r.id]));
  // Added by hand with Zalando as its only shop: offered too, because it may be an old wishlist product.
  const byHand = await call('POST', 'items', { name: 'OLD COAT', brand: 'Acme', sources: [{ shop: 'Zalando', price: 100, url: 'https://www.zalando.cz/acme-old-coat-ac121a00o-q11.html' }] });
  // A Zalando price added for comparison to a product from another shop: never offered.
  const compared = await call('POST', 'items', { name: 'Bag', brand: 'Acme', sources: [{ shop: 'Answear', price: 500, url: 'https://answear.cz/p/acme-bag-1' }] });
  await call('POST', `items/${compared.json.id}/sources`, { shop: 'Zalando', price: 450, url: 'https://www.zalando.cz/acme-bag-ac121a00b-q11.html' });

  // b is gone from the wishlist; ZIP TROUSERS is still there but unavailable, with only its title.
  const check = await call('POST', 'wishlist-check', { page_url: zalandoPage, urls: [a.url, c.url], unavailable: [{ name: 'zip trousers', color: 'Black' }] });
  assert.equal(check.json.shop, 'Zalando');
  assert.deepEqual(check.json.missing.map((m) => m.name).sort(), ['OLD COAT', 'TOP MITZI']);
  assert.equal((await call('GET', 'items')).json.length, 6, 'checking removes nothing');

  const sourceIds = check.json.missing.map((m) => m.source_id);
  assert.equal((await call('POST', 'wishlist-remove', { source_ids: sourceIds }, 'mom')).json.removed, 0, 'another profile cannot remove them');
  const photosBefore = readdirSync(uploadDir).length;
  assert.equal((await call('POST', 'wishlist-remove', { source_ids: sourceIds })).json.removed, 2);
  const left = (await call('GET', 'items')).json.map((i) => i.name).sort();
  assert.deepEqual(left, ['Bag', 'HEBO', 'Pásek', 'ZIP TROUSERS']);
  assert.equal(readdirSync(uploadDir).length, photosBefore - 1); // TOP MITZI's photo; OLD COAT had none
  assert.ok(ids[b.url] && !left.includes('TOP MITZI'));

  assert.equal((await call('POST', 'wishlist-check', { page_url: 'https://example.com/', urls: [a.url] })).status, 400);
  assert.equal((await call('POST', 'wishlist-check', { page_url: zalandoPage, urls: [] })).status, 400);
  server.close();
});

test('unavailableCards reads the title of wishlist products that have no link', () => {
  const raw = [
    { href: '', headings: ['ZIP TROUSERS - Kalhoty - black'], lines: ['Není k dispozici', 'ZIP TROUSERS - Kalhoty - black'], onWishlist: true },
    { href: '', headings: ['Vysoká obuv - black'], lines: [], onWishlist: true },
    { href: '', headings: ['VIEWED - Top - red'], lines: [], onWishlist: false },
    ...wishlistCards,
  ];
  assert.deepEqual(unavailableCards(raw, zalandoPage), [{ name: 'ZIP TROUSERS', color: 'black' }, { name: 'Vysoká obuv', color: 'black' }]);
});

test('sending the wishlist saves whether each product is in stock, and updates it next time', async () => {
  const { server, call } = await wishlistApp();
  const [hebo, top] = productCards(wishlistCards, zalandoPage); // HEBO is "Vyprodáno" on the card
  const first = await call('POST', 'import-cards', { cards: [hebo, top] });
  const ids = first.json.results.map((r) => r.id);
  const items = (await call('GET', 'items')).json;
  const view = (id) => items.find((i) => i.id === id);
  assert.equal(view(ids[0]).sold_out, true);
  assert.equal(view(ids[0]).best, null, 'a sold-out product has no cheapest shop');
  assert.equal(view(ids[0]).last_price.final, 2665, 'its last price is still known');
  assert.equal(view(ids[1]).sold_out, false);
  assert.equal(view(ids[1]).sources[0].availability, 'available');
  // Back in stock on the next send.
  const again = await call('POST', 'import-cards', { cards: [{ ...hebo, sold_out: false, availability: 'available' }] });
  assert.deepEqual([again.json.results[0].was, again.json.results[0].availability], ['sold_out', 'available']);
  const after = (await call('GET', `items/${ids[0]}`)).json;
  assert.equal(after.sold_out, false);
  assert.equal(after.best.shop, 'Zalando');
  // An unknown value from the page is ignored, not saved.
  await call('POST', 'import-cards', { cards: [{ ...hebo, availability: 'maybe' }] });
  assert.equal((await call('GET', `items/${ids[0]}`)).json.sources[0].availability, 'available');
  server.close();
});

test('a reduced price is saved with the shop\'s usual price, and cleared when the sale ends', async () => {
  const { server, call } = await wishlistApp();
  const [, top] = productCards(wishlistCards, zalandoPage); // TOP MITZI: 3 000 Kč, usual 5 000 Kč
  const id = (await call('POST', 'import-cards', { cards: [top] })).json.results[0].id;
  let item = (await call('GET', `items/${id}`)).json;
  assert.deepEqual(item.sale, { regular: 5000, price: 3000, percent: 40 });
  assert.equal(item.sources[0].regular_price, 5000);
  // A "usual price" below today's price is not a sale.
  await call('POST', 'import-cards', { cards: [{ ...top, price_text: '6 000,00 Kč' }] });
  item = (await call('GET', `items/${id}`)).json;
  assert.equal(item.sale, null);
  assert.equal(item.sources[0].regular_price, null);
  // On the list: the change of price is there for "cheaper in the last 2 days".
  await call('POST', 'import-cards', { cards: [{ ...top, price_text: '2 500,00 Kč' }] });
  const listed = (await call('GET', 'items')).json.find((i) => i.id === id);
  assert.equal(listed.change.to, 2500);
  assert.equal(listed.change.date, new Date().toISOString().slice(0, 10));
  assert.equal(listed.sale.percent, 50);
  server.close();
});

test('Shopbop "My Hearts": brand and name before the price, sale and usual price in dollars, sold out', async () => {
  const { productCards } = await import('../extension/collect.js');
  const { readFileSync } = await import('node:fs');
  const raw = JSON.parse(readFileSync(new URL('./fixtures/shopbop-hearts-cards.json', import.meta.url)));
  const cards = productCards(raw, 'https://www.shopbop.com/my-hearts');
  assert.deepEqual(cards.map((c) => [c.brand, c.name, c.price_text, c.regular_price_text, c.availability]), [
    ['Hill House Home', 'The Lucille Dress', '$174.00', '$348.00', 'available'],
    ['Veronica Beard', 'Braddock Pants', '$498.00', null, 'available'],
    ['Carelli', 'Ruth Faux Fur Coat', '$1,428.00', null, 'sold_out'],
  ], 'not-hearted products are left out');
  assert.equal(cards[0].url, 'https://www.shopbop.com/lucille-dress-hill-house-home/vp/v=1/1523163076.htm');
});

test('dollar prices are converted to CZK; a new exchange rate alone is not a price change', async (t) => {
  let usd = 20;
  const server = http.createServer(createApp(createStore(openDb(':memory:')), { uploadDir: mkdtempSync(join(tmpdir(), 'sb-')), ratesFn: async () => ({ USD: usd }), fetchFn: async () => new Response('', { status: 404 }) }));
  await new Promise((r) => server.listen(0, r));
  t.after(() => server.close());
  const send = (cards) => fetch(`http://127.0.0.1:${server.address().port}/api/import-cards`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-profile': 'nasta' }, body: JSON.stringify({ cards }) }).then((r) => r.json());
  const card = { url: 'https://www.shopbop.com/lucille-dress-hill-house-home/vp/v=1/1523163076.htm', brand: 'Hill House Home', name: 'The Lucille Dress', price_text: '$174.00', regular_price_text: '$348.00', availability: 'available' };
  const first = await send([card]);
  assert.equal(first.results[0].status, 'added');
  assert.equal(first.results[0].price, 3480); // 174 × 20
  usd = 21;
  const again = await send([card]);
  assert.equal(again.results[0].status, 'already in your list', 'same dollar price, only the rate moved');
  assert.equal(again.results[0].price, 3480);
  const cheaper = await send([{ ...card, price_text: '$150.00' }]);
  assert.equal(cheaper.results[0].status, 'price changed');
  assert.equal(cheaper.results[0].price, 3150); // 150 × 21
});
