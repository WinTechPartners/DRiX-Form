'use strict';
const { oneLine, companyDomain, isFreemail } = require('./util');

// "https://www.Acme.com/about" -> "acme.com". Anything that is not a plain hostname is rejected, never guessed at.
function siteHost(v) {
  const t = oneLine(v).toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0].replace(/:\d+$/, '');
  return /^(?=.{3,120}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(t) ? t : '';
}

const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;
const LIMITS = { name: 120, email: 254, company: 160, title: 120, product: 200, notes: 2000 };

/** Returns { ok, value } or { ok:false, errors }. A filled honeypot ('website_url') is reported as spam.
 * fields: a short form's own list of what it asks for (e.g. ['email', 'title']); only those are required.
 * workEmail: refuse personal addresses such as Gmail. */
function validate(body, products = [], fields = null, { workEmail = false } = {}) {
  const b = body && typeof body === 'object' ? body : {};
  if (String(b.website_url || '').trim()) return { ok: false, spam: true, errors: {} };
  const value = {
    name: oneLine(b.name).slice(0, LIMITS.name),
    email: oneLine(b.email).toLowerCase().slice(0, LIMITS.email),
    company: oneLine(b.company).slice(0, LIMITS.company),
    title: oneLine(b.title).slice(0, LIMITS.title),
    product: oneLine(b.product_pick && b.product_pick !== '__other' ? b.product_pick : b.product).slice(0, LIMITS.product),
    products: [],
    end_customer_name: oneLine(b.end_customer_name).slice(0, LIMITS.company),
    end_customer_domain: siteHost(b.end_customer_site),
    page: oneLine(b.page).slice(0, 300),
    notes: String(b.notes ?? '').replace(/\r/g, '').trim().slice(0, LIMITS.notes),
  };
  const errors = {};
  if (workEmail && EMAIL.test(value.email) && isFreemail(value.email.split('@')[1])) errors.email = 'Please use your work email address.';
  if (Array.isArray(fields) && fields.length) {
    // A short form: ask only for what it lists. The company is read from a work email's domain.
    if (!EMAIL.test(value.email)) errors.email = 'Please enter a valid email address.';
    if (fields.includes('name') && !value.name) errors.name = 'Please tell us your name.';
    if (fields.includes('title') && !value.title) errors.title = 'Please tell us your job title.';
    if (fields.includes('company') && !value.company) errors.company = 'Please tell us your company.';
    if (!value.company) value.company = companyDomain(value.email) || '';
    return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value };
  }
  if (oneLine(b.end_customer_site) && !value.end_customer_domain) errors.end_customer_site = 'That does not look like a website address. Try something like acme.com.';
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
