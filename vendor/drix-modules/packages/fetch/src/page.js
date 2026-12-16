// @drix/fetch page: SSRF-safe public page read (DNS-pinned, private ranges refused, redirects bounded, 24k chars).
'use strict';
const dns = require('node:dns/promises');
const net = require('node:net');
const http = require('node:http');
const https = require('node:https');

function publicUrl(value) {
  const u = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  const h = u.hostname.toLowerCase();
  if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.port || !h.includes('.') || net.isIP(h) || h.includes(':') || /(^localhost$|\.(local|internal|test)$)/.test(h)) throw new Error('Use a public website URL');
  u.hash = ''; u.search = ''; return u.href;
}
function privateAddress(ip) {
  if (net.isIP(ip) === 6) return !/^2[0-9a-f]{3}:/i.test(ip);
  const [a,b] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && [18,19].includes(b));
}
const strip = html => html.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/\s+/g,' ').trim();
async function page(value, redirects = 0) {
  const url = publicUrl(value);
  const addresses = await dns.lookup(new URL(url).hostname, {all:true});
  if (!addresses.length || addresses.some(x=>privateAddress(x.address))) throw new Error('Use a public website URL');
  // Pin the validated DNS answer for this connection, including redirected pages.
  const r = await new Promise((resolve,reject)=>{
    const address=addresses[0];
    const request=(url.startsWith('https:')?https:http).get(url,{
      signal:AbortSignal.timeout(18000),headers:{'User-Agent':'DRiX-Research/1.0'},
      lookup:(_host,options,callback)=>callback(null,options.all?[address]:address.address,address.family),
    },response=>{
      const chunks=[];let size=0;
      response.on('data',chunk=>{size+=chunk.length;if(size>8000000){request.destroy(new Error('Website page is too large'));return;}chunks.push(chunk);});
      response.on('error',reject);
      response.on('end',()=>resolve({status:response.statusCode,ok:response.statusCode>=200&&response.statusCode<300,headers:{get:name=>response.headers[name]},html:Buffer.concat(chunks).toString('utf8')}));
    });
    request.on('error',reject);
  });
  if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
    if (redirects >= 3) throw new Error('Too many redirects');
    return page(new URL(r.headers.get('location'),url).href,redirects+1);
  }
  if (!r.ok) throw new Error(`Website returned ${r.status}`);
  if (!/text\/|html|xml/.test(r.headers.get('content-type') || '')) throw new Error('Add a web page URL; upload documents in your profile');
  const html=r.html;
  const links=[];
  for(const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    try { const href=publicUrl(new URL(m[1].replace(/&amp;/g,'&'),url).href);links.push({url:href,label:strip(m[2]).slice(0,180)}); } catch {}
    if(links.length>=250)break;
  }
  return {url,text:strip(html).slice(0,24000),links};
}

module.exports = { publicUrl, privateAddress, page };
