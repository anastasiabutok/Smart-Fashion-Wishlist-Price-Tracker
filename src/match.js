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

// What kind of product it is, from words in its name, its type or its link (Czech and English; Zalando
// and Answear links contain the type, for example "...-penezenka-black-..."). A belt is never the same
// item as a watch or sandals, even when both are a "Miller".
const TYPE_FAMILIES = {
  belt: 'pasek opasek belt',
  bag: 'kabelka kabelky taska tasky bag bags tote crossbody shopper hobo clutch kosikova batoh backpack satchel purse handbag',
  wallet: 'penezenka wallet pouzdro card holder klicenka',
  watch: 'hodinky watch watches',
  glasses: 'bryle sunglasses',
  shoes: 'boty obuv baleriny tenisky sneaker sneakers sandal sandals sandaly sandale pantofle zabky slide slides flat flats loafer loafers mokasiny lodicky pump pumps kozacky boot boots wedge wedges mule mules heel heels flip flop flops espadrilles espadrilky',
  jewellery: 'naramek bracelet nausnice earrings nahrdelnik necklace prsten ring',
  clothes: 'svetr sweater saty dress sukne skirt bunda jacket kalhoty trousers tricko top kosile shirt halenka kardigan cardigan mikina kabat coat',
  gloves: 'rukavice gloves',
  scarf: 'sala satek scarf',
};
const typeFamilies = (text) => {
  const words = new Set(norm(text).split(' '));
  return new Set(Object.keys(TYPE_FAMILIES).filter((f) => TYPE_FAMILIES[f].split(' ').some((w) => words.has(w))));
};
// Name, type and links of a product, whichever it has.
const typeText = (p) => [p.name, p.type, p.url, ...(p.urls ?? [])].filter(Boolean).join(' ');

// Words for Google: the product's own name as the brand writes it, keeping details such as 1" (the
// width of a belt), without the brand repeated and without Czech describing words, plus the type in
// English: 'Oboustranný kožený pásek Tory Burch 1" Miller Reversible' -> 'Tory Burch 1" Miller Reversible belt'.
const CZECH_DESCRIBING = new Set(`
  kabelka kabelky taska tasky kozena kozeny kozene damska damsky damske panska pansky semisova semisove
  bavlneny bavlnena bavlnene lnene lneny lnena vlnene vlneny crossbody pres rameno pasek oboustranny
  oboustranna svetr baleriny tenisky boty slunecni bryle penezenka pouzdro karty kosikova nakupni vakova
  rukavice saty sukne bunda kalhoty kratasy tricko hodinky barva velka mala
  cerna hneda bezova bila cervena modra zelena seda ruzova
`.trim().split(/\s+/));
export function googleQuery(p) {
  const brand = new Set(norm(p.brand).split(' '));
  const kept = String(p.name ?? '').split(/\s+/).filter((w) => {
    const n = norm(w);
    return n && !CZECH_DESCRIBING.has(n) && !brand.has(n);
  });
  if (!kept.some((w) => /[a-z]/i.test(norm(w)))) return '';
  const type = typeWord(p);
  const words = [String(p.brand ?? '').trim(), ...kept];
  if (type && !kept.some((w) => typeFamilies(w).size)) words.push(type);
  return words.join(' ').replace(/\s+/g, ' ').trim();
}

// Category for browsing the list, from the name and the shop links (Zalando and Answear links contain
// the type in Czech: "-kabelka-", "-pletene-saty-"). In this order: a "Kira Croc Mini Top" bag is a
// bag, not a top.
const CATEGORIES = [
  ['Bags', 'kabelka kabelky taska tasky tasticka batoh ledvinka kufr psanicko bag bags handbag tote crossbody shopper hobo clutch satchel kosikova'],
  ['Wallets', 'penezenka penezenky wallet pouzdro klicenka cardholder card wallets coin'],
  ['Belts', 'pasek opasek belt'],
  ['Shoes', 'boty obuv baleriny tenisky sneakers sandaly sandal pantofle zabky lodicky kozacky kotnikove mokasiny polobotky loafers espadrilky slides pumps boots shoes booties bootie boot flats mules mule heels sandals sneaker loafer clogs slingbacks oxfords'],
  ['Watches', 'hodinky watch watches'],
  ['Sunglasses', 'bryle sunglasses'],
  ['Jewellery', 'naramek nausnice nahrdelnik prsten retizek sperk bracelet earrings necklace ring choker pendant anklet brooch hoops cuff'],
  ['Accessories', 'sala satek rukavice palcaky cepice klobouk ksiltovka celenka kukla kravata scarf gloves hat cap balaclava keychain keyring beanie headband scrunchie'],
  ['Lingerie, swim & nightwear', 'pyzamo pyzamovy pyzamova podprsenka podprsenky kalhotky tanga boxerky bikiny bikin plavky ponozky puncochy podkolenky zupan bra bikini swimsuit swimwear briefs thong robe pajama pajamas pyjama'],
  ['Clothing', 'saty svetr kalhoty bunda sukne dziny bluza tricko triko polotricko top kosile kosilova halenka mikina kardigan kabat kratasy sortky legin vesta overal sako blejzr tilko body dress sweater trousers jeans jacket skirt shirt blouse coat cardigan knit tee leg legging leginy rolak trenckot tank vest pants pant pully pullover sundress shorts hoodie sweatshirt jumpsuit romper blazer trench parka puffer bodysuit cami camisole tunic turtleneck gilet joggers sweatpants tshirt'],
];
export const CATEGORY_ORDER = [...CATEGORIES.map(([c]) => c), 'Other'];
export function productCategory(p) {
  const words = new Set(norm(typeText(p)).split(' '));
  return CATEGORIES.find(([, list]) => list.split(' ').some((w) => words.has(w)))?.[0] ?? 'Other';
}

