// The public demo's "server": answers the page's /api calls inside the visitor's browser, with sample
// data and the app's own logic (src/pricing.js, match.js, alerts.js). Nothing is sent anywhere: no shop,
// no Google, no email. A visitor's changes stay in their own browser (localStorage) until Reset.
import { rankSources, atOrBelowTarget, allSoldOut, latestChange, saleOf, trendPoints } from '../src/pricing.js';
import { productCategory, searchQueries, suggestMatches, pairKey, variantDiffers } from '../src/match.js';
import { parsePrice } from '../src/text.js';
import { bestElsewhere, watchHit, digestPicks, watchIntervalHours, WATCH_MAX, WATCH_BUDGET, CACHE_DAYS, EMPTY_AFTER, SEARCHES_RESERVE, DIGEST_EVERY_DAYS, DROP_SHARE, SALE_PERCENT } from '../src/alerts.js';
import { KNOWN_SHOPS, CUSTOMS, COUNTRY } from '../public/delivery.js';
import { PRODUCTS, CODES, REAL, shopHome } from './data.js';

const EUR = 24.4;
const USD = 21;
const PLAN = 250;
const day = (ago) => new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10);
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const NO_SHOPS = 'This demo does not open shop pages. In the real app the details are read from the link.';

export function sampleState(origin = '') {
  const s = { items: [], sources: [], history: [], codes: CODES.map((c, i) => ({ id: i + 1, ...c })), overrides: {}, dismissed: [], searched: {}, email: null, digest: true, usage: { click: 14, watch: 42, link: 5 }, next: 1000 };
  // The first product in data.js is the newest one in the list.
  PRODUCTS.forEach((p, i) => {
    const id = PRODUCTS.length - i;
    s.items.push({ id, name: p.name, brand: p.brand, color: p.color, sizes: p.sizes ?? null, image_url: p.image ? `${origin}${p.image}` : `https://images.unsplash.com/photo-${p.photo[0]}?w=900&q=75&auto=format&fit=crop`, target_price: p.target ?? null, watched: Boolean(p.watched), watch_best: null, watch_checked_at: null, watch_notified: null });
    for (const [shop, price, { was = [], usual = null, stock = 'available', url = shopHome(shop) } = {}] of p.src) {
      const sid = s.next++;
      s.sources.push({ id: sid, item_id: id, shop, shop_type: 'public', url, price, currency: 'CZK', price_date: day(0), uncertain: 0, origin: 'wishlist', availability: stock, regular_price: usual });
      for (const [ago, value] of was) s.history.push({ item_id: id, source_id: sid, shop, price: value, date: day(ago) });
      if (!was.some(([ago]) => ago === 0)) s.history.push({ item_id: id, source_id: sid, shop, price, date: day(0) });
    }
  });
  for (const item of s.items.filter((i) => i.watched)) {
    item.watch_best = bestElsewhere(compare(s, item), { eurRate: EUR, known: KNOWN_SHOPS });
    item.watch_checked_at = new Date(Date.now() - 9 * 3600000).toISOString();
  }
  return s;
}

const sourcesOf = (s, id) => s.sources.filter((x) => x.item_id === id);
const historyOf = (s, id) => s.history.filter((h) => h.item_id === id).sort((a, b) => a.date.localeCompare(b.date));
function view(s, item) {
  const ranked = rankSources(sourcesOf(s, item.id), s.codes);
  return {
    ...item, sources: ranked, best: ranked.find((r) => r.cheapest) || null, at_target: atOrBelowTarget(ranked, item.target_price),
    sold_out: allSoldOut(ranked), sale: saleOf(ranked.find((r) => r.cheapest)), last_price: ranked.find((r) => r.final != null) || null,
  };
}

