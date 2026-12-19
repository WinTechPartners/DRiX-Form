// landing-tracker.js: which parts of the page held attention.
//
// Ported from the vendor sub-sites tracker
// (`Vendor-Sub-Sites-v2/parent/api/tracker.js`), which is where the hard parts
// were already found out the expensive way. The measurement logic below is
// deliberately the same, so numbers from the two systems mean the same thing.
//
// Three things differ here, all because of where this page lives:
//
//   1. That version ships inside a module delivered by innerHTML, and innerHTML
//      never executes <script>, so it had to be appended to a separate loader.
//      We render the whole page, so this is a plain inline script.
//   2. That version waits for its sections to arrive asynchronously. Ours are
//      in the document at first paint.
//   3. That version is deliberately ANONYMOUS: it runs on the partner's origin
//      and keeps an opaque id in their localStorage, because it has no other way
//      to recognise a return visit. Here the slug in the URL already names the
//      recipient, we minted it and mailed it to one person. Identity is not
//      something we have to infer, so there is no opaque id and no visitor
//      fingerprinting of any kind. localStorage holds one integer: how many
//      times this browser has opened this page.
//
// WHAT IS BEING MEASURED, AND WHAT WOULD BREAK IT:
//
// Dwell is credited by a once-a-second tick, never by differencing timestamps
// when a section scrolls away. The tick is skipped when the tab is hidden, when
// nothing has been scrolled, moved, typed or tapped for IDLE_MS, and once a
// section has banked SECTION_CAP seconds.
//
// The idle rule is the one that matters and it is not defensive programming: the
// first live test of the original reported nine minutes of rapt attention on a
// section nobody was looking at, because the page was left open in a visible
// tab. Averaged over a handful of visits, two abandoned tabs decide which
// section "wins" for a whole vendor, which is exactly the comparison this exists
// to support. An idle reader is not a reader.
//
// SECTION_CAP is the backstop for whatever the idle rule still misses. A genuine
// five minutes on one section is already the top of the plausible range, so
// crediting more can only be measuring something else.
//
// ─── total_s IS NOT TIME ON PAGE ─────────────────────────────────────────────
//
// Every section that is on screen banks a second on each tick, and on a normal
// laptop two or three sections are on screen at once. So `total_s` is the SUM of
// per-section attention and routinely runs several times the wall-clock length
// of the visit: an eight second look at this page reports around a hundred.
//
// That is the right number for the question this exists to answer, which is
// which section held a reader relative to the others. It is the wrong number for
// "how long were they here", and anyone who reports it as a duration will be
// wrong by a factor of three. If a real duration is ever wanted it has to be
// measured separately, not derived from this.

'use strict';

const IDLE_MS = 30000;
const SECTION_CAP = 300;

/**
 * The tracking script, as a string, for inlining into the rendered page.
 *
 * Written as a string rather than a function that gets stringified because it
 * runs in a browser and this file runs in Node: keeping them textually separate
 * stops anyone from reaching for a Node builtin in here and only finding out on
 * a prospect's laptop.
 *
 * @param cfg { endpoint, slug }
 */
