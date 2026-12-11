import type { AgentComparison, AgentRun } from '@genshin-optimizer/gi/ui'
import { type BuilderLineup, builderLineups } from './builder'
import type { ReportCatalog } from './catalog'
import {
  basisTags,
  type Ctx,
  compact,
  esc,
  focusName,
  gearIcon,
  gearText,
  methodSection,
  page,
  portrait,
  type ReportLink,
  type SheetBasis,
  view,
} from './html'
import { IconSheet, type ReportIcons } from './icons'
import type { Build } from './model'
import { PATH_MIN_PER_PULL } from './path'

/**
 * The Team builder sheet: the reader picks a measured line-up, adds constellations and signature
 * refinements, and reads the team's DPS with them, the best next pull and the best path from
 * there. The page works it out from every set of copies measured for the line-up
 * (`builderLineups`), in the page's own script.
 */

export interface BuilderReportOptions extends SheetBasis {
  siblings?: ReportLink[]
  icons?: ReportIcons
}

/** Pulls the page plans ahead at most, from the copies picked */
const PLAN_PULLS = 10

const memberChips = (ctx: Ctx, lineups: readonly BuilderLineup[]) => {
  const seen = new Map<string, number>()
  for (const lineup of lineups)
    for (const key of lineup.keys) seen.set(key, (seen.get(key) ?? 0) + 1)
  return [...seen]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(
      ([key]) =>
        `<button class="chip" type="button" data-bpick="${esc(key)}" aria-pressed="false">${portrait(ctx, key, { size: 'xs' })}</button>`
    )
    .join('')
}

function teamCard(ctx: Ctx, lineup: BuilderLineup) {
  const base = lineup.options[lineup.base]
  const more = lineup.options.length - 1
  const cons = Object.fromEntries(
    lineup.keys.map((key) => [key, base.needs[`c:${key}`]])
  )
  return `<button class="bteam" type="button" data-lineup="${esc(lineup.id)}" data-members="${esc(lineup.keys.join(' '))}" data-more="${more}">
<span class="team">${lineup.keys.map((key) => portrait(ctx, key, { cons: cons[key], size: 'sm' })).join('')}</span>
<span class="bteam-dps">${esc(compact(base.dps))}<small>DPS</small></span>
<span class="bteam-meta"><span class="pulls" data-tip="Pulls for the cheapest team">${base.pulls}</span>${more ? `<span class="dim">${more} more measured</span>` : '<span class="dim">Only this team</span>'}</span>
</button>`
}

/** Pictures the page's script copies: each member's portrait and each signature's icon */
function iconTemplates(ctx: Ctx, lineups: readonly BuilderLineup[]) {
  const characters = new Set<string>()
  const weapons = new Set<string>()
  for (const lineup of lineups) {
    for (const key of lineup.keys) characters.add(key)
    for (const copy of lineup.copies)
      if (copy.signature) weapons.add(copy.signature)
  }
  return `<template id="bicons">${[...characters]
    .map(
      (key) =>
        `<span data-icon="c:${esc(key)}">${portrait(ctx, key, { cons: 0, size: 'sm' })}</span><span data-icon="big:${esc(key)}">${portrait(ctx, key, { cons: 0, size: 'lg' })}</span>`
    )
    .join('')}${[...weapons]
    .map(
      (key) =>
        `<span data-icon="w:${esc(key)}">${gearIcon(ctx, 'weapon', key, ctx.catalog.weapon(key), 'R1')}</span>`
    )
    .join('')}</template>`
}

