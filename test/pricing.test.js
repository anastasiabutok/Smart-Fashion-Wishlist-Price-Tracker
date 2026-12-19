import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestPrice, rankSources, ageLabel, atOrBelowTarget, allSoldOut, latestChange, saleOf } from '../src/pricing.js';

const NOW = new Date('2026-11-09T12:00:00');
const code22 = { shop: 'all', type: 'percent', value: 22, min_order: 1499, valid_to: '2026-12-31' };

test('Staud example: 6138 CZK with 22% code', () => {
  const r = bestPrice({ shop: 'Zalando', price: 6138 }, [code22], NOW);
  assert.equal(r.final, 4787.64);
  assert.equal(r.code, code22);
});

test('code skipped when below minimum order', () => {
  const r = bestPrice({ shop: 'Zalando', price: 1000 }, [code22], NOW);
  assert.equal(r.final, 1000);
  assert.equal(r.code, null);
});

test('expired code is skipped', () => {
  const r = bestPrice({ shop: 'Zalando', price: 5000 }, [{ ...code22, valid_to: '2026-11-01' }], NOW);
  assert.equal(r.final, 5000);
});

test('code for another shop is skipped', () => {
  const r = bestPrice({ shop: 'Answear', price: 5000 }, [{ ...code22, shop: 'Zalando' }], NOW);
  assert.equal(r.final, 5000);
});

test('best single code wins, no stacking', () => {
  const fixed = { shop: 'all', type: 'fixed', value: 500 };
  const r = bestPrice({ shop: 'Zalando', price: 3000 }, [code22, fixed], NOW);
  assert.equal(r.final, 2340); // 22% = 660 off beats 500
  assert.equal(r.code, code22);
});

test('sources sorted by final price, code can flip the order', () => {
  const sources = [
    { shop: 'Mytheresa', price: 3000, price_date: '2026-11-09' },
    { shop: 'Zalando', price: 1500, price_date: '2026-11-08' },
    { shop: 'Lounge', price: null, price_date: null },
    { shop: 'Farfetch', price: 1800, price_date: '2026-11-07' },
  ];
  const ranked = rankSources(sources, [{ shop: 'Farfetch', type: 'percent', value: 30 }], NOW);
  assert.deepEqual(ranked.map((r) => r.shop), ['Farfetch', 'Zalando', 'Mytheresa', 'Lounge']);
  assert.equal(ranked[0].cheapest, true);
  assert.equal(ranked[3].age, 'not checked yet');
});

test('age labels', () => {
  assert.equal(ageLabel('2026-11-09', NOW), 'today');
  assert.equal(ageLabel('2026-11-08', NOW), '1 day ago');
  assert.equal(ageLabel('2026-11-07', NOW), '2 days ago');
});

test('target price badge', () => {
  const ranked = rankSources([{ shop: 'Zalando', price: 4000 }], [], NOW);
  assert.equal(atOrBelowTarget(ranked, 5000), true);
  assert.equal(atOrBelowTarget(ranked, 3000), false);
  assert.equal(atOrBelowTarget(ranked, null), false);
});

test('a sold-out shop is never the cheapest, is listed after buyable ones, and does not count for the target', () => {
  const sources = [
    { shop: 'Zalando', price: 4000, availability: 'sold_out' },
    { shop: 'Answear', price: 5000, availability: 'last_piece' },
    { shop: 'Farfetch', price: 6000, availability: null },
  ];
  const ranked = rankSources(sources, []);
  assert.deepEqual(ranked.map((r) => [r.shop, Boolean(r.cheapest)]), [['Answear', true], ['Farfetch', false], ['Zalando', false]]);
  assert.equal(atOrBelowTarget(ranked, 4500), false, 'only the sold-out shop is under the target');
  assert.equal(atOrBelowTarget(ranked, 5000), true);
  assert.equal(allSoldOut(ranked), false);
  assert.equal(allSoldOut([{ availability: 'sold_out' }, { availability: 'sold_out' }]), true);
  assert.equal(allSoldOut([]), false);
  const onlyGone = rankSources([{ shop: 'Zalando', price: 4000, availability: 'sold_out' }], []);
  assert.ok(!onlyGone.some((r) => r.cheapest), 'nothing is cheapest when nothing can be bought');
});

test('latest price change: biggest drop across shops, or the rise when nothing dropped', () => {
  assert.equal(latestChange([]), null);
  assert.equal(latestChange([{ shop: 'Zalando', price: 100, date: '2026-12-01' }, { shop: 'Zalando', price: 100, date: '2026-12-02' }]), null, 'no change');
  assert.deepEqual(latestChange([
    { shop: 'Zalando', price: 14050, date: '2026-11-09' }, { shop: 'Zalando', price: 11943, date: '2026-12-07' },
    { shop: 'Answear', price: 5000, date: '2026-11-09' }, { shop: 'Answear', price: 4900, date: '2026-12-07' },
  ]), { shop: 'Zalando', from: 14050, to: 11943, date: '2026-12-07' });
  assert.deepEqual(latestChange([{ shop: 'Answear', price: 3000, date: '2026-12-01' }, { shop: 'Answear', price: 3300, date: '2026-12-07' }]), { shop: 'Answear', from: 3000, to: 3300, date: '2026-12-07' });
  // The last change counts, compared with the previous different price.
  assert.deepEqual(latestChange([{ shop: 'Z', price: 100, date: 'a' }, { shop: 'Z', price: 80, date: 'b' }, { shop: 'Z', price: 80, date: 'c' }]), { shop: 'Z', from: 100, to: 80, date: 'c' });
});

test('a shop\'s own discount needs a usual price above today\'s price', () => {
  assert.deepEqual(saleOf({ price: 3000, regular_price: 5000 }), { regular: 5000, price: 3000, percent: 40 });
  assert.equal(saleOf({ price: 3000, regular_price: 3000 }), null);
  assert.equal(saleOf({ price: 3000, regular_price: null }), null);
  assert.equal(saleOf(null), null);
});

test('the small graph keeps the first day, the changes and the last day, at the lowest price per day', async () => {
  const { trendPoints } = await import('../src/pricing.js');
  const h = (date, price) => ({ date, price, shop: 'Zalando' });
  assert.deepEqual(trendPoints([h('2026-12-01', 100), h('2026-12-02', 100), h('2026-12-03', 90), h('2026-12-03', 80), h('2026-12-04', 80), h('2026-12-05', 80)]),
    [{ date: '2026-12-01', price: 100 }, { date: '2026-12-03', price: 80 }, { date: '2026-12-05', price: 80 }]);
  assert.deepEqual(trendPoints([]), []);
});
