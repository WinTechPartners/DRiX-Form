// sources.js — everything a rep knows about an account that isn't its website.
//
// The website says what a company wants the world to think. The useful material
// is usually somewhere else: the RFP they sent, the deck from the partner
// meeting, their CEO's conference talk, the annual report, the transcript of a
// call that already happened.
//
// A rep who has that should be able to hand it over. So an account is a URL PLUS
// whatever else they have, and everything lands in the same place: text the
// agents can read.
//
// ─── THREE KINDS, ONE OUTPUT ─────────────────────────────────────────────────
//
//   uploads    PDF, Word, text, markdown, CSV. Parsed here, in process.
//   videos     YouTube and the like. Handed to TDE, which already ingests them —
//              we do not build a second transcript pipeline.
//   links      any other URL. Also TDE's job, for the same reason.
//
// Everything becomes { kind, name, text, chars }. The agents never learn where a
// fact came from, which is the point: an atom from a PDF is worth exactly as
// much as an atom from a homepage, and often a great deal more.
//
// ─── WHY THE TEXT IS TRUNCATED ───────────────────────────────────────────────
//
// A 300-page annual report is 600k characters and will not fit in a prompt with
// anything else. Each source is capped, and the cap is per source rather than
// global so one enormous PDF cannot crowd out the four useful pages a rep also
// attached. What gets kept is the FRONT of the document, because executive
// summaries lead and appendices trail.

'use strict';

// Per source. Roughly 8-10k tokens — enough for a real document, small enough
// that four of them still leave room for the company profile and the pains.
const MAX_CHARS = Number(process.env.SOURCE_MAX_CHARS || 40000);
const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_BYTES || 20 * 1024 * 1024);
const MAX_SOURCES = Number(process.env.MAX_SOURCES || 12);

const VIDEO_RE = /(?:youtube\.com\/(?:watch|shorts|embed)|youtu\.be\/|vimeo\.com\/|loom\.com\/share)/i;

const PARSEABLE = {
  'application/pdf': 'pdf',
  'text/plain': 'text',
  'text/markdown': 'text',
  'text/csv': 'text',
  'application/json': 'text',
  'text/html': 'html',
};

function kindOfUrl(url) {
  return VIDEO_RE.test(String(url || '')) ? 'video' : 'link';
}

function clean(s) {
  return String(s || '')
    // PDFs come out riddled with hard wraps and repeated page furniture.
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function truncate(text) {
  const t = clean(text);
  if (t.length <= MAX_CHARS) return { text: t, truncated: false, chars: t.length };
  return {
    // Keep the front: summaries lead, appendices trail.
    text: t.slice(0, MAX_CHARS),
    truncated: true,
    chars: t.length,
  };
}

/**
 * Turn one uploaded file into text.
 *
 * Never throws — a rep who attaches five documents and gets an error because one
 * was a scanned image has lost the other four for no reason. A failed source is
 * recorded WITH its reason and the run continues.
 */
async function readUpload(file) {
  const name = file.originalname || 'attachment';
  const type = PARSEABLE[file.mimetype] || (/\.pdf$/i.test(name) ? 'pdf' : null)
    || (/\.(txt|md|csv|json)$/i.test(name) ? 'text' : null);

  if (!type) {
    return { kind: 'upload', name, ok: false, error: `${file.mimetype || 'unknown type'} cannot be read as text`, text: '' };
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return { kind: 'upload', name, ok: false, error: `larger than ${Math.round(MAX_UPLOAD_BYTES / 1e6)}MB`, text: '' };
  }

  try {
    let raw = '';
    if (type === 'pdf') {
      // pdf-parse v2 is a class, not the v1 `pdfParse(buffer)` function. Loaded
      // lazily so a deployment that never sees a PDF never pays to load it.
      const { PDFParse } = require('pdf-parse');
      const parser = new PDFParse({ data: file.buffer });
      try {
        const parsed = await parser.getText();
        raw = parsed?.text || '';
      } finally {
        await parser.destroy().catch(() => {});
      }
      // A PDF that yields almost nothing is a scan, not a document. Say which,
      // because "it did not work" sends a rep looking in the wrong place.
      if (clean(raw).length < 120) {
        return { kind: 'upload', name, ok: false, text: '',
          error: 'no selectable text — this looks like a scan, so it would need OCR' };
      }
    } else if (type === 'html') {
      raw = String(file.buffer).replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
    } else {
      raw = String(file.buffer);
    }

    const { text, truncated, chars } = truncate(raw);
    return { kind: 'upload', name, ok: true, text, truncated, chars, format: type };
  } catch (e) {
    return { kind: 'upload', name, ok: false, error: e.message, text: '' };
  }
}

/**
 * Normalise whatever the form sent into one list.
 *
 * @param links  URLs the rep pasted — videos and pages alike
 * @param files  multer file objects
 */
async function collect({ links = [], files = [] } = {}) {
  const out = [];

  for (const raw of links.slice(0, MAX_SOURCES)) {
    const url = String(raw || '').trim();
    if (!url) continue;
    out.push({
      kind: kindOfUrl(url),
      name: url,
      url,
      ok: true,
      // Not fetched here. TDE ingests URLs and transcribes video already, and
      // building a second pipeline for that would be a straight duplication of
      // something the shared engine does better.
      text: '',
      via: 'tde',
    });
  }

  for (const f of files.slice(0, MAX_SOURCES)) {
    out.push(await readUpload(f));
  }

  const usable = out.filter(s => s.ok);
  return {
    sources: out,
    // What actually reaches a prompt.
    corpus: usable.filter(s => s.text).map(s => ({ name: s.name, text: s.text })),
    // Handed to TDE to ingest, so the next run has them as atoms.
    to_ingest: usable.filter(s => s.url).map(s => s.url),
    failed: out.filter(s => !s.ok).map(s => ({ name: s.name, error: s.error })),
    total_chars: usable.reduce((n, s) => n + (s.text?.length || 0), 0),
  };
}

/**
 * Fold the corpus into something a prompt can carry, with each document named.
 * Naming them matters: a model that can say "your RFP mentions..." is far more
 * convincing to a rep than one producing facts from nowhere.
 */
function asPromptBlock(corpus = [], budget = 60000) {
  if (!corpus.length) return '';
  const per = Math.floor(budget / corpus.length);
  return corpus
    .map(d => `--- SOURCE: ${d.name} ---\n${d.text.slice(0, per)}`)
    .join('\n\n');
}

module.exports = {
  collect, readUpload, asPromptBlock, kindOfUrl, truncate,
  MAX_CHARS, MAX_UPLOAD_BYTES, MAX_SOURCES, VIDEO_RE,
};
