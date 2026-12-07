// Target-price alert emails, sent through Resend (https://resend.com; free: 3,000 emails a month).
// Needs RESEND_API_KEY in the private .env file; without it nothing is sent and the app works as before.
// Without your own domain at Resend, emails can only go to the address of your Resend account, which
// is what this personal app needs. The key is only ever sent to Resend.

export const hasEmailKey = () => Boolean(process.env.RESEND_API_KEY);
export const validEmail = (s) => typeof s === 'string' && s.length <= 200 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s.trim());

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const kc = (n) => `${Number(n).toLocaleString('cs-CZ', { maximumFractionDigits: 0 })} Kč`;

// hits: [{ name, brand, price, target, shop, url }]
export function targetEmail(hits, appUrl) {
  const subject = hits.length === 1
    ? `${hits[0].brand ? `${hits[0].brand} ` : ''}${hits[0].name} is at your target: ${kc(hits[0].price)}`
    : `${hits.length} items reached your target price`;
  const lines = hits.map((h) => `${[h.brand, h.name].filter(Boolean).join(' ')}: ${kc(h.price)} at ${h.shop} (your target ${kc(h.target)})${h.url ? `\n  ${h.url}` : ''}`);
  const text = `${lines.join('\n\n')}\n\nOpen the app: ${appUrl}`;
  const html = `<p>Reached your target price:</p><ul>${hits.map((h) => `<li><b>${esc([h.brand, h.name].filter(Boolean).join(' '))}</b>: ${esc(kc(h.price))} at ${h.url ? `<a href="${esc(h.url)}">${esc(h.shop)}</a>` : esc(h.shop)} (your target ${esc(kc(h.target))})</li>`).join('')}</ul><p><a href="${esc(appUrl)}">Open the Price Tracker</a></p>`;
  return { subject, text, html };
}

export async function sendEmail({ to, subject, text, html }, { fetchFn = fetch } = {}) {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw Object.assign(new Error('No Resend key set'), { noKey: true });
  const res = await fetchFn('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: process.env.ALERT_FROM || 'Price Tracker <onboarding@resend.dev>', to: [to], subject, text, html }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(`Email not sent: ${String(body.message || body.error || `status ${res.status}`).replaceAll(key, '…')}`);
  }
  return true;
}
