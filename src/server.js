import http from 'node:http';
import { readFile, writeFile, mkdir, unlink } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, createStore } from './db.js';
import { rankSources, atOrBelowTarget, allSoldOut, latestChange, saleOf, trendPoints } from './pricing.js';
import { extractFromUrl, downloadImage, matchProduct, parsePrice, shopFromHost, fetchHtml, coloursMatch, coloursDiffer, czkRates } from './extract.js';
import { suggestMatches, pairKey, sameItemScore, searchQueries, typeWord, sameBrandAndType, googleQuery, productCategory } from './match.js';
import { SEARCHABLE_SHOPS, searchUrl, parseSearchResults } from './search.js';
import { hasEmailKey, validEmail, targetEmail, sendEmail } from './notify.js';
import { KNOWN_SHOPS, CUSTOMS, COUNTRY } from '../public/delivery.js';
import { GOOGLE_SHOPPING, hasShoppingKey, searchGoogleShopping, productStores, shoppingPageUrl, searchesLeft } from './shopping.js';
import { bestElsewhere, watchHit, watchEmail, digestPicks, digestEmail, watchIntervalHours, WATCH_MAX, WATCH_BUDGET, CACHE_DAYS, EMPTY_AFTER, WATCH_PER_RUN, SEARCHES_RESERVE, DIGEST_EVERY_DAYS, DROP_SHARE, SALE_PERCENT } from './alerts.js';

const PUBLIC_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const UPLOAD_NAME = /^[a-f0-9]{32}\.(jpg|png|webp)$/;

