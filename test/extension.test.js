import test from 'node:test';
import assert from 'node:assert/strict';
import { shortSummary, shopKey } from '../extension/sync.js';

test('daily check summary line', () => {
  assert.equal(shopKey('https://www.zalando.cz/wardrobe/'), 'zalando.cz');
  const base = { shop: 'zalando.cz', found: 395, changed: 12, cheaper: 9, added: 0, failed: 0, missing: [], alerts: { reached: 0, emailed: 0 } };
  assert.equal(shortSummary(base), 'zalando.cz: 395 products, 12 changed price (9 cheaper).');
  assert.match(shortSummary({ ...base, missing: [{}, {}] }), /2 no longer on the wishlist: open it and click Send to review/);
  assert.match(shortSummary({ ...base, alerts: { reached: 1, emailed: 1 } }), /Target email sent for 1/);
  // A wishlist that loaded only partly is not used to count products that left it.
  const partial = shortSummary({ ...base, found: 120, partial: true, usual: 395, missing: [{}] });
  assert.match(partial, /Only 120 of the usual 395 loaded/);
  assert.doesNotMatch(partial, /no longer/);
  assert.match(shortSummary({ shop: 'answear.cz', noWishlist: true }), /signed in/);
  assert.match(shortSummary({ shop: 'answear.cz', error: 'the app is not running' }), /not checked \(the app is not running\)/);
});