function clientScript(cfg = {}) {
  const C = JSON.stringify({ endpoint: cfg.endpoint || '/api/page-event', slug: cfg.slug || '' });

  return [
    '(function(){',
    'var C=' + C + ',K="drix_page_visits";',
    'if(!window.IntersectionObserver)return;',
    'var nodes=document.querySelectorAll("[data-sec]");',
    'if(!nodes.length)return;',

    // --- return-visit count, first-party, no identifier ------------------
    'function ls(){try{return window.localStorage}catch(e){return null}}',
    'var visits=1;',
    '(function(){var s=ls();if(!s)return;try{',
    'var m=JSON.parse(s.getItem(K)||"{}");visits=(m[C.slug]||0)+1;m[C.slug]=visits;',
    's.setItem(K,JSON.stringify(m))}catch(e){}})();',
    'var SID="s"+Math.random().toString(36).slice(2)+Date.now().toString(36);',

    // --- dwell accounting -------------------------------------------------
    'var IDLE_MS=' + IDLE_MS + ',SECTION_CAP=' + SECTION_CAP + ';',
    'var dwell={},seen={},on={},clicks={},lastAct=Date.now();',
    'function act(){lastAct=Date.now()}',
    'var ev=["scroll","wheel","keydown","pointerdown","touchstart","pointermove"];',
    'for(var ei=0;ei<ev.length;ei++)window.addEventListener(ev[ei],act,{passive:true});',
    'setInterval(function(){',
    'if(document.hidden)return;',
    'if(Date.now()-lastAct>IDLE_MS)return;',
    'for(var r in on){if(!on[r])continue;',
    'var cur=dwell[r]||0;if(cur>=SECTION_CAP)continue;dwell[r]=cur+1}',
    '},1000);',

    // A plain 0.5 threshold is WRONG here and silently loses the sections that
    // hold the most attention. A long `problem` section routinely runs taller
    // than the viewport, so "half the section visible" is unreachable on any
    // real screen and it would bank zero dwell forever while reading as
    // genuinely ignored. A section counts as being read when it covers a third
    // of the viewport OR half of itself, whichever bar is easier to clear, so
    // a tall narrative section and a short strip both work.
    'function active(e){var vis=e.intersectionRect.height;if(!vis)return false;',
    'var vh=window.innerHeight||0,sh=e.boundingClientRect.height||0;',
    'return vis>=Math.min(vh*0.34,sh*0.5)||vis>=sh}',
    'var io=new IntersectionObserver(function(es){for(var i=0;i<es.length;i++){',
    'var e=es[i],r=e.target.getAttribute("data-sec");if(!r)continue;',
    'if(e.isIntersecting)seen[r]=1;',
    'on[r]=!!(e.isIntersecting&&active(e))}},',
    '{threshold:[0,0.05,0.1,0.2,0.35,0.5,0.75,1]});',
    'for(var i=0;i<nodes.length;i++)io.observe(nodes[i]);',

    // --- CTA clicks -------------------------------------------------------
    'document.addEventListener("click",function(e){',
    'var a=e.target&&e.target.closest?e.target.closest("[data-cta]"):null;',
    'if(a){var k=a.getAttribute("data-cta")||"cta";clicks[k]=(clicks[k]||0)+1;send(false)}},true);',

    // --- payload + send ---------------------------------------------------
    'var sent=false;',
    'function payload(){',
    'var d={},tot=0,top=null,best=0;',
    'for(var k in dwell){d[k]=Math.round(dwell[k]*10)/10;tot+=d[k];',
    'if(d[k]>best){best=d[k];top=k}}',
    'return{v:1,slug:C.slug,session_id:SID,visit_no:visits,',
    'referrer:(document.referrer||"").slice(0,300),screen_w:window.innerWidth,',
    'dwell:d,seen:Object.keys(seen),clicks:clicks,top_section:top,total_s:Math.round(tot)}}',
    'function send(final){if(sent)return;var p=payload();',
    'if(!p.total_s&&!Object.keys(p.clicks).length)return;',
    'if(final)sent=true;',
    // text/plain, NOT application/json. A JSON content type is not a
    // CORS-simple request, so the browser preflights it, and a beacon cannot
    // preflight, so the whole thing is dropped along with the page. The server
    // parses the body as JSON regardless of what the label says.
    'try{var b=new Blob([JSON.stringify(p)],{type:"text/plain;charset=UTF-8"});',
    'if(navigator.sendBeacon&&navigator.sendBeacon(C.endpoint,b))return}catch(e){}',
    'try{fetch(C.endpoint,{method:"POST",body:JSON.stringify(p),',
    'headers:{"Content-Type":"text/plain;charset=UTF-8"},keepalive:true})}catch(e){}}',

    // pagehide is the only teardown event that fires reliably on mobile Safari.
    // visibilitychange only has to flush what has accrued, in case the tab is
    // never returned to; it starts and stops no timers, because the tick checks
    // document.hidden itself.
    'document.addEventListener("visibilitychange",function(){if(document.hidden)send(false)});',
    'window.addEventListener("pagehide",function(){send(true)});',
    '})();',
  ].join('');
}

module.exports = { clientScript, IDLE_MS, SECTION_CAP };
