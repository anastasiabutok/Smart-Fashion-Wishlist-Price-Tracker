// Finds product links on a shop page. Used by the extension popup and by tests.
// Patterns are per shop; they only decide which links on the page look like a product page.
const PATTERNS = [
  [/(^|\.)zalando\.[a-z]+$/, /-[a-z0-9]{9}-[a-z0-9]{3}\.html$/i],
  [/(^|\.)answear\.[a-z]+$/, /^\/p\//],
  [/(^|\.)aboutyou\.[a-z]+$/, /^\/p\//],
  [/(^|\.)farfetch\.com$/, /-item-\d+\.aspx$/],
  [/(^|\.)mytheresa\.com$/, /-p\d+$/],
  [/(^|\.)net-a-porter\.com$/, /\/shop\/product\//],
  [/(^|\.)ssense\.com$/, /\/product\//],
  [/(^|\.)shopbop\.com$/, /\/vp\/|\/product\//],
  [/(^|\.)luisaviaroma\.com$/, /\/p\//],
];

export function productLinks(hrefs, pageUrl) {
  let page;
  try { page = new URL(pageUrl); } catch { return []; }
  const rule = PATTERNS.find(([host]) => host.test(page.hostname));
  if (!rule) return [];
  const out = new Set();
  for (const h of hrefs) {
    let u;
    try { u = new URL(h, page); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || u.hostname !== page.hostname || !rule[1].test(u.pathname)) continue;
    out.add(u.origin + u.pathname);
  }
  return [...out];
}

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// Reads products from the cards of a wishlist page, so the app does not have to open every product
// page (Zalando blocks that after a few pages). Each raw card is what the page shows:
// { href, headings: [brand, "NAME - Type - colour"], lines: visible text, image }.
// Cards that do not look like this are skipped; their links are read the slow way.
export function productCards(rawCards, pageUrl) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(rawCards) ? rawCards : []) {
    const [url] = productLinks([raw?.href ?? ''], pageUrl);
    const [brand, title] = (raw?.headings ?? []).map(clean);
    if (!url || seen.has(url) || !brand || !title) continue;
    seen.add(url);
    const parts = title.split(' - ').map(clean).filter(Boolean);
    const lines = (raw.lines ?? []).map(clean);
    // The first price after the title is the current one; later ones are "usual" or "median" prices.
    const afterTitle = lines.slice(lines.indexOf(title) + 1);
    const size = lines.find((l) => /^(size|velikost):/i.test(l))?.replace(/^[^:]+:\s*/, '') || null;
    out.push({
      url,
      brand,
      name: parts[0],
      color: parts.length >= 2 ? parts[parts.length - 1] : null,
      price_text: afterTitle.find((l) => /^\d[\d\s.,]*Kč$/.test(l)) ?? null,
      size,
      image_url: /^https:\/\//.test(raw.image ?? '') ? raw.image : null,
      sold_out: lines.includes('Vyprodáno'),
    });
  }
  return out;
}
