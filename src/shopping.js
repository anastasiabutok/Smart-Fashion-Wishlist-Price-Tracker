// Google Shopping results for the Czech Republic, through SerpApi (https://serpapi.com). One request per
// "Compare prices" click; it returns many shops at once (also ones the app cannot read itself, such as
// Farfetch or Mytheresa) with their prices. Needs SERPAPI_KEY in the private .env file; without it this
// source is simply skipped. The key is only ever sent to SerpApi.
import { shopFromHost, czkRates } from './extract.js';
import { parseDeliveryText } from '../public/delivery.js';

export const GOOGLE_SHOPPING = 'Google Shopping';
export const hasShoppingKey = () => Boolean(process.env.SERPAPI_KEY);

const CURRENCY = [[/Kč|CZK/i, 'CZK'], [/€|EUR/i, 'EUR'], [/£|GBP/i, 'GBP'], [/zł|PLN/i, 'PLN'], [/\$|USD/i, 'USD']];

// "ZALANDO.cz" -> "Zalando", "FARFETCH" -> "Farfetch"; unknown shops keep Google's name.
export function shopName(source) {
  const s = String(source ?? '').trim();
  return shopFromHost(s.toLowerCase().replace(/\s+/g, '')) ?? s;
}

// The results of one SerpApi response, prices in CZK (converted at the bank's rate when needed).
export async function parseShoppingResults(json, { ratesFn = czkRates } = {}) {
  const out = [];
  let rates;
  for (const r of Array.isArray(json?.shopping_results) ? json.shopping_results : []) {
    const amount = typeof r.extracted_price === 'number' ? r.extracted_price : null;
    const url = r.link || r.product_link;
    if (!r.title || !r.source || amount == null || !/^https?:\/\//.test(url || '')) continue;
    const currency = CURRENCY.find(([re]) => re.test(String(r.price ?? '')))?.[1] ?? 'CZK';
    let price = amount;
    if (currency !== 'CZK') {
      rates ??= (await ratesFn()) ?? {};
      price = rates[currency] ? Math.round(amount * rates[currency]) : null;
      if (price == null) continue; // no rate: better no price than a wrong one
    }
    out.push({
      shop: shopName(r.source), url, name: String(r.title), price,
      foreign_price: currency === 'CZK' ? undefined : amount, foreign_currency: currency === 'CZK' ? undefined : currency,
      image_url: /^https:\/\//.test(r.thumbnail || '') ? r.thumbnail : null, via: GOOGLE_SHOPPING,
      // Google's own page for this product, listing every shop that sells it (see productStores).
      token: r.immersive_product_page_token || null, multiple: Boolean(r.multiple_sources),
      // Google's delivery note for this offer ("Doprava zdarma"), when it gives one.
      ...(parseDeliveryText(r.delivery) != null ? { delivery: parseDeliveryText(r.delivery) } : {}),
    });
  }
  return out;
}

// The shops on Google's page for one product: each with its own title, direct link, price and delivery.
// Google has grouped them as the same product. Shop titles are much clearer than Google's summary
// ("Belt Dámské TORY BURCH" is "1\" Miller Reversible Belt - Black" at Farfetch).
export async function parseProductStores(json, { ratesFn = czkRates } = {}) {
  const pr = json?.product_results ?? {};
  const image = [].concat(pr.thumbnails ?? []).find((t) => /^https:\/\//.test(t)) ?? null;
  const out = [];
  let rates;
  const czk = async (text, amount) => {
    if (typeof amount !== 'number') return null;
    const currency = CURRENCY.find(([re]) => re.test(String(text ?? '')))?.[1] ?? 'CZK';
    if (currency === 'CZK') return amount;
    rates ??= (await ratesFn()) ?? {};
    return rates[currency] ? Math.round(amount * rates[currency]) : null;
  };
  for (const s of Array.isArray(pr.stores) ? pr.stores : []) {
    const price = await czk(s.price, s.extracted_price);
    if (!s.name || !s.title || price == null || !/^https?:\/\//.test(s.link || '')) continue;
    out.push({
      shop: shopName(s.name), url: s.link, name: String(s.title), price, image_url: image, via: GOOGLE_SHOPPING,
      delivery: await czk(s.shipping, s.shipping_extracted),
    });
  }
  return out;
}

export async function productStores(token, { fetchFn = fetch, ratesFn } = {}) {
  const json = await serpapi({ engine: 'google_immersive_product', page_token: token }, fetchFn);
  return parseProductStores(json, { ratesFn });
}

// Searches as if from Prague: Google shows different shops depending on where the search comes from.
const LOCAL = { location: 'Prague,Prague,Czechia', gl: 'cz', hl: 'cs', google_domain: 'google.cz' };
async function serpapi(params, fetchFn) {
  const key = process.env.SERPAPI_KEY;
  if (!key) throw Object.assign(new Error('No SerpApi key set'), { noKey: true });
  const res = await fetchFn(`https://serpapi.com/search.json?${new URLSearchParams({ ...params, ...LOCAL, api_key: key })}`, { signal: AbortSignal.timeout(30000) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    // SerpApi explains problems (used up searches, wrong key) in "error". Never echo the key.
    const msg = String(json.error || `status ${res.status}`).replaceAll(key, '…');
    throw Object.assign(new Error(`Google Shopping: ${msg}`), { status: 502 });
  }
  return json;
}

export const shoppingPageUrl = (query) => `https://www.google.com/search?tbm=shop&gl=cz&hl=cs&q=${encodeURIComponent(query)}`;

export async function searchGoogleShopping(query, { fetchFn = fetch, ratesFn } = {}) {
  return parseShoppingResults(await serpapi({ engine: 'google_shopping', q: query }, fetchFn), { ratesFn });
}

// How many Google searches are left this month (SerpApi's account page; asking does not use a search).
// null when unknown. The watch list leaves a reserve for your own clicks.
export async function searchesLeft({ fetchFn = fetch } = {}) {
  const key = process.env.SERPAPI_KEY;
  if (!key) return null;
  try {
    const res = await fetchFn(`https://serpapi.com/account?${new URLSearchParams({ api_key: key })}`, { signal: AbortSignal.timeout(15000) });
    const j = await res.json();
    const left = j.total_searches_left ?? j.plan_searches_left;
    return typeof left === 'number' ? left : null;
  } catch {
    return null;
  }
}
