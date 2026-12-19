// Price engine: final price after the best valid code, sorting, age of a price.
// Prices are numbers in the source currency. Rounding to 2 decimals.

const round2 = (n) => Math.round(n * 100) / 100;

export function isCodeValid(code, source, now = new Date()) {
  if (code.shop && code.shop !== 'all' && code.shop.toLowerCase() !== source.shop.toLowerCase()) return false;
  if (code.valid_from && now < new Date(code.valid_from)) return false;
  if (code.valid_to && now > new Date(code.valid_to + 'T23:59:59')) return false;
  if (code.min_order != null && source.price < code.min_order) return false;
  return true;
}

export function applyCode(price, code) {
  if (code.type === 'percent') return round2(price * (1 - code.value / 100));
  if (code.type === 'fixed') return round2(Math.max(0, price - code.value));
  throw new Error(`Unknown code type: ${code.type}`);
}

// v1: no stacking, the single best valid code wins.
export function bestPrice(source, codes, now = new Date()) {
  if (source.price == null) return { final: null, code: null };
  let final = round2(source.price);
  let used = null;
  for (const code of codes) {
    if (!isCodeValid(code, source, now)) continue;
    const p = applyCode(source.price, code);
    if (p < final) {
      final = p;
      used = code;
    }
  }
  return { final, code: used };
}

export function ageLabel(dateStr, now = new Date()) {
  if (!dateStr) return 'not checked yet';
  const days = Math.floor((now - new Date(dateStr)) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return '1 day ago';
  return `${days} days ago`;
}

const soldOut = (s) => s.availability === 'sold_out';

// Shops you can buy from with a price first, sorted by final price ascending; then sold-out shops
// (also by price); unchecked ones last. A sold-out shop is never the cheapest.
export function rankSources(sources, codes, now = new Date()) {
  const ranked = sources.map((s) => {
    const { final, code } = bestPrice(s, codes, now);
    return { ...s, final, code_used: code, age: ageLabel(s.price_date, now) };
  });
  const group = (s) => (s.final == null ? 2 : soldOut(s) ? 1 : 0);
  ranked.sort((a, b) => group(a) - group(b) || (a.final ?? 0) - (b.final ?? 0));
  const first = ranked.find((r) => r.final != null && !soldOut(r));
  if (first) first.cheapest = true;
  return ranked;
}

export function atOrBelowTarget(ranked, target) {
  if (target == null) return false;
  return ranked.some((r) => r.final != null && !soldOut(r) && r.final <= target);
}

// The most recent price change of a product: per shop, the last reading against the one before it that
// was different. Returns the biggest drop (or, without drops, the biggest rise) as { shop, from, to, date }.
export function latestChange(history) {
  const byShop = new Map();
  for (const h of history) (byShop.get(h.shop) ?? byShop.set(h.shop, []).get(h.shop)).push(h);
  let best = null;
  for (const [shop, list] of byShop) {
    const last = list[list.length - 1];
    const before = [...list].reverse().find((h) => h.price !== last.price);
    if (!before) continue;
    const c = { shop, from: before.price, to: last.price, date: last.date };
    const size = (x) => x.from - x.to; // drops are positive
    if (!best || (size(c) > 0 && (size(best) <= 0 || size(c) > size(best))) || (size(best) < 0 && size(c) < 0 && size(c) < size(best))) best = c;
  }
  return best;
}

// A shop's own discount: { regular, price, percent } when it shows a usual price above today's price.
export function saleOf(source) {
  if (!source || source.regular_price == null || source.price == null || source.regular_price <= source.price) return null;
  return { regular: source.regular_price, price: source.price, percent: Math.round((1 - source.price / source.regular_price) * 100) };
}

// Sold out everywhere it is known; unknown stock counts as available.
export const allSoldOut = (sources) => sources.length > 0 && sources.every(soldOut);

// For the small graphs in the list: the lowest price per day, keeping only the first day, the changes
// and the last day. history is oldest first.
export function trendPoints(history) {
  const byDay = new Map();
  for (const h of history) byDay.set(h.date, Math.min(byDay.get(h.date) ?? Infinity, h.price));
  const days = [...byDay].map(([date, price]) => ({ date, price }));
  return days.filter((d, i) => i === 0 || i === days.length - 1 || d.price !== days[i - 1].price);
}
