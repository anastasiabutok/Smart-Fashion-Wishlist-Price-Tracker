import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deliveredCost, parseDeliveryText } from '../public/delivery.js';
import { parseShoppingResults } from '../src/shopping.js';
import { openDb, createStore } from '../src/db.js';
import { createApp } from '../src/server.js';

const EUR = 25;

test('EU shop: price plus its own delivery fee, free over the limit, no customs', () => {
  const below = deliveredCost({ shop: 'AboutYou', price: 400 }, {}, EUR);
  assert.equal(below.fee, 49);
  assert.equal(below.customs, 0);
  assert.equal(below.total, 449);
  assert.equal(deliveredCost({ shop: 'AboutYou', price: 900 }, {}, EUR).total, 900); // free over 499 Kč
  // Mytheresa: €13 below €400, free above (in CZK at the rate).
  assert.equal(deliveredCost({ shop: 'Mytheresa', price: 5000 }, {}, EUR).total, 5000 + 325);
  assert.equal(deliveredCost({ shop: 'Mytheresa', price: 12000 }, {}, EUR).total, 12000);
});

test('Google’s delivery figure for the offer wins; an unknown fee is flagged, not guessed', () => {
  const g = deliveredCost({ shop: 'Some Shop', price: 1000, delivery: 99 }, {}, EUR);
  assert.equal(g.total, 1099);
  assert.equal(g.fee_from, 'Google Shopping');
  const z = deliveredCost({ shop: 'Zalando', price: 300 }, {}, EUR); // under 499 Kč, fee not stated
  assert.equal(z.fee, null);
  assert.equal(z.total, 300);
  assert.match(z.notes.join(' '), /Delivery fee unknown/);
  assert.equal(deliveredCost({ shop: 'Zalando', price: 3000 }, {}, EUR).fee, 0);
});

test('outside the EU: €3 flat duty up to €150, 12 % above, 21 % VAT and the courier fee', () => {
  // A shop entered as outside the EU, paid on delivery: 2000 + 200 delivery = 2200 Kč (= €88).
  const small = deliveredCost({ shop: 'US Shop', price: 2000 }, { 'US Shop': { region: 'non_eu', fee: 200 } }, EUR);
  assert.equal(small.duty, 75);                                // €3
  assert.equal(small.vat, Math.round((2200 + 75) * 0.21));     // 478
  assert.equal(small.clearance, 300);
  assert.equal(small.total, 2200 + 75 + 478 + 300);
  // 10 000 Kč (= €400): 12 % duty.
  const big = deliveredCost({ shop: 'US Shop', price: 10000 }, { 'US Shop': { region: 'non_eu', fee: 0 } }, EUR);
  assert.equal(big.duty, 1200);
  assert.equal(big.vat, Math.round(11200 * 0.21));
  // Shopbop charges import fees at checkout: duty and VAT, but no courier fee.
  const sb = deliveredCost({ shop: 'Shopbop', price: 10000 }, {}, EUR);
  assert.equal(sb.clearance, 0);
  assert.ok(sb.customs > 0);
  // Farfetch includes duties and taxes.
  assert.equal(deliveredCost({ shop: 'Farfetch', price: 10000 }, {}, EUR).customs, 0);
});

test('a dollar price from an unknown shop counts as outside the EU; your details win; no delivery to CZ', () => {
  const usd = deliveredCost({ shop: 'Unknown US', price: 5000, foreign_currency: 'USD' }, {}, EUR);
  assert.equal(usd.region, 'non_eu');
  assert.equal(usd.region_guessed, true);
  assert.equal(deliveredCost({ shop: 'Zalando', price: 300 }, { Zalando: { fee: 79 } }, EUR).total, 379);
  const no = deliveredCost({ shop: 'X', price: 100 }, { X: { ships: false } }, EUR);
  assert.equal(no.ships, false);
  assert.equal(no.total, null);
});

test('Google’s Czech delivery texts', () => {
  assert.equal(parseDeliveryText('Doprava zdarma'), 0);
  assert.equal(parseDeliveryText('Doprava: 99 Kč'), 99);
  assert.equal(parseDeliveryText('+ 1 250 Kč doprava'), 1250);
  assert.equal(parseDeliveryText('Free delivery'), 0);
  assert.equal(parseDeliveryText(''), null);
  assert.equal(parseDeliveryText('Doručení do 3 dnů'), null);
});

test('Google Shopping results keep their delivery fee', async () => {
  const out = await parseShoppingResults({ shopping_results: [
    { title: 'Bag', source: 'Shop A', link: 'https://a.test/p', price: '1 000 Kč', extracted_price: 1000, delivery: 'Doprava 79 Kč' },
    { title: 'Bag', source: 'Shop B', link: 'https://b.test/p', price: '1 100 Kč', extracted_price: 1100 },
  ] });
  assert.equal(out[0].delivery, 79);
  assert.equal('delivery' in out[1], false);
});

test('delivery API: save your details for a shop, validate amounts, reset', async (t) => {
  const uploadDir = mkdtempSync(join(tmpdir(), 'pt-uploads-'));
  const server = http.createServer(createApp(createStore(openDb(':memory:')), { uploadDir, ratesFn: async () => ({ EUR: 25 }) }));
  await new Promise((r) => server.listen(0, r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/delivery`;
  const call = async (method, path = '', body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-profile': 'nasta' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json() };
  };
  const first = await call('GET');
  assert.equal(first.json.eur_rate, 25);
  assert.equal(first.json.known.Mytheresa.fee_eur, 13);
  assert.deepEqual(first.json.overrides, {});
  const saved = await call('PUT', '/Zalando', { fee: '79 Kč', free_over: '499', region: 'eu', ships: true });
  assert.deepEqual(saved.json.overrides.Zalando, { ships: true, fee: 79, free_over: 499, region: 'eu' });
  assert.equal((await call('PUT', '/Zalando', { fee: 'abc' })).status, 400);
  await call('PUT', '/Zalando%20Lounge', { ships: false });
  assert.equal((await call('GET')).json.overrides['Zalando Lounge'].ships, false);
  assert.equal((await call('DELETE', '/Zalando')).json.overrides.Zalando, undefined);
  // Another profile does not see them.
  const other = await fetch(base, { headers: { 'x-profile': 'someone' } }).then((r) => r.json());
  assert.deepEqual(other.overrides, {});
});
