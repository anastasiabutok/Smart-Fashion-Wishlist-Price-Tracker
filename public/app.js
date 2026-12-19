import { deliveredCost, shopInfo } from './delivery.js';
const SHOPS = ['Zalando', 'Zalando Lounge', 'Answear', 'AboutYou', 'BestSecret', 'Farfetch', 'Mytheresa', 'Net-a-Porter', 'SSENSE', 'Shopbop', 'LuisaViaRoma', 'Other'];
const view = document.getElementById('view');
const titleEl = document.getElementById('title');
const profileBtn = document.getElementById('profile-btn');

// The new look ("lookbook"), switched on by <html data-look="lookbook">. So far only the demo has it.
const LOOK = document.documentElement.dataset.look === 'lookbook';

// --- helpers --------------------------------------------------------------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n, cur = 'CZK') => (n == null ? '–' : `${Number(n).toLocaleString('cs-CZ', { maximumFractionDigits: LOOK ? 0 : 2 })} ${cur}`);
// Only allow http(s) links and images from user input.
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '');
// Photos are either uploaded (served from /uploads/) or an older http(s) link.
const imgUrl = (u) => (/^\/uploads\/[a-f0-9]{32}\.(jpg|png|webp)$/.test(u || '') ? u : safeUrl(u));

// A starred item's cheapest offer at another shop (last automatic check), when it beats what you can
// buy it for now (or it is sold out where you have it).
const cheaperElsewhere = (i) => {
  const w = i.watch_best;
  if (!w || w.total == null) return null;
  const own = i.sold_out ? null : i.best?.final;
  return own == null || w.total < own * 0.97 ? w : null;
};
const when = (t) => (t ? new Date(t).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'not yet');

// Shrink a photo before upload: phone photos are huge, and 900px is plenty for a card.
async function shrinkPhoto(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 900 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not read the photo'))), 'image/jpeg', 0.85));
}

async function uploadPhoto(itemId, file) {
  const blob = await shrinkPhoto(file);
  const res = await fetch(`/api/items/${itemId}/photo`, { method: 'POST', headers: { 'x-profile': profile() }, body: blob });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Photo upload failed');
  return data;
}

function profile() {
  let p = localStorage.getItem('profile');
  if (!p) {
    p = (prompt('Profile name (e.g. your first name):') || 'me').trim().toLowerCase() || 'me';
    localStorage.setItem('profile', p);
  }
  return p;
}

