// Shop links and sample discount codes, shared by the demo's data files.
const HOME = {
  Zalando: 'https://www.zalando.cz/', Answear: 'https://answear.cz/', Shopbop: 'https://www.shopbop.com/',
  AboutYou: 'https://www.aboutyou.cz/', Mytheresa: 'https://www.mytheresa.com/', Farfetch: 'https://www.farfetch.com/', SSENSE: 'https://www.ssense.com/',
};
export const shopHome = (shop) => HOME[shop] ?? 'https://www.google.com/';

export const CODES = [
  { shop: 'Zalando', code: 'DEMO10', type: 'percent', value: 10, min_order: 5000 },
  { shop: 'Answear', code: 'WELCOME200', type: 'fixed', value: 200, min_order: 2500 },
];
