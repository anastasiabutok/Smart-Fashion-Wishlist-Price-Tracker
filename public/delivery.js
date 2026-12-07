// What an item really costs delivered to the Czech Republic: the price, the shop's delivery fee and,
// for shops outside the EU, an estimate of customs duty, import VAT and the carrier's clearance fee.
// Used by the app page (Compare prices, Delivery page) and by the server and tests. Plain ESM, no DOM.

export const COUNTRY = 'Czech Republic';

// What the shops' own delivery pages said for the Czech Republic, read on 2026-12-07. Only what was
// confirmed is filled in; everything else stays unknown and can be entered on the Delivery page.
// region: 'eu' (no customs) or 'non_eu'. duties: 'included' (the shop pays customs, nothing more to pay),
// 'checkout' (charged by the shop when you order, so no courier fee), otherwise paid to the courier.
export const KNOWN_SHOPS = {
  Zalando: { region: 'eu', free_over: 499, source: 'https://www.zalando.cz/faq/', note: 'Free delivery over 499 Kč; the fee below that is not stated.' },
  'Zalando Lounge': { region: 'eu' },
  Answear: { region: 'eu', free_over: 999, note: 'Free delivery over 999 Kč (as seen at checkout, 2026-12-07); the fee below that is not stated.' },
  AboutYou: { region: 'eu', fee: 49, free_over: 499, source: 'https://www.aboutyou.cz/c/doprava', note: '49 Kč postage and service fee, free over 499 Kč (pickup points).' },
  Mytheresa: { region: 'eu', fee_eur: 13, free_over_eur: 400, source: 'https://www.mytheresa.com/euro/en/customer-care/shipping', note: '€13 premium delivery, free over €400.' },
  Farfetch: { duties: 'included', source: 'https://www.farfetch.com/cz/orders-and-shipping/', note: 'Duties and taxes are included in the price; the delivery fee is shown at checkout.' },
  Vitkac: { region: 'eu' },
  LuisaViaRoma: { region: 'eu' },
  Breuninger: { region: 'eu' },
  Shopbop: { region: 'non_eu', duties: 'checkout', source: 'https://www.shopbop.com/ci/v2/international_shipping__terms_and_conditions.html', note: 'Ships from the USA; import fees are charged at checkout (Shopbop Global).' },
  SSENSE: { region: 'non_eu', fee_eur: 22, free_over_eur: 250, source: 'https://www.ssense.com/en-cz/customer-service/shipping', note: 'Ships from Canada. €22 express, free over €250 on full-price orders only.' },
};

// EU import rules for parcels from outside the EU, as of 2026-12 (estimate, not a customs ruling):
// since 1 July 2026 goods up to €150 pay a flat €3 duty per item; above that the normal rate, about 12 %
// for clothing. Czech import VAT is 21 % of price + delivery + duty. Couriers charge for clearing it.
export const CUSTOMS = { flat_duty_eur: 3, flat_limit_eur: 150, duty_rate: 0.12, vat_rate: 0.21, clearance_fee: 300 };

const NON_EU_CURRENCY = new Set(['USD', 'GBP', 'CAD', 'CHF', 'AUD', 'JPY']);

// The shop's details: what the person entered wins over what the app knows.
// known: the server's copy of KNOWN_SHOPS, so an open page never uses an older list.
export function shopInfo(shop, overrides = {}, known = KNOWN_SHOPS) {
  return { ...(known[shop] ?? {}), ...(overrides[shop] ?? {}) };
}

// row: { shop, price (CZK), delivery? (CZK, from Google for this exact offer), foreign_currency? }
// Returns { total, price, fee, fee_known, customs, duty, vat, clearance, region, region_guessed, ships, notes }.
export function deliveredCost(row, overrides = {}, eurRate = 25, known = KNOWN_SHOPS) {
  const info = shopInfo(row.shop, overrides, known);
  const price = row.price;
  if (price == null) return null;
  if (info.ships === false) return { ships: false, price, total: null, notes: [`${row.shop} does not deliver to the ${COUNTRY}.`] };
  const eur = (v) => (v == null ? null : Math.round(v * eurRate));
  const notes = [];

  // Delivery fee: Google's figure for this exact offer, else the shop's own rule.
  let fee = null;
  let feeFrom = null;
  if (typeof row.delivery === 'number') { fee = row.delivery; feeFrom = 'Google Shopping'; }
  else {
    const freeOver = info.free_over ?? eur(info.free_over_eur);
    const shopFee = info.fee ?? eur(info.fee_eur);
    if (freeOver != null && price >= freeOver) { fee = 0; feeFrom = 'shop'; }
    else if (shopFee != null) { fee = shopFee; feeFrom = 'shop'; }
  }
  if (fee == null) notes.push('Delivery fee unknown.');

  // Customs: only from outside the EU, and not when the shop already includes it.
  let region = info.region ?? null;
  let regionGuessed = false;
  if (!region && row.foreign_currency) { region = NON_EU_CURRENCY.has(row.foreign_currency) ? 'non_eu' : 'eu'; regionGuessed = true; }
  let duty = 0; let vat = 0; let clearance = 0;
  if (region === 'non_eu' && info.duties !== 'included') {
    const value = price + (fee ?? 0);
    duty = value / eurRate <= CUSTOMS.flat_limit_eur ? CUSTOMS.flat_duty_eur * eurRate : value * CUSTOMS.duty_rate;
    vat = (value + duty) * CUSTOMS.vat_rate;
    clearance = info.duties === 'checkout' ? 0 : CUSTOMS.clearance_fee;
    notes.push(info.duties === 'checkout' ? 'Customs and VAT (estimate) are charged by the shop at checkout.' : 'Customs, VAT and courier fee are an estimate, paid on delivery.');
  } else if (info.duties === 'included') {
    notes.push('Duties and taxes included.');
  } else if (!region) {
    notes.push('Not known whether it ships from inside the EU; from outside, customs and VAT come on top.');
  }
  const customs = Math.round(duty + vat + clearance);
  return {
    ships: info.ships ?? null, price, fee, fee_known: fee != null, fee_from: feeFrom,
    customs, duty: Math.round(duty), vat: Math.round(vat), clearance, region, region_guessed: regionGuessed,
    total: Math.round(price + (fee ?? 0) + customs), notes, source: info.source ?? null, shop_note: info.note ?? null,
  };
}

// Google Shopping's delivery text for Czech searches: "Doprava zdarma", "Doprava: 99 Kč", "+ 150 Kč doprava".
export function parseDeliveryText(text) {
  const s = String(text ?? '').toLowerCase();
  if (!s) return null;
  if (/zdarma|free/.test(s)) return 0;
  const m = s.match(/(\d[\d\s.,]*)\s*(kč|czk)/);
  if (!m) return null;
  const n = Number(m[1].replace(/\s/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}
