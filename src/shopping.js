// Google Shopping results for the Czech Republic, through SerpApi (https://serpapi.com). One request per
// "Compare prices" click; it returns many shops at once (also ones the app cannot read itself, such as
// Farfetch or Mytheresa) with their prices. Needs SERPAPI_KEY in the private .env file; without it this
// source is simply skipped. The key is only ever sent to SerpApi.
import { shopFromHost, czkRates } from './extract.js';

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
    });
  }
  return out;
}

export const shoppingPageUrl = (query) => `https://www.google.com/search?tbm=shop&gl=cz&hl=cs&q=${encodeURIComponent(query)}`;

export async function searchGoogleShopping(query, { fetchFn = fetch, ratesFn } = {}) {
  const key = process.env.SERPAPI_KEY;
  if (!key) throw Object.assign(new Error('No SerpApi key set'), { noKey: true });
  const params = new URLSearchParams({ engine: 'google_shopping', q: query, gl: 'cz', hl: 'cs', google_domain: 'google.cz', api_key: key });
  const res = await fetchFn(`https://serpapi.com/search.json?${params}`, { signal: AbortSignal.timeout(30000) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    // SerpApi explains problems (used up searches, wrong key) in "error". Never echo the key.
    const msg = String(json.error || `status ${res.status}`).replaceAll(key, '…');
    throw Object.assign(new Error(`Google Shopping: ${msg}`), { status: 502 });
  }
  return parseShoppingResults(json, { ratesFn });
}
