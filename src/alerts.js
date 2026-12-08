// Watch list and weekly email: which offers and price drops are worth an email, and the email texts.
// Pure functions; the server (src/server.js) runs them on a timer and sends the emails.
import { deliveredCost } from '../public/delivery.js';

export const WATCH_MAX = 10;                 // starred items checked automatically
export const WATCH_BUDGET = 150;             // Google searches a month for the watch list (of 250)
export const CACHE_DAYS = 7;                 // Google results are kept this long
export const EMPTY_AFTER = 3;                // nothing elsewhere this many times in a row: weekly only
export const WATCH_PER_RUN = 4;              // at most this many per hourly run
export const SEARCHES_RESERVE = 40;          // Google searches always left for your own clicks
export const DIGEST_EVERY_DAYS = 7;
export const DROP_SHARE = 0.2;               // "dropped" = at least 20 % cheaper than a week ago
export const SALE_PERCENT = 20;              // "on sale" = the shop shows at least 20 % off

// How often each starred item can be checked so the month's watch budget lasts: the searches left,
// spread over the hours left in the month, one search per check. At least daily, at most weekly.
export function watchIntervalHours(watched, used, now = new Date()) {
  if (!watched) return 24;
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const hoursLeft = Math.max(1, (end - now.getTime()) / 3600000);
  const left = Math.max(1, WATCH_BUDGET - used);
  return Math.min(168, Math.max(24, Math.ceil((watched * hoursLeft) / left)));
}

const kc = (n) => `${Math.round(Number(n)).toLocaleString('cs-CZ')} Kč`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const title = (i) => [i.brand, i.name].filter(Boolean).join(' ');

// The cheapest offer for this exact item at another shop, delivered to the Czech Republic. Only real
// matches count (not "similar" or other colours), never a sold-out one, never one that does not deliver.
export function bestElsewhere(compare, { overrides = {}, eurRate = 25, known } = {}) {
  let best = null;
  for (const shop of compare?.shops ?? []) {
    for (const r of shop.results ?? []) {
      if (r.price == null || r.availability === 'sold_out') continue;
      const cost = deliveredCost(r, overrides, eurRate, known);
      if (!cost || cost.ships === false || cost.total == null) continue;
      if (!best || cost.total < best.total) {
        best = { shop: r.shop, url: r.url, go: r.go ?? null, name: r.name, price: Math.round(r.price), total: cost.total, fee_known: cost.fee_known, colour_stated: Boolean(r.color) };
      }
    }
  }
  return best;
}

// Worth an email: cheaper than what you can buy it for now (by more than 3 %), or at your target; and
// lower than the offer last emailed for this item, so the same offer never comes twice.
export function watchHit(item, ownBest, offer) {
  if (!offer) return false;
  const cheaper = ownBest == null || offer.total < ownBest * 0.97;
  const atTarget = item.target_price != null && offer.total <= item.target_price;
  if (!cheaper && !atTarget) return false;
  return item.watch_notified == null || offer.total < item.watch_notified;
}

export function watchEmail(hits, appUrl) {
  const subject = hits.length === 1
    ? `${title(hits[0].item)}: ${kc(hits[0].offer.total)} at ${hits[0].offer.shop}`
    : `${hits.length} of your watched items are cheaper elsewhere`;
  const line = ({ item, offer, own }) => `${title(item)}: ${kc(offer.total)} delivered at ${offer.shop}`
    + (own != null ? ` (you can buy it for ${kc(own)} now)` : ' (sold out where you have it)')
    + (item.target_price != null ? `, your target ${kc(item.target_price)}` : '')
    + (offer.fee_known ? '' : '; delivery fee not known')
    + (offer.colour_stated ? '' : '; colour not stated, check the photo');
  const link = (h) => `${appUrl}/#/compare/${h.item.id}`;
  const text = `${hits.map((h) => `${line(h)}\n  ${link(h)}`).join('\n\n')}\n\nOpen the app: ${appUrl}`;
  const html = `<p>Cheaper elsewhere:</p><ul>${hits.map((h) => `<li>${esc(line(h))} · <a href="${esc(link(h))}">compare</a></li>`).join('')}</ul><p><a href="${esc(appUrl)}">Open the Price Tracker</a></p>`;
  return { subject, text, html };
}