// The product type in English, for search words ("belt"), or '' when unknown.
const TYPE_WORD = { belt: 'belt', bag: 'bag', wallet: 'wallet', watch: 'watch', glasses: 'sunglasses', shoes: 'shoes', gloves: 'gloves', scarf: 'scarf' };
export function typeWord(p) {
  const f = [...typeFamilies(typeText(p))].find((t) => TYPE_WORD[t]);
  return f ? TYPE_WORD[f] : '';
}

// Same brand and the same kind of product, both known: a product worth showing as "similar" even when
// its title does not name the model (Google often writes "Double-sided Belt" for a "Miller Reversible").
export function sameBrandAndType(a, b) {
  if (!norm(a.brand) || norm(a.brand) !== norm(b.brand)) return false;
  const ta = typeFamilies(typeText(a)), tb = typeFamilies(typeText(b));
  return ta.size > 0 && [...ta].some((t) => tb.has(t));
}

// One shared model word out of four or more ("KIRA" vs "KIRA DIAMOND QUILT ... ZIP CARD CASE") is too weak.
const MIN_SCORE = 0.25;

export const pairKey = (x, y) => (x < y ? `${x}-${y}` : `${y}-${x}`);

// Style codes: letters and digits together, like Coach's "cu044" or Zalando's "t0751h0s6", found in
// names and links. The same code at two shops is the same product.
// Brands also use plain style numbers of 5-6 digits (Tory Burch "175544").
const styleCodes = (p) => new Set(norm(typeText(p)).split(' ').filter((w) => (w.length >= 4 && w.length <= 12 && /\d/.test(w) && /[a-z]/.test(w)) || /^\d{5,6}$/.test(w)));

// How likely two products (from different shops) are the same item: { shared, score }, or null when
// the brand differs, the colours clearly differ, or too few model words match.
// With { ignoreColour: true } it only asks "same model?", for showing other colours of a model.
// Versions within one model line: a "Romy Pebbled Tote" is not the "Romy Small", the "Romy Suede" or the
// "Romy Bauletto". Read from the names only (a shop's category in the link, such as Zalando's "velka
// kabelka", is not the item's size).
const VARIANTS = {
  size: { mini: /\bmini\b/, small: /\b(small|maly|mala|male|petite)\b/, medium: /\b(medium|stredni)\b/, large: /\b(large|oversized?)\b/ },
  material: { suede: /\b(suede|semis\w*)\b/, wool: /\b(wool|vlnen\w*)\b/, nylon: /\bnylon\w*/, canvas: /\b(canvas|platen\w*)\b/, raffia: /\b(raffia|rafi\w*)\b/, patent: /\b(patent|lakovan\w*)\b/, shearling: /\b(shearling|teddy)\b/ },
  // "Shoulder" is left out: a tote is a shoulder bag too.
  style: { tote: /\b(tote|shopper)\b/, crossbody: /\bcross ?body\b/, bauletto: /\b(bauletto|satchel)\b/, halfmoon: /\bhalf moon\b/, hobo: /\bhobo\b/, clutch: /\b(clutch|psanick\w*)\b/, backpack: /\b(backpack|batoh\w*)\b/, bucket: /\bbucket\b/, camera: /\bcamera\b/ },
};
const variantOf = (name, aspect) => new Set(Object.entries(VARIANTS[aspect]).filter(([, re]) => re.test(norm(name))).map(([k]) => k));
const disjoint = (x, y) => ![...x].some((v) => y.has(v));
// Which aspects tell b apart from a, e.g. ['size'] for "Romy Small" against "Romy Pebbled Tote". A size or
// material that only b names is a different version; a style counts only when both name one.
// { clash: true } counts only aspects both names give, and differently: for two of your own products,
// where one shop often leaves the size out ("Perry" at Answear is the "Perry Mini Tote" at Zalando).
export function variantDiffers(a, b, { clash = false } = {}) {
  const out = [];
  for (const aspect of ['size', 'material']) {
    const va = variantOf(a.name, aspect), vb = variantOf(b.name, aspect);
    if (vb.size && (va.size ? disjoint(va, vb) : !clash)) out.push(aspect);
  }
  const sa = variantOf(a.name, 'style'), sb = variantOf(b.name, 'style');
  if (sa.size && sb.size && disjoint(sa, sb)) out.push('style');
  // This item says what kind of bag it is ("tote") and the other does not ("Kožená kabelka Romy"): the
  // model line has several bags, so it cannot count as this one. Between your own products this is
  // left open, since some shops never name it.
  else if (!clash && sa.size && !sb.size) out.push('unnamed');
  return out;
}

