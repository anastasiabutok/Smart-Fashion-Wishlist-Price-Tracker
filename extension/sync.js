// Reads a wishlist in a tab and sends it to the app. Used by the popup (your click) and by the
// daily check in background.js, so both do exactly the same thing.
import { productLinks, productCards, unavailableCards, CARD_SELECTOR, REMOVE_SELECTOR } from './collect.js';

// Runs inside the shop page. Waits for the wishlist to appear, scrolls to the bottom (wishlists load
// more items as you scroll) and returns every card's text in page order.
async function readPage(cardSelector, removeSelector) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 30 && !document.querySelector(removeSelector); i++) await sleep(500);
  // Keep going to the bottom until the number of products stays the same for 4 rounds (about 4 s),
  // so a slow next page of products is still waited for. At most about 2 minutes.
  let count = -1;
  let same = 0;
  for (let i = 0; i < 120 && same < 4; i++) {
    window.scrollTo(0, document.body.scrollHeight);
    await sleep(1000);
    const now = document.querySelectorAll(cardSelector).length;
    same = now === count ? same + 1 : 0;
    count = now;
  }
  const texts = (el) => {
    const out = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const t = walk.currentNode.textContent.trim();
      if (t && !walk.currentNode.parentElement.closest('script, style, svg')) out.push(t);
    }
    return out;
  };
  const cards = [...document.querySelectorAll(cardSelector)].map((a) => {
    const img = a.querySelector('img');
    return {
      href: a.querySelector('a[href]')?.href ?? '',
      headings: [...a.querySelectorAll('h3')].map((h) => h.textContent),
      lines: texts(a),
      image: img?.currentSrc || img?.src || '',
      onWishlist: Boolean(a.querySelector(removeSelector)),
    };
  });
  return { url: location.href, hrefs: [...document.querySelectorAll('a[href]')].map((a) => a.href), cards };
}

export const shopKey = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };

export function makeApi(app, profile) {
  return async (path, body) => {
    const res = await fetch(`${app}/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-profile': profile }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  };
}

// Reads the wishlist in tabId and saves it in the app. Returns what happened; `missing` (products in
// the app no longer on this wishlist) is only filled when every product went through. Nothing is removed.
export async function syncWishlist({ app, profile, tabId, onProgress = () => {} }) {
  const [{ result: page }] = await chrome.scripting.executeScript({ target: { tabId }, args: [CARD_SELECTOR, REMOVE_SELECTOR], func: readPage });
  const cards = productCards(page.cards, page.url);
  const base = { pageUrl: page.url, shop: shopKey(page.url), found: cards.length };
  if (!cards.length) return { ...base, noWishlist: true };
  const api = makeApi(app, profile);
  const results = [];
  const alerts = { reached: 0, emailed: 0 };
  for (let i = 0; i < cards.length; i += 25) {
    onProgress(`Found ${cards.length} products on your wishlist. Saving ${Math.min(i + 25, cards.length)} of ${cards.length}…`);
    const data = await api('import-cards', { cards: cards.slice(i, i + 25) });
    results.push(...data.results);
    alerts.reached += data.alerts?.reached ?? 0;
    alerts.emailed += data.alerts?.emailed ?? 0;
    if (data.alerts?.error) alerts.error = data.alerts.error;
  }
  const n = (s) => results.filter((r) => r.status === s).length;
  const changed = results.filter((r) => r.status === 'price changed');
  const added = results.filter((r) => r.status === 'added');
  const out = {
    ...base,
    added: added.length,
    already: n('already in your list') + changed.length,
    changed: changed.length,
    cheaper: changed.filter((r) => r.price < r.old_price).length,
    failed: n('failed'),
    firstError: results.find((r) => r.status === 'failed')?.error,
    noPrice: added.filter((r) => r.price == null).length,
    noPhoto: added.filter((r) => r.photo === false).length,
    soldOut: cards.filter((c) => c.sold_out).length,
    noLink: page.cards.filter((c) => c.onWishlist && !productLinks([c.href], page.url).length).length,
    other: productLinks(page.hrefs, page.url).filter((u) => !cards.some((c) => c.url === u)).length,
    alerts,
    urls: cards.map((c) => c.url),
    unavailable: unavailableCards(page.cards, page.url),
  };
  if (!out.failed) out.missing = (await api('wishlist-check', { page_url: page.url, urls: out.urls, unavailable: out.unavailable })).missing;
  return out;
}

// The one-line summary used by the daily check.
export function shortSummary(r) {
  if (r.error) return `${r.shop}: not checked (${r.error})`;
  if (r.noWishlist) return `${r.shop}: no wishlist found. Are you still signed in to the shop?`;
  return `${r.shop}: ${r.found} products, ${r.changed} changed price (${r.cheaper} cheaper)`
    + (r.added ? `, ${r.added} new` : '')
    + (r.failed ? `, ${r.failed} failed` : '')
    + (r.partial ? `. Only ${r.found} of the usual ${r.usual} loaded` : '')
    + (r.missing?.length && !r.partial ? `. ${r.missing.length} no longer on the wishlist: open it and click Send to review` : '')
    + (r.alerts?.emailed ? `. Target email sent for ${r.alerts.emailed}` : r.alerts?.reached ? `. ${r.alerts.reached} at target (no email: ${r.alerts.error || 'email not set up'})` : '')
    + '.';
}