/** What the page's script reads: names, the free constellations and every line-up's options */
function pageData(ctx: Ctx, lineups: readonly BuilderLineup[]) {
  const names: Record<string, string> = {}
  const free: string[] = []
  for (const lineup of lineups) {
    for (const key of lineup.keys)
      names[`c:${key}`] = ctx.catalog.character(key).name
    for (const copy of lineup.copies) {
      if (copy.signature)
        names[`w:${copy.signature}`] = ctx.catalog.weapon(copy.signature)
      if (copy.free && !free.includes(copy.key)) free.push(copy.key)
    }
  }
  const data = {
    names,
    free,
    planPulls: PLAN_PULLS,
    minPerPull: PATH_MIN_PER_PULL,
    lineups: lineups.map((lineup) => ({
      id: lineup.id,
      keys: lineup.keys,
      copies: lineup.copies.map((copy) => ({
        key: copy.key,
        ...(copy.signature ? { signature: copy.signature } : {}),
      })),
      base: lineup.base,
      options: lineup.options.map((option) => ({
        n: option.needs,
        p: option.pulls,
        d: option.dps,
        ...(option.measured ? { m: 1 } : {}),
        ...(option.energyLowered ? { e: option.energyLowered } : {}),
      })),
    })),
  }
  // (inside a script element: no "</" may close it early)
  return JSON.stringify(data).replace(/</g, '\\u003c')
}

function method(options: BuilderReportOptions, exportedAt: string | undefined) {
  return methodSection(
    [
      [
        'Measured',
        'The team at those copies, with its weapons and artifacts chosen for them',
      ],
      [
        'Same gear',
        'The team played again with these copies, every member keeping the weapon and artifacts of the team it started from. Gear chosen for the copies can do more, most where a copy lowers the Energy Recharge a member needs (marked)',
      ],
      [
        'Not measured',
        'Copies past what was played for this team: the best team your copies can field instead, so they do at least that much',
      ],
      [
        'Best path',
        `From the copies you picked, each step takes the pull that adds the most DPS per pull: one to three pulls of one character or weapon (C1 then C2). Steps under ${PATH_MIN_PER_PULL}% per pull are greyed`,
      ],
      [
        'Pull',
        'One limited 5★ copy (a new character or a constellation) or one signature weapon refinement; the 50/50 and pity are not counted',
      ],
      ['Gear', gearText(options)],
      ['Talents', '10/10/10 for every member'],
    ],
    exportedAt
  )
}

export function builderReport(
  model: {
    builds: readonly Build[]
    runs: readonly AgentRun[]
    db: number
    exportedAt?: string
    character?: string
    role?: string
  },
  comparisons: readonly AgentComparison[],
  catalog: ReportCatalog,
  options: BuilderReportOptions = {}
) {
  const ctx: Ctx = { catalog, sheet: new IconSheet(options.icons) }
  const lineups = builderLineups(model, comparisons)
  const focus = model.character
    ? focusName(catalog.character(model.character).name, options)
    : undefined
  const title = focus ? `${focus} · Team builder` : 'Team builder'
  const body = lineups.length
    ? `<div class="kicker">${esc(focus ?? 'Every team')} · Team builder</div>
<h1>Build your team</h1>
<div class="sub">Pick a team, add constellations and signature weapons, and see what they are worth: the best next pull and the best path from there.</div>
${basisTags(options)}
<div class="card">
  <div class="card-head"><h2>Pick a team</h2><span class="sub" data-bcount></span></div>
  <div class="filters"><div class="chips">${memberChips(ctx, lineups)}</div>
  <label>Show <select data-bshow><option value="">Every team</option><option value="more">Teams measured with more copies</option></select></label></div>
  <div class="bteams">${lineups.map((lineup) => teamCard(ctx, lineup)).join('')}</div>
  <div class="empty" data-bempty hidden>No team has all of these members.</div>
</div>
<div class="card bpanel">
  <div class="card-head"><h2>Add copies</h2><button class="bbtn" type="button" data-breset>Back to the cheapest</button></div>
  <div class="bmembers" data-bmembers></div>
  <div class="bresult" data-bresult></div>
</div>
<div class="bgrid">
  <div class="card"><div class="card-head"><h2>Best next pull</h2><span class="sub">From your copies</span></div><div data-bnext></div></div>
  <div class="card"><div class="card-head"><h2>Best path</h2><span class="sub">From your copies, up to ${PLAN_PULLS} pulls</span></div><div data-bpath></div></div>
</div>
<div class="card"><div class="card-head"><h2>The most DPS for your pulls</h2><span class="sub">The best team for each number of pulls added to your copies</span></div><div data-bbudget></div></div>
${method(options, model.exportedAt)}
${iconTemplates(ctx, lineups)}
<script type="application/json" id="bdata">${pageData(ctx, lineups)}</script>
<script>${SCRIPT}</script>`
    : `<h1>Build your team</h1><div class="empty">No team was measured yet.</div>`
  return page({
    title,
    kind: 'Team builder',
    body: view('builder', body, 'Team builder'),
    iconCss: ctx.sheet.css(),
    css: CSS,
    siblings: options.siblings,
    meta: { sheet: 'team-builder', character: focus, role: options.role },
  })
}

