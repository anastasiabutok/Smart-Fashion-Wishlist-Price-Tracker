import { productLinks, productCards, CARD_SELECTOR, REMOVE_SELECTOR } from './collect.js';
const $ = (id) => document.getElementById(id);
const saved = await chrome.storage.local.get(['app', 'profile']);
$('app').value = saved.app || 'http://localhost:3000';
$('profile').value = saved.profile || '';

$('go').onclick = async () => {
  const app = $('app').value.trim().replace(/\/$/, '');
  const profile = $('profile').value.trim();
  const out = $('out');
  if (!app || !profile) { out.textContent = 'Fill in the app address and your profile name.'; return; }
  await chrome.storage.local.set({ app, profile });
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  out.textContent = 'Reading your wishlist…';
  // Scroll to the bottom first: wishlists often load more items as you scroll.
  const [{ result: page }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    args: [CARD_SELECTOR, REMOVE_SELECTOR],
    func: async (cardSelector, removeSelector) => {
      for (let i = 0; i < 8; i++) { window.scrollTo(0, document.body.scrollHeight); await new Promise((r) => setTimeout(r, 600)); }
      // Every text of the card in page order, the same way whatever the shop's layout.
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
      return { hrefs: [...document.querySelectorAll('a[href]')].map((a) => a.href), cards };
    },
  });
  // Only products on the wishlist itself are imported. Products you only looked at ("recently
  // viewed") or that the shop suggests are never sent, and a page without a wishlist sends nothing.
  const cards = productCards(page.cards, tab.url);
  if (!cards.length) {
    out.textContent = 'No wishlist found on this page. Open your wishlist (favourites) in Zalando or Answear, then click Send.';
    return;
  }
  const other = productLinks(page.hrefs, tab.url).filter((u) => !cards.some((c) => c.url === u)).length;
  const noLink = page.cards.filter((c) => c.onWishlist && !productLinks([c.href], tab.url).length).length;
  try {
    const all = [];
    for (let i = 0; i < cards.length; i += 25) {
      out.textContent = `Found ${cards.length} products on your wishlist. Saving ${Math.min(i + 25, cards.length)} of ${cards.length}… Keep this window open.`;
      const res = await fetch(`${app}/api/import-cards`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-profile': profile }, body: JSON.stringify({ cards: cards.slice(i, i + 25) }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Import failed');
      all.push(...data.results);
    }
    const n = (s) => all.filter((r) => r.status === s).length;
    const added = all.filter((r) => r.status === 'added');
    const noPrice = added.filter((r) => r.price == null).length;
    const noPhoto = added.filter((r) => r.photo === false).length;
    const soldOut = cards.filter((c) => c.sold_out).length;
    const firstError = all.find((r) => r.status === 'failed')?.error;
    out.textContent = `Found ${cards.length} products on your wishlist.\nNew in your app: ${n('added')}.\nAlready in your app, skipped: ${n('already in your list')}.`
      + (n('failed') ? `\nCould not be added: ${n('failed')}.` : '')
      + (noLink ? `\nNot imported: ${noLink} wishlist products the shop shows as unavailable, without a product page.` : '')
      + (other ? `\nNot imported: ${other} other products on the page that are not on your wishlist (for example "Recently viewed").` : '')
      + (noPrice ? `\n${noPrice} added without a price (enter it in the app).` : '')
      + (noPhoto ? `\n${noPhoto} added without a photo.` : '')
      + (soldOut ? `\n${soldOut} of them are sold out or no longer available in the shop.` : '')
      + (firstError ? `\nFirst failure: ${firstError}.` : '');
  } catch (e) {
    out.textContent = `Could not reach the app (${e.message}). Is it running?`;
  }
};
