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
const PRICE = /\d[\d\s.,]*\s?Kč/;

// The elements that are one product card on a shop's wishlist page (Zalando, Answear).
// Products shown elsewhere on the page, such as "Recently viewed", are not inside these.
// Shopbop: the innermost list item holding a heart button.
export const CARD_SELECTOR = 'article, [data-test="favouriteItem"], li:has(button[aria-label="Heart product"]):not(:has(li))';

// A card is on the wishlist only if it can be removed from it. "Recently viewed" and suggestion
// cards have an "add to wishlist" button instead, so they are never imported.
// Shopbop ("My Hearts"): the heart button is switched on (aria-checked="true") for hearted products.
export const REMOVE_SELECTOR = '[aria-label="Odebrat položku"], [data-test="favouriteActionButtonRemove"], button[aria-label="Heart product"][aria-checked="true"]';

// "Velikost: S" can be one text or two ("Velikost:", "S").
function valueAfter(lines, label) {
  const i = lines.findIndex((l) => l.toLowerCase().startsWith(label));
  if (i < 0) return null;
  return clean(lines[i].slice(label.length)) || lines[i + 1] || null;
}

// Zalando: headings are [brand, "NAME - Type - colour"]; the first price after them is the current one.
function zalandoCard(raw, lines) {
  const [brand, title] = (raw.headings ?? []).map(clean);
  if (!brand || !title) return null;
  const parts = title.split(' - ').map(clean).filter(Boolean);
  return {
    brand,
    name: parts[0],
    color: parts.length >= 2 ? parts[parts.length - 1] : null,
    price_text: lines.slice(lines.indexOf(title) + 1).find((l) => /^\d[\d\s.,]*Kč$/.test(l)) ?? null,
    size: valueAfter(lines, 'size:') ?? valueAfter(lines, 'velikost:'),
    sold_out: lines.includes('Vyprodáno'),
  };
}

// Answear: [badges…, brand, name, ("Aktuální cena:"), price, …, "Velikost:", size, "Barva:", colour].
function answearCard(raw, lines) {
  const at = lines.findIndex((l) => /^aktuální cena/i.test(l) || new RegExp(`^${PRICE.source}$`).test(l));
  if (at < 2) return null;
  const priceLine = lines.slice(at).find((l) => PRICE.test(l)) ?? '';
  return {
    brand: lines[at - 2],
    name: lines[at - 1],
    color: valueAfter(lines, 'barva:'),
    price_text: PRICE.exec(priceLine)?.[0].trim() ?? null,
    size: valueAfter(lines, 'velikost:'),
    sold_out: lines.some((l) => /již není dostupný|vyprodáno/i.test(l)),
  };
}

// Shopbop: [badges ("Designer Boutique", "Sold", "Out")…, brand, name, ("Previous Price", "$348.00",
// "Sale Price", "$174.00") or a single "$348.00", …]. Brand and name are the two texts before the price.
// Prices are in the shop's currency (USD); the app converts them. No colour or size on the card.
const FOREIGN_PRICE = /^(?:[$€£]\s?\d[\d,]*(?:\.\d{1,2})?|\d[\d,]*(?:\.\d{1,2})?\s?(?:USD|EUR|GBP))$/;
function shopbopCard(raw, lines) {
  const at = lines.findIndex((l) => /^previous price$/i.test(l) || FOREIGN_PRICE.test(l));
  if (at < 2) return null;
  const after = (label) => { const i = lines.findIndex((l) => l.toLowerCase() === label); return i >= 0 && FOREIGN_PRICE.test(lines[i + 1] ?? '') ? lines[i + 1] : null; };
  const sale = after('sale price');
  return {
    brand: lines[at - 2],
    name: lines[at - 1],
    color: null,
    price_text: sale ?? lines.slice(at).find((l) => FOREIGN_PRICE.test(l)) ?? null,
    regular_price_text: sale ? after('previous price') : null,
    size: null,
    sold_out: /\bsold out\b|\bout of stock\b/i.test(lines.join(' ')),
  };
}

// Reads products from the cards of a wishlist page, so the app does not have to open every product
// page (shops block that after a few pages). Each raw card is { href, headings, lines, image, onWishlist }:
// its link, its h3 texts, all its texts in page order, its photo address, and whether it has a
// "remove from wishlist" button. Cards without that button are skipped.
export function productCards(rawCards, pageUrl) {
  let host;
  try { host = new URL(pageUrl).hostname; } catch { return []; }
  const read = /(^|\.)zalando\./.test(host) ? zalandoCard : /(^|\.)answear\./.test(host) ? answearCard : /(^|\.)shopbop\.com$/.test(host) ? shopbopCard : null;
  if (!read) return [];
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(rawCards) ? rawCards : []) {
    if (raw?.onWishlist !== true) continue;
    const [url] = productLinks([raw.href ?? ''], pageUrl);
    if (!url || seen.has(url)) continue;
    const lines = (raw.lines ?? []).map(clean).filter(Boolean);
    const card = read(raw, lines);
    if (!card?.brand || !card.name) continue;
    seen.add(url);
    const size = card.size && /^one ?size$/i.test(card.size) ? 'One Size' : card.size;
    // In stock or not, as the shop shows it on the card: "Vyprodáno" / "Produkt již není dostupný"
    // (sold out) or "Poslední kus" (last piece).
    const availability = card.sold_out ? 'sold_out' : lines.some((l) => /^poslední kus$/i.test(l)) ? 'last_piece' : 'available';
    // The shop's own usual price, shown next to a discounted one: "Běžná cena:" (usual price) on both
    // shops, or Zalando's "Medián ceny:" (median price). Absent when the item is not reduced.
    const usual = valueAfter(lines, 'běžná cena:') ?? valueAfter(lines, 'medián ceny:');
    const regular_price_text = card.regular_price_text ?? (usual ? PRICE.exec(usual)?.[0].trim() ?? null : null);
    out.push({ url, ...card, size: size || null, image_url: /^https:\/\//.test(raw.image ?? '') ? raw.image : null, availability, regular_price_text });
  }
  return out;
}

// Wishlist products the shop shows as unavailable: Zalando gives them only a title
// ("ZIP TROUSERS - Kalhoty - black") and no link. They are still on the wishlist, so the app must
// not offer to remove them; they are recognised by name and colour.
export function unavailableCards(rawCards, pageUrl) {
  const out = [];
  for (const raw of Array.isArray(rawCards) ? rawCards : []) {
    if (raw?.onWishlist !== true || productLinks([raw.href ?? ''], pageUrl).length) continue;
    const title = clean((raw.headings ?? []).at(-1));
    const parts = title.split(' - ').map(clean).filter(Boolean);
    if (parts.length) out.push({ name: parts[0], color: parts.length >= 2 ? parts[parts.length - 1] : null });
  }
  return out;
}