// Made-up offers at other shops, the same ones every time for the same product.
function compare(s, item, deep = true) {
  const mine = sourcesOf(s, item.id);
  // With real products only real comparisons are shown, never made-up prices.
  if (REAL) {
    const saved = PRODUCTS[PRODUCTS.length - item.id]?.compare;
    if (saved) return { query: saved.query, in_app: [], google_shopping: true, shops: [{ ...saved, can_search_harder: false }] };
    const named = PRODUCTS.filter((p) => p.compare).map((p) => `${p.brand} ${p.name}`).join(' and ');
    return { query: '', shops: [], in_app: [], google_shopping: true, note: `This demo has saved shop comparisons for ${named}. In the real app every product can be compared.` };
  }
  const have = new Set(mine.map((x) => x.shop));
  const base = Math.min(...mine.filter((x) => x.price != null).map((x) => x.price), Infinity);
  if (!Number.isFinite(base)) return { query: '', shops: [], in_app: [], google_shopping: true, note: 'Add a price first; the demo makes up offers around it.' };
  let seed = item.id * 7919 + 13;
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const around = (lo, hi) => Math.round((base * (lo + random() * (hi - lo))) / 10) * 10;
  const row = (shop, name, price, extra = {}) => {
    const usd = shop === 'Shopbop' ? { foreign_price: Math.round(price / USD), foreign_currency: 'USD' } : {};
    return { shop, url: shopHome(shop), name, price, image_url: item.image_url, via: 'Google Shopping', match: { shared: [], score: 1 }, ...usd, ...extra };
  };
  const pool = ['AboutYou', 'Mytheresa', 'Farfetch', 'Shopbop', 'SSENSE'].filter((x) => !have.has(x)).sort(() => random() - 0.5);
  const title = `${item.brand ?? ''} ${item.name}`.trim();
  const results = pool.slice(0, 2 + Math.floor(random() * 2)).map((shop) => row(shop, title, around(0.84, 1.2), random() > 0.4 ? { color: item.color, same_colour: true } : {}));
  // Some products (one in five) are not found by the quick search, to show "Search harder".
  const hidden = item.id % 5 === 2 && !deep;
  const small = `${title} Small`;
  const similar = [row(pool[0], small, around(0.6, 0.8), { match: { shared: [], score: 0.5, variant: variantDiffers(item, { name: small }) } })].filter((x) => x.match.variant.length);
  const others = [row(pool[1], title, around(0.8, 1.1), { color: 'other colour' })];
  const query = searchQueries(item)[0] || title;
  const in_app = s.items.filter((o) => o.id !== item.id).flatMap((o) => {
    const src = sourcesOf(s, o.id);
    const pair = suggestMatches([[item, mine], [o, src]].map(([i, list]) => ({ ...i, shops: list.map((x) => x.shop), urls: list.map((x) => x.url) })), new Set(s.dismissed));
    return pair.length ? src.map((x) => ({ item_id: o.id, shop: x.shop, url: `${x.url}#${o.id}`, name: o.name, brand: o.brand, color: o.color, price: x.price, image_url: o.image_url, availability: x.availability })) : [];
  });
  return {
    query, in_app, google_shopping: true,
    shops: [{ shop: 'Google Shopping', query, url: `https://www.google.com/search?tbm=shop&q=${encodeURIComponent(query)}`, results: hidden ? [] : results, similar, other_colours: others, can_search_harder: hidden }],
  };
}

function checkWatched(s) {
  const out = { checked: 0, hits: 0, emailed: 0 };
  for (const item of s.items.filter((i) => i.watched)) {
    if (item.watch_checked_at && Date.now() - Date.parse(item.watch_checked_at) < 60000) continue;
    const offer = bestElsewhere(compare(s, item), { overrides: s.overrides, eurRate: EUR, known: KNOWN_SHOPS });
    item.watch_best = offer;
    item.watch_checked_at = new Date().toISOString();
    s.usage.watch++;
    out.checked++;
    if (watchHit(item, view(s, item).best?.final ?? null, offer)) out.hits++;
  }
  return out;
}

const amount = (v) => {
  if (v === '' || v == null) return null;
  const n = parsePrice(String(v));
  return n == null || n < 0 || n > 1e6 ? fail('Enter amounts in Kč, for example 99.') : n;
};
const addSource = (s, itemId, b) => {
  const id = s.next++;
  const price = typeof b.price === 'number' && b.price >= 0 ? b.price : null;
  s.sources.push({ id, item_id: itemId, shop: String(b.shop).slice(0, 80), shop_type: ['Zalando Lounge', 'BestSecret'].includes(b.shop) ? 'gated' : 'public', url: b.url ?? null, price, currency: 'CZK', price_date: price == null ? null : day(0), uncertain: 0, origin: null, availability: null, regular_price: null });
  if (price != null) s.history.push({ item_id: itemId, source_id: id, shop: b.shop, price, date: day(0) });
};
const removeItem = (s, id) => {
  s.items = s.items.filter((i) => i.id !== id);
  s.sources = s.sources.filter((x) => x.item_id !== id);
  s.history = s.history.filter((h) => h.item_id !== id);
};

