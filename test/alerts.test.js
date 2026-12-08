import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bestElsewhere, watchHit, digestPicks, digestEmail, watchEmail } from '../src/alerts.js';
import { openDb, createStore } from '../src/db.js';
import { createApp } from '../src/server.js';

test('the best offer elsewhere: real matches only, delivered price, never sold out', () => {
  const compare = { shops: [
    { shop: 'Answear', results: [{ shop: 'Answear', url: 'https://a/1', name: 'Romy', color: 'hnědá', price: 9000, availability: 'sold_out' }, { shop: 'Answear', url: 'https://a/2', name: 'Romy', color: 'hnědá', price: 9500 }],
      similar: [{ shop: 'Answear', url: 'https://a/3', name: 'Romy Small', price: 100 }], other_colours: [{ shop: 'Answear', url: 'https://a/4', name: 'Romy', price: 50 }] },
    { shop: 'Google Shopping', results: [{ shop: 'AboutYou', url: 'https://g/1', go: 'tok', name: 'Romy tote', price: 9400 }] },
  ] };
  const best = bestElsewhere(compare, { eurRate: 25 });
  // AboutYou 9400 + free delivery (over 499) beats Answear 9500; the sold-out 9000, similar and other colours do not count.
  assert.deepEqual([best.shop, best.total, best.go, best.colour_stated], ['AboutYou', 9400, 'tok', false]);
  assert.equal(bestElsewhere({ shops: [] }), null);
});

test('an email only when cheaper than yours (or at target), and never twice for the same offer', () => {
  const offer = { total: 9000 };
  assert.equal(watchHit({}, 10000, offer), true);
  assert.equal(watchHit({}, 9200, offer), false, 'less than 3 % cheaper is not worth an email');
  assert.equal(watchHit({ target_price: 9000 }, 8800, offer), true, 'reaches the target even if not cheaper');
  assert.equal(watchHit({}, null, offer), true, 'sold out where you have it');
  assert.equal(watchHit({ watch_notified: 9000 }, 10000, offer), false, 'already emailed');
  assert.equal(watchHit({ watch_notified: 9500 }, 10000, offer), true, 'lower than last time');
  assert.match(watchEmail([{ item: { id: 5, brand: 'Tory Burch', name: 'Romy' }, offer: { shop: 'X', total: 9000, fee_known: false }, own: 10000 }], 'http://app').text, /9\s000 Kč delivered at X \(you can buy it for 10\s000 Kč now\); delivery fee not known; colour not stated/);
});

test('weekly picks: 20 % cheaper than a week ago, and sales of 20 % or more only once', () => {
  const now = new Date('2026-12-14T10:00:00Z');
  const history = {
    1: [{ date: '2026-12-01', shop: 'Zalando', price: 10000 }, { date: '2026-12-13', shop: 'Zalando', price: 7500 }],
    2: [{ date: '2026-12-01', shop: 'Zalando', price: 10000 }, { date: '2026-12-13', shop: 'Zalando', price: 9000 }],
    3: [{ date: '2026-12-01', shop: 'Answear', price: 5000 }],
    4: [{ date: '2026-12-01', shop: 'Answear', price: 3000 }], // already this price a week ago: no drop
  };
  const views = [
    { id: 1, name: 'A', best: { price: 7500, shop: 'Zalando' } },
    { id: 2, name: 'B', best: { price: 9000, shop: 'Zalando' } },                            // −10 %: not enough
    { id: 3, name: 'C', best: { price: 3500, shop: 'Answear' }, sale: { percent: 30, regular: 5000 } },
    { id: 4, name: 'D', best: { price: 3000, shop: 'Answear' }, sale: { percent: 25, regular: 4000 } },
  ];
  // Item 3 dropped from 5000 to 3500 (−30 %): a drop. Item 4's sale was in last week's email.
  const picks = digestPicks(views, (id) => history[id].map((h) => ({ ...h, price: id === 3 && h.date === '2026-12-01' ? 5000 : h.price })), { now, lastSaleIds: new Set([4]) });
  assert.deepEqual(picks.drops.map((d) => [d.view.id, d.percent]), [[3, 30], [1, 25]]);
  assert.deepEqual(picks.sales, []);
  const fresh = digestPicks([{ id: 4, name: 'D', best: { price: 3000, shop: 'Answear' }, sale: { percent: 25, regular: 4000 } }], () => [{ date: '2026-12-10', shop: 'Answear', price: 3000 }], { now });
  assert.deepEqual(fresh.sales.map((x) => x.view.id), [4]);
  const mail = digestEmail(picks, 'http://app');
  assert.match(mail.subject, /2 price drops/);
  assert.match(mail.text, /A: 7\s500 Kč at Zalando, was 10\s000 Kč \(−25 %\)/);
});

