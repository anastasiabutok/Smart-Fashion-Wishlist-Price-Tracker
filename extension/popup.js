import { productLinks, productCards } from './collect.js';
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
  out.textContent = 'Reading the products on this page…';
  // Scroll to the bottom first: wishlists often load more items as you scroll.
  const [{ result: page }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: async () => {
      for (let i = 0; i < 8; i++) { window.scrollTo(0, document.body.scrollHeight); await new Promise((r) => setTimeout(r, 600)); }
      const cards = [...document.querySelectorAll('article')].map((a) => {
        const img = a.querySelector('img');
        return {
          href: a.querySelector('a[href]')?.href ?? '',
          headings: [...a.querySelectorAll('h3')].map((h) => h.textContent),
          lines: a.innerText.split('\n'),
          image: img?.currentSrc || img?.src || '',
        };
      });
      return { hrefs: [...document.querySelectorAll('a[href]')].map((a) => a.href), cards };
    },
  });
  const urls = productLinks(page.hrefs, tab.url);
  if (!urls.length) { out.textContent = 'No products found on this page. Open the wishlist or a list of products in a supported shop.'; return; }
  const cards = productCards(page.cards, tab.url);
  const fromCards = new Set(cards.map((c) => c.url));
  const slow = urls.filter((u) => !fromCards.has(u));

  const post = async (path, body) => {
    const res = await fetch(`${app}/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-profile': profile }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Import failed');
    return data;
  };
  try {
    const all = [];
    // Products read from the page: saved straight away, the shop is not asked for anything.
    for (let i = 0; i < cards.length; i += 25) {
      out.textContent = `Found ${urls.length} products. Saving ${Math.min(i + 25, cards.length)} of ${cards.length}… Keep this window open.`;
      all.push(...(await post('import-cards', { cards: cards.slice(i, i + 25) })).results);
    }
    // Links without a readable card: the app opens each product page, slowly.
    let rateLimited = false;
    for (let i = 0; i < slow.length && !rateLimited; i += 20) {
      out.textContent = `Reading ${slow.length} product pages slowly so the shop does not block it: ${i} done. Keep this window open.`;
      const data = await post('import', { urls: slow.slice(i, i + 20) });
      all.push(...data.results);
      rateLimited = Boolean(data.rate_limited);
    }
    const n = (s) => all.filter((r) => r.status === s).length;
    const added = all.filter((r) => r.status === 'added');
    const noPrice = added.filter((r) => r.price == null).length;
    const noPhoto = added.filter((r) => r.photo === false).length;
    const soldOut = cards.filter((c) => c.sold_out).length;
    const notTried = n('not tried') + urls.length - all.length;
    const firstError = all.find((r) => r.status === 'failed')?.error;
    out.textContent = `Added ${n('added')}, already there ${n('already in your list')}, failed ${n('failed')}${notTried ? `, not tried ${notTried}` : ''}.`
      + (noPrice ? `\n${noPrice} added without a price (enter it in the app).` : '')
      + (noPhoto ? `\n${noPhoto} added without a photo.` : '')
      + (soldOut ? `\n${soldOut} of the products on this page are marked sold out by the shop.` : '')
      + (firstError ? `\nFirst failure: ${firstError}.` : '')
      + (rateLimited ? '\nThe shop asked the app to slow down, so it stopped. Wait a while, then click Send again: products already added are skipped.' : '');
  } catch (e) {
    out.textContent = `Could not reach the app (${e.message}). Is it running?`;
  }
};