// One call: returns the answer (undefined = 204) and changes the state in place.
export function handle(s, method, path, b = {}) {
  const url = new URL(path, 'http://demo');
  const [kind, rawId, sub, last] = url.pathname.split('/').filter(Boolean);
  const is = (k, m) => kind === k && method === m;
  const id = Number(rawId);

  if (kind === 'settings') {
    if (method === 'PUT') s.email = b.email || null;
    return { email: s.email, email_ready: false };
  }
  if (kind === 'extract') fail(NO_SHOPS);
  if (kind === 'codes') {
    if (method === 'POST') {
      if (!b.code || !['percent', 'fixed'].includes(b.type) || typeof b.value !== 'number' || !Number.isFinite(b.value)) fail('code, type (percent|fixed) and numeric value are required');
      s.codes.unshift({ id: s.next++, shop: b.shop || 'all', code: b.code, type: b.type, value: b.value, min_order: b.min_order ?? null, valid_to: b.valid_to ?? null });
    }
    if (method === 'DELETE') { s.codes = s.codes.filter((c) => c.id !== id); return undefined; }
    return s.codes;
  }
  if (kind === 'delivery') {
    if (method === 'GET') return { country: COUNTRY, known: KNOWN_SHOPS, overrides: s.overrides, customs: CUSTOMS, eur_rate: EUR };
    const shop = decodeURIComponent(rawId ?? '').trim();
    const data = {};
    if (method === 'PUT') {
      if (typeof b.ships === 'boolean') data.ships = b.ships;
      for (const k of ['fee', 'free_over']) { const n = amount(b[k]); if (n != null) data[k] = n; }
      for (const k of ['region', 'duties']) if (b[k]) data[k] = b[k];
    }
    if (Object.keys(data).length) s.overrides[shop] = data; else delete s.overrides[shop];
    return { overrides: s.overrides };
  }
  if (kind === 'alerts') {
    if (is('alerts', 'PUT')) { s.digest = Boolean(b.digest); return { digest: s.digest }; }
    if (rawId === 'check') return checkWatched(s);
    if (rawId === 'digest') {
      const picks = digestPicks(s.items.map((i) => view(s, i)), (i) => historyOf(s, i));
      fail(`This demo sends no emails. This week's email would list ${picks.drops.length} price drops and ${picks.sales.length} products new on sale.`);
    }
    const watched = s.items.filter((i) => i.watched);
    return {
      email: 'nobody: this demo sends no emails', email_ready: true, digest: s.digest, digest_sent_at: new Date(Date.now() - 3 * 86400000).toISOString(),
      watched: watched.map((i) => view(s, i)), searches_left: Math.max(0, PLAN - s.usage.click - s.usage.watch - s.usage.link), google: true, usage: s.usage,
      rules: { watch_max: WATCH_MAX, every_hours: watchIntervalHours(watched.length, s.usage.watch), watch_budget: WATCH_BUDGET, cache_days: CACHE_DAYS, empty_after: EMPTY_AFTER, reserve: SEARCHES_RESERVE, drop_percent: Math.round(DROP_SHARE * 100), sale_percent: SALE_PERCENT, digest_days: DIGEST_EVERY_DAYS },
    };
  }
  if (kind === 'matches') {
    if (rawId === 'dismiss') { s.dismissed.push(pairKey(Number(b.a), Number(b.b))); return undefined; }
    if (rawId === 'merge') {
      const keep = s.items.find((i) => i.id === Number(b.keep));
      const gone = s.items.find((i) => i.id === Number(b.merge));
      if (!keep || !gone || keep === gone) fail('not found', 404);
      for (const x of [...s.sources, ...s.history]) if (x.item_id === gone.id) x.item_id = keep.id;
      for (const k of ['brand', 'color', 'sizes', 'image_url', 'target_price']) keep[k] ??= gone[k];
      s.items = s.items.filter((i) => i !== gone);
      return view(s, keep);
    }
    const pairs = suggestMatches(s.items.map((i) => { const src = sourcesOf(s, i.id); return { ...i, shops: src.map((x) => x.shop), urls: src.map((x) => x.url) }; }), new Set(s.dismissed));
    const byId = new Map(s.items.map((i) => [i.id, i]));
    return pairs.map((p) => ({ a: view(s, byId.get(p.a)), b: view(s, byId.get(p.b)), shared: p.shared, score: p.score }));
  }
  if (kind === 'sources') {
    const src = s.sources.find((x) => x.id === id) ?? fail('not found', 404);
    if (method === 'DELETE') {
      s.sources = s.sources.filter((x) => x !== src);
      s.history = s.history.filter((h) => h.source_id !== id);
      return undefined;
    }
    if (typeof b.price !== 'number' || !Number.isFinite(b.price)) fail('price must be a number');
    Object.assign(src, { price: b.price, price_date: day(0) });
    s.history.push({ item_id: src.item_id, source_id: id, shop: src.shop, price: b.price, date: day(0) });
    return { ok: true };
  }
  if (kind === 'items') {
    if (!rawId && method === 'GET') {
      return [...s.items].sort((x, y) => y.id - x.id).map((i) => { const v = view(s, i); return { ...v, category: productCategory({ ...i, urls: v.sources.map((x) => x.url) }), change: latestChange(historyOf(s, i.id)), history: trendPoints(historyOf(s, i.id)) }; });
    }
    if (!rawId) {
      if (!b.name) fail('name is required');
      const item = { id: s.next++, name: b.name, brand: b.brand ?? null, color: b.color ?? null, sizes: b.sizes ?? null, image_url: null, target_price: b.target_price ?? null, watched: false, watch_best: null, watch_checked_at: null, watch_notified: null };
      s.items.push(item);
      for (const x of b.sources ?? []) addSource(s, item.id, x);
      return view(s, item);
    }
    const item = s.items.find((i) => i.id === id) ?? fail('not found', 404);
    if (sub === 'photo') fail('Photos cannot be uploaded in this demo.');
    if (sub === 'sources') {
      if (last === 'from-link') fail(NO_SHOPS);
      if (!b.shop) fail('shop is required');
      addSource(s, id, b);
      return view(s, item);
    }
    if (sub === 'search-other-shops') {
      const before = s.searched[id];
      const deep = url.searchParams.get('deep') === '1';
      const cached = before && !deep && url.searchParams.get('refresh') !== '1';
      if (!cached) { s.usage.click += deep ? 3 : 1; s.searched[id] = { at: new Date().toISOString(), deep: deep || Boolean(before?.deep) }; }
      const result = compare(s, item, s.searched[id].deep);
      for (const g of result.shops) Object.assign(g, { searched_at: s.searched[id].at }, cached ? { from_cache: true } : { searches_used: deep ? 3 : 1 });
      return result;
    }
    if (method === 'DELETE') { removeItem(s, id); return undefined; }
    if (method === 'PATCH') {
      if (typeof b.watched === 'boolean') {
        if (b.watched && !item.watched && s.items.filter((i) => i.watched).length >= WATCH_MAX) fail(`You can watch up to ${WATCH_MAX} items. Unstar one first.`);
        item.watched = b.watched;
      }
      if ('target_price' in b) {
        const t = b.target_price === '' || b.target_price == null ? null : parsePrice(String(b.target_price));
        if (t !== null && !(t > 0)) fail('The target price must be a number, for example 4000.');
        if (t === null && b.target_price) fail('The target price must be a number, for example 4000.');
        item.target_price = t;
      }
      return { ...view(s, item), alerts: { error: 'this demo sends no emails' } };
    }
    return { ...view(s, item), history: historyOf(s, id), search_query: searchQueries(item)[0] || [item.brand, item.name].filter(Boolean).join(' ') };
  }
  return fail('not found', 404);
}