// Decide the file type from the first bytes, not from what the client claims.
export function sniffImage(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

// Shops known to need the shopper's login. Everything else defaults to public.
const GATED = new Set(['zalando lounge', 'bestsecret']);
export const shopType = (shop) => (GATED.has(String(shop).toLowerCase()) ? 'gated' : 'public');

// Shops refuse requests that come too fast (Zalando after about 10 quick page reads).
const IMPORT_DELAY_MS = 3000;

// Google Shopping: used and second-hand offers are left out; answers are kept 12 hours per product,
// so clicking Compare again does not use up the monthly searches.
const USED_OFFER = /\b(used|pre-?owned|pre-?loved|second[- ]?hand|vintage|použit[ýáé]?|bazar)\b|二手|中古/i;

export function createApp(store, { uploadDir = process.env.UPLOAD_DIR || 'uploads', fetchFn, importDelayMs = IMPORT_DELAY_MS, ratesFn, emailFetchFn } = {}) {
  const readRaw = async (req) => {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_PHOTO_BYTES) throw Object.assign(new Error('Photo is too large (max 5 MB)'), { status: 413 });
      chunks.push(c);
    }
    return Buffer.concat(chunks);
  };
  const send = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const readBody = async (req) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    return chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
  };

  // A picture found by link autofill: keep our own copy instead of hotlinking the shop.
  // Only a fetched copy is stored; anything else is dropped.
  const keepImage = async (imageUrl) => {
    if (!/^https?:\/\//i.test(imageUrl || '')) return null;
    try {
      const buf = await downloadImage(imageUrl, { fetchFn });
      const ext = sniffImage(buf);
      if (!ext) return null;
      await mkdir(uploadDir, { recursive: true });
      const name = `${randomBytes(16).toString('hex')}.${ext}`;
      await writeFile(join(uploadDir, name), buf);
      return `/uploads/${name}`;
    } catch { return null; }
  };
  // Every Google search goes through this, so the app knows how many it used this month and for what
  // (click: Compare prices, watch: the watch list, link: finding a shop's own page).
  const counted = (kind) => async (u, init) => {
    if (String(u).startsWith('https://serpapi.com/search')) store.usageAdd(kind);
    return (fetchFn ?? fetch)(u, init);
  };

  // Target-price alerts: after prices change, products whose cheapest shop you can buy from is at or
  // below your target. Each is emailed once per price; a further drop is emailed again, and once it is
  // above the target again the next hit is new. Without an email address or a Resend key nothing is
  // sent (and nothing is marked, so the alert comes once both are set up). Never fails the request.
  const checkTargets = async (profile, ids, appUrl) => {
    const hits = [];
    for (const id of new Set(ids)) {
      const item = store.getItem(profile, id);
      if (!item) continue;
      const best = itemView(item, store.listCodes(profile)).best;
      const reached = item.target_price != null && best && best.final <= item.target_price;
      if (!reached) { if (item.target_notified != null) store.setTargetNotified(profile, id, null); continue; }
      if (item.target_notified == null || best.final < item.target_notified) {
        hits.push({ id, name: item.name, brand: item.brand, price: best.final, target: item.target_price, shop: best.shop, url: best.url });
      }
    }
    const email = store.settings(profile).email;
    const out = { reached: hits.length, emailed: 0, email_ready: Boolean(email && hasEmailKey()) };
    if (!hits.length || !out.email_ready) return out;
    try {
      await sendEmail({ to: email, ...targetEmail(hits, appUrl) }, { fetchFn: emailFetchFn });
      for (const h of hits) store.setTargetNotified(profile, h.id, h.price);
      out.emailed = hits.length;
    } catch (e) {
      out.error = e.message;
    }
    return out;
  };
  const appUrlOf = (req) => `http://${String(req.headers.host || 'localhost:3000').replace(/[^\w.:\[\]-]/g, '')}`;
  const dropImage = async (stored) => {
    const name = String(stored ?? '').replace(/^\/uploads\//, '');
    if (UPLOAD_NAME.test(name)) await unlink(join(uploadDir, name)).catch(() => {}); // only the app's own photo files
  };
  // Copying a photo takes a moment, and an earlier import of the same list may still be running
  // (the extension window was closed and Send clicked again). Check again right before saving,
  // with nothing in between, so a product is never saved twice.
  const alreadySaved = (profile, url) => store.hasSourceUrl(profile, url);

  const itemView = (item, codes) => {
    const ranked = rankSources(store.sourcesFor(item.id), codes);
    return {
      ...item,
      sources: ranked,
      best: ranked.find((r) => r.cheapest) || null,
      at_target: atOrBelowTarget(ranked, item.target_price),
      // Sold out at every shop it has: listed last, with its last price shown greyed out.
      sold_out: allSoldOut(ranked),
      // On sale: the cheapest shop you can buy from shows its own usual price above today's price.
      sale: saleOf(ranked.find((r) => r.cheapest)),
      last_price: ranked.find((r) => r.final != null) || null,
      watched: Boolean(item.watched),
      watch_best: item.watch_best ? JSON.parse(item.watch_best) : null,
    };
  };

  // Google Shopping results often come without the shop's own link, only Google's product page (which
  // may say "Podrobnosti o tomto produktu nejsou k dispozici"). Their Google product token is kept here,
  // and /go looks up the shop's direct link on Google's page for that product when you click it: one
  // search, only on click, remembered. Only tokens from the app's own results are looked up.
  const isGoogleLink = (u) => { try { return /(^|\.)google\.[a-z.]+$/.test(new URL(u).hostname); } catch { return false; } };
  const goTarget = async (token, shop, name) => {
    const fallback = `https://www.google.com/search?${new URLSearchParams({ q: [shop, name].filter(Boolean).join(' ') })}`;
    const known = token ? store.shopTokenGet(token) : null;
    if (!known || (!known.stores && !hasShoppingKey())) return fallback;
    try {
      let list = known.stores;
      if (!list) { // looked up once, then kept on disk
        list = (await productStores(token, { fetchFn: counted('link'), ratesFn })).map(({ shop: sh, url: u }) => ({ shop: sh, url: u }));
        store.shopTokenResolve(token, list);
      }
      const stores = list.filter((x) => /^https?:\/\//.test(x.url) && !isGoogleLink(x.url));
      const low = (x) => String(x ?? '').toLowerCase();
      const hit = stores.find((x) => low(x.shop) === low(shop)) ?? stores.find((x) => low(x.shop).includes(low(shop)) || low(shop).includes(low(x.shop)));
      return hit?.url ?? fallback;
    } catch {
      return fallback;
    }
  };

  // Compare prices for one product: the shops searched directly, Google Shopping (cached 12 hours) and
  // your own products that look like the same item. Used by the button and by the watch list.
  // refresh: search Google again even when a saved result is younger than 7 days. deep ("Search harder"):
  // a second wording and Google's own product page, up to 3 searches; otherwise 1. kind: who pays.
  const compareShops = async (profile, item, { refresh = false, deep = false, kind = 'click' } = {}) => {
    const itemId = item.id;
    const mySources = store.sourcesFor(itemId);
    const me = { ...item, urls: mySources.map((s) => s.url) }; // links tell the product type
    const have = new Set(mySources.map((s) => s.shop));
    const known = new Set(mySources.map((s) => s.url));
    const byPrice = (x, y) => (x.price ?? Infinity) - (y.price ?? Infinity);
    // When some results share the product's style code they are the exact item: only those are
    // listed as matches, and the rest of the model line goes to "similar".
    // Otherwise the same model in another size, material or style ("Romy Small" for a "Romy
    // Pebbled Tote") is only similar.
    const exactFirst = (matches, limit) => {
      const exact = matches.filter((r) => r.match.exact);
      if (exact.length) return { results: exact.sort(byPrice), similar: matches.filter((r) => !r.match.exact).slice(0, 8).sort(byPrice) };
      const same = matches.filter((r) => !r.match.variant);
      return { results: same.slice(0, limit).sort(byPrice), similar: matches.filter((r) => r.match.variant).slice(0, 8).sort(byPrice) };
    };
    const sameVersion = (r) => !r.match?.variant;
    // Products already in the app that look like the same item at another shop (for example
    // the same belt on the other wishlist). Shown in the list; combining is on "Same item?".
    const inApp = store.listItems(profile).filter((o) => o.id !== itemId).flatMap((o) => {
      const src = store.sourcesFor(o.id).filter((s) => !have.has(s.shop));
      const other = { ...o, urls: src.map((s) => s.url) };
      const m = src.length ? sameItemScore(me, other) : null;
      if (!m || m.variant) return [];
      return src.map((s) => ({ item_id: o.id, shop: s.shop, url: s.url, name: o.name, brand: o.brand, color: o.color, price: s.price, image_url: o.image_url, availability: s.availability, same_colour: Boolean(item.color && o.color && coloursMatch(item.color, o.color)) }));
    }).sort(byPrice);
    const queries = searchQueries(item);
    if (!queries.length) return { query: '', shops: [], in_app: inApp, google_shopping: hasShoppingKey(), note: 'This product has no model name to search shops for (only words like "belt" or "bag").' };
    const shops = SEARCHABLE_SHOPS.filter((s) => !have.has(s));
    const out = [];
    for (const shop of shops) {
      // The full search first; when it finds nothing of this model, one shorter search.
      let entry;
      for (const query of queries) {
        try {
          const { html } = await fetchHtml(searchUrl(shop, query), { fetchFn });
          const sameModel = parseSearchResults(shop, html)
            .filter((r) => !known.has(r.url))
            .map((r) => ({ ...r, match: sameItemScore(me, r, { ignoreColour: true }), colour_ok: Boolean(sameItemScore(me, r)) }))
            .filter((r) => r.match)
            .map((r) => ({ ...r, same_colour: Boolean(item.color && r.color && coloursMatch(item.color, r.color)) }))
            // The closest matches are kept, then shown cheapest first.
            .sort((x, y) => (y.same_colour - x.same_colour) || (y.match.score - x.match.score));
          // Possible matches; the same model in a clearly different colour is listed apart.
          entry = { shop, query, url: searchUrl(shop, query), ...exactFirst(sameModel.filter((r) => r.colour_ok), 8), other_colours: sameModel.filter((r) => !r.colour_ok && sameVersion(r)).slice(0, 6).sort(byPrice) };
          if (sameModel.length) break;
        } catch (e) {
          const slowDown = e.shopStatus === 429;
          entry = { shop, query, url: searchUrl(shop, query), results: [], other_colours: [], error: slowDown ? 'The shop asked the app to slow down. Try again in a few minutes.' : (e.message || 'Could not search') };
          break;
        }
      }
      out.push(entry);
    }
    // Many more shops at once from Google Shopping (when a SerpApi key is set). A result counts
    // only with the product's brand in its title, and passes the same model, type and colour checks.
    if (hasShoppingKey()) {
      const plain = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
      const searched = new Set(out.filter((e) => e.results.length).map((e) => e.shop));
      // Not a shop already on the product, not a shop searched directly, and not used/second-hand.
      const usable = (r) => !have.has(r.shop) && !searched.has(r.shop) && !known.has(r.url) && !USED_OFFER.test(r.name);
      const scored = (r) => ({ ...r, scoreAs: { ...r, brand: plain(r.name).includes(plain(item.brand)) ? item.brand : null, color: r.name } });
      const cached = store.googleCacheGet(profile, itemId);
      let entry;
      if (cached && !refresh && Date.now() - Date.parse(cached.at) < CACHE_DAYS * 86400000 && (!deep || cached.deep)) {
        // Searched in the last 7 days: the saved answer, without using a search.
        const keep = (list) => (list ?? []).filter(usable);
        entry = { ...cached.entry, results: keep(cached.entry.results), similar: keep(cached.entry.similar), other_colours: keep(cached.entry.other_colours), from_cache: true, searched_at: cached.at, deep: cached.deep };
      } else {
        // The product's own name as the brand writes it, with the type in English ('Tory Burch 1"
        // Miller Reversible belt'): one search. "Search harder" adds the short model search and
        // Google's page for a vague product, at most 3 searches in all.
        const type = typeWord(me);
        const googleQueries = [...new Set([googleQuery(me), type ? `${queries[0]} ${type}` : queries[0]].filter(Boolean))].slice(0, deep ? 2 : 1);
        let spent = 0;
        const gfetch = async (u, init) => { if (String(u).startsWith('https://serpapi.com/search')) spent++; return counted(kind)(u, init); };
        entry = { shop: GOOGLE_SHOPPING, query: googleQueries[0], url: shoppingPageUrl(googleQueries[0]), results: [], other_colours: [], similar: [] };
        const rank = (found) => found
          .map((r) => {
            const match = sameItemScore(me, r.scoreAs, { ignoreColour: true, strict: true }) || r.groupMatch || null;
            const colourOk = Boolean(match) && !(item.color && coloursDiffer(item.color, r.scoreAs.color));
            return { ...r, match, colour_ok: colourOk, same_colour: Boolean(item.color && coloursMatch(item.color, r.scoreAs.color)) };
          })
          .filter((r) => r.match)
          .sort((x, y) => (y.same_colour - x.same_colour) || (y.match.score - x.match.score));
        for (const query of googleQueries) {
          try {
            if (spent >= 3) break;
            let found = (await searchGoogleShopping(query, { fetchFn: gfetch, ratesFn })).filter(usable).map(scored);
            let ranked = rank(found);
            if (deep && !ranked.some((r) => r.colour_ok)) {
              // Google's summaries are vague ("Belt Dámské TORY BURCH"). Its page for such a product
              // lists every shop with its own title; when one of them names the model, Google has
              // grouped them all as this same product.
              const groups = found.filter((r) => r.token && sameBrandAndType(me, r.scoreAs)).sort((x, y) => y.multiple - x.multiple).slice(0, 1);
              for (const g of groups) {
                if (spent >= 3) break;
                const stores = (await productStores(g.token, { fetchFn: gfetch, ratesFn })).filter(usable).map(scored);
                const groupMatch = stores.map((s) => sameItemScore(me, s.scoreAs, { ignoreColour: true, strict: true })).find(Boolean) ?? null;
                found = [...found.filter((r) => r !== g), ...stores.map((s) => ({ ...s, groupMatch }))];
              }
              ranked = rank(found);
            }
            // A result that only links to Google's page keeps its product token for /go.
            const clean = ({ scoreAs, groupMatch, token, multiple, ...r }) => {
              if (!token || !isGoogleLink(r.url)) return r;
              store.shopTokenAdd(token);
              return { ...r, go: token };
            };
            // One line per shop and price: Google often lists the same offer twice.
            const seen = new Set();
            const unique = ranked.filter((r) => { const k = `${r.shop}|${r.price}`; if (seen.has(k)) return false; seen.add(k); return true; }).map(clean);
            const listed = exactFirst(unique.filter((r) => r.colour_ok), 12);
            // Same brand and type, but the title does not name the model: shown as similar, to check.
            const shown = new Set(unique.map((r) => r.url));
            const sameKind = found
              .filter((r) => !shown.has(r.url) && sameBrandAndType(me, r.scoreAs))
              .filter((r) => { const k = `${r.shop}|${r.price}`; if (seen.has(k)) return false; seen.add(k); return true; })
              .map(clean);
            entry = { shop: GOOGLE_SHOPPING, query, url: shoppingPageUrl(query), results: listed.results, similar: [...listed.similar, ...sameKind.sort(byPrice)].slice(0, 12), other_colours: unique.filter((r) => !r.colour_ok && sameVersion(r)).slice(0, 6).sort(byPrice) };
            if (unique.length || sameKind.length) break;
          } catch (e) {
            entry = { ...entry, error: e.message || 'Could not search' };
            break;
          }
        }
        if (!entry.error) store.googleCacheSet(profile, itemId, entry, deep);
        entry = { ...entry, searched_at: new Date().toISOString(), deep, searches_used: spent };
      }
      // Nothing exact found with the one quick search: offer "Search harder".
      entry.can_search_harder = !entry.deep && !entry.error && !entry.results.length;
      out.push(entry);
    }
    return { query: queries[0], shops: out, in_app: inApp, google_shopping: hasShoppingKey() };
  };

  // ---- Watch list and weekly email (run every hour by the server, see runAlerts) ----
  const appUrlDefault = () => process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`;
  const eurRate = async () => (await (ratesFn ?? czkRates)().catch(() => null))?.EUR ?? 25;
  let searchesCache = { at: 0, left: null };
  const googleSearchesLeft = async (fresh = false) => {
    if (!hasShoppingKey()) return null;
    if (fresh || Date.now() - searchesCache.at > 60 * 60 * 1000) searchesCache = { at: Date.now(), left: await searchesLeft({ fetchFn }) };
    return searchesCache.left;
  };
  // Saves the cheapest offer elsewhere from a comparison (your click or the timer) on a starred item.
  const recordWatch = async (profile, item, compare) => {
    const offer = bestElsewhere(compare, { overrides: store.deliveryOverrides(profile), eurRate: await eurRate(), known: KNOWN_SHOPS });
    store.setWatchResult(profile, item.id, offer, new Date().toISOString());
    return offer;
  };
  // Compares the starred items that are due (every two days, a few per run) while enough Google searches
  // are left, and emails the ones cheaper elsewhere. force: those not checked in the last 12 hours.
  // Each check uses one search from the watch list's monthly budget; checks are spaced so the budget
  // lasts the month. An item where no other shop was found 3 times in a row is checked only weekly.
  const runWatch = async (profile, { force = false, appUrl = appUrlDefault() } = {}) => {
    const watched = store.watchedItems(profile);
    const every = watchIntervalHours(watched.length, store.usage().watch);
    const now = Date.now();
    const age = (i) => (i.watch_checked_at ? now - Date.parse(i.watch_checked_at) : Infinity);
    const due = watched
      .filter((i) => age(i) > (force ? 12 : every) * 3600000)
      .filter((i) => i.watch_empty < EMPTY_AFTER || age(i) > 7 * 86400000)
      .slice(0, force ? WATCH_MAX : WATCH_PER_RUN);
    const out = { checked: 0, hits: 0, emailed: 0, every_hours: every };
    if (!due.length) return out;
    if (hasShoppingKey() && store.usage().watch >= WATCH_BUDGET) return { ...out, skipped: `This month's ${WATCH_BUDGET} watch-list searches are used up; checks start again next month.` };
    const left = await googleSearchesLeft(true);
    if (left != null && left < SEARCHES_RESERVE) return { ...out, skipped: `Only ${left} Google searches left this month; the rest are kept for your own clicks.` };
    const hits = [];
    const codes = store.listCodes(profile);
    for (const item of due) {
      if (hasShoppingKey() && store.usage().watch >= WATCH_BUDGET) break;
      try {
        // refresh: the check needs today's prices, not a saved result.
        const offer = await recordWatch(profile, item, await compareShops(profile, item, { refresh: true, kind: 'watch' }));
        store.setWatchEmpty(profile, item.id, offer ? 0 : item.watch_empty + 1);
        out.checked++;
        const own = itemView(item, codes).best?.final ?? null;
        if (watchHit(item, own, offer)) hits.push({ item, offer, own });
      } catch (e) {
        out.error = e.message;
      }
    }
    out.hits = hits.length;
    const email = store.settings(profile).email;
    if (hits.length && email && hasEmailKey()) {
      try {
        await sendEmail({ to: email, ...watchEmail(hits, appUrl) }, { fetchFn: emailFetchFn });
        for (const h of hits) store.setWatchNotified(profile, h.item.id, h.offer.total);
        out.emailed = hits.length;
      } catch (e) { out.error = e.message; }
    }
    return out;
  };
  // Once a week (when switched on and an email address is set): price drops and new sales.
  const runDigest = async (profile, { force = false, now = new Date(), appUrl = appUrlDefault() } = {}) => {
    const st = store.settings(profile);
    if (!st.digest || !st.email || !hasEmailKey()) return { sent: false, reason: 'off' };
    if (!force && st.digest_sent_at && now - Date.parse(st.digest_sent_at) < DIGEST_EVERY_DAYS * 86400000 - 3600000) return { sent: false, reason: 'not due' };
    const codes = store.listCodes(profile);
    const views = store.listItems(profile).map((i) => itemView(i, codes));
    // Remember which sales were announced (all current ones), so next week only new ones come.
    const saleIds = views.filter((v) => v.sale && v.sale.percent >= SALE_PERCENT).map((v) => v.id);
    // The very first time: only note today's sales; the first email comes a week later with what is new.
    if (!force && !st.digest_sent_at) { store.setDigestSent(profile, now.toISOString(), saleIds); return { sent: false, reason: 'started' }; }
    const picks = digestPicks(views, (id) => store.historyFor(id), { now, lastSaleIds: new Set(st.digest_sale_ids) });
    if (!picks.drops.length && !picks.sales.length) { store.setDigestSent(profile, now.toISOString(), saleIds); return { sent: false, reason: 'nothing new' }; }
    await sendEmail({ to: st.email, ...digestEmail(picks, appUrl) }, { fetchFn: emailFetchFn });
    store.setDigestSent(profile, now.toISOString(), saleIds);
    return { sent: true, drops: picks.drops.length, sales: picks.sales.length };
  };
  const runAlerts = async () => {
    const results = {};
    for (const profile of store.profiles()) {
      results[profile] = {};
      try { results[profile].watch = await runWatch(profile); } catch (e) { results[profile].watch = { error: e.message }; }
      try { results[profile].digest = await runDigest(profile); } catch (e) { results[profile].digest = { error: e.message }; }
    }
    return results;
  };

  const handler = async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/go' && req.method === 'GET') {
        const p = url.searchParams;
        const to = await goTarget(p.get('t'), String(p.get('shop') ?? '').slice(0, 100), String(p.get('q') ?? '').slice(0, 300));
        res.writeHead(302, { location: to, 'cache-control': 'no-store' });
        return res.end();
      }
      if (url.pathname.startsWith('/api/')) {
        // Profiles are a convenience, not security: anyone who knows the name sees that profile.
        const profile = String(req.headers['x-profile'] || '').trim().toLowerCase();
        if (!profile) return send(res, 400, { error: 'Missing X-Profile header' });
        const parts = url.pathname.split('/').filter(Boolean).slice(1); // after "api"
        const [kind, id, sub] = parts;
        const method = req.method;

        // Products the extension read from the cards of a wishlist page. Saved as they are, without
        // opening the product pages, so the shop is not asked for anything (only the photos are copied).
        if (kind === 'import-cards' && method === 'POST') {
          const b = await readBody(req);
          const cards = (Array.isArray(b.cards) ? b.cards : []).slice(0, 50);
          if (!cards.length) return send(res, 400, { error: 'No products to import' });
          const text = (v, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
          // "4 990 Kč", or another currency ("$174.00" at Shopbop) converted at the Czech National Bank's
          // rate. No rate means no price, never a wrong one. { czk, amount?, currency? } or null.
          let rates;
          const CUR = [[/Kč|CZK/i, 'CZK'], [/€|EUR/i, 'EUR'], [/£|GBP/i, 'GBP'], [/zł|PLN/i, 'PLN'], [/\$|USD/i, 'USD']];
          const money = async (t) => {
            const currency = t && CUR.find(([re]) => re.test(t))?.[1];
            const amount = currency ? parsePrice(t) : null;
            if (amount == null) return null;
            if (currency === 'CZK') return { czk: amount };
            rates ??= (await (ratesFn ?? czkRates)().catch(() => null)) ?? {};
            return { czk: rates[currency] ? Math.round(amount * rates[currency]) : null, amount, currency };
          };
          const results = [];
          for (const c of cards) {
            const link = text(c?.url, 500);
            try {
              if (!/^https?:\/\//i.test(link || '')) throw new Error('not a product link');
              const name = text(c.name);
              if (!name) throw new Error('no product name');
              const shown = await money(text(c.price_text, 50));
              let price = shown?.czk ?? null;
              const availability = ['available', 'last_piece', 'sold_out'].includes(c.availability) ? c.availability : null;
              // The shop's usual price, only when it is really above today's price (the item is reduced).
              const regularRaw = (await money(text(c.regular_price_text, 50)))?.czk ?? null;
              const regularPrice = regularRaw != null && price != null && regularRaw > price ? regularRaw : null;
              // Already in the app: record today's price (this builds the price history), remember that
              // it is on the wishlist, and whether it is in stock. Nothing else about the product changes.
              const existing = store.sourceByUrl(profile, link);
              if (existing) {
                store.markFromWishlist(existing.id);
                // Same price in the shop's own currency: the same CZK price as before (only the rate moved).
                if (shown?.currency && existing.foreign_currency === shown.currency && existing.foreign_price === shown.amount && existing.price != null) price = existing.price;
                if (shown?.currency && price != null) store.setForeignPrice(existing.id, shown.amount, shown.currency);
                if (availability) store.setAvailability(existing.id, availability);
                if (price != null) store.setRegularPrice(existing.id, regularPrice); // no longer reduced: cleared
                const changed = price != null && store.updatePrice(existing.id, price);
                results.push({ url: link, status: changed ? 'price changed' : 'already in your list', item_id: existing.item_id, old_price: existing.price, price, availability, was: existing.availability });
                continue;
              }
              const shop = shopFromHost(new URL(link).hostname) || 'Other';
              const imageUrl = await keepImage(text(c.image_url, 1000));
              if (alreadySaved(profile, link)) { await dropImage(imageUrl); results.push({ url: link, status: 'already in your list' }); continue; }
              const itemId = store.createItem(profile, { name, brand: text(c.brand), color: text(c.color), sizes: text(c.size, 100), image_url: imageUrl });
              const sourceId = store.addSource(itemId, { shop, shop_type: shopType(shop), url: link, price, origin: 'wishlist', availability, regular_price: regularPrice });
              if (shown?.currency && price != null) store.setForeignPrice(sourceId, shown.amount, shown.currency);
              results.push({ url: link, status: 'added', id: itemId, name, price, photo: Boolean(imageUrl) });
            } catch (e) {
              results.push({ url: link, status: 'failed', error: e.message || String(e) });
            }
          }
          const alerts = await checkTargets(profile, results.map((r) => r.item_id ?? r.id).filter(Boolean), appUrlOf(req));
          return send(res, 200, { results, alerts });
        }

        // Products that may be the same item at two shops (see match.js). GET lists the suggestions;
        // the person then combines a pair (merge) or says it is not the same item (dismiss).
        // Your email address for target-price alerts, and whether emails can be sent (Resend key set).
        if (kind === 'settings') {
          if (method === 'GET') return send(res, 200, { ...store.settings(profile), email_ready: hasEmailKey() });
          if (method === 'PUT') {
            const b = await readBody(req);
            const email = String(b.email ?? '').trim();
            if (email && !validEmail(email)) return send(res, 400, { error: 'That does not look like an email address.' });
            store.setEmail(profile, email || null);
            return send(res, 200, { ...store.settings(profile), email_ready: hasEmailKey() });
          }
        }

        // Delivery to the Czech Republic per shop: what the app knows (KNOWN_SHOPS) and what you entered.
        // The page works out each shop's delivered total from these (public/delivery.js).
        if (kind === 'delivery') {
          if (!id && method === 'GET') {
            const eur = (await (ratesFn ?? czkRates)().catch(() => null))?.EUR ?? null;
            return send(res, 200, { country: COUNTRY, known: KNOWN_SHOPS, overrides: store.deliveryOverrides(profile), customs: CUSTOMS, eur_rate: eur });
          }
          const shop = decodeURIComponent(String(id ?? '')).trim();
          if (shop && shop.length <= 80 && method === 'PUT') {
            const b = await readBody(req);
            const amount = (v) => { if (v === '' || v == null) return null; const n = parsePrice(String(v)); if (n == null || n < 0 || n > 1e6) throw Object.assign(new Error('Enter amounts in Kč, for example 99.'), { status: 400 }); return n; };
            const data = {};
            if (b.ships === true || b.ships === false) data.ships = b.ships;
            const fee = amount(b.fee); if (fee != null) data.fee = fee;
            const freeOver = amount(b.free_over); if (freeOver != null) data.free_over = freeOver;
            if (['eu', 'non_eu'].includes(b.region)) data.region = b.region;
            if (['included', 'checkout', 'on_delivery'].includes(b.duties)) data.duties = b.duties;
            if (b.note) data.note = String(b.note).slice(0, 300);
            store.setDelivery(profile, shop, Object.keys(data).length ? data : null);
            return send(res, 200, { overrides: store.deliveryOverrides(profile) });
          }
          if (shop && method === 'DELETE') {
            store.setDelivery(profile, shop, null);
            return send(res, 200, { overrides: store.deliveryOverrides(profile) });
          }
        }

        // Alerts page: weekly email on/off, the watch list with its last results, Google searches left.
        if (kind === 'alerts') {
          if (!id && method === 'GET') {
            const st = store.settings(profile);
            const codes = store.listCodes(profile);
            return send(res, 200, {
              email: st.email, email_ready: hasEmailKey(), digest: st.digest, digest_sent_at: st.digest_sent_at,
              watched: store.watchedItems(profile).map((i) => { const v = itemView(i, codes); return { id: i.id, name: i.name, brand: i.brand, color: i.color, image_url: i.image_url, target_price: i.target_price, best: v.best, sold_out: v.sold_out, watch_best: v.watch_best, watch_checked_at: i.watch_checked_at }; }),
              searches_left: await googleSearchesLeft(), google: hasShoppingKey(), usage: store.usage(),
              rules: { watch_max: WATCH_MAX, every_hours: watchIntervalHours(store.watchedItems(profile).length, store.usage().watch), watch_budget: WATCH_BUDGET, cache_days: CACHE_DAYS, empty_after: EMPTY_AFTER, reserve: SEARCHES_RESERVE, drop_percent: Math.round(DROP_SHARE * 100), sale_percent: SALE_PERCENT, digest_days: DIGEST_EVERY_DAYS },
            });
          }
          if (!id && method === 'PUT') {
            const b = await readBody(req);
            if (typeof b.digest === 'boolean') store.setDigest(profile, b.digest);
            return send(res, 200, { digest: store.settings(profile).digest });
          }
          // "Check now": the starred items not checked in the last 12 hours.
          if (id === 'check' && method === 'POST') return send(res, 200, await runWatch(profile, { force: true, appUrl: appUrlOf(req) }));
          // "Send this week's email now".
          if (id === 'digest' && method === 'POST') return send(res, 200, await runDigest(profile, { force: true, appUrl: appUrlOf(req) }));
        }

        if (kind === 'matches') {
          const codes = store.listCodes(profile);
          if (!id && method === 'GET') {
            const items = store.listItems(profile);
            const sources = new Map(items.map((i) => [i.id, store.sourcesFor(i.id)]));
            const byId = new Map(items.map((i) => [i.id, i]));
            const pairs = suggestMatches(items.map((i) => ({ ...i, shops: sources.get(i.id).map((s) => s.shop), urls: sources.get(i.id).map((s) => s.url) })), store.dismissedPairs(profile));
            return send(res, 200, pairs.slice(0, 100).map((p) => ({ a: itemView(byId.get(p.a), codes), b: itemView(byId.get(p.b), codes), shared: p.shared, score: p.score })));
          }
          if (id === 'merge' && method === 'POST') {
            const b = await readBody(req);
            const keep = Number(b.keep), merge = Number(b.merge);
            const r = store.mergeItems(profile, keep, merge);
            if (!r) return send(res, 404, { error: 'not found' });
            await dropImage(r.photoToDrop);
            return send(res, 200, itemView(store.getItem(profile, keep), codes));
          }
          if (id === 'dismiss' && method === 'POST') {
            const b = await readBody(req);
            const a = Number(b.a), c = Number(b.b);
            if (!store.getItem(profile, a) || !store.getItem(profile, c)) return send(res, 404, { error: 'not found' });
            store.dismissPair(profile, pairKey(a, c));
            return send(res, 204, {});
          }
        }

        // Which products of this shop are in the app but no longer on the wishlist page the extension
        // just read. Nothing is removed here: the extension shows the list and asks first.
        // Only entries that came from the wishlist count (or, from before that was recorded, products
        // with this shop as their only shop). Wishlist products the shop shows as unavailable, with
        // only a title and no link, are matched by name and colour and kept.
        if (kind === 'wishlist-check' && method === 'POST') {
          const b = await readBody(req);
          let shop;
          try { shop = shopFromHost(new URL(String(b.page_url)).hostname); } catch { shop = null; }
          if (!shop) return send(res, 400, { error: 'Not a supported shop page' });
          const onWishlist = new Set((Array.isArray(b.urls) ? b.urls : []).map(String));
          if (!onWishlist.size) return send(res, 400, { error: 'No wishlist products given' });
          const key = (name, color) => `${String(name ?? '').trim().toLowerCase()}|${String(color ?? '').trim().toLowerCase()}`;
          const unavailable = new Set((Array.isArray(b.unavailable) ? b.unavailable : []).map((u) => key(u?.name, u?.color)));
          const missing = store.shopEntries(profile, shop)
            .filter((e) => !onWishlist.has(e.url))
            .filter((e) => e.origin === 'wishlist' || (e.origin == null && e.shops === 1))
            .filter((e) => !unavailable.has(key(e.name, e.color)))
            .map(({ source_id, item_id, brand, name, color, price, url }) => ({ source_id, item_id, brand, name, color, price, url }));
          return send(res, 200, { shop, missing });
        }

        // Removes the shop entries the person confirmed in the extension (see wishlist-check).
        if (kind === 'wishlist-remove' && method === 'POST') {
          const b = await readBody(req);
          const ids = [...new Set((Array.isArray(b.source_ids) ? b.source_ids : []).map(Number).filter(Number.isInteger))];
          let removed = 0;
          for (const id of ids) {
            const r = store.removeShopEntry(profile, id);
            if (!r) continue; // not this profile's
            removed += 1;
            if (r.itemDeleted) await dropImage(r.image_url);
          }
          return send(res, 200, { removed });
        }

        // Many links at once (used by the browser extension). Product pages are public, so the
        // server reads them itself; links already in this profile are skipped.
        if (kind === 'import' && method === 'POST') {
          const b = await readBody(req);
          const urls = [...new Set((Array.isArray(b.urls) ? b.urls : []).map((u) => String(u).trim()).filter((u) => /^https?:\/\//i.test(u)))].slice(0, 60);
          if (!urls.length) return send(res, 400, { error: 'No links to import' });
          const results = [];
          let readAPage = false;
          let rateLimited = false;
          for (const [index, link] of urls.entries()) {
            try {
              if (store.hasSourceUrl(profile, link)) { results.push({ url: link, status: 'already in your list' }); continue; }
              if (readAPage) await new Promise((done) => setTimeout(done, importDelayMs));
              readAPage = true;
              const r = await extractFromUrl(link, { fetchFn });
              if (!r.name) throw new Error('no product found on the page');
              const shop = r.shop || 'Other';
              const imageUrl = await keepImage(r.image_url);
              if (alreadySaved(profile, r.url) || alreadySaved(profile, link)) { await dropImage(imageUrl); results.push({ url: link, status: 'already in your list' }); continue; }
              const itemId = store.createItem(profile, { name: r.name, brand: r.brand, color: r.color, sizes: r.sizes, image_url: imageUrl });
              store.addSource(itemId, { shop, shop_type: shopType(shop), url: r.url, price: r.price });
              results.push({ url: link, status: 'added', id: itemId, name: r.name, price: r.price });
            } catch (e) {
              if (e.shopStatus === 429) {
                // The shop said "too many requests": stop asking. Sending the list again later continues from here.
                rateLimited = true;
                results.push(...urls.slice(index).map((url) => ({ url, status: 'not tried' })));
                break;
              }
              results.push({ url: link, status: 'failed', error: e.message || String(e) });
            }
          }
          return send(res, 200, { results, rate_limited: rateLimited });
        }

        if (kind === 'extract' && method === 'POST') {
          const b = await readBody(req);
          try {
            return send(res, 200, await extractFromUrl(String(b.url || '').trim(), { fetchFn }));
          } catch (e) {
            // Not a server fault: the shop may block us or need a login. The app falls back to the manual form.
            return send(res, e.status || 502, { error: e.message || 'Could not read that page' });
          }
        }

        if (kind === 'items') {
          if (!id && method === 'GET') {
            const codes = store.listCodes(profile);
            // For browsing: category (from the name and shop links) and the latest price change.
            return send(res, 200, store.listItems(profile).map((i) => {
              const v = itemView(i, codes);
              const history = store.historyFor(i.id);
              return { ...v, category: productCategory({ ...i, urls: v.sources.map((s) => s.url) }), change: latestChange(history), history: trendPoints(history) };
            }));
          }
          if (!id && method === 'POST') {
            const b = await readBody(req);
            if (!b.name) return send(res, 400, { error: 'name is required' });
            b.image_url = await keepImage(b.image_url);
            const itemId = store.createItem(profile, b);
            for (const s of b.sources || []) store.addSource(itemId, { ...s, shop_type: shopType(s.shop) });
            return send(res, 201, itemView(store.getItem(profile, itemId), store.listCodes(profile)));
          }
          const itemId = Number(id);
          const item = store.getItem(profile, itemId);
          if (!item) return send(res, 404, { error: 'not found' });
          if (!sub && method === 'GET') {
            // search_query: brand and model words, for opening a search in the person's own browser (Lyst).
            const search_query = searchQueries(item)[0] || [item.brand, item.name].filter(Boolean).join(' ');
            return send(res, 200, { ...itemView(item, store.listCodes(profile)), history: store.historyFor(itemId), search_query });
          }
          if (!sub && method === 'PATCH') {
            const b = await readBody(req);
            // A target may come as "4 000 Kč"; an empty one removes it. Anything else is refused, not
            // silently saved as "no target".
            if ('target_price' in b && b.target_price != null && b.target_price !== '') {
              const t = typeof b.target_price === 'number' ? b.target_price : parsePrice(String(b.target_price));
              if (!(t > 0)) return send(res, 400, { error: 'The target price must be a number, for example 4000.' });
              b.target_price = t;
            } else if ('target_price' in b) {
              b.target_price = null;
            } else {
              b.target_price = item.target_price; // not part of this change: keep it
            }
            if (typeof b.watched === 'boolean') {
              if (b.watched && !item.watched && store.watchedItems(profile).length >= WATCH_MAX) {
                return send(res, 400, { error: `You can watch up to ${WATCH_MAX} items (Google allows 250 searches a month). Unstar one first.` });
              }
              store.setWatched(profile, itemId, b.watched);
            }
            store.updateItem(profile, itemId, b);
            const alerts = await checkTargets(profile, [itemId], appUrlOf(req));
            return send(res, 200, { ...itemView(store.getItem(profile, itemId), store.listCodes(profile)), alerts });
          }
          if (!sub && method === 'DELETE') {
            store.deleteItem(profile, itemId);
            return send(res, 204, {});
          }
          if (sub === 'photo' && method === 'POST') {
            const buf = await readRaw(req);
            const ext = sniffImage(buf);
            if (!ext) return send(res, 400, { error: 'Photo must be a JPEG, PNG or WebP image' });
            await mkdir(uploadDir, { recursive: true });
            const name = `${randomBytes(16).toString('hex')}.${ext}`;
            await writeFile(join(uploadDir, name), buf);
            const old = item.image_url;
            store.setImage(profile, itemId, `/uploads/${name}`);
            if (old && old.startsWith('/uploads/') && UPLOAD_NAME.test(old.slice(9))) {
              await unlink(join(uploadDir, old.slice(9))).catch(() => {});
            }
            return send(res, 200, itemView(store.getItem(profile, itemId), store.listCodes(profile)));
          }
          // Looks this product up in the shops it is not in yet (one search page per shop) and returns
          // the results that may be the same item, same colour first. Nothing is saved: the person picks
          // one, which is then added as a shop like any other.
          if (sub === 'search-other-shops' && method === 'POST') {
            const result = await compareShops(profile, item, { refresh: url.searchParams.get('refresh') === '1', deep: url.searchParams.get('deep') === '1' });
            if (item.watched) await recordWatch(profile, item, result); // a starred item: this counts as its check
            return send(res, 200, result);
          }
          if (sub === 'sources' && parts[3] === 'from-link' && method === 'POST') {
            const b = await readBody(req);
            // Any shop works: one the app does not know is named after its web address ("zara.com").
            const shopName = (link) => { try { const h = new URL(link).hostname; return shopFromHost(h) || h.replace(/^www\d?\./, ''); } catch { return null; } };
            let found;
            try { found = await extractFromUrl(String(b.url || '').trim(), { fetchFn }); }
            catch (e) {
              // Many shops do not let the app read their pages. The extension then fills the shop and
              // link into "Add a shop" so only the price has to be typed.
              return send(res, e.status || 502, { error: e.message || 'Could not read that page', shop: b.shop || shopName(String(b.url || '').trim()) });
            }
            const shop = b.shop || found.shop || shopName(found.url);
            if (!shop) return send(res, 400, { error: 'Could not tell which shop this is. Choose the shop and try again.' });
            const match = matchProduct(item, found);
            store.addSource(itemId, { shop, shop_type: shopType(shop), url: found.url, price: found.price, uncertain: match.uncertain });
            return send(res, 201, { item: itemView(store.getItem(profile, itemId), store.listCodes(profile)), match, price_found: found.price != null, price: found.price, foreign_price: found.foreign_price, foreign_currency: found.foreign_currency });
          }
          if (sub === 'sources' && method === 'POST') {
            const b = await readBody(req);
            if (!b.shop) return send(res, 400, { error: 'shop is required' });
            // A Google result added from Compare prices: save the shop's own link, not Google's page.
            let link = b.url;
            if (b.go && store.shopTokenGet(String(b.go)) && isGoogleLink(link)) {
              const to = await goTarget(String(b.go), String(b.shop), String(b.name ?? ''));
              if (!isGoogleLink(to)) link = to;
            }
            const { go, name, ...source } = b;
            store.addSource(itemId, { ...source, url: link, shop_type: shopType(b.shop) });
            await checkTargets(profile, [itemId], appUrlOf(req));
            return send(res, 201, itemView(store.getItem(profile, itemId), store.listCodes(profile)));
          }
        }

        if (kind === 'sources' && id) {
          // Ownership check: the source's item must belong to this profile.
          if (!store.sourceBelongsTo(profile, Number(id))) return send(res, 404, { error: 'not found' });
          if (method === 'PUT') {
            const b = await readBody(req);
            if (typeof b.price !== 'number') return send(res, 400, { error: 'price must be a number' });
            store.setPrice(Number(id), b.price);
            const itemOf = store.itemIdOfSource(Number(id));
            if (itemOf) await checkTargets(profile, [itemOf], appUrlOf(req));
            return send(res, 200, { ok: true });
          }
          if (method === 'DELETE') {
            store.deleteSource(Number(id));
            return send(res, 204, {});
          }
        }

        if (kind === 'codes') {
          if (!id && method === 'GET') return send(res, 200, store.listCodes(profile));
          if (!id && method === 'POST') {
            const b = await readBody(req);
            if (!b.code || !['percent', 'fixed'].includes(b.type) || typeof b.value !== 'number') {
              return send(res, 400, { error: 'code, type (percent|fixed) and numeric value are required' });
            }
            store.addCode(profile, b);
            return send(res, 201, store.listCodes(profile));
          }
          if (id && method === 'DELETE') {
            store.deleteCode(profile, Number(id));
            return send(res, 204, {});
          }
        }
        return send(res, 404, { error: 'not found' });
      }

      // Uploaded photos (random unguessable names, fixed pattern, nothing else is served from here)
      if (url.pathname.startsWith('/uploads/')) {
        const name = url.pathname.slice('/uploads/'.length);
        if (!UPLOAD_NAME.test(name)) return send(res, 404, { error: 'not found' });
        try {
          const data = await readFile(join(uploadDir, name));
          res.writeHead(200, { 'content-type': MIME[extname(name)], 'cache-control': 'private, max-age=86400' });
          return res.end(data);
        } catch {
          return send(res, 404, { error: 'not found' });
        }
      }

      // Static files
      const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const file = normalize(join(PUBLIC_DIR, rel));
      if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, { error: 'forbidden' });
      try {
        const data = await readFile(file);
        // no-cache: the browser may keep a copy but asks every time, so an app update shows at once.
        res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
        res.end(data);
      } catch {
        send(res, 404, { error: 'not found' });
      }
    } catch (e) {
      send(res, e.status || 500, { error: String(e.message || e) });
    }
  };
  handler.runAlerts = runAlerts;
  return handler;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const store = createStore(openDb(process.env.DB_PATH || 'data.sqlite'));
  const port = Number(process.env.PORT || 3000);
  const app = createApp(store);
  http.createServer(app).listen(port, '0.0.0.0', () => console.log(`Price tracker on http://localhost:${port}`));
  // Watch list and weekly email: every hour, first a few minutes after start.
  const tick = () => app.runAlerts().then((r) => { for (const [p, x] of Object.entries(r)) if (x.watch?.checked || x.digest?.sent || x.watch?.error || x.digest?.error) console.log(new Date().toISOString(), 'alerts', p, JSON.stringify(x)); }, (e) => console.error('alerts failed', e.message));
  setTimeout(tick, 3 * 60 * 1000);
  setInterval(tick, 60 * 60 * 1000);
}
