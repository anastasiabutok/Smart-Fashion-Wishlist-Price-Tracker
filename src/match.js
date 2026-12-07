// Suggests products in the app that may be the same item at two different shops, for the person to
// confirm. Shops name the same product differently (Zalando "PERRY MINI TOTE", Answear "Kožená kabelka
// Tory Burch Perry"), so a pair is only a suggestion: same brand, at least one shared model word, and
// colours that do not clearly differ. Nothing is combined without a click.
import { coloursDiffer } from './extract.js';

const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Words that say what kind of product it is, its material, size or colour, in Czech or English.
// They do not identify a model, so two products sharing only these are not suggested.
const GENERIC = new Set(`
  kabelka kabelky taska tasky kozena kozeny kozene damska damsky damske panska pansky semisova semisove
  bavlneny bavlnena bavlnene lnene lneny lnena vlnene vlneny crossbody pres rameno pasek oboustranny
  oboustranna svetr baleriny tenisky boty sneakers slunecni bryle penezenka pouzdro karty kosikova
  nakupni vakova rukavice saty sukne bunda kalhoty kratasy tricko hodinky barva velka mala
  bag bags shoulder tote cross body small mini large big slim leather suede cotton linen wool belt
  wallet card case holder sunglasses sweater top dress skirt trousers shoes flats ballet women womens
  black beige brown white red blue green grey gray pink cerna hneda bezova bila cervena modra zelena seda ruzova
`.trim().split(/\s+/));

const modelWords = (item) => {
  const brand = new Set(norm(item.brand).split(' '));
  return new Set(norm(item.name).split(' ').filter((w) => w.length > 1 && !GENERIC.has(w) && !brand.has(w)));
};

// One shared model word out of four or more ("KIRA" vs "KIRA DIAMOND QUILT ... ZIP CARD CASE") is too weak.
const MIN_SCORE = 0.25;

export const pairKey =(x, y) => (x < y ? `${x}-${y}` : `${y}-${x}`);

// items: [{ id, brand, name, color, shops: ['Zalando', ...] }]. dismissed: Set of pairKey.
// Returns [{ a, b, shared, score }] with a < b, best first. score is shared model words / all model words.
export function suggestMatches(items, dismissed = new Set()) {
  const byBrand = new Map();
  for (const it of items) {
    const brand = norm(it.brand);
    if (!brand) continue;
    if (!byBrand.has(brand)) byBrand.set(brand, []);
    byBrand.get(brand).push({ ...it, words: modelWords(it) });
  }
  const out = [];
  for (const group of byBrand.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const [a, b] = group[i].id < group[j].id ? [group[i], group[j]] : [group[j], group[i]];
        if (a.shops.some((s) => b.shops.includes(s))) continue; // two products of one shop are different products
        if (dismissed.has(pairKey(a.id, b.id))) continue;
        if (a.color && b.color && coloursDiffer(a.color, b.color)) continue;
        const shared = [...a.words].filter((w) => b.words.has(w));
        if (!shared.length) continue;
        const score = shared.length / new Set([...a.words, ...b.words]).size;
        if (score < MIN_SCORE) continue;
        out.push({ a: a.id, b: b.id, shared, score });
      }
    }
  }
  return out.sort((x, y) => y.score - x.score || x.a - y.a);
}