// The item's cheapest price on a day, from its price history (each shop's last reading on or before it).
function priceOn(history, day) {
  const byShop = new Map();
  for (const h of history) if (h.date <= day) byShop.set(h.shop, h.price);
  return byShop.size ? Math.min(...byShop.values()) : null;
}

// views: [{ id, name, brand, best, sale, sold_out }] (as the app shows them), historyOf(id) -> readings.
// Returns { drops: [{ view, was, now, percent }], sales: [{ view, percent, regular }] }.
// Drops compare with a week ago (or the first reading if tracked for less); sales are only new ones.
export function digestPicks(views, historyOf, { now = new Date(), lastSaleIds = new Set() } = {}) {
  const weekAgo = new Date(now.getTime() - DIGEST_EVERY_DAYS * 86400000).toISOString().slice(0, 10);
  const drops = [];
  const sales = [];
  for (const v of views) {
    if (v.sold_out || !v.best || v.best.price == null) continue;
    const history = historyOf(v.id);
    if (!history.length) continue;
    const was = priceOn(history, weekAgo) ?? history[0].price;
    const cur = v.best.price;
    if (was > 0 && (was - cur) / was >= DROP_SHARE) drops.push({ view: v, was, now: cur, percent: Math.round((1 - cur / was) * 100) });
    else if (v.sale && v.sale.percent >= SALE_PERCENT && !lastSaleIds.has(v.id)) sales.push({ view: v, percent: v.sale.percent, regular: v.sale.regular });
  }
  drops.sort((a, b) => b.percent - a.percent);
  sales.sort((a, b) => b.percent - a.percent);
  return { drops, sales };
}

export function digestEmail({ drops, sales }, appUrl) {
  const n = drops.length + sales.length;
  const subject = `This week: ${[drops.length ? `${drops.length} price drop${drops.length > 1 ? 's' : ''}` : null, sales.length ? `${sales.length} new on sale` : null].filter(Boolean).join(', ')}`;
  const link = (v) => `${appUrl}/#/item/${v.id}`;
  const dropLine = (d) => `${title(d.view)}: ${kc(d.now)} at ${d.view.best.shop}, was ${kc(d.was)} (−${d.percent} %)`;
  const saleLine = (s) => `${title(s.view)}: ${kc(s.view.best.price)} at ${s.view.best.shop}, usually ${kc(s.regular)} (−${s.percent} %)`;
  // At most 15 lines per list; the rest are in the app (Items: "Price dropped" / "On sale").
  const MAX = 15;
  const more = (list) => (list.length > MAX ? `and ${list.length - MAX} more in the app` : '');
  const section = (head, list, line) => (list.length ? `${head}\n${list.slice(0, MAX).map((x) => `- ${line(x)}\n  ${link(x.view)}`).join('\n')}${more(list) ? `\n${more(list)}` : ''}\n\n` : '');
  const text = `${section(`Cheaper by ${Math.round(DROP_SHARE * 100)} % or more than a week ago:`, drops, dropLine)}${section(`Newly on sale, ${SALE_PERCENT} % off or more:`, sales, saleLine)}Open the app: ${appUrl}`;
  const htmlSection = (head, list, line) => (list.length ? `<p><b>${esc(head)}</b></p><ul>${list.slice(0, MAX).map((x) => `<li><a href="${esc(link(x.view))}">${esc(line(x))}</a></li>`).join('')}${more(list) ? `<li>${esc(more(list))}</li>` : ''}</ul>` : '');
  const html = `${htmlSection(`Cheaper by ${Math.round(DROP_SHARE * 100)} % or more than a week ago`, drops, dropLine)}${htmlSection(`Newly on sale, ${SALE_PERCENT} % off or more`, sales, saleLine)}<p><a href="${esc(appUrl)}">Open the Price Tracker</a></p>`;
  return { subject, text, html, count: n };
}