async function api(method, path, body) {
  const res = await fetch('/api' + path, {
    method,
    headers: { 'content-type': 'application/json', 'x-profile': profile() },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { data });
  return data;
}

const num = (v) => (v === '' || v == null ? null : Number(String(v).replace(',', '.').replace(/\s/g, '')));
const go = (hash) => { location.hash = hash; };

// --- views ----------------------------------------------------------------
async function itemsView() {
  titleEl.textContent = 'Items';
  const items = await api('GET', '/items');
  if (!items.length) {
    view.innerHTML = '<p class="empty">Nothing tracked yet.<br>Tap “Check item” to compare an item across shops.</p>';
    return;
  }
  const matches = await api('GET', '/matches').catch(() => []);
  const banner = matches.length
    ? `<a class="card banner" href="#/matches">${matches.length} ${matches.length === 1 ? 'product looks' : 'products look'} like the same item at two shops. <u>Review</u></a>`
    : '';

  // What the list shows; remembered between visits (only in this browser).
  const saved = (() => { try { return JSON.parse(localStorage.getItem('itemsFilter')) || {}; } catch { return {}; } })();
  const f = { q: '', shop: 'all', category: 'all', show: LOOK ? 'all' : 'in_stock', sort: 'newest', ...saved };
  const remember = () => { try { localStorage.setItem('itemsFilter', JSON.stringify(f)); } catch { /* private window */ } };

  const shopsOf = (i) => [...new Set(i.sources.map((s) => s.shop))];
  const priceOf = (i) => i.best?.final ?? i.last_price?.final ?? null;
  const dropOf = (i) => (i.change && i.change.to < i.change.from ? i.change.from - i.change.to : 0);
  // A drop recorded in the last two days (today, yesterday or the day before).
  const since = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  const recentDrop = (i) => dropOf(i) > 0 && i.change.date >= since;
  const salePercent = (i) => i.sale?.percent ?? 0;
  const SHOW = {
    in_stock: ['In stock', (i) => !i.sold_out],
    all: ['Everything', () => true],
    on_sale: ['On sale', (i) => salePercent(i) > 0],
    dropped_2d: ['Cheaper in the last 2 days', recentDrop],
    dropped: ['Price dropped (any time)', (i) => dropOf(i) > 0],
    last_piece: ['Last piece', (i) => i.sources.some((s) => s.availability === 'last_piece')],
    sold_out: ['Sold out', (i) => i.sold_out],
    target: ['At target price', (i) => i.at_target],
    watched: ['★ Watched in other shops', (i) => i.watched],
    elsewhere: ['Cheaper in another shop', (i) => cheaperElsewhere(i) != null],
  };
  const SORT = {
    newest: ['Newest first', (a, b) => b.id - a.id],
    cheap: ['Cheapest first', (a, b) => (priceOf(a) ?? Infinity) - (priceOf(b) ?? Infinity)],
    expensive: ['Most expensive first', (a, b) => (priceOf(b) ?? -1) - (priceOf(a) ?? -1)],
    sale: ['Biggest discount', (a, b) => salePercent(b) - salePercent(a)],
    drop: ['Biggest price drop', (a, b) => dropOf(b) - dropOf(a)],
    brand: ['Brand A–Z', (a, b) => String(a.brand ?? '').localeCompare(String(b.brand ?? ''), 'cs')],
  };
  const CATEGORY_ORDER = ['Bags', 'Wallets', 'Belts', 'Shoes', 'Clothing', 'Lingerie, swim & nightwear', 'Accessories', 'Jewellery', 'Watches', 'Sunglasses', 'Other'];
  if (!SHOW[f.show] && !(LOOK && f.show === 'week')) f.show = 'in_stock';
  if (!SORT[f.sort]) f.sort = 'newest';

  const plain = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const matchesSearch = (i) => !f.q || plain(`${i.brand} ${i.name} ${i.color}`).includes(plain(f.q));
  const count = (list, key) => list.reduce((m, x) => m.set(key(x), (m.get(key(x)) ?? 0) + 1), new Map());

  const lookTile = (i) => {
    const price = priceOf(i);
    const drop = dropOf(i);
    const before = i.sale?.regular ?? (drop ? i.change.from : null);
    const note = i.sold_out ? (cheaperElsewhere(i) ? `Sold out, ${money(cheaperElsewhere(i).total)} elsewhere` : 'Sold out') : i.at_target ? 'At your target' : i.best?.availability === 'last_piece' ? 'Last piece' : cheaperElsewhere(i) ? `${money(cheaperElsewhere(i).total)} at ${cheaperElsewhere(i).shop}` : '';
    return `<a class="tile${i.sold_out ? ' gone' : ''}" href="#/item/${i.id}">
      <div class="tile-img">${imgUrl(i.image_url) ? `<img src="${esc(imgUrl(i.image_url))}" alt="" loading="lazy">` : ''}
        ${note ? `<span class="pin${i.at_target && !i.sold_out ? ' hit' : ''}">${esc(note)}</span>` : ''}${i.watched ? '<span class="starred" title="Watched in other shops">★</span>' : ''}</div>
      <div class="tile-text"><span class="tile-name">${esc(i.name)}</span><span class="tile-price${before && !i.sold_out ? ' down' : ''}">${money(price)}</span>
        <span class="tile-brand">${esc(i.brand ?? '')}</span><span class="tile-was">${before && !i.sold_out ? `<s>${money(before)}</s> −${Math.round((1 - price / before) * 100)} %` : esc((i.best ?? i.last_price)?.shop ?? '')}</span></div>
      ${sparkline(i.history ?? [])}</a>`;
  };
  const tile = (i) => {
    if (LOOK) return lookTile(i);
    const b = i.best;
    const img = imgUrl(i.image_url);
    const price = priceOf(i);
    const drop = dropOf(i);
    const lastPiece = b?.availability === 'last_piece';
    return `<a class="tile${i.sold_out ? ' gone' : ''}" href="#/item/${i.id}">
      <div class="tile-img">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : ''}
        <div class="tile-flags">${i.sold_out ? '<span class="flag">sold out</span>' : ''}${i.sale ? `<span class="flag sale">sale −${i.sale.percent} %</span>` : ''}${drop ? `<span class="flag good">▼ ${Math.round((drop / i.change.from) * 100)} %${recentDrop(i) ? ' new' : ''}</span>` : ''}${lastPiece ? '<span class="flag warn">last piece</span>' : ''}${i.at_target ? '<span class="flag good">at target</span>' : ''}${cheaperElsewhere(i) != null ? `<span class="flag good">${money(cheaperElsewhere(i).total)} at ${esc(cheaperElsewhere(i).shop)}</span>` : ''}${i.watched ? '<span class="flag star" title="Watched in other shops">★</span>' : ''}</div></div>
      <div class="tile-brand">${esc(i.brand ?? '')}</div>
      <div class="tile-name">${esc(i.name)}</div>
      <div class="tile-price">${price == null ? '–' : i.sold_out ? `<span class="was">${money(price)}</span>` : money(price)}${i.sale ? ` <span class="strike">${money(i.sale.regular)}</span>` : drop ? ` <span class="strike">${money(i.change.from)}</span>` : ''}</div>
      <div class="tile-shop">${esc((b ?? i.last_price)?.shop ?? '')}${shopsOf(i).length > 1 ? ` · ${shopsOf(i).length} shops` : ''}</div>
    </a>`;
  };

  // New look: the page opens with what changed; each sentence is also a filter.
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  SHOW.week = ['Cheaper this week', (i) => !i.sold_out && dropOf(i) > 0 && i.change.date >= weekAgo];
  const cheaper = items.filter(SHOW.week[1]).length, hits = items.filter((i) => i.at_target).length;
  const lead = LOOK ? `<div class="lead"><p><button type="button" data-group="show" data-value="week"><b>${cheaper}</b> ${cheaper === 1 ? 'price is' : 'prices are'} down this week.</button> <button type="button" data-group="show" data-value="target"><b>${hits}</b> ${hits === 1 ? 'is' : 'are'} at your target.</button></p></div>` : '';

  view.innerHTML = `${lead}${banner}
    <div class="filters">
      <input id="f-q" type="search" placeholder="Search brand or product" value="${esc(f.q)}" autocomplete="off">
      <div class="chips scroll" id="f-shop"></div>
      <div class="chips scroll" id="f-cat"></div>
      <div class="two">
        <select id="f-show" aria-label="Show">${Object.entries(SHOW).map(([k, [label]]) => `<option value="${k}"${k === f.show ? ' selected' : ''}>${label}</option>`).join('')}</select>
        <select id="f-sort" aria-label="Sort">${Object.entries(SORT).map(([k, [label]]) => `<option value="${k}"${k === f.sort ? ' selected' : ''}>${label}</option>`).join('')}</select>
      </div>
      <div class="mute" id="f-count"></div>
    </div>
    <div id="f-results"></div>`;

  const chip = (group, value, label, n) => `<button type="button" class="chip${f[group] === value ? ' on' : ''}" data-group="${group}" data-value="${esc(value)}">${esc(label)}${n != null ? ` <span>${n}</span>` : ''}</button>`;
  const render = () => {
    remember();
    // Counts on the chips follow the search and the "Show" choice, so they match what you would see.
    const base = items.filter((i) => matchesSearch(i) && SHOW[f.show][1](i));
    const inShop = base.filter((i) => f.shop === 'all' || shopsOf(i).includes(f.shop));
    const shopCounts = new Map();
    for (const i of base) for (const s of shopsOf(i)) shopCounts.set(s, (shopCounts.get(s) ?? 0) + 1);
    const catCounts = count(inShop, (i) => i.category);
    view.querySelector('#f-shop').innerHTML = chip('shop', 'all', 'All shops', base.length)
      + [...shopCounts].sort((a, b) => b[1] - a[1]).map(([s, n]) => chip('shop', s, s, n)).join('');
    view.querySelector('#f-cat').innerHTML = chip('category', 'all', 'All', inShop.length)
      + CATEGORY_ORDER.filter((c) => catCounts.get(c)).map((c) => chip('category', c, c, catCounts.get(c))).join('');
    const shown = inShop.filter((i) => f.category === 'all' || i.category === f.category).sort(SORT[f.sort][1]);
    view.querySelector('#f-count').textContent = `${shown.length} ${shown.length === 1 ? 'product' : 'products'}`;
    const results = view.querySelector('#f-results');
    if (!shown.length) {
      results.innerHTML = `<p class="empty">Nothing matches.${f.show === 'in_stock' ? '<br>Try “Everything” to include sold-out products.' : ''}</p>`;
      return;
    }
    if (LOOK || f.category !== 'all') {
      results.innerHTML = `<div class="grid">${shown.map(tile).join('')}</div>`;
      return;
    }
    // All categories: one section each, the first six products and a button for the rest.
    results.innerHTML = CATEGORY_ORDER.map((c) => {
      const inCat = shown.filter((i) => i.category === c);
      if (!inCat.length) return '';
      return `<section class="cat"><div class="cat-head"><h2>${esc(c)} <span class="mute">${inCat.length}</span></h2>${inCat.length > 6 ? `<button type="button" class="link" data-group="category" data-value="${esc(c)}">Show all</button>` : ''}</div>
        <div class="grid">${inCat.slice(0, 6).map(tile).join('')}</div></section>`;
    }).join('');
  };

  view.onclick = (e) => {
    const b = e.target.closest('[data-group]');
    if (!b) return;
    f[b.dataset.group] = b.dataset.value;
    if (b.dataset.group === 'shop') f.category = 'all';
    if (b.dataset.group === 'show') { f.shop = 'all'; f.category = 'all'; view.querySelector('#f-show').value = f.show; view.querySelector('.filters').scrollIntoView({ behavior: 'smooth' }); }
    render();
    if (b.closest('#f-results')) view.querySelector('.filters').scrollIntoView({ behavior: 'smooth' });
  };
  view.querySelector('#f-q').oninput = (e) => { f.q = e.target.value; render(); };
  view.querySelector('#f-show').onchange = (e) => { f.show = e.target.value; render(); };
  view.querySelector('#f-sort').onchange = (e) => { f.sort = e.target.value; render(); };
  render();
}

// The shop's stock, as it showed on the last wishlist send.
const stockBadge = (a) => (a === 'sold_out' ? '<span class="badge sold">sold out</span>' : a === 'last_piece' ? '<span class="badge warn">last piece</span>' : '');

const dayLabel = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' });

// Prices are recorded each time a wishlist is sent (or a price is entered): one reading per shop per
// day, plus one whenever the price changes. The line needs readings from two different days.
// The lowest price per day, oldest first: [[date, price]…].
function dailyLow(history) {
  const byDate = new Map();
  for (const h of history) byDate.set(h.date, Math.min(byDate.get(h.date) ?? Infinity, h.price));
  return [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}
// New look: a price stays the same until it changes, so the line moves in steps, on a real time scale.
// x and y are percent of the box. extra: prices that must fit too (the target).
function priceSteps(pts, extra = []) {
  const t = pts.map(([d]) => Date.parse(d));
  const all = [...pts.map(([, v]) => v), ...extra];
  const lo = Math.min(...all), hi = Math.max(...all);
  const x = (i) => ((t[i] - t[0]) / (t[t.length - 1] - t[0] || 1)) * 100;
  const y = (v) => (hi === lo ? 50 : 8 + (1 - (v - lo) / (hi - lo)) * 84);
  const line = pts.map(([, v], i) => (i ? `H${x(i).toFixed(2)}V${y(v).toFixed(2)}` : `M0 ${y(v).toFixed(2)}`)).join('');
  return { x, y, lo, hi, line };
}
function sparkline(history) {
  const pts = dailyLow(history);
  if (pts.length < 2) return '';
  const first = pts[0][1], last = pts[pts.length - 1][1];
  const { y, line } = priceSteps(pts);
  const said = last === first ? 'Price unchanged' : `Price ${last < first ? 'down' : 'up'} from ${money(first)} to ${money(last)}`;
  return `<div class="spark${last < first ? ' down' : ''}" role="img" aria-label="${esc(said)}"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${line}"/></svg><i style="top:${y(last).toFixed(1)}%"></i></div>`;
}
function bigChart(history, target) {
  const pts = dailyLow(history);
  if (pts.length < 2) return `<p class="mute">Tracked since ${esc(dayLabel(pts[0][0]))}. The graph starts with the next price.</p>`;
  const { x, y, lo, hi, line } = priceSteps(pts, target ? [target] : []);
  const first = pts[0][1], last = pts[pts.length - 1][1];
  const low = Math.min(...pts.map((p) => p[1]));
  return `<div class="chart${last < first ? ' down' : ''}" tabindex="0" role="img" aria-label="Price from ${esc(dayLabel(pts[0][0]))} to today: ${esc(money(first))} to ${esc(money(last))}" data-points="${esc(JSON.stringify(pts.map(([d, v], i) => [x(i), y(v), dayLabel(d), v])))}">
    <div class="plot"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="area" d="${line}V100H0Z"/><path class="line" d="${line}"/></svg>
      ${target ? `<div class="goal${y(target) > 80 ? ' low' : ''}" style="top:${y(target)}%"><span>Your target ${money(target)}</span></div>` : ''}
      <i class="dot" style="left:100%;top:${y(last)}%"></i><div class="cursor" hidden></div></div>
    <div class="axis"><span>${esc(dayLabel(pts[0][0]))}</span><span class="read" aria-live="polite">${last === first ? 'No change' : `${money(Math.abs(first - last))} ${last < first ? 'less' : 'more'}`} since then. Lowest ${money(low)}.</span><span>Today</span></div></div>`;
}
// Moving over the graph shows the price on that day.
view.addEventListener('pointermove', (e) => {
  const chart = e.target.closest?.('.chart');
  if (!chart) return;
  const plot = chart.querySelector('.plot').getBoundingClientRect();
  const at = Math.max(0, Math.min(100, ((e.clientX - plot.left) / plot.width) * 100));
  const [, top, label, price] = JSON.parse(chart.dataset.points).filter((p) => p[0] <= at).pop();
  const cursor = chart.querySelector('.cursor');
  cursor.hidden = false;
  cursor.style.left = `${at}%`;
  cursor.style.setProperty('--y', `${top}%`);
  chart.querySelector('.read').textContent = `${money(price)} from ${label}`;
});

function trendSvg(history, target) {
  if (!history.length) return '<p class="mute">No price recorded yet.</p>';
  if (LOOK) return bigChart(history, target);
  // One point per date: the lowest price read that day.
  const byDate = new Map();
  for (const h of history) byDate.set(h.date, Math.min(byDate.get(h.date) ?? Infinity, h.price));
  const pts = [...byDate.entries()];
  const readings = `<div class="readings">${history.slice(-8).reverse().map((h) => `<div class="row"><span class="mute">${esc(dayLabel(h.date))} · ${esc(h.shop)}</span><span>${money(h.price)}</span></div>`).join('')}</div>`;
  if (pts.length < 2) {
    return `<p class="mute">Tracking since ${esc(dayLabel(pts[0][0]))}: ${history.length} ${history.length === 1 ? 'reading' : 'readings'}, all on that day. The line appears once a price is read on another day: send your wishlist again on a later day (each send records today's price).</p>${readings}`;
  }
  const ys = pts.map((p) => p[1]);
  const lo = Math.min(...ys), hi = Math.max(...ys), span = hi - lo || 1;
  const line = pts.map(([, y], i) => `${(i / (pts.length - 1)) * 300},${70 - ((y - lo) / span) * 60}`).join(' ');
  const first = pts[0][1], last = pts[pts.length - 1][1];
  const change = last === first ? 'no change' : `${last < first ? '▼' : '▲'} ${money(Math.abs(last - first))} since ${dayLabel(pts[0][0])}`;
  return `<svg class="trend" viewBox="0 0 300 80" preserveAspectRatio="none" role="img" aria-label="Price trend">
    <polyline points="${line}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
    <div class="mute">${change} · lowest ${money(lo)} · highest ${money(hi)} · ${pts.length} days</div>${readings}`;
}

const SHOP_SITES = [['Zalando', 'zalando.cz'], ['Answear', 'answear.cz'], ['AboutYou', 'aboutyou.cz'], ['Farfetch', 'farfetch.com'], ['Mytheresa', 'mytheresa.com'], ['Net-a-Porter', 'net-a-porter.com'], ['SSENSE', 'ssense.com'], ['Shopbop', 'shopbop.com'], ['LuisaViaRoma', 'luisaviaroma.com']].map(([name, domain]) => ({ name, domain }));

// New look: name, price now, what it was, and where.
function itemHead(i) {
  const best = i.best ?? i.last_price;
  const before = i.sale?.regular;
  return `<a class="back" href="#/items">Wishlist</a><h2 class="item-name">${esc(i.name)}</h2>
    <p class="item-sub">${esc([i.brand, i.color].filter(Boolean).join(', '))}</p>
    ${best ? `<p class="item-price${before ? ' down' : ''}">${money(best.final)}${before ? ` <s>${money(before)}</s>` : ''}</p><p class="item-sub">${i.sold_out ? 'Sold out' : `at ${esc(best.shop)}`}${best.code_used ? ` with code ${esc(best.code_used.code)}` : ''}${i.at_target ? '. At your target.' : ''}</p>` : ''}`;
}

async function itemView(id) {
  const i = await api('GET', `/items/${id}`);
  titleEl.textContent = i.brand || 'Item';
  const img = imgUrl(i.image_url);
  const rows = i.sources.map((s) => {
    const url = safeUrl(s.url);
    const checked = s.final != null;
    return `<div class="row ${s.cheapest ? 'best' : ''}">
      <div class="grow">
        ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(s.shop)}</a>` : esc(s.shop)}
        ${s.cheapest ? '<span class="badge good">cheapest</span>' : ''}
        ${s.shop_type === 'gated' ? '<span class="badge">login needed</span>' : ''}
        ${s.uncertain ? '<span class="badge warn">uncertain match</span>' : ''}
        ${stockBadge(s.availability)}
        ${s.regular_price != null && s.price != null && s.regular_price > s.price ? `<span class="badge sale">sale −${Math.round((1 - s.price / s.regular_price) * 100)} %, usual ${money(s.regular_price)}</span>` : ''}
        <div class="mute">${esc(s.age)}${s.code_used ? ` · code ${esc(s.code_used.code)}` : ''}</div>
      </div>
      <div style="text-align:right">
        ${checked ? `<div class="price">${money(s.final, s.currency)}${s.code_used ? `<span class="strike">${money(s.price, s.currency)}</span>` : ''}</div>` : '<div class="mute">not checked yet</div>'}
        <button class="link" data-act="price" data-id="${s.id}">${checked ? 'update price' : 'enter price'}</button>
        <button class="link" data-act="del-source" data-id="${s.id}">remove</button>
      </div></div>`;
  }).join('');

  const have = new Set(i.sources.map((s) => s.shop));
  const otherShops = SHOP_SITES.filter((s) => !have.has(s.name));
  view.innerHTML = `
    ${img ? `<img class="hero" src="${esc(img)}" alt="">` : ''}
    <label class="photo-btn">${img ? 'Change photo' : 'Add photo'}<input id="photo-input" type="file" accept="image/*" hidden></label>
    <div class="card">
      ${LOOK ? itemHead(i) : `<div class="name">${esc(i.name)}${i.at_target ? '<span class="badge good">at or below target</span>' : ''}</div>
      <div class="mute">${esc([i.brand, i.color].filter(Boolean).join(' · '))}</div>`}
      ${i.sizes ? `<div class="mute">Sizes: ${esc(i.sizes)}</div>` : ''}
      <div class="watch-line"><button id="watch" type="button" class="watch${i.watched ? ' on' : ''}" aria-pressed="${i.watched}">${i.watched ? '★ Watching other shops' : '☆ Watch other shops'}</button>
        <span class="mute small" id="watch-msg">${i.watched ? (i.watch_best ? `Cheapest elsewhere at the last check (${esc(when(i.watch_checked_at))}): ${money(i.watch_best.total)} delivered at ${esc(i.watch_best.shop)}` : `Checked every 2 days; you get an email when another shop is cheaper. Last check: ${esc(when(i.watch_checked_at))}`) : 'Compared across shops every 2 days, with an email when it is cheaper elsewhere.'}</span></div>
      <h2>Shops, cheapest first</h2>${rows || '<p class="mute">No shops yet.</p>'}
    </div>
    <div class="card"><h2 style="margin-top:0">Price trend</h2>${trendSvg(i.history, i.target_price)}</div>
    <div class="card">
      <h2 style="margin-top:0">Find it in other shops</h2>
      <button id="compare" type="button" class="primary">Compare prices in all shops</button>
      <div id="compare-box"></div>
      ${lystLinks(i)}
      <p class="muted">Or open a search, find the same item, paste its link here. The price is read and added.</p>
      <div>${otherShops.map((s) => `<a class="badge" target="_blank" rel="noopener" href="${esc(`https://www.google.com/search?q=${encodeURIComponent([i.brand, i.name, i.color].filter(Boolean).join(' '))}+site:${s.domain}`)}">${esc(s.name)}</a>`).join(' ')}</div>
      <div style="display:grid;grid-template-columns:1fr auto;gap:10px;margin-top:10px"><input id="from-link" inputmode="url" placeholder="https://… link from another shop"><button id="from-link-btn" type="button">Add</button></div>
      <p id="from-link-msg" class="muted"></p>
    </div>
    <div class="card">
      <h2 style="margin-top:0">Add a shop</h2>
      <form id="src-form">
        <label>Shop</label><select name="shop">${SHOPS.map((s) => `<option>${esc(s)}</option>`).join('')}</select>
        <div class="two"><div><label>Price (CZK)</label><input name="price" inputmode="decimal" placeholder="leave empty if unknown"></div>
        <div><label>Link</label><input name="url" inputmode="url" placeholder="https://…"></div></div>
        <button class="primary">Add shop</button>
      </form>
    </div>
    <div class="card">
      <h2 style="margin-top:0">Target price</h2>
      <form id="target-form" novalidate>
        <label>The price you would buy at (only for this item)</label>
        <input name="target" inputmode="decimal" value="${i.target_price ?? ''}" placeholder="e.g. 4000">
        <label>Email me at (for all your targets)</label>
        <input name="email" type="email" inputmode="email" autocomplete="email" placeholder="you@example.com">
        <button class="primary">Save target</button>
        <p id="target-msg" class="muted" role="status"></p>
      </form>
      <button class="link" data-act="del-item">Delete item</button>
    </div>`;

  view.querySelector('#watch').onclick = async () => {
    try {
      await api('PATCH', `/items/${i.id}`, { watched: !i.watched });
      itemView(id);
    } catch (err) { view.querySelector('#watch-msg').textContent = err.message; }
  };

  const compareBtn = view.querySelector('#compare');
  compareBtn.onclick = async () => {
    compareBtn.disabled = true;
    await compareInto(view.querySelector('#compare-box'), i, () => itemView(id));
    compareBtn.disabled = false;
  };

  view.querySelector('#from-link-btn').onclick = async () => {
    const msg = view.querySelector('#from-link-msg');
    const url = view.querySelector('#from-link').value.trim();
    if (!url) { msg.textContent = 'Paste a link first.'; return; }
    msg.textContent = 'Reading the page…';
    try {
      const r = await api('POST', `/items/${id}/sources/from-link`, { url });
      const note = convertedFrom(r) ? ` Price ${convertedFrom(r)}.` : '';
      if (!r.price_found) alert('Shop added, but I could not read the price. Enter it by hand.');
      else if (r.match.uncertain) alert(`Added, but please check it is the same item (${r.match.reasons.join(', ')}).${note}`);
      else if (note) alert(`Added.${note}`);
      itemView(id);
    } catch (err) {
      // The shop did not let the app read the page: fill shop and link into "Add a shop", so only the
      // price is left to type.
      const shop = err.data?.shop;
      const form = view.querySelector('#src-form');
      if (shop && form) {
        const select = form.elements.shop;
        if (![...select.options].some((o) => o.value === shop)) select.append(new Option(shop, shop));
        select.value = shop;
        form.elements.url.value = url;
        form.scrollIntoView({ behavior: 'smooth', block: 'center' });
        form.elements.price.focus();
        msg.textContent = `${shop} did not let the app read that page (${err.message}). Its link is filled in under "Add a shop": type the price you see there and click "Add shop".`;
      } else {
        msg.textContent = `Could not add it (${err.message}). Use "Add a shop" below.`;
      }
    }
  };
  view.querySelector('#photo-input').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try { await uploadPhoto(id, file); } catch (err) { alert(err.message); }
    itemView(id);
  };
  view.querySelector('#src-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    await api('POST', `/items/${id}/sources`, { shop: f.get('shop'), price: num(f.get('price')), url: f.get('url') || null });
    itemView(id);
  };
  // Target price and the email address for alerts. Saves in place (no jump to the top) and says what
  // happens next.
  const targetForm = view.querySelector('#target-form');
  const targetMsg = view.querySelector('#target-msg');
  api('GET', '/settings').then((s) => { if (s.email && !targetForm.elements.email.value) targetForm.elements.email.value = s.email; }).catch(() => {});
  targetForm.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(targetForm);
    const button = targetForm.querySelector('button');
    button.disabled = true;
    targetMsg.textContent = 'Saving…';
    try {
      const settings = await api('PUT', '/settings', { email: String(fd.get('email') || '').trim() });
      const saved = await api('PATCH', `/items/${id}`, { target_price: String(fd.get('target') || '').trim() });
      const t = saved.target_price;
      const best = saved.best;
      const where = best ? `Now ${money(best.final)} at ${best.shop}` : 'No shop you can buy from has a price yet';
      let text;
      if (t == null) text = 'Target removed.';
      else if (best && best.final <= t) {
        text = `Saved. ${where}: already at your target!`
          + (saved.alerts?.emailed ? ` Email sent to ${settings.email}.` : saved.alerts?.error ? ` The email could not be sent (${saved.alerts.error}).` : '');
      } else {
        text = `Saved: target ${money(t)}. ${where}${best ? `, ${money(best.final - t)} above your target` : ''}.`;
      }
      if (t != null && !settings.email) text += ' Add your email above to be told when it is reached.';
      else if (t != null && !settings.email_ready) text += ` Emails to ${settings.email} start once the email service is set up in the app (see README).`;
      else if (t != null && !(best && best.final <= t)) text += ` You will get an email at ${settings.email} when a shop you can buy from is at or below it.`;
      targetMsg.textContent = text;
      targetForm.elements.target.value = t ?? '';
    } catch (err) {
      targetMsg.textContent = err.message;
    }
    button.disabled = false;
  };
  view.onclick = async (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    if (b.dataset.act === 'price') {
      const v = num(prompt('Current price in CZK:'));
      if (v == null || Number.isNaN(v)) return;
      await api('PUT', `/sources/${b.dataset.id}`, { price: v });
      itemView(id);
    } else if (b.dataset.act === 'del-source') {
      if (confirm('Remove this shop from the item?')) { await api('DELETE', `/sources/${b.dataset.id}`); itemView(id); }
    } else if (b.dataset.act === 'del-item') {
      if (confirm('Delete this item and its price history?')) { await api('DELETE', `/items/${id}`); go('#/items'); }
    }
  };
}

const convertedFrom = (r) => (r.price != null && r.foreign_price != null ? `converted from ${money(r.foreign_price, r.foreign_currency)}` : '');

function addView() {
  titleEl.textContent = 'Check item';
  view.innerHTML = `<form id="add" class="card">
    <label>Paste a product link to fill in the details</label>
    <div style="display:grid;grid-template-columns:1fr auto;gap:10px"><input id="link" inputmode="url" placeholder="https://www.zalando.cz/…"><button type="button" id="fill">Fill in</button></div>
    <p id="fill-msg" class="muted"></p><img id="fill-img" alt="" hidden style="max-width:140px;border-radius:8px">
    <label>Item name</label><input name="name" required placeholder="e.g. Marianne sweater">
    <div class="two"><div><label>Brand</label><input name="brand" placeholder="STAUD"></div>
    <div><label>Colour</label><input name="color" placeholder="black"></div></div>
    <label>Sizes available (optional)</label><input name="sizes" placeholder="XS, S, M">
    <label>Photo (optional): take one or pick from your gallery or screenshots</label><input name="photo" type="file" accept="image/*">
    <h2>First shop</h2>
    <label>Shop</label><select name="shop">${SHOPS.map((s) => `<option>${esc(s)}</option>`).join('')}</select>
    <div class="two"><div><label>Price (CZK)</label><input name="price" inputmode="decimal"></div>
    <div><label>Link</label><input name="url" inputmode="url" placeholder="https://…"></div></div>
    <label>Target price (optional)</label><input name="target" inputmode="decimal">
    <button class="primary">See the price comparison</button></form>`;
  const form = view.querySelector('#add');
  let fetchedImage = null;
  view.querySelector('#fill').onclick = async () => {
    const msg = view.querySelector('#fill-msg');
    const link = view.querySelector('#link').value.trim();
    if (!link) { msg.textContent = 'Paste a link first.'; return; }
    msg.textContent = 'Reading the page…';
    try {
      const r = await api('POST', '/extract', { url: link });
      const set = (n, v) => { if (v != null && v !== '') form.elements[n].value = v; };
      set('name', r.name); set('brand', r.brand); set('color', r.color); set('sizes', r.sizes); set('price', r.price); set('url', r.url);
      if (r.shop && [...form.elements.shop.options].some((o) => o.value === r.shop)) form.elements.shop.value = r.shop;
      fetchedImage = r.image_url || null;
      const img = view.querySelector('#fill-img');
      img.hidden = !fetchedImage; if (fetchedImage) img.src = safeUrl(fetchedImage);
      const missing = ['name', 'price', 'image_url'].filter((k) => !r[k]).map((k) => ({ name: 'name', price: 'price', image_url: 'photo' }[k]));
      msg.textContent = missing.length ? `Filled in what I could. Please check: ${missing.join(', ')}.` : `Filled in${convertedFrom(r) ? ` (price ${convertedFrom(r)})` : ''}. Check it, then save.`;
    } catch (err) {
      msg.textContent = `Could not read that page (${err.message}). Fill it in by hand below.`;
    }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const created = await api('POST', '/items', {
      name: f.get('name'), brand: f.get('brand') || null, color: f.get('color') || null,
      sizes: f.get('sizes') || null, target_price: num(f.get('target')), image_url: fetchedImage,
      sources: [{ shop: f.get('shop'), price: num(f.get('price')), url: f.get('url') || null }],
    });
    const photo = f.get('photo');
    if (photo && photo.size) {
      try { await uploadPhoto(created.id, photo); } catch (err) { alert(`Item saved, but the photo failed: ${err.message}`); }
    }
    go(`#/item/${created.id}`);
  };
}

function importView() {
  titleEl.textContent = 'Import links';
  view.innerHTML = `<form id="imp" class="card">
    <label>Paste product links, one per line (e.g. from your wishlist)</label>
    <textarea name="links" rows="8" placeholder="https://www.zalando.cz/…&#10;https://answear.cz/p/…" style="width:100%"></textarea>
    <button class="primary">Import</button></form><div id="imp-out"></div>`;
  view.querySelector('#imp').onsubmit = async (e) => {
    e.preventDefault();
    const links = [...new Set(new FormData(e.target).get('links').split(/\s+/).filter((l) => /^https?:\/\//i.test(l)))].slice(0, 50);
    const out = view.querySelector('#imp-out');
    if (!links.length) { out.innerHTML = '<p class="muted">No links found.</p>'; return; }
    out.innerHTML = '<div class="card" id="imp-list"></div>';
    const list = view.querySelector('#imp-list');
    for (const link of links) {
      const row = document.createElement('div'); row.className = 'row';
      row.innerHTML = `<div class="grow mute">${esc(link.slice(0, 60))}…</div><div>reading…</div>`;
      list.append(row);
      const status = row.lastElementChild;
      try {
        const r = await api('POST', '/extract', { url: link });
        if (!r.name) throw new Error('no product found');
        const created = await api('POST', '/items', { name: r.name, brand: r.brand, color: r.color, sizes: r.sizes, image_url: r.image_url, sources: [{ shop: r.shop || 'Other', price: r.price, url: r.url }] });
        row.firstElementChild.innerHTML = `<a href="#/item/${created.id}">${esc(r.name)}</a>`;
        status.textContent = r.price != null ? `${money(r.price, r.currency || 'CZK')}${convertedFrom(r) ? ` (${convertedFrom(r)})` : ''}` : 'price missing';
      } catch (err) { status.textContent = `failed: ${err.message}`; }
    }
  };
}

// Email alerts: the watch list (starred items compared across shops every 2 days) and the weekly email.
async function alertsView() {
  titleEl.textContent = 'Alerts';
  const a = await api('GET', '/alerts');
  const r = a.rules;
  const emailNote = !a.email ? 'No email address yet: add it under “Target price” on any product.' : !a.email_ready ? 'Emails are not set up on this computer (Resend key missing).' : `Emails go to ${esc(a.email)}.`;
  const row = (w) => {
    const img = imgUrl(w.image_url);
    const own = w.sold_out ? null : w.best?.final;
    const e = w.watch_best;
    const better = e && (own == null || e.total < own * 0.97);
    return `<a class="row" href="#/item/${w.id}" style="color:inherit;text-decoration:none">${img ? `<img class="thumb small" src="${esc(img)}" alt="">` : ''}
      <div class="grow"><div class="name">${esc([w.brand, w.name].filter(Boolean).join(' '))}</div>
        <div class="mute small">${own != null ? `yours ${money(own)}` : 'sold out where you have it'}${w.target_price != null ? ` · target ${money(w.target_price)}` : ''} · checked ${esc(when(w.watch_checked_at))}</div></div>
      <div style="text-align:right">${e ? `<div class="price${better ? ' good-text' : ''}">${money(e.total)}</div><div class="mute small">at ${esc(e.shop)}</div>` : `<div class="mute small">${w.watch_checked_at ? 'no other shop found' : 'waiting for the first check'}</div>`}</div></a>`;
  };
  view.innerHTML = `<div class="card"><p class="muted">${emailNote}</p></div>
    <div class="card"><h2 style="margin-top:0">★ Watched in other shops</h2>
      <p class="muted">Star up to ${r.watch_max} products (“☆ Watch other shops” on a product). Each is compared across all shops ${r.every_hours <= 24 ? 'every day' : `about every ${Math.round(r.every_hours / 24 * 2) / 2} days`}, and you get an email when another shop's delivered price beats yours or reaches your target. Items where no other shop was found ${r.empty_after} times in a row are checked weekly.</p>
      ${a.google ? `<p class="muted small">Google searches this month: watch list ${a.usage.watch} of ${r.watch_budget} · your Compare clicks ${a.usage.click} · shop links ${a.usage.link}. Left on your plan: ${a.searches_left ?? 'unknown'} (checks pause below ${r.reserve}). Compare results are saved for ${r.cache_days} days, so opening them again is free.</p>` : ''}
      ${a.watched.map(row).join('') || '<p class="mute">Nothing starred yet. Open a product and tap “☆ Watch other shops”.</p>'}
      ${a.watched.length ? '<button id="check-now" type="button" class="primary">Check them now</button><p id="check-msg" class="muted" role="status"></p>' : ''}</div>
    <div class="card"><h2 style="margin-top:0">Weekly email</h2>
      <label class="check"><input type="checkbox" id="digest"${a.digest ? ' checked' : ''}> Every ${r.digest_days} days: items ${r.drop_percent} % or more cheaper than a week before, and items newly on sale ${r.sale_percent} % off or more</label>
      <p class="muted small">${a.digest_sent_at ? `Last run: ${esc(when(a.digest_sent_at))}; the next one a week later.` : 'The first one comes a week after it starts, with what changed in that week.'} Nothing is sent in a week with nothing new.</p>
      <button id="digest-now" type="button" class="link">Send it now</button><p id="digest-msg" class="muted" role="status"></p></div>`;
  view.querySelector('#digest').onchange = (e) => api('PUT', '/alerts', { digest: e.target.checked });
  view.querySelector('#digest-now').onclick = async (e) => {
    const m = view.querySelector('#digest-msg');
    e.target.disabled = true;
    m.textContent = 'Sending…';
    try {
      const x = await api('POST', '/alerts/digest');
      m.textContent = x.sent ? `Sent: ${x.drops} price drops, ${x.sales} new on sale.` : x.reason === 'off' ? 'Not sent: switch it on and make sure an email address is saved.' : 'Nothing new to send right now.';
    } catch (err) { m.textContent = err.message; }
    e.target.disabled = false;
  };
  const check = view.querySelector('#check-now');
  if (check) check.onclick = async () => {
    const m = view.querySelector('#check-msg');
    check.disabled = true;
    m.textContent = 'Comparing across shops… about 20 seconds per item.';
    try {
      const x = await api('POST', '/alerts/check');
      m.textContent = x.skipped || (x.checked ? `Checked ${x.checked}; ${x.hits ? `${x.hits} cheaper elsewhere${x.emailed ? ', email sent' : ''}` : 'none cheaper elsewhere'}.` : 'All were checked in the last 12 hours.');
      setTimeout(alertsView, 1500);
    } catch (err) { m.textContent = err.message; check.disabled = false; }
  };
}

// Delivery to the Czech Republic per shop. The app knows a few shops from their own delivery pages;
// anything you enter here is used instead, and Compare prices sorts by the delivered total.
async function deliveryView() {
  titleEl.textContent = 'Delivery to CZ';
  const [dl, items] = await Promise.all([api('GET', '/delivery'), api('GET', '/items')]);
  const used = new Set(items.flatMap((i) => (i.sources ?? []).map((s) => s.shop)));
  const shops = [...new Set([...Object.keys(dl.known), ...Object.keys(dl.overrides), ...used])].filter((s) => s && s !== 'Other').sort((a, b) => a.localeCompare(b));
  const describe = (shop) => {
    const x = shopInfo(shop, dl.overrides, dl.known);
    const eur = (v) => (v == null ? null : Math.round(v * (dl.eur_rate ?? 25)));
    const fee = x.fee ?? eur(x.fee_eur);
    const free = x.free_over ?? eur(x.free_over_eur);
    return [
      x.ships === false ? 'does not deliver to CZ' : null,
      fee != null ? `delivery ${money(fee)}` : 'delivery fee unknown',
      free != null ? `free over ${money(free)}` : null,
      x.region === 'eu' ? 'from the EU, no customs' : x.region === 'non_eu' ? 'from outside the EU' : 'origin unknown',
      x.duties === 'included' ? 'duties included' : x.duties === 'checkout' ? 'customs charged at checkout' : null,
    ].filter(Boolean).join(' · ');
  };
  const opt = (v, cur, label) => `<option value="${v}"${v === (cur ?? '') ? ' selected' : ''}>${label}</option>`;
  const form = (shop) => {
    const x = shopInfo(shop, dl.overrides, dl.known);
    const eur = (v) => (v == null ? '' : Math.round(v * (dl.eur_rate ?? 25)));
    return `<form class="edit-delivery" data-shop="${esc(shop)}" hidden>
      <div class="two"><div><label>Delivers to CZ</label><select name="ships">${opt('', x.ships == null ? '' : String(x.ships), 'not known')}${opt('true', x.ships == null ? '' : String(x.ships), 'yes')}${opt('false', x.ships == null ? '' : String(x.ships), 'no')}</select></div>
      <div><label>Ships from</label><select name="region">${opt('', x.region, 'not known')}${opt('eu', x.region, 'the EU')}${opt('non_eu', x.region, 'outside the EU')}</select></div></div>
      <div class="two"><div><label>Delivery fee (Kč)</label><input name="fee" inputmode="decimal" value="${esc(x.fee ?? eur(x.fee_eur))}" placeholder="99"></div>
      <div><label>Free delivery over (Kč)</label><input name="free_over" inputmode="decimal" value="${esc(x.free_over ?? eur(x.free_over_eur))}" placeholder="1500"></div></div>
      <label>Customs (outside the EU)</label><select name="duties">${opt('', x.duties, 'paid to the courier on delivery')}${opt('checkout', x.duties, 'charged by the shop at checkout')}${opt('included', x.duties, 'included in the price')}</select>
      <button class="primary">Save</button> ${dl.overrides[shop] ? '<button class="link" type="button" data-reset>use the app\'s details</button>' : ''}
    </form>`;
  };
  const c = dl.customs;
  view.innerHTML = `<div class="card"><p class="muted">Compare prices sorts by the price delivered to the Czech Republic. Shops outside the EU: since 1 July 2026 parcels up to €150 pay a flat €${c.flat_duty_eur} duty per item, above that about ${Math.round(c.duty_rate * 100)} % for clothing; then ${Math.round(c.vat_rate * 100)} % Czech VAT on price, delivery and duty, and the courier charges about ${money(c.clearance_fee)} for clearing it. These are estimates.</p></div>
    ${shops.map((s) => { const x = shopInfo(s, dl.overrides, dl.known); return `<div class="card"><div class="row" style="border:0;padding:0"><div class="grow"><div class="name">${esc(s)}${dl.overrides[s] ? '<span class="badge">your details</span>' : ''}</div>
      <div class="mute">${esc(describe(s))}</div>${x.note && !dl.overrides[s] ? `<div class="mute small">${esc(x.note)}${x.source ? ` <a href="${esc(safeUrl(x.source))}" target="_blank" rel="noopener">shop's page</a>` : ''}</div>` : ''}</div>
      <button class="link" type="button" data-edit="${esc(s)}">edit</button></div>${form(s)}</div>`; }).join('')}
    <form id="new-shop" class="card"><label>Another shop</label><div class="two"><input name="shop" placeholder="Shop name as shown in Compare prices" required><button class="primary">Add</button></div></form>`;
  view.onclick = async (e) => {
    const ed = e.target.closest('button[data-edit]');
    if (ed) { const f = [...view.querySelectorAll('form.edit-delivery')].find((x) => x.dataset.shop === ed.dataset.edit); f.hidden = !f.hidden; return; }
    const reset = e.target.closest('button[data-reset]');
    if (reset) { await api('DELETE', `/delivery/${encodeURIComponent(reset.closest('form').dataset.shop)}`); deliveryView(); }
  };
  view.onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    if (e.target.id === 'new-shop') {
      const shop = String(f.get('shop')).trim();
      await api('PUT', `/delivery/${encodeURIComponent(shop)}`, { ships: true });
      return deliveryView();
    }
    const ships = f.get('ships') === '' ? null : f.get('ships') === 'true';
    try {
      await api('PUT', `/delivery/${encodeURIComponent(e.target.dataset.shop)}`, { ships, region: f.get('region') || null, fee: f.get('fee'), free_over: f.get('free_over'), duties: f.get('duties') || null });
      deliveryView();
    } catch (err) { alert(err.message); }
  };
}

async function codesView() {
  titleEl.textContent = 'Discount codes';
  const codes = await api('GET', '/codes');
  view.innerHTML = `<form id="code-form" class="card">
    <label>Code</label><input name="code" required placeholder="22PRORADOST">
    <label>Shop</label><select name="shop"><option value="all">All shops</option>${SHOPS.map((s) => `<option>${esc(s)}</option>`).join('')}</select>
    <div class="two"><div><label>Type</label><select name="type"><option value="percent">Percent</option><option value="fixed">Fixed amount</option></select></div>
    <div><label>Value</label><input name="value" inputmode="decimal" required placeholder="22"></div></div>
    <div class="two"><div><label>Minimum order</label><input name="min_order" inputmode="decimal" placeholder="1499"></div>
    <div><label>Valid until</label><input name="valid_to" type="date"></div></div>
    <button class="primary">Save code</button></form>
    ${codes.map((c) => `<div class="card row" style="border-top:0"><div class="grow"><div class="name">${esc(c.code)}</div>
      <div class="mute">${c.type === 'percent' ? `${c.value}%` : money(c.value)} · ${esc(c.shop)}${c.min_order ? ` · min ${money(c.min_order)}` : ''}${c.valid_to ? ` · until ${esc(c.valid_to)}` : ''}</div></div>
      <button class="link" data-del="${c.id}">delete</button></div>`).join('') || '<p class="mute">No codes saved yet. Only the best single code is applied per shop.</p>'}`;
  view.querySelector('#code-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    await api('POST', '/codes', { code: f.get('code'), shop: f.get('shop'), type: f.get('type'), value: num(f.get('value')), min_order: num(f.get('min_order')), valid_to: f.get('valid_to') || null });
    codesView();
  };
  view.onclick = async (e) => {
    const b = e.target.closest('button[data-del]');
    if (b) { await api('DELETE', `/codes/${b.dataset.del}`); codesView(); }
  };
}

// Lyst shows the same item at many shops the app cannot search itself (Farfetch, Mytheresa, SSENSE…).
// Its terms do not allow the app to read it automatically, so these links open it in your own browser;
// a cheaper shop found there can be pasted into the link field.
const slug = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ø/g, 'o').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function lystLinks(i) {
  const q = i.search_query || [i.brand, i.name].filter(Boolean).join(' ');
  if (!q) return '';
  const search = `https://www.lyst.com/search/?q=${encodeURIComponent(q)}`;
  const brand = i.brand ? `https://www.lyst.com/designer/${slug(i.brand)}/` : '';
  return `<a class="lyst-btn" href="${esc(search)}" target="_blank" rel="noopener">Open on Lyst (many more shops)</a>
    ${brand ? `<p class="muted" style="text-align:center">or <a href="${esc(brand)}" target="_blank" rel="noopener">all ${esc(i.brand)} on Lyst</a>. Found it cheaper? Paste that shop's link below.</p>` : ''}`;
}

// All shops that have this item, cheapest first: the shops already saved on it, plus what a search of
// the other shops finds (one search page per shop). Same model in another colour is listed apart.
// A Google Shopping result without the shop's own link goes through the app, which finds the shop's page.
const shopLink = (x) => (x.go ? `/go?${new URLSearchParams({ t: x.go, shop: x.shop ?? '', q: x.name ?? '' })}` : safeUrl(x.url));

// How fresh the Google results are, and the two ways to spend a search on purpose.
function googleLine(g) {
  if (!g) return '';
  const days = Math.floor((Date.now() - Date.parse(g.searched_at)) / 86400000);
  const age = g.from_cache ? (days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`) : 'just now';
  return `<p class="muted">Google Shopping: searched ${age}${g.from_cache ? ', saved result (no search used)' : g.searches_used ? `, used ${g.searches_used} search${g.searches_used > 1 ? 'es' : ''}` : ''}.
    ${g.can_search_harder ? '<button class="link" type="button" data-google="deep">Search harder (up to 3 searches)</button> · ' : ''}${g.from_cache ? '<button class="link" type="button" data-google="refresh">Refresh (1 search)</button>' : ''}</p>`;
}

// Why a result of the same model line is only "similar".
const VARIANT_LABEL = { size: 'other size', material: 'other material', style: 'other style', unnamed: 'bag type not named' };

// opts.refresh: search Google again (1 search); opts.deep: "Search harder" (up to 3 searches).
async function compareInto(box, i, onAdded, opts = {}) {
  box.innerHTML = `<p class="muted">${opts.deep ? 'Searching harder…' : 'Searching the other shops…'}</p>`;
  let r;
  try {
    r = await api('POST', `/items/${i.id}/search-other-shops${opts.deep ? '?deep=1' : opts.refresh ? '?refresh=1' : ''}`);
  } catch (err) {
    r = { shops: [], note: err.message }; // e.g. no model name to search for: still show the saved shops
  }
  // Delivery to the Czech Republic: each row's total with the shop's delivery fee and, from outside the
  // EU, customs and VAT (estimate). Without it (older server) rows simply show their price.
  const dl = await api('GET', '/delivery').catch(() => null);
  const costOf = (x) => (dl ? deliveredCost(x, dl.overrides, dl.eur_rate ?? 25, dl.known) : null);
  const totalOf = (x) => x.cost?.total ?? (x.cost?.ships === false ? Infinity : x.price ?? Infinity);
  const saved = i.sources.filter((s) => s.price != null).map((s) => ({ shop: s.shop, url: s.url, name: i.name, brand: i.brand, color: i.color, price: s.final ?? s.price, image_url: i.image_url, saved: true, availability: s.availability }));
  // Your other products that look like this item at another shop (for example on the other wishlist).
  const inApp = (r.in_app ?? []).map((x) => ({ ...x, mine: true }));
  const inAppUrls = new Set(inApp.map((x) => x.url));
  const found = r.shops.flatMap((s) => s.results).filter((x) => !inAppUrls.has(x.url));
  const others = r.shops.flatMap((s) => s.other_colours ?? []).filter((x) => !inAppUrls.has(x.url));
  // When a shop's result carries the product's style code, the rest of the model line is only similar.
  const similar = r.shops.flatMap((s) => s.similar ?? []).filter((x) => !inAppUrls.has(x.url));
  // Cheapest first, but shops showing the item sold out go below the ones you can buy from.
  const isGone = (x) => x.availability === 'sold_out';
  // Shops that do not deliver here go last, like sold-out ones.
  const cannot = (x) => isGone(x) || x.cost?.ships === false;
  for (const x of [...saved, ...inApp, ...found, ...others, ...similar]) x.cost = costOf(x);
  const list = [...saved, ...inApp, ...found].sort((x, y) => (cannot(x) - cannot(y)) || (totalOf(x) - totalOf(y)));
  const cheapestRow = list.find((x) => !cannot(x) && x.price != null);
  const addable = [];
  const row = (x) => {
    const img = imgUrl(x.image_url); // the app's own photo copies, or a shop's https photo
    if (!x.saved && !x.mine) addable.push(x);
    const action = x.saved ? ''
      : x.mine ? `<a class="link mute" href="#/matches">same item? combine</a>`
      : `<button class="link" type="button" data-add="${addable.length - 1}">add to item</button>`;
    const best = x === cheapestRow;
    return `<div class="row${best ? ' best' : ''}${isGone(x) ? ' gone' : ''}">
      ${img ? `<img class="thumb small" src="${esc(img)}" alt="" loading="lazy">` : ''}
      <div class="grow"><div class="name">${esc(x.shop)}${best ? '<span class="badge good">cheapest</span>' : ''}${stockBadge(x.availability)}</div>
        <a href="${esc(x.mine ? `#/item/${x.item_id}` : shopLink(x))}" ${x.mine ? '' : 'target="_blank" rel="noopener"'} class="mute" style="color:inherit">${esc(x.name)}</a>
        <div class="mute">${esc(x.color || '')}${x.saved ? '<span class="badge">this product</span>' : ''}${x.mine ? '<span class="badge">in your list</span>' : ''}${x.same_colour ? '<span class="badge good">same colour</span>' : ''}${!x.saved && !x.mine && i.color && !x.color ? '<span class="badge">colour not stated</span>' : ''}${(x.match?.variant ?? []).map((v) => `<span class="badge">${esc(VARIANT_LABEL[v] ?? v)}</span>`).join('')}${x.via ? ` <span>via ${esc(x.via)}</span>` : ''}</div></div>
      <div style="text-align:right">${priceCell(x)}${action}</div></div>`;
  };
  // Big number: delivered to the Czech Republic. Under it: how it adds up, or what is not known.
  function priceCell(x) {
    const c = x.cost;
    const from = x.foreign_price != null ? `<div class="mute">from ${money(x.foreign_price, x.foreign_currency)}</div>` : '';
    if (!c) return `<div class="price">${money(x.price)}</div>${from}`;
    if (c.ships === false) return `<div class="price">${money(x.price)}</div><div class="mute warn-text">does not deliver to CZ</div>`;
    // Only what comes on top of the price: "incl. 49 CZK delivery", "+ delivery ?", "incl. ~2 100 CZK customs & VAT".
    const r0 = (n) => money(Math.round(n));
    const parts = [];
    if (c.fee == null) parts.push('<b>+ delivery ?</b>');
    else if (c.fee === 0) parts.push('free delivery');
    else parts.push(`incl. ${r0(c.fee)} delivery`);
    if (c.customs) parts.push(`${c.fee == null ? 'incl.' : ''} ~${r0(c.customs)} customs & VAT`.trim());
    const title = [...c.notes, c.shop_note].filter(Boolean).join(' ');
    return `<div class="price" title="${esc(title)}">${r0(c.total)}</div><div class="mute small">${parts.join(', ')}</div>${from}`;
  }
  const notes = [
    ...r.shops.filter((s) => s.error).map((s) => `${s.shop}: ${s.error}`),
    ...r.shops.filter((s) => !s.error && !s.results.length).map((s) => `${s.shop}: no exact match for “${s.query}”${s.similar?.length ? ', similar products below' : ''}${s.other_colours?.length ? ', other colours below' : ''}.`),
    ...(r.note ? [r.note] : []),
    ...(r.google_shopping === false ? ['More shops (Farfetch, Mytheresa and others via Google Shopping) appear here once a SerpApi key is added to the app.'] : []),
  ];
  box.innerHTML = `<h2>Prices, cheapest first</h2>${list.map(row).join('') || '<p class="muted">No prices found.</p>'}`
    + (similar.sort((x, y) => (!x.match?.variant - !y.match?.variant) || (totalOf(x) - totalOf(y))), others.sort((x, y) => totalOf(x) - totalOf(y)), '')
    + (similar.length ? `<h2>Similar, check the photo</h2><p class="muted">First the same model in another size, material or style, then other products of the brand of the same kind. Check the photo.</p>${similar.map((x) => row(x, -1)).join('')}` : '')
    + (others.length ? `<h2>Same model, other colours</h2>${others.map((x) => row(x, -1)).join('')}` : '')
    + notes.map((t) => `<p class="muted">${esc(t)}</p>`).join('')
    + (r.shops.length ? `<p class="muted">Searched: ${r.shops.map((s) => `<a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener">${esc(s.shop)}</a>`).join(', ')}. </p>` : '')
    + googleLine(r.shops.find((s) => s.searched_at))
    + `<p class="muted">Totals are delivered to the Czech Republic: price + delivery, and for shops outside the EU an estimate of customs, VAT and the courier's fee. “delivery ?” means the fee is not known yet. <a href="#/delivery">Check or correct a shop's delivery</a>.</p>`;
  box.onclick = async (e) => {
    const again = e.target.closest('button[data-google]');
    if (again) { again.disabled = true; return compareInto(box, i, onAdded, { [again.dataset.google]: true }); }
    const b = e.target.closest('button[data-add]');
    if (!b) return;
    const x = addable[Number(b.dataset.add)];
    b.disabled = true;
    await api('POST', `/items/${i.id}/sources`, { shop: x.shop, price: x.price, url: x.url, go: x.go, name: x.name });
    onAdded();
  };
}

async function compareView(id) {
  titleEl.textContent = 'Compare prices';
  const i = await api('GET', `/items/${id}`);
  const img = imgUrl(i.image_url);
  view.innerHTML = `<a class="card item" href="#/item/${i.id}" style="text-decoration:none;color:inherit">
      ${img ? `<img class="thumb" src="${esc(img)}" alt="">` : '<div class="thumb"></div>'}
      <div class="grow"><div class="name">${esc(i.name)}</div><div class="mute">${esc([i.brand, i.color].filter(Boolean).join(' · '))}</div></div></a>
    <div class="card" id="compare-box"></div>
    <div class="card">${lystLinks(i)}<a class="mute" href="#/item/${i.id}">Paste a shop's link on the product page</a></div>`;
  await compareInto(view.querySelector('#compare-box'), i, () => compareView(id));
}

// Pairs the app thinks may be the same item at two shops. "Same item" combines them into one product
// with both shops' prices; "Not the same" hides the pair for good.
async function matchesView() {
  titleEl.textContent = 'Same item?';
  const pairs = await api('GET', '/matches');
  if (!pairs.length) {
    view.innerHTML = '<p class="empty">No possible matches right now.<br>New ones appear when your wishlists change.</p>';
    return;
  }
  const side = (i) => {
    const img = imgUrl(i.image_url);
    const s = i.sources[0] || {};
    return `<a class="side" href="#/item/${i.id}" style="text-decoration:none;color:inherit">
      ${img ? `<img class="side-img" src="${esc(img)}" alt="" loading="lazy">` : '<div class="side-img"></div>'}
      <div class="mute">${esc(i.sources.map((x) => x.shop).join(', '))}</div>
      <div class="name">${esc(i.name)}</div>
      <div class="mute">${esc([i.brand, i.color].filter(Boolean).join(' · '))}</div>
      <div class="price">${money(s.price, s.currency)}</div></a>`;
  };
  view.innerHTML = `<p class="mute" style="margin-top:0">Same brand and model name, at two shops. Check the photos: if it is the same item, combine them to see both prices on one product.</p>`
    + pairs.map((p, n) => `<div class="card" data-pair="${n}">
      <div class="two">${side(p.a)}${side(p.b)}</div>
      <div class="two" style="margin-top:12px">
        <button class="primary" data-act="merge" data-n="${n}">Same item</button>
        <button class="ghost" data-act="dismiss" data-n="${n}">Not the same</button>
      </div></div>`).join('');
  view.onclick = async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const p = pairs[Number(btn.dataset.n)];
    btn.disabled = true;
    try {
      if (btn.dataset.act === 'merge') {
        await api('POST', '/matches/merge', { keep: p.a.id, merge: p.b.id });
      } else {
        await api('POST', '/matches/dismiss', { a: p.a.id, b: p.b.id });
      }
      await matchesView(); // pairs that included a combined product change, so ask again
    } catch (err) {
      btn.disabled = false;
      alert(err.message);
    }
  };
}

// --- router ---------------------------------------------------------------
async function route() {
  const [, page, id] = (location.hash || '#/items').split('/');
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('on', b.dataset.nav === (['item', 'matches', 'compare'].includes(page) ? 'items' : page)));
  profileBtn.textContent = profile();
  view.onclick = null;
  view.onsubmit = null;
  view.dataset.page = page || 'items';
  // The Items grid may use a wider screen; other pages stay narrow and readable.
  const isList = !['item', 'add', 'import', 'codes', 'matches', 'compare', 'delivery', 'alerts'].includes(page);
  view.classList.toggle('wide', isList);
  try {
    if (page === 'item') await itemView(id);
    else if (page === 'add') addView();
    else if (page === 'import') importView();
    else if (page === 'codes') await codesView();
    else if (page === 'delivery') await deliveryView();
    else if (page === 'alerts') await alertsView();
    else if (page === 'matches') await matchesView();
    else if (page === 'compare') await compareView(id);
    else await itemsView();
  } catch (e) {
    view.innerHTML = `<p class="empty">${esc(e.message)}</p>`;
  }
}

document.querySelectorAll('nav button').forEach((b) => (b.onclick = () => go(`#/${b.dataset.nav}`)));
profileBtn.onclick = () => { localStorage.removeItem('profile'); profile(); route(); };
window.addEventListener('hashchange', route);
route();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
