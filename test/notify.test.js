import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, createStore } from '../src/db.js';
import { createApp } from '../src/server.js';
import { validEmail, targetEmail } from '../src/notify.js';

async function app(t, key) {
  const before = process.env.RESEND_API_KEY;
  if (key) process.env.RESEND_API_KEY = key; else delete process.env.RESEND_API_KEY;
  t.after(() => { if (before === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = before; });
  const sent = [];
  const emailFetchFn = async (url, opts) => { sent.push({ url, opts, body: JSON.parse(opts.body) }); return new Response('{"id":"e1"}', { status: 200 }); };
  const server = http.createServer(createApp(createStore(openDb(':memory:')), { uploadDir: mkdtempSync(join(tmpdir(), 'notify-')), emailFetchFn }));
  await new Promise((r) => server.listen(0, r));
  t.after(() => server.close());
  const call = (method, path, body) => fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, { method, headers: { 'content-type': 'application/json', 'x-profile': 'nasta' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: r.status === 204 ? null : await r.json() }));
  return { call, sent };
}
const belt = { name: 'MILLER REVERSIBLE BELT', brand: 'Tory Burch', sources: [{ shop: 'Zalando', price: 4352, url: 'https://www.zalando.cz/belt' }] };

test('a target typed as "4 000 Kč" is saved; text that is not a number is refused, not saved as "no target"', async (t) => {
  const { call } = await app(t);
  const item = (await call('POST', 'items', belt)).json;
  assert.equal((await call('PATCH', `items/${item.id}`, { target_price: '4 000 Kč' })).json.target_price, 4000);
  const bad = await call('PATCH', `items/${item.id}`, { target_price: 'cheap please' });
  assert.equal(bad.status, 400);
  assert.equal((await call('GET', `items/${item.id}`)).json.target_price, 4000, 'the old target is kept');
  assert.equal((await call('PATCH', `items/${item.id}`, { target_price: '' })).json.target_price, null, 'empty removes it');
});

test('the email address is saved per profile and checked', async (t) => {
  const { call } = await app(t);
  assert.equal((await call('PUT', 'settings', { email: 'not-an-email' })).status, 400);
  const ok = (await call('PUT', 'settings', { email: ' nasta@example.com ' })).json;
  assert.deepEqual([ok.email, ok.email_ready], ['nasta@example.com', false]);
  assert.equal((await call('GET', 'settings')).json.email, 'nasta@example.com');
  assert.equal((await call('PUT', 'settings', { email: '' })).json.email, null);
});

test('reaching the target sends one email; the same price is not emailed again, a lower one is', async (t) => {
  const { call, sent } = await app(t, 'test-key');
  await call('PUT', 'settings', { email: 'nasta@example.com' });
  const item = (await call('POST', 'items', belt)).json;
  const source = item.sources[0].id;
  // Above the target: nothing.
  assert.equal((await call('PATCH', `items/${item.id}`, { target_price: 4000 })).json.alerts.reached, 0);
  assert.equal(sent.length, 0);
  // The price falls to the target: one email.
  await call('PUT', `sources/${source}`, { price: 3990 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://api.resend.com/emails');
  assert.equal(sent[0].opts.headers.authorization, 'Bearer test-key');
  assert.deepEqual(sent[0].body.to, ['nasta@example.com']);
  assert.match(sent[0].body.subject, /MILLER REVERSIBLE BELT is at your target: 3\s?990 Kč/);
  assert.match(sent[0].body.text, /https:\/\/www\.zalando\.cz\/belt/);
  // Same price again: no second email. Lower: another one.
  await call('PUT', `sources/${source}`, { price: 3990 });
  assert.equal(sent.length, 1);
  await call('PUT', `sources/${source}`, { price: 3800 });
  assert.equal(sent.length, 2);
  // Back above, then down again: a new alert.
  await call('PUT', `sources/${source}`, { price: 4500 });
  await call('PUT', `sources/${source}`, { price: 3900 });
  assert.equal(sent.length, 3);
});

test('without an email address or a key nothing is sent, and the alert comes once both are set', async (t) => {
  const { call, sent } = await app(t, 'test-key');
  const item = (await call('POST', 'items', belt)).json;
  const r = (await call('PATCH', `items/${item.id}`, { target_price: 5000 })).json;
  assert.deepEqual([r.alerts.reached, r.alerts.emailed, r.alerts.email_ready], [1, 0, false]);
  assert.equal(sent.length, 0);
  await call('PUT', 'settings', { email: 'nasta@example.com' });
  const again = (await call('PATCH', `items/${item.id}`, { target_price: 5000 })).json;
  assert.equal(again.alerts.emailed, 1);
  assert.equal(sent.length, 1);
});

test('a sold-out shop never triggers a target email', async (t) => {
  const { call, sent } = await app(t, 'test-key');
  await call('PUT', 'settings', { email: 'nasta@example.com' });
  const item = (await call('POST', 'items', { ...belt, sources: [{ shop: 'Zalando', price: 3000, url: 'https://www.zalando.cz/belt', availability: 'sold_out' }] })).json;
  const r = (await call('PATCH', `items/${item.id}`, { target_price: 4000 })).json;
  assert.equal(r.alerts.reached, 0);
  assert.equal(sent.length, 0);
});

test('email text and address check', () => {
  assert.ok(validEmail('a.b@c.cz'));
  assert.ok(!validEmail('a b@c.cz') && !validEmail('abc') && !validEmail('<x>@y.cz'));
  const two = targetEmail([{ name: 'A', brand: 'B', price: 1000, target: 1200, shop: 'Zalando', url: 'https://z/a' }, { name: 'C', price: 50, target: 60, shop: 'Answear' }], 'http://localhost:3000');
  assert.equal(two.subject, '2 items reached your target price');
  assert.match(two.html, /<a href="https:\/\/z\/a">Zalando<\/a>/);
  assert.doesNotMatch(targetEmail([{ name: '<script>', price: 1, target: 2, shop: 'X' }], 'http://x').html, /<script>/);
});
