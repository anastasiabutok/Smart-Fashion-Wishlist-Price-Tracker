// Daily check: once a day (when Chrome is open) opens each wishlist you have sent before in a background
// tab, reads it the same way as your click, saves today's prices in the app and closes the tab.
// It never removes anything: products no longer on a wishlist are only counted.
import { syncWishlist, shortSummary } from './sync.js';

const DAY = 24 * 60 * 60 * 1000;
const RUN_LOCK = 15 * 60 * 1000; // a check older than this is treated as interrupted

chrome.runtime.onInstalled.addListener(() => chrome.alarms.create('daily-check', { periodInMinutes: 60 }));
chrome.runtime.onStartup.addListener(() => { chrome.alarms.create('daily-check', { periodInMinutes: 60 }); maybeRun(); });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'daily-check') maybeRun(); });
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === 'check-now') { runCheck().then(reply, (e) => reply({ error: e.message })); return true; }
  return false;
});

async function maybeRun() {
  // lastOk = the last check that reached the app; when the app was not running it is tried again next hour.
  const { auto = true, lastOk } = await chrome.storage.local.get(['auto', 'lastOk']);
  if (!auto) return;
  if (lastOk && Date.now() - lastOk < DAY - 30 * 60 * 1000) return;
  await runCheck();
}

function waitForLoad(tabId) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { chrome.tabs.onUpdated.removeListener(on); reject(new Error('the page did not load')); }, 60000);
    const on = (id, info) => {
      if (id !== tabId || info.status !== 'complete') return;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(on);
      resolve();
    };
    chrome.tabs.onUpdated.addListener(on);
    chrome.tabs.get(tabId).then((t) => { if (t.status === 'complete') on(tabId, { status: 'complete' }); }, () => {});
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Some wishlist pages (Zalando) reload or redirect once more right after loading, which throws away the
// page being read ("Frame with ID 0 was removed"). Wait for the page to settle and try again, up to 3 times.
async function readWhenSettled(tabId, read) {
  for (let attempt = 1; ; attempt++) {
    await waitForLoad(tabId);
    await sleep(3000);
    try {
      return await read();
    } catch (e) {
      const navigated = /Frame with ID|was removed|navigat|Cannot access|showing error page|The page is not/i.test(e.message);
      if (!navigated || attempt >= 3) throw e;
    }
  }
}

async function runCheck() {
  const { app, profile, wishlists = {}, running, usual = {} } = await chrome.storage.local.get(['app', 'profile', 'wishlists', 'running', 'usual']);
  if (running && Date.now() - running < RUN_LOCK) return { busy: true };
  const pages = Object.entries(wishlists);
  if (!app || !profile || !pages.length) return { nothing: true };
  await chrome.storage.local.set({ running: Date.now() });
  const shops = [];
  // Lets wishlists load all their products in a hidden tab (see hidden-tab.js). Only during the check.
  const HELPER = 'hidden-tab-loading';
  await chrome.scripting.unregisterContentScripts({ ids: [HELPER] }).catch(() => {});
  await chrome.scripting.registerContentScripts([{ id: HELPER, matches: ['https://*.zalando.cz/*', 'https://*.answear.cz/*', 'https://*.shopbop.com/*'], js: ['hidden-tab.js'], runAt: 'document_start', world: 'MAIN', persistAcrossSessions: false }]).catch(() => {});
  try {
    for (const [shop, url] of pages) {
      let tab;
      try {
        tab = await chrome.tabs.create({ url, active: false });
        const r = await readWhenSettled(tab.id, () => syncWishlist({ app, profile, tabId: tab.id }));
        // Far fewer products than last time usually means the page did not load completely,
        // so the "no longer on the wishlist" count would be wrong.
        if (usual[shop] && r.found && r.found < usual[shop] * 0.75) Object.assign(r, { partial: true, usual: usual[shop] });
        else if (r.found) usual[shop] = r.found;
        shops.push({ ...r, shop, missing: r.missing?.length ?? 0, urls: undefined, unavailable: undefined, line: shortSummary(r) });
      } catch (e) {
        const r = { shop, error: /Failed to fetch/.test(e.message) ? 'the app is not running' : e.message };
        shops.push({ ...r, line: shortSummary(r) });
      } finally {
        if (tab) chrome.tabs.remove(tab.id).catch(() => {});
      }
    }
  } finally {
    await chrome.scripting.unregisterContentScripts({ ids: [HELPER] }).catch(() => {});
    const ok = shops.some((r) => !r.error);
    await chrome.storage.local.set({ running: 0, usual, ...(ok ? { lastOk: Date.now() } : {}), lastCheck: { at: Date.now(), shops: shops.map(({ shop, line, error }) => ({ shop, line, error: Boolean(error) })) } });
  }
  return { shops };
}