const CSS = `
.bteams{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px}
.bteam{font:inherit;color:inherit;text-align:left;display:grid;gap:8px;padding:12px 14px;border-radius:14px;border:1px solid var(--line);background:var(--raised);cursor:pointer;transition:background .12s,border-color .12s}
.bteam:hover{background:var(--hover)}
.bteam[aria-pressed=true]{border-color:var(--s1);box-shadow:inset 0 0 0 1px var(--s1)}
.bteam-dps{font-size:20px;font-weight:720;font-variant-numeric:tabular-nums}
.bteam-dps small{font-size:12px;font-weight:550;color:var(--text-2);margin-left:5px}
.bteam-meta{display:flex;gap:8px;align-items:center;font-size:12.5px}
.bbtn{font:inherit;font-size:12.5px;color:var(--text);background:var(--surface);border:1px solid var(--line-strong);border-radius:8px;padding:4px 10px;cursor:pointer;margin-left:auto}
.bbtn:hover{background:var(--hover)}
.bmembers{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.bmember{display:grid;justify-items:center;gap:8px;padding:12px 8px;border-radius:14px;background:var(--raised);min-width:0}
.bmember .mname{text-align:center;font-size:13.5px}
.bstep{display:flex;gap:6px;align-items:center}
.bstep button{font:inherit;font-size:16px;line-height:1;width:28px;height:28px;border-radius:8px;border:1px solid var(--line-strong);background:var(--surface);color:var(--text);cursor:pointer}
.bstep button:hover:not(:disabled){background:var(--hover)}
.bstep button:disabled{opacity:.3;cursor:default}
.bstep .blevel{min-width:34px;text-align:center;font-weight:700;font-variant-numeric:tabular-nums}
.bstep .gi{width:28px;height:28px}
.bstep .gi.off{opacity:.35}
.bfree{font-size:12px;color:var(--text-2)}
.bresult{display:flex;flex-wrap:wrap;gap:12px 28px;align-items:center;margin-top:18px}
.bresult .figure.est{color:var(--text-2)}
.bstatus{display:inline-flex;gap:6px;align-items:center;border-radius:999px;padding:3px 11px;font-size:12.5px;font-weight:650}
.bstatus.measured{background:color-mix(in srgb,var(--s2) 22%,transparent)}
.bstatus.estimate{background:color-mix(in srgb,var(--s1) 18%,transparent)}
.bstatus.higher{background:color-mix(in srgb,var(--s1) 30%,transparent)}
.bstatus.none{background:var(--raised);color:var(--text-2)}
.bnote{font-size:12.5px;color:var(--text-2);max-width:560px;margin-top:6px}
.bgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 14px}
.blist{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;gap:8px 12px;align-items:center}
.blist>button{display:contents;font:inherit;color:inherit;cursor:pointer}
.blist>button>*{padding:3px 0}
.blist>button:hover>*{opacity:.8}
.blist .what{display:flex;gap:8px;align-items:center;min-width:0}
.blist .what span{overflow-wrap:anywhere;line-height:1.25}
.blist .what small{display:block;color:var(--text-2);font-size:11.5px}
.blist .gain{font-weight:700}
.blist .faint{opacity:.45}
.blist .pt,.blist .gi{width:30px;height:30px}
.bmark{font-size:11px;font-weight:650;color:var(--s1);margin-left:4px}
@media (max-width:760px){.bmembers{grid-template-columns:repeat(2,minmax(0,1fr))}.bgrid{grid-template-columns:minmax(0,1fr)}}
`