test('star an item, the timer compares it, emails once, and keeps a reserve of Google searches', async (t) => {
  const before = { SERPAPI_KEY: process.env.SERPAPI_KEY, RESEND_API_KEY: process.env.RESEND_API_KEY };
  process.env.SERPAPI_KEY = 'test-key';
  process.env.RESEND_API_KEY = 're_test';
  t.after(() => { for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  let left = 200;
  const emails = [];
  const search = { shopping_results: [{ title: 'Kožená kabelka Coach Brooklyn Shoulder Bag 39 hnědá', source: 'AboutYou', link: 'https://www.aboutyou.cz/p/coach-brooklyn-39', price: '8 000 Kč', extracted_price: 8000 }] };
  const app = createApp(createStore(openDb(':memory:')), {
    uploadDir: mkdtempSync(join(tmpdir(), 'alerts-')), ratesFn: async () => ({ EUR: 25 }),
    fetchFn: async (u) => {
      const url = String(u);
      if (url.startsWith('https://serpapi.com/account')) return new Response(JSON.stringify({ total_searches_left: left }), { status: 200 });
      if (url.includes('engine=google_shopping')) { left--; return new Response(JSON.stringify(search), { status: 200 }); }
      return new Response('<html></html>', { status: 200 });
    },
    emailFetchFn: async (u, init) => { emails.push(JSON.parse(init.body)); return new Response('{}', { status: 200 }); },
  });
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  t.after(() => server.close());
  const call = (method, path, body) => fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, { method, headers: { 'content-type': 'application/json', 'x-profile': 'nasta' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: await r.json() }));
  await call('PUT', 'settings', { email: 'me@example.com' });
  const item = (await call('POST', 'items', { name: 'Kožená kabelka Coach Brooklyn Shoulder Bag 39', brand: 'Coach', color: 'hnědá', sources: [{ shop: 'Answear', price: 10399, url: 'https://answear.cz/p/kozena-kabelka-coach-brooklyn-shoulder-bag-39-hneda-barva-1' }] })).json;
  assert.equal((await call('PATCH', `items/${item.id}`, { watched: true })).json.watched, true);

  let run = await app.runAlerts();
  assert.equal(run.nasta.watch.checked, 1);
  assert.equal(run.nasta.watch.emailed, 1);
  assert.match(emails[0].subject, /8\s000 Kč at AboutYou/);
  const alerts = (await call('GET', 'alerts')).json;
  assert.equal(alerts.watched[0].watch_best.shop, 'AboutYou');
  assert.equal((await call('GET', `items/${item.id}`)).json.watch_best.total, 8000);

  // Not due again for two days; forced, the same offer is not emailed twice.
  run = await app.runAlerts();
  assert.equal(run.nasta.watch.checked, 0);
  // Few searches left: the check is skipped.
  left = 10;
  const forced = (await call('POST', 'alerts/check')).json;
  assert.equal(forced.checked, 0);
  assert.equal(emails.filter((e) => /AboutYou/.test(e.subject)).length, 1);

  // Up to 10 starred items.
  for (let n = 0; n < 9; n++) {
    const x = (await call('POST', 'items', { name: `Bag ${n}`, brand: 'Coach' })).json;
    assert.equal((await call('PATCH', `items/${x.id}`, { watched: true })).status, 200);
  }
  const extra = (await call('POST', 'items', { name: 'One too many', brand: 'Coach' })).json;
  assert.equal((await call('PATCH', `items/${extra.id}`, { watched: true })).status, 400);

  // Weekly email: switched off, nothing is sent.
  await call('PUT', 'alerts', { digest: false });
  assert.equal((await call('POST', 'alerts/digest')).json.reason, 'off');
});

test('the weekly email starts quietly: the first run only notes today\'s sales', async (t) => {
  const before = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = 're_test';
  t.after(() => { if (before === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = before; });
  const emails = [];
  const store = createStore(openDb(':memory:'));
  const app = createApp(store, { uploadDir: mkdtempSync(join(tmpdir(), 'alerts-')), ratesFn: async () => ({ EUR: 25 }), emailFetchFn: async (u, init) => { emails.push(JSON.parse(init.body)); return new Response('{}', { status: 200 }); } });
  store.setEmail('nasta', 'me@example.com');
  const id = store.createItem('nasta', { name: 'Coat', brand: 'X' });
  const src = store.addSource(id, { shop: 'Zalando', price: 3000, regular_price: 5000 });
  assert.ok(src);
  let r = await app.runAlerts();
  assert.equal(r.nasta.digest.reason, 'started');
  assert.equal(emails.length, 0);
  // A week later the coat on sale is not new; nothing else changed: no email.
  store.setDigestSent('nasta', new Date(Date.now() - 8 * 86400000).toISOString(), store.settings('nasta').digest_sale_ids);
  r = await app.runAlerts();
  assert.equal(r.nasta.digest.reason, 'nothing new');
  assert.equal(emails.length, 0);
});

test('the watch list budget: checks are spaced so 150 searches last the month', async () => {
  const { watchIntervalHours } = await import('../src/alerts.js');
  const start = new Date('2026-12-01T00:00:00Z'); // 744 hours left in December
  assert.equal(watchIntervalHours(10, 0, start), 50);   // 10 × 744 / 150
  assert.equal(watchIntervalHours(3, 0, start), 24);    // never more often than daily
  assert.equal(watchIntervalHours(10, 140, start), 168); // almost used up: weekly at most
  assert.equal(watchIntervalHours(0, 0, start), 24);
});
