import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, sampleState } from '../demo/api.js';

test('demo: sample data shows every feature', () => {
  const s = sampleState('https://demo.test');
  const items = handle(s, 'GET', '/items');
  assert.equal(items.length, 30);
  assert.deepEqual(items.filter((i) => i.category === 'Other').map((i) => i.name), []);
  assert.ok(items.some((i) => i.sold_out) && items.some((i) => i.sale) && items.some((i) => i.at_target));
  assert.deepEqual(handle(s, 'GET', '/matches').map((p) => p.shared), [['orbit'], ['juniper']].sort());
  assert.ok(handle(s, 'GET', '/alerts').watched.every((w) => w.watch_best));
});

test('demo: compare, merge, target, codes and delivery work on the visitor\'s copy', () => {
  const s = sampleState();
  const item = s.items.find((i) => i.name === 'Juniper Tote');
  const first = handle(s, 'POST', `/items/${item.id}/search-other-shops`).shops[0];
  assert.equal(first.from_cache, undefined);
  const again = handle(s, 'POST', `/items/${item.id}/search-other-shops`).shops[0];
  assert.equal(again.from_cache, true);
  assert.deepEqual(again.results, first.results, 'the same offers every time');
  // A product the quick search does not find: "Search harder" does.
  const hard = s.items.find((i) => i.id % 5 === 2);
  assert.equal(handle(s, 'POST', `/items/${hard.id}/search-other-shops`).shops[0].can_search_harder, true);
  assert.ok(handle(s, 'POST', `/items/${hard.id}/search-other-shops?deep=1`).shops[0].results.length);

  const pair = handle(s, 'GET', '/matches')[0];
  assert.equal(handle(s, 'POST', '/matches/merge', { keep: pair.a.id, merge: pair.b.id }).sources.length, 2);
  assert.equal(handle(s, 'PATCH', `/items/${hard.id}`, { target_price: '4 000 Kč' }).target_price, 4000);
  assert.throws(() => handle(s, 'PATCH', `/items/${hard.id}`, { target_price: 'abc' }), /number/);
  assert.equal(handle(s, 'PUT', '/delivery/Zalando', { fee: '79' }).overrides.Zalando.fee, 79);
  assert.throws(() => handle(s, 'POST', '/extract', { url: 'https://x.test' }), /does not open shop pages/);
  assert.throws(() => handle(s, 'POST', '/alerts/digest'), /sends no emails.*[1-9]\d* price drops/);
});
