// Looks a product up in another shop's search and reads the result cards (brand, name, colour, price,
// photo, link). One search page per request; nothing else is fetched. Both shops allow search pages
// in their robots.txt.
import { parsePrice } from './extract.js';

const SEARCH_URL = {
  Zalando: (q) => `https://www.zalando.cz/katalog/?q=${encodeURIComponent(q)}`,
  Answear: (q) => `https://answear.cz/k/ona?q=${encodeURIComponent(q)}`,
};
export const SEARCHABLE_SHOPS = Object.keys(SEARCH_URL);
export const searchUrl = (shop, query) => SEARCH_URL[shop]?.(query) ?? null;

const decode = (s) => s.replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const texts = (html) => html.replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, '').split(/<[^>]+>/).map((t) => decode(t).replace(/\s+/g, ' ').trim()).filter(Boolean);
const PRICE = /\d[\d\s.,]*\s?Kč/;

// Every element that starts where `startRe` matches, up to its own closing tag.
function elements(html, startRe) {
  const out = [];
  for (const m of html.matchAll(startRe)) {
    const tag = /^<([a-z0-9]+)/i.exec(html.slice(m.index))[1];
    const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
    re.lastIndex = m.index;
    let depth = 0, t;
    while ((t = re.exec(html))) { depth += t[1] ? -1 : 1; if (!depth) break; }
    out.push(html.slice(m.index, re.lastIndex || html.length));
  }
  return out;
}

const photo = (card) => [...card.matchAll(/<img\b[^>]*\bsrc="(https:[^"]+)"/gi)].map((m) => decode(m[1]))[0] ?? null;
const price = (lines) => { const l = lines.find((x) => PRICE.test(x)); return l ? parsePrice(PRICE.exec(l)[0]) : null; };

// Zalando card: [brand, "NAME - Type - colour", price, ...]
function zalandoResults(html) {
  return elements(html, /<article\b/gi).map((card) => {
    const href = /href="(https:\/\/www\.zalando\.cz\/[a-z0-9-]+-[a-z0-9]{9}-[a-z0-9]{3}\.html)/i.exec(card)?.[1];
    const lines = texts(card).filter((l) => !/_outlined$/.test(l));
    const t = lines.findIndex((l) => l.includes(' - '));
    if (!href || t < 1) return null;
    const parts = lines[t].split(' - ').map((p) => p.trim()).filter(Boolean);
    return { shop: 'Zalando', url: href, brand: lines[t - 1], name: parts[0], type: parts.length >= 3 ? parts[1] : null, color: parts.length >= 2 ? parts.at(-1) : null, price: price(lines.slice(t + 1)), image_url: photo(card) };
  }).filter(Boolean);
}

// Answear card: [badges..., brand, name, ("Aktuální cena:"), price, ...]; the colour is only in the link
// ("...-hneda-barva-...", "...-bezova-cdu76-...").
const ANSWEAR_COLOURS = { cerna: 'černá', hneda: 'hnědá', bezova: 'béžová', bila: 'bílá', seda: 'šedá', modra: 'modrá', zelena: 'zelená', cervena: 'červená', ruzova: 'růžová', zluta: 'žlutá', fialova: 'fialová', zlata: 'zlatá', stribrna: 'stříbrná', burgundska: 'burgundská', oranzova: 'oranžová' };
function answearResults(html) {
  return elements(html, /<[a-z]+\b[^>]*data-test="productItem"/gi).map((card) => {
    const path = /href="(?:https:\/\/answear\.cz)?(\/p\/[a-z0-9-]+)/i.exec(card)?.[1];
    const lines = texts(card);
    const at = lines.findIndex((l) => /^aktuální cena/i.test(l) || new RegExp(`^${PRICE.source}$`).test(l));
    if (!path || at < 2) return null;
    const slug = path.split('-');
    const colourWord = slug.find((w) => ANSWEAR_COLOURS[w] || ANSWEAR_COLOURS[w.replace(/[eyi]$/, 'a')]);
    return {
      shop: 'Answear', url: `https://answear.cz${path}`, brand: lines[at - 2], name: lines[at - 1],
      color: colourWord ? ANSWEAR_COLOURS[colourWord] ?? ANSWEAR_COLOURS[colourWord.replace(/[eyi]$/, 'a')] : null,
      price: price(lines.slice(at)), image_url: photo(card),
    };
  }).filter(Boolean);
}

export function parseSearchResults(shop, html) {
  if (shop === 'Zalando') return zalandoResults(html);
  if (shop === 'Answear') return answearResults(html);
  return [];
}
