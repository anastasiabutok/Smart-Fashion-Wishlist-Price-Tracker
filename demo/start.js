// Loaded before app.js in the demo build: sends the page's /api calls to the in-browser demo (api.js).
import { handle, sampleState } from './api.js';

const KEY = 'price-tracker-demo-1';
const today = new Date().toISOString().slice(0, 10);
const store = { // private windows may refuse storage: the demo then simply starts fresh on reload
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* not kept */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* nothing to remove */ } },
};

// Yesterday's copy is replaced, so "cheaper in the last 2 days" always has something to show.
let state;
try { const saved = JSON.parse(store.get(KEY)); if (saved?.day === today) state = saved.state; } catch { /* start fresh */ }
state ??= sampleState(location.origin);
store.set('profile', 'demo');

const realFetch = window.fetch.bind(window);
window.fetch = async (input, init = {}) => {
  if (typeof input !== 'string' || !input.startsWith('/api/')) return realFetch(input, init);
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  try {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : {};
    const answer = handle(state, init.method ?? 'GET', input.slice('/api'.length), body);
    store.set(KEY, JSON.stringify({ day: today, state }));
    return answer === undefined ? new Response(null, { status: 204 }) : json(200, answer);
  } catch (e) {
    return json(e.status ?? 500, { error: e.message });
  }
};

document.getElementById('demo-reset').onclick = () => { store.del(KEY); store.del('itemsFilter'); location.hash = '#/items'; location.reload(); };