// { strict: true } is for noisy titles (Google Shopping): the other product must name its type, and
// carry the model number when this one has one, unless both share a style code.
export function sameItemScore(a, b, { ignoreColour = false, strict = false } = {}) {
  if (!norm(a.brand) || norm(a.brand) !== norm(b.brand)) return null;
  if (!ignoreColour && a.color && b.color && coloursDiffer(a.color, b.color)) return null;
  // Different kinds of product (belt and watch) are never the same item. Unknown types prove nothing.
  const ta = typeFamilies(typeText(a)), tb = typeFamilies(typeText(b));
  if (ta.size && tb.size && ![...ta].some((t) => tb.has(t))) return null;
  const sb = styleCodes(b);
  const code = [...styleCodes(a)].find((c) => sb.has(c));
  if (code) return { shared: [code], score: 1, exact: true };
  if (strict && ta.size && !tb.size) return null;
  const wa = modelWords(a), wb = modelWords(b);
  // Model numbers must agree: a "Brooklyn 39" is not a "Brooklyn 26" (a different size of bag).
  const na = [...wa].filter((w) => /^\d+$/.test(w)), nb = [...wb].filter((w) => /^\d+$/.test(w));
  if (na.length && nb.length && !na.some((n) => nb.includes(n))) return null;
  if (strict && na.length && !nb.length) return null;
  // Noisy titles must share the main model name (the first one, "miller" in "... Miller Reversible");
  // a describing word like "reversible" alone is not enough.
  const main = [...wa].find((w) => !/^\d+$/.test(w));
  if (strict && main && !wb.has(main)) return null;
  const shared = [...wa].filter((w) => wb.has(w));
  if (!shared.length) return null;
  const score = shared.length / new Set([...wa, ...wb]).size;
  if (score < MIN_SCORE) return null;
  // The same model line in another size, material or style: listed as similar, not as this item.
  const variant = variantDiffers(a, b);
  return variant.length ? { shared, score, variant } : { shared, score };
}

// What to type into a shop's search for this product: brand and model words ("coach brooklyn 39").
// Empty when the name has no model words (for example just "Pásek"), because such a search finds anything.
export function searchQuery(item) {
  const words = [...modelWords(item)];
  return words.length ? `${norm(item.brand)} ${words.join(' ')}` : '';
}

// Searches to try in order: the full one, then a shorter one with only the first model word, because a
// shop's search can fail on a long query ("tory burch miller reversible" found nothing on Zalando,
// "tory burch miller" did).
export function searchQueries(item) {
  const words = [...modelWords(item)];
  if (!words.length) return [];
  const brand = norm(item.brand);
  return [...new Set([`${brand} ${words.join(' ')}`, `${brand} ${words[0]}`])];
}

// items: [{ id, brand, name, color, shops: ['Zalando', ...] }]. dismissed: Set of pairKey.
// Returns [{ a, b, shared, score }] with a < b, best first. score is shared model words / all model words.
export function suggestMatches(items, dismissed = new Set()) {
  const byBrand = new Map();
  for (const it of items) {
    const brand = norm(it.brand);
    if (!brand) continue;
    if (!byBrand.has(brand)) byBrand.set(brand, []);
    byBrand.get(brand).push(it);
  }
  const out = [];
  for (const group of byBrand.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const [a, b] = group[i].id < group[j].id ? [group[i], group[j]] : [group[j], group[i]];
        if (a.shops.some((s) => b.shops.includes(s))) continue; // two products of one shop are different products
        if (dismissed.has(pairKey(a.id, b.id))) continue;
        const m = sameItemScore(a, b);
        if (!m || variantDiffers(a, b, { clash: true }).length) continue; // clearly another version
        out.push({ a: a.id, b: b.id, ...m });
      }
    }
  }
  return out.sort((x, y) => y.score - x.score || x.a - y.a);
}
