'use strict';
const { esc } = require('./util');

/** The public form. Plain HTML, no framework, works inside an iframe. */
function formPage(key, cfg) {
  const L = cfg.labels || {};
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(cfg.title)} | ${esc(cfg.seller.name)}</title>
<style>
:root{--ink:#111827;--dim:#6b7280;--line:#d1d5db;--accent:#2563eb}
*{box-sizing:border-box}body{margin:0;font:16px/1.5 -apple-system,Segoe UI,Arial,sans-serif;color:var(--ink);background:#fff}
main{max-width:560px;margin:0 auto;padding:28px 18px 56px}h1{font-size:24px;margin:0 0 6px}p.sub{color:var(--dim);margin:0 0 22px}
fieldset{border:1px solid var(--line);border-radius:8px;margin:14px 0 0;padding:8px 12px 10px}legend{font-weight:600;font-size:14px;padding:0 6px}label.opt{display:inline-block;width:48%;font-weight:400;margin:6px 0 0}label.opt input{width:auto;margin-right:6px}label{display:block;font-weight:600;font-size:14px;margin:14px 0 4px}input,select,textarea{width:100%;font:inherit;padding:10px 12px;border:1px solid var(--line);border-radius:8px}
input:focus,textarea:focus{outline:2px solid var(--accent);outline-offset:1px}textarea{min-height:120px;resize:vertical}
button{margin-top:20px;width:100%;font:inherit;font-weight:700;color:#fff;background:var(--accent);border:0;border-radius:8px;padding:12px;cursor:pointer}
button[disabled]{opacity:.6;cursor:wait}.err{color:#b91c1c;font-size:13px;margin:4px 0 0}.ok{background:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px;padding:16px}
.hp{position:absolute;left:-9999px;height:0;overflow:hidden}
</style></head><body><main>
<h1>${esc(cfg.title)}</h1><p class="sub">${esc(cfg.seller.name)} will follow up shortly.</p>
<form id="f" novalidate>
${Array.isArray(cfg.fields) && cfg.fields.length ? `<label for="email">Work email</label><input id="email" name="email" type="email" autocomplete="email" maxlength="254" required><div class="err" data-for="email"></div>${cfg.fields.includes('title') ? '<label for="title">Job title</label><input id="title" name="title" autocomplete="organization-title" maxlength="120" required><div class="err" data-for="title"></div>' : ''}
` : `<label for="name">Name</label><input id="name" name="name" autocomplete="name" maxlength="120" required><div class="err" data-for="name"></div>
<label for="email">Work email</label><input id="email" name="email" type="email" autocomplete="email" maxlength="254" required><div class="err" data-for="email"></div>
<label for="company">${cfg.end_customer ? 'Your company' : 'Company'}</label><input id="company" name="company" autocomplete="organization" maxlength="160" required><div class="err" data-for="company"></div>
${(cfg.products || []).length ? `<fieldset><legend>${esc(L.product || 'Products you are interested in')} (choose at least one)</legend>${cfg.products.map((x, i) => `<label class="opt"><input type="checkbox" name="products" value="${esc(x.name)}"> ${esc(x.name)}</label>`).join('')}</fieldset>` : '<label for="product">Product or solution</label><input id="product" name="product" maxlength="200">'}<div class="err" data-for="product"></div>
${cfg.end_customer ? `<label for="ecn">Your customer (the company this is for)</label><input id="ecn" name="end_customer_name" maxlength="160" placeholder="Optional, but it lets us research them"><div class="err" data-for="end_customer_name"></div><label for="ecs">Your customer's website</label><input id="ecs" name="end_customer_site" maxlength="120" placeholder="acme.com"><div class="err" data-for="end_customer_site"></div>` : ''}<label for="notes">${esc(L.notes || 'Notes')}</label><textarea id="notes" name="notes" maxlength="2000"></textarea><div class="err" data-for="notes"></div>
`}<div class="hp" aria-hidden="true"><label>Leave blank<input name="website_url" tabindex="-1" autocomplete="off"></label></div>
<button type="submit">Send</button><div class="err" id="top"></div>
</form>
<div id="done" class="ok" hidden></div>
</main>
<script>
const f=document.getElementById('f'),done=document.getElementById('done');
f.addEventListener('submit',async(e)=>{e.preventDefault();
 document.querySelectorAll('.err').forEach(x=>x.textContent='');
 const b=f.querySelector('button');b.disabled=true;
 try{const r=await fetch('/api/submit/${esc(key)}',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({page:(document.referrer||location.href),...Object.fromEntries(new FormData(f)),products:[...f.querySelectorAll('input[name=products]:checked')].map(x=>x.value)})});
  const j=await r.json().catch(()=>({}));
  if(r.ok){f.hidden=true;done.hidden=false;done.textContent=j.message||'Thank you.';return}
  if(j.errors){for(const k in j.errors){const el=document.querySelector('[data-for="'+k+'"]');if(el)el.textContent=j.errors[k]}}
  else document.getElementById('top').textContent=j.error||'Something went wrong. Please try again.';
 }catch{document.getElementById('top').textContent='Could not reach the server. Please try again.'}
 b.disabled=false});
</script></body></html>`;
}

module.exports = { formPage };
