'use strict';
// Resend, the provider Engage Forms already uses. With no RESEND_API_KEY nothing is sent and
// the result says so, so a missing key is visible and never silent.

function makeMailer({ env = process.env, fetchImpl = fetch } = {}) {
  const from = () => env.FORM_FROM_EMAIL || 'DRiX Forms <forms@getthedrix.com>';
  return async function send({ to, subject, html, text, replyTo }) {
    const key = env.RESEND_API_KEY;
    if (!key) return { ok: false, skipped: true, error: 'RESEND_API_KEY is not set.' };
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: from(), to: [].concat(to), subject, html, text, ...(replyTo ? { reply_to: replyTo } : {}) }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return { ok: false, error: `Email provider answered ${res.status}: ${(await res.text()).slice(0, 200)}` };
    return { ok: true };
  };
}

module.exports = { makeMailer };
