// Langfuse singleton — returns null if keys not configured (all tracing becomes no-ops).
// Every product inherits observability by calling callLLM; nothing product-specific needed.

let _lf = null;

function getLangfuse() {
  if (_lf !== null) return _lf;
  const pub = process.env.LANGFUSE_PUBLIC_KEY;
  const sec = process.env.LANGFUSE_SECRET_KEY;
  if (!pub || !sec) { _lf = false; return null; }
  try {
    const { Langfuse } = require('langfuse');
    _lf = new Langfuse({
      publicKey: pub,
      secretKey: sec,
      baseUrl: process.env.LANGFUSE_BASE_URL || 'https://cloud.langfuse.com',
      flushAt: 10,
      flushInterval: 5000,
    });
    console.log('[langfuse] Observability enabled');
  } catch (e) {
    console.warn('[langfuse] Init failed:', e.message);
    _lf = false;
  }
  return _lf || null;
}

module.exports = { getLangfuse };
