// Reading prices and colours from text. No server modules, so the browser demo (demo/) uses it too.

export function parsePrice(raw) {
  if (raw == null) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 0 ? raw : null;
  let s = String(raw).replace(/[\s  ]/g, '').replace(/[^\d.,]/g, '');
  if (!s) return null;
  const lastComma = s.lastIndexOf(','), lastDot = s.lastIndexOf('.');
  const dec = Math.max(lastComma, lastDot);
  if (dec >= 0 && s.length - dec - 1 <= 2 && s.length - dec - 1 > 0) {
    s = s.slice(0, dec).replace(/[.,]/g, '') + '.' + s.slice(dec + 1);
  } else {
    s = s.replace(/[.,]/g, '');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ');
export const tokens = (s) => new Set(norm(s).split(/\s+/).filter((t) => t.length > 1));

// Shops name colours in Czech, Italian (Zalando often: nero, bianco) or with fancy names.
// albarossa is labelled bordeaux on Zalando.
const COLOUR_FAMILIES = {
  black: 'black cerna cerny nero noir', brown: 'brown hneda hnedy cocoa chocolate espresso marrone', beige: 'beige bezova bezovy cream ecru sand',
  white: 'white bila bily ivory bianco blanc', red: 'red cervena cerveny rosso rouge carmine', burgundy: 'burgundy bordeaux burgundska vinova wine albarossa bordo',
  blue: 'blue modra modry navy namornicka blu', green: 'green zelena zeleny olive khaki verde', pink: 'pink ruzova ruzovy rosa',
  grey: 'grey gray seda sedy grigio', yellow: 'yellow zluta zluty giallo', purple: 'purple fialova fialovy lilac', orange: 'orange oranzova oranzovy',
};
const colourFamilies = (s) => {
  const t = tokens(s);
  return new Set(Object.keys(COLOUR_FAMILIES).filter((f) => COLOUR_FAMILIES[f].split(' ').some((w) => t.has(w))));
};
// Different only when both colours are understood and share nothing; an unknown fancy name proves nothing.
export function coloursDiffer(a, b) {
  const tb = tokens(b);
  if ([...tokens(a)].some((t) => tb.has(t))) return false;
  const fa = colourFamilies(a), fb = colourFamilies(b);
  return fa.size > 0 && fb.size > 0 && ![...fa].some((f) => fb.has(f));
}
// Clearly the same colour: a shared word, or the same colour family ("hnědá" and "warm brown").
export function coloursMatch(a, b) {
  const tb = tokens(b);
  if ([...tokens(a)].some((t) => tb.has(t))) return true;
  const fb = colourFamilies(b);
  return [...colourFamilies(a)].some((f) => fb.has(f));
}
