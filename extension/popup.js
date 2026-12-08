import { syncWishlist, makeApi, shopKey } from './sync.js';
const $ = (id) => document.getElementById(id);
const saved = await chrome.storage.local.get(['app', 'profile', 'auto', 'wishlists', 'lastCheck']);
$('app').value = saved.app || 'http://localhost:3000';
$('profile').value = saved.profile || '';

// Daily check: on/off, which wishlists it opens, and what the last check found.
const when = (t) => new Date(t).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
async function showDaily() {
  const s = await chrome.storage.local.get(['auto', 'wishlists', 'lastCheck', 'running']);
  $('auto').checked = s.auto !== false;
  const shops = Object.keys(s.wishlists || {});
  $('daily-shops').textContent = shops.length
    ? `Checks: ${shops.join(', ')}. Chrome needs to be open; if it was closed, the check runs when you open it.`
    : 'No wishlist yet: send a wishlist once with the button above, then it is checked every day.';
  $('last').textContent = s.running && Date.now() - s.running < 15 * 60 * 1000
    ? `A check is running (started ${when(s.running)}). Open this window again in a minute or two to see the result.`
    : s.lastCheck
    ? `Last check ${when(s.lastCheck.at)}:\n${s.lastCheck.shops.map((x) => x.line).join('\n') || 'nothing to check.'}`
    : 'Not checked automatically yet.';
}
await showDaily();
$('auto').onchange = async () => { await chrome.storage.local.set({ auto: $('auto').checked }); await showDaily(); };
$('check-now').onclick = async () => {
  const { wishlists = {}, app, profile } = await chrome.storage.local.get(['wishlists', 'app', 'profile']);
  if (!app || !profile) { $('last').textContent = 'Fill in the app address and your profile name above first.'; return; }
  if (!Object.keys(wishlists).length) {
    $('last').textContent = 'Nothing to check yet. Open your Zalando (or Answear) wishlist, click "Send products on this page" once, and then "Check now" works.';
    return;
  }
  $('check-now').disabled = true;
  $('last').textContent = 'Checking your wishlists in background tabs… This takes about a minute per shop; you can close this window.';
  let r;
  try { r = await chrome.runtime.sendMessage({ type: 'check-now' }); } catch (e) { r = { error: e.message }; }
  $('check-now').disabled = false;
  if (r?.busy) $('last').textContent = 'A check is already running. Open this window again in a minute or two.';
  else if (r?.error) $('last').textContent = `The check could not start (${r.error}). Reload the extension on chrome://extensions and try again.`;
  else await showDaily();
};

$('go').onclick = async () => {
  const app = $('app').value.trim().replace(/\/$/, '');
  const profile = $('profile').value.trim();
  const out = $('out');
  if (!app || !profile) { out.textContent = 'Fill in the app address and your profile name.'; return; }
  await chrome.storage.local.set({ app, profile });
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  out.textContent = 'Reading your wishlist…';
  $('gone').hidden = true;
  let r;
  try {
    r = await syncWishlist({ app, profile, tabId: tab.id, onProgress: (t) => { out.textContent = `${t} Keep this window open.`; } });
  } catch (e) {
    out.textContent = /Failed to fetch/.test(e.message) ? 'Could not reach the app. Is it running?' : `Could not send the wishlist (${e.message}).`;
    return;
  }
  // Only products on the wishlist itself are imported. Products you only looked at ("recently
  // viewed") or that the shop suggests are never sent, and a page without a wishlist sends nothing.
  if (r.noWishlist) {
    out.textContent = 'No wishlist found on this page. Open your wishlist in Zalando, Answear or Shopbop (My Hearts), then click Send.';
    return;
  }
  // Remember this wishlist for the daily check.
  const { wishlists = {}, usual = {} } = await chrome.storage.local.get(['wishlists', 'usual']);
  await chrome.storage.local.set({ wishlists: { ...wishlists, [shopKey(r.pageUrl)]: r.pageUrl }, usual: { ...usual, [shopKey(r.pageUrl)]: r.found } });
  await showDaily();

  out.textContent = `Found ${r.found} products on your wishlist.\nNew in your app: ${r.added}.\nAlready in your app: ${r.already}`
    + (r.changed ? `, of which ${r.changed} changed price (${r.cheaper} cheaper, ${r.changed - r.cheaper} more expensive).` : ', prices unchanged.')
    + (r.failed ? `\nCould not be added: ${r.failed}.` : '')
    + (r.noLink ? `\nNot imported: ${r.noLink} wishlist products the shop shows as unavailable, without a product page.` : '')
    + (r.other ? `\nNot imported: ${r.other} other products on the page that are not on your wishlist (for example "Recently viewed").` : '')
    + (r.noPrice ? `\n${r.noPrice} added without a price (enter it in the app).` : '')
    + (r.noPhoto ? `\n${r.noPhoto} added without a photo.` : '')
    + (r.soldOut ? `\n${r.soldOut} of them are sold out or no longer available in the shop.` : '')
    + (r.alerts.emailed ? `\nTarget price reached: email sent for ${r.alerts.emailed}.` : '')
    + (r.firstError ? `\nFirst failure: ${r.firstError}.` : '');
  if (r.missing) offerRemoval(r.missing, r.found, makeApi(app, profile));
};

// Lists the products that are in the app but no longer on this wishlist, and removes them only
// when the person clicks Remove.
function offerRemoval(missing, onWishlist, api) {
  const out = $('out');
  if (!missing.length) { out.textContent += '\nNothing to remove: everything from this wishlist in the app is still on it.'; return; }
  $('gone-title').textContent = `${missing.length} products in the app are no longer on this wishlist:`;
  $('gone-list').replaceChildren(...missing.map((m) => {
    const li = document.createElement('li');
    li.textContent = [m.brand, m.name, m.color].filter(Boolean).join(' · ') + (m.price != null ? ` (${m.price} Kč)` : '');
    return li;
  }));
  const tooMany = missing.length > Math.max(10, onWishlist * 0.25);
  $('gone-warn').hidden = !tooMany;
  $('gone-warn').textContent = tooMany ? 'That is a lot. If the wishlist did not load completely, click Keep, scroll to the bottom of the wishlist and send again.' : '';
  $('gone-remove').textContent = `Remove ${missing.length} from the app`;
  $('gone-remove').disabled = false;
  $('gone').hidden = false;
  $('gone-remove').onclick = async () => {
    $('gone-remove').disabled = true;
    try {
      const { removed } = await api('wishlist-remove', { source_ids: missing.map((m) => m.source_id) });
      out.textContent += `\nRemoved ${removed} products that are no longer on your wishlist.`;
    } catch (e) {
      out.textContent += `\nCould not remove them (${e.message}).`;
    }
    $('gone').hidden = true;
  };
  $('gone-keep').onclick = () => { $('gone').hidden = true; out.textContent += '\nKept them in the app.'; };
}