const SCRIPT = `(function(){
var data=JSON.parse(document.getElementById('bdata').textContent);
var icons=document.getElementById('bicons').content;
var free={};data.free.forEach(function(k){free[k]=1});
var lineup,acc,baseAcc;
function $(s){return document.querySelector(s)}
function el(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e}
var fmt=new Intl.NumberFormat('en-US',{maximumFractionDigits:0});
var one=new Intl.NumberFormat('en-US',{minimumFractionDigits:1,maximumFractionDigits:1});
function signed(p){if(Math.abs(p)<0.05)return '0%';return (p>0?'+':'\\u2212')+one.format(Math.abs(p))+'%'}
function cost(a){var c=0,f=false;Object.keys(a).forEach(function(u){var l=a[u];if(u.charAt(0)!=='c'){c+=l;return}c+=1+l;if(!f&&l>0&&free[u.slice(2)]){c--;f=true}});return c}
function keyOf(a){return Object.keys(a).filter(function(u){return u.charAt(0)==='c'||a[u]>0}).map(function(u){return u+'='+a[u]}).sort().join(' ')}
function copy(a){var o={};Object.keys(a).forEach(function(u){o[u]=a[u]});return o}
function merge(a,b){var o=copy(a);Object.keys(b).forEach(function(u){o[u]=Math.max(b[u],o[u]==null?-1:o[u])});return o}
function level(a,u){return a[u]==null?(u.charAt(0)==='w'?0:-1):a[u]}
function fits(n,a){return Object.keys(n).every(function(u){return level(a,u)>=n[u]})}
function exact(a){var k=keyOf(a);return lineup.options.find(function(o){return keyOf(o.n)===k})}
function bestFit(a){var b;lineup.options.forEach(function(o){if(fits(o.n,a)&&(!b||o.d>b.d))b=o});return b}
function here(a){return exact(a)||bestFit(a)}
function nextPulls(a,dps){var c=cost(a),ups={};
lineup.options.forEach(function(o){var raised=Object.keys(o.n).filter(function(u){return o.n[u]>level(a,u)});if(raised.length===1)ups[raised[0]+'='+o.n[raised[0]]]={u:raised[0],to:o.n[raised[0]]}});
var out=[];Object.keys(ups).forEach(function(k){var up=ups[k];var nx=copy(a);nx[up.u]=up.to;var spent=cost(nx)-c;if(spent<1||spent>3)return;
var best;lineup.options.forEach(function(o){if(fits(o.n,nx)&&(!best||o.d>best.d))best=o});if(!best||best.d<=dps||level(best.n,up.u)<up.to)return;
var gain=(best.d/dps-1)*100;out.push({u:up.u,from:level(a,up.u),to:up.to,pulls:spent,team:best,acc:nx,gain:gain,per:gain/spent})});
return out.sort(function(x,y){return y.per-x.per||y.gain-x.gain})}
function name(u,l){var n=data.names[u]||u.slice(2);return u.charAt(0)==='c'?n+' C'+l:n+' R'+l}
function icon(u,l,size){var src=icons.querySelector('[data-icon="'+(size?size+':'+u.slice(2):u)+'"]');if(!src)return el('span');var node=src.firstElementChild.cloneNode(true);var b=node.querySelector('b');if(b)b.textContent=(u.charAt(0)==='c'?'C':'R')+l;if(node.hasAttribute('data-tip'))node.setAttribute('data-tip',name(u,l));if(node.hasAttribute('aria-label'))node.setAttribute('aria-label',name(u,l));return node}
function pick(id,push){lineup=data.lineups.find(function(l){return l.id===id})||data.lineups[0];baseAcc=copy(lineup.options[lineup.base].n);acc=copy(baseAcc);
[].slice.call(document.querySelectorAll('[data-lineup]')).forEach(function(b){b.setAttribute('aria-pressed',String(b.getAttribute('data-lineup')===lineup.id))});
if(push!==false&&history.replaceState){var url=new URL(location.href);url.searchParams.set('team',lineup.id);history.replaceState(null,'',url)}
render()}
function set(a){acc=a;render()}
function stepper(u,min,max,label){var box=el('div','bstep');var minus=el('button','','\\u2212');var plus=el('button','','+');minus.type=plus.type='button';
minus.setAttribute('aria-label','One less '+label);plus.setAttribute('aria-label','One more '+label);
var l=level(acc,u);minus.disabled=l<=min;plus.disabled=l>=max;
minus.addEventListener('click',function(){var a=copy(acc);a[u]=l-1;if(u.charAt(0)==='w'&&a[u]<=0)delete a[u];set(a)});
plus.addEventListener('click',function(){var a=copy(acc);a[u]=l+1;set(a)});
var mid;if(u.charAt(0)==='w'){mid=icon(u,Math.max(l,1));if(l<=0){mid.classList.add('off');var bb=mid.querySelector('b');if(bb)bb.textContent='\\u2014';mid.setAttribute('data-tip',(data.names[u]||u.slice(2))+'\\nSignature weapon, not held')}else mid.setAttribute('data-tip',name(u,l)+'\\nSignature weapon')}else mid=el('span','blevel','C'+l);
box.appendChild(minus);box.appendChild(mid);box.appendChild(plus);return box}
function members(){var box=$('[data-bmembers]');box.textContent='';
lineup.keys.forEach(function(k){var card=el('div','bmember');var c=lineup.copies.find(function(x){return x.key===k});var cu='c:'+k;
card.appendChild(icon(cu,c?level(acc,cu):0,'big'));if(!c){var p=card.querySelector('.cons');if(p)p.remove()}
card.appendChild(el('div','mname',data.names[cu]||k));
if(c){card.appendChild(stepper(cu,baseAcc[cu],6,'constellation'));
if(c.signature){var wu='w:'+c.signature;card.appendChild(stepper(wu,level(baseAcc,wu),5,'refinement of '+(data.names[wu]||c.signature)))}}
else card.appendChild(el('div','bfree','No pull needed'));
box.appendChild(card)})}
function result(){var box=$('[data-bresult]');box.textContent='';var base=lineup.options[lineup.base];var ex=exact(acc);var shown=ex||bestFit(acc);
var fig=el('div','figure'+(ex&&ex.m?'':' est'));fig.textContent=(ex?'':'\\u2265 ')+fmt.format(shown.d);fig.appendChild(el('small','','DPS'));
var left=el('div');left.appendChild(fig);var facts=el('div','facts');
function fact(label,value){var f=el('span','fact');f.appendChild(el('b','',value));f.appendChild(document.createTextNode(label));facts.appendChild(f)}
fact(' pulls',String(cost(acc)));fact(' over the cheapest',signed((shown.d/base.d-1)*100));if(cost(acc)>cost(baseAcc))fact(' per pull added',signed((shown.d/base.d-1)*100/(cost(acc)-cost(baseAcc))));
left.appendChild(facts);box.appendChild(left);
var right=el('div');var status,note;
if(ex&&ex.m){status=el('span','bstatus measured','Measured');note='Weapons and artifacts chosen for these copies.'}
else if(ex&&ex.e){status=el('span','bstatus higher','Same gear \\u00b7 likely higher');note='The team played with these copies, on the gear of the team with fewer copies. '+ex.e.map(function(x){return (data.names['c:'+x[0]]||x[0])+' needs '+x[1]+'% \\u2192 '+x[2]+'% Energy Recharge'}).join(', ')+' here, so gear chosen for these copies can do much more.'}
else if(ex){status=el('span','bstatus estimate','Same gear');note='The team played with these copies, on the gear of the team with fewer copies: gear chosen for them can do a little more.'}
else{status=el('span','bstatus none','Not measured');var have=Object.keys(shown.n).filter(function(u){return shown.n[u]!==level(baseAcc,u)});note='No team was measured with these copies. You can field at least '+(have.length?'the team with '+have.map(function(u){return name(u,shown.n[u])}).join(' and '):'the cheapest team')+'.'}
right.appendChild(status);right.appendChild(el('div','bnote',note));box.appendChild(right)}
function row(list,item,opts){var b=el('button');b.type='button';var lead=el('span',opts.faint?'faint':'');lead.appendChild(opts.lead);b.appendChild(lead);
var what=el('span','what'+(opts.faint?' faint':''));what.appendChild(icon(item.u,item.to));var t=el('span','',name(item.u,item.to));if(opts.sub)t.appendChild(el('small','',opts.sub));what.appendChild(t);b.appendChild(what);
var g=el('span','num gain'+(opts.faint?' faint':''),signed(item.gain));if(item.team&&!item.team.m)g.appendChild(el('span','bmark',item.team.e?'same gear \\u2191':'same gear'));b.appendChild(g);
b.appendChild(el('span','num dim'+(opts.faint?' faint':''),fmt.format(item.team.d)));b.addEventListener('click',function(){set(item.acc)});list.appendChild(b)}
function pullsBadge(text){var s=el('span','pulls',text);return s}
function next(){var box=$('[data-bnext]');box.textContent='';var cur=here(acc);var list=nextPulls(acc,cur.d).slice(0,6);
if(!list.length){box.appendChild(el('div','empty','Nothing more was measured for this team.'));return}
var grid=el('div','blist');list.forEach(function(item){row(grid,item,{lead:pullsBadge('+'+item.pulls),sub:signed(item.per)+' per pull',faint:item.per<data.minPerPull})});box.appendChild(grid)}
function path(){var box=$('[data-bpath]');box.textContent='';var a=copy(acc),cur=here(a),start=cost(a),steps=[];
for(;;){var list=nextPulls(a,cur.d);if(!list.length)break;var s=list[0];if(cost(s.acc)-start>data.planPulls)break;steps.push(s);a=s.acc;cur=s.team}
if(!steps.length){box.appendChild(el('div','empty','Nothing more was measured for this team.'));return}
var grid=el('div','blist');steps.forEach(function(s){row(grid,s,{lead:pullsBadge(String(cost(s.acc))),sub:'+'+s.pulls+(s.pulls===1?' pull':' pulls')+' \\u00b7 '+signed(s.per)+' per pull',faint:s.per<data.minPerPull})});box.appendChild(grid)}
function budget(){var box=$('[data-bbudget]');box.textContent='';var c=cost(acc),cur=here(acc),best={};
lineup.options.forEach(function(o){var m=merge(acc,o.n);var add=cost(m)-c;if(add<1||add>data.planPulls||o.d<=cur.d)return;for(var n=add;n<=data.planPulls;n++)if(!best[n]||o.d>best[n].o.d)best[n]={o:o,acc:m}});
var grid=el('div','blist budget');var last=0;for(var n=1;n<=data.planPulls;n++){var b=best[n];if(!b||b.o.d<=last)continue;last=b.o.d;
var added=Object.keys(b.o.n).filter(function(u){return b.o.n[u]>level(acc,u)});var item={u:added[0],to:b.o.n[added[0]],gain:(b.o.d/cur.d-1)*100,team:b.o,acc:b.acc};
row(grid,item,{lead:pullsBadge('+'+n),sub:added.length>1?'with '+added.slice(1).map(function(u){return name(u,b.o.n[u])}).join(', '):''})}
if(!grid.childNodes.length){box.appendChild(el('div','empty','Nothing more was measured for this team.'));return}box.appendChild(grid)}
function render(){members();result();next();path();budget()}
$('[data-breset]').addEventListener('click',function(){set(copy(baseAcc))});
[].slice.call(document.querySelectorAll('[data-lineup]')).forEach(function(b){b.addEventListener('click',function(){pick(b.getAttribute('data-lineup'));document.querySelector('.bpanel').scrollIntoView({behavior:'smooth',block:'start'})})});
var picked=[],show='';var cards=[].slice.call(document.querySelectorAll('[data-lineup]'));
function filter(){var n=0;cards.forEach(function(c){var m=' '+c.getAttribute('data-members')+' ';var ok=picked.every(function(k){return m.indexOf(' '+k+' ')>=0})&&(show===''||Number(c.getAttribute('data-more'))>0);c.hidden=!ok;if(ok)n++});$('[data-bempty]').hidden=n>0;$('[data-bcount]').textContent=n+(n===1?' team':' teams')}
[].slice.call(document.querySelectorAll('[data-bpick]')).forEach(function(b){b.addEventListener('click',function(){var k=b.getAttribute('data-bpick');var i=picked.indexOf(k);if(i>=0)picked.splice(i,1);else picked.push(k);b.setAttribute('aria-pressed',String(i<0));filter()})});
$('[data-bshow]').addEventListener('change',function(e){show=e.target.value;filter()});
filter();pick(new URLSearchParams(location.search).get('team'),false);
})();`
