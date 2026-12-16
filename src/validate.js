'use strict';
const { oneLine } = require('./util');

const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;
const LIMITS = { name: 120, email: 254, company: 160, product: 200, notes: 2000 };

/** Returns { ok, value } or { ok:false, errors }. A filled honeypot ('website_url') is reported as spam. */
function validate(body, products = []) {
  const b = body && typeof body === 'object' ? body : {};
  if (String(b.website_url || '').trim()) return { ok: false, spam: true, errors: {} };
  const value = {
    name: oneLine(b.name).slice(0, LIMITS.name),
    email: oneLine(b.email).toLowerCase().slice(0, LIMITS.email),
    company: oneLine(b.company).slice(0, LIMITS.company),
    product: oneLine(b.product_pick && b.product_pick !== '__other' ? b.product_pick : b.product).slice(0, LIMITS.product),
    products: [],
    notes: String(b.notes ?? '').replace(/\r/g, '').trim().slice(0, LIMITS.notes),
  };
  const errors = {};
  if (products.length) {
    // The vendors are a closed list: each one carries its own site, so the research never has to guess it.
    const asked = [].concat(b.products ?? b.product_pick ?? []).map((x) => oneLine(x).toLowerCase());
    value.products = products.filter((x) => asked.includes(x.name.toLowerCase())).map((x) => x.name).slice(0, 4);
    value.product = value.products.join(', ');
    if (!value.products.length) errors.product = 'Please choose at least one product you are interested in.';
  }
  if (!value.name) errors.name = 'Please tell us your name.';
  if (!EMAIL.test(value.email)) errors.email = 'Please enter a valid email address.';
  if (!value.company) errors.company = 'Please tell us your company.';
  if (!products.length && !value.product && !value.notes) errors.notes = 'Tell us the product or what you are looking for.';
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value };
}

module.exports = { validate, LIMITS };
