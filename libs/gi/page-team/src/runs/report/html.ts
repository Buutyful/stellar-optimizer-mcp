import type { ReportCatalog } from './catalog'
import type { IconSheet } from './icons'

/**
 * What both TheSheetMan pages share: escaping, number formats, the page itself (its styles, the
 * theme toggle, the views a link opens, tooltips and filters) and the pictures (portraits, weapon
 * and set icons).
 */

export const BRAND = 'TheSheetMan'

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

/** Text or an attribute value, escaped */
export const esc = (value: unknown) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c])

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const oneDecimal = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})

/** 478,921 */
export const num = (value: number) => whole.format(value)

/** 479K, 6.3M */
export function compact(value: number) {
  const abs = Math.abs(value)
  if (abs >= 1e6)
    return `${oneDecimal.format(value / 1e6).replace(/\.0$/, '')}M`
  if (abs >= 1e4) return `${whole.format(value / 1e3)}K`
  return whole.format(value)
}

/** +17.8%, −4.0%, 0% */
export function signed(percent: number) {
  if (Math.abs(percent) < 0.05) return '0%'
  return `${percent > 0 ? '+' : '−'}${oneDecimal.format(Math.abs(percent))}%`
}

export const percent = (value: number) => `${oneDecimal.format(value)}%`

export const pullsText = (pulls: number) =>
  `${pulls} ${pulls === 1 ? 'pull' : 'pulls'}`

export const dayText = (iso: string | undefined) => {
  const time = Date.parse(iso ?? '')
  return Number.isNaN(time)
    ? ''
    : new Date(time).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      })
}

/** What a page draws with: names and facts, and the pictures it uses */
export interface Ctx {
  catalog: ReportCatalog
  sheet: IconSheet
}

const initials = (name: string) =>
  name
    .replace(/\(.*\)/, '')
    .trim()
    .slice(0, 2)

export type PortraitSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl'

/** A character's portrait on its rarity's colour, with its constellation when given */
export function portrait(
  { catalog, sheet }: Ctx,
  key: string,
  { cons, size = 'md' }: { cons?: number; size?: PortraitSize } = {}
) {
  const character = catalog.character(key)
  const label =
    cons === undefined ? character.name : `${character.name} C${cons}`
  const cls = sheet.cls('character', key)
  const rarity =
    character.rarity >= 5 ? 'r5' : character.rarity === 4 ? 'r4' : 'r0'
  return `<span class="pt ${size} ${rarity}${cls ? '' : ' noimg'}" role="img" aria-label="${esc(label)}" data-tip="${esc(label)}"><span class="pt-img${cls ? ` ${cls}` : ''}">${cls ? '' : esc(initials(character.name))}</span>${cons === undefined ? '' : `<b class="cons">C${cons}</b>`}</span>`
}

/** The members side by side */
export function teamPortraits(
  ctx: Ctx,
  keys: readonly string[],
  cons: Record<string, number>,
  size: PortraitSize = 'sm'
) {
  return `<span class="team">${keys.map((key) => portrait(ctx, key, { cons: cons[key] ?? 0, size })).join('')}</span>`
}

/** A weapon's or set's icon (a blank tile when there is none) */
export function gearIcon(
  { sheet }: Ctx,
  kind: 'weapon' | 'set',
  key: string,
  name: string,
  badge?: string
) {
  const cls = sheet.cls(kind, key)
  return `<span class="gi ${kind}${cls ? ` ${cls}` : ''}" role="img" aria-label="${esc(name)}" data-tip="${esc(name)}">${badge ? `<b>${esc(badge)}</b>` : ''}</span>`
}

/** A view a link opens (`#id`); the first one is shown when the address names none */
export function view(id: string, content: string, label: string) {
  return `<section class="view" id="${esc(id)}" data-label="${esc(label)}">${content}</section>`
}

export interface ReportLink {
  href: string
  label: string
}

export interface PageOptions {
  title: string
  /** The report's name in the top bar */
  kind: string
  body: string
  /** The pictures' styles (IconSheet.css), written once */
  iconCss: string
  /** Styles only this report uses */
  css?: string
  /** The other reports beside this file, linked from the top bar */
  siblings?: ReportLink[]
  /** What the sheet is about, for pages that list sheets (`<meta name="sheetman:…">`) */
  meta?: Record<string, string | undefined>
}

/** What a sheet's numbers rest on, said on the sheet */
export interface SheetBasis {
  /** The standard the artifacts follow, shown under the title ("KQM Standards roll values") */
  artifacts?: string
  /** The character's role in these teams ("DPS", "Support"): a sheet per role */
  role?: string
}

/** The sheet's character with its role: "Anastasya DPS" */
export const focusName = (name: string, basis: SheetBasis) =>
  basis.role ? `${name} ${basis.role}` : name

/** The conditions every number on the sheet shares, under its title */
export function basisTags(basis: SheetBasis) {
  const tags = [
    basis.artifacts &&
      `<span class="tag"><b>Artifacts</b>${esc(basis.artifacts)}</span>`,
    '<span class="tag"><b>Talents</b>10/10/10</span>',
  ].filter(Boolean)
  return `<div class="tags">${tags.join('')}</div>`
}

/** "How these numbers are made": one line per thing a reader may ask, then the date and brand */
export function methodSection(
  lines: [string, string | undefined][],
  exportedAt: string | undefined
) {
  return `<footer class="method"><h2>How these numbers are made</h2>
<dl>${lines
    .filter((line): line is [string, string] => !!line[1])
    .map(([term, text]) => `<div><dt>${esc(term)}</dt><dd>${text}</dd></div>`)
    .join('')}</dl>
<div class="by-line">${exportedAt ? `<span>Measured ${esc(dayText(exportedAt))}</span>` : ''}<span class="by">${BRAND}</span></div>
</footer>`
}

/** The artifacts and weapons line: their standard, and that every team draws on the same pieces */
export function gearText(basis: SheetBasis) {
  const from =
    'Each member wears the best weapon and artifacts found for it, from the same pieces for every team'
  return basis.artifacts
    ? `Artifacts at ${esc(basis.artifacts)}. ${from}`
    : from
}

const LOGO = `<svg class="logo" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 2.5h9.5L19 7v14.5H5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M14.5 2.5V7H19" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><rect x="8" y="14" width="2.2" height="4.5" rx=".6" fill="var(--s1)"/><rect x="11" y="11.5" width="2.2" height="7" rx=".6" fill="var(--s1)"/><rect x="14" y="9" width="2.2" height="9.5" rx=".6" fill="var(--s2)"/></svg>`

/** The sheets in the order the top bar lists them */
const TABS = ['Team DPS', 'Pull priority', 'Team builder', 'Takeaways']
const tabOrder = (label: string) => {
  const i = TABS.indexOf(label)
  return i < 0 ? TABS.length : i
}

export function page({
  title,
  kind,
  body,
  iconCss,
  css = '',
  siblings = [],
  meta = {},
}: PageOptions) {
  const metaTags = Object.entries(meta)
    .filter((entry): entry is [string, string] => !!entry[1])
    .map(
      ([name, content]) =>
        `\n<meta name="sheetman:${esc(name)}" content="${esc(content)}">`
    )
    .join('')
  const tabs = `<nav class="tabs" aria-label="Sheets">${[
    { href: '', label: kind },
    ...siblings,
  ]
    .sort((a, b) => tabOrder(a.label) - tabOrder(b.label))
    .map((link) =>
      link.href
        ? `<a class="tab" href="${esc(link.href)}">${esc(link.label)}</a>`
        : `<span class="tab on" aria-current="page">${esc(link.label)}</span>`
    )
    .join('')}</nav>`
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="${BRAND}">${metaTags}
<title>${esc(title)}</title>
<style>${STYLES}${css}
${iconCss}</style>
</head>
<body>
<header class="top">
  <div class="top-in">
    <a class="brand" href="#">${LOGO}<span>The<b>Sheet</b>Man</span></a>${tabs}
    <button class="theme" type="button" data-theme-toggle aria-label="Switch light or dark theme" data-tip="Light / dark">◐</button>
  </div>
</header>
<main>
${body}
</main>
<div class="tip" role="tooltip" hidden></div>
<script>${SCRIPT}</script>
</body>
</html>
`
}

const STYLES = `
:root{color-scheme:dark;
--plane:#0b0c0f;--surface:#14161a;--raised:#1c1f25;--hover:#242832;
--line:rgba(232,236,242,.08);--line-strong:rgba(232,236,242,.16);
--text:#e9ecf1;--text-2:rgba(233,236,241,.64);--text-3:rgba(233,236,241,.42);
--muted-mark:#4b505a;--bar-track:rgba(233,236,241,.07);
--s1:#338ced;--s2:#e76624;--s3:#00a888;--s4:#d28e05;
--on-s1:#fff;--on-s2:#fff;--on-s3:#fff;--on-s4:#0b0b0b;
--skill:rgba(51,140,237,.22);--burst:rgba(231,102,36,.26);--attack:rgba(233,236,241,.10);
--r5:linear-gradient(160deg,#6b4a2f,#b98142);--r4:linear-gradient(160deg,#463a6b,#8d70c0);--r0:linear-gradient(160deg,#30343c,#4a505b);
--shadow:0 1px 0 rgba(255,255,255,.03) inset}
:root[data-theme=light]{color-scheme:light;
--plane:#f4f5f7;--surface:#ffffff;--raised:#f0f2f5;--hover:#e7eaef;
--line:rgba(12,16,24,.08);--line-strong:rgba(12,16,24,.16);
--text:#151821;--text-2:#5a606c;--text-3:#8a909b;
--muted-mark:#c3c8d0;--bar-track:rgba(12,16,24,.06);
--s1:#257de0;--s2:#f47230;--s3:#00b894;--s4:#f2a600;
--skill:rgba(37,125,224,.14);--burst:rgba(244,114,48,.18);--attack:rgba(12,16,24,.07);
--r5:linear-gradient(160deg,#a36d3c,#d9a35c);--r4:linear-gradient(160deg,#6c5aa3,#a98ad8);--r0:linear-gradient(160deg,#8a909b,#b4bac4);
--shadow:none}
*{box-sizing:border-box}
html{background:var(--plane)}
body{margin:0;color:var(--text);background:var(--plane);font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
a{color:inherit}
.top{position:sticky;top:0;z-index:5;background:color-mix(in srgb,var(--plane) 86%,transparent);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
.top-in{max-width:1120px;margin:0 auto;padding:10px 20px;display:flex;gap:14px;align-items:center}
.brand{display:flex;gap:8px;align-items:center;text-decoration:none;font-size:16px;letter-spacing:-.01em;white-space:nowrap;font-weight:500}
.brand b{font-weight:750}
.logo{width:24px;height:24px;color:var(--text)}
.tabs{display:flex;gap:2px;padding-left:12px;border-left:1px solid var(--line-strong)}
.tab{font-size:13px;color:var(--text-2);text-decoration:none;padding:5px 10px;border-radius:7px;white-space:nowrap}
.tab:hover{background:var(--hover);color:var(--text)}
.tab.on{color:var(--text);background:var(--raised);font-weight:600}
.theme{margin-left:auto;font:inherit;font-size:16px;line-height:1;color:var(--text);background:var(--surface);border:1px solid var(--line-strong);border-radius:8px;width:34px;height:32px;cursor:pointer}
main{max-width:1120px;margin:0 auto;padding:8px 20px 56px}
.js .view{display:none}.js .view.on{display:block}
.view{padding-top:22px}
.kicker{font-size:12px;font-weight:650;letter-spacing:.08em;text-transform:uppercase;color:var(--text-2)}
h1{font-size:30px;line-height:1.15;margin:4px 0 0;font-weight:720;letter-spacing:-.02em}
h2{font-size:15px;margin:0;font-weight:650}
.sub{color:var(--text-2);font-size:12.5px}
.tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.tag{display:inline-flex;gap:7px;align-items:baseline;border:1px solid var(--line-strong);border-radius:999px;padding:3px 11px;font-size:12.5px;color:var(--text)}
.tag b{font-size:11px;font-weight:650;letter-spacing:.06em;text-transform:uppercase;color:var(--text-2)}
.card{background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:18px 20px;margin-top:14px;box-shadow:var(--shadow)}
.card-head{display:flex;gap:12px;align-items:baseline;flex-wrap:wrap;margin-bottom:14px}
.card-head .sub{margin-left:auto}
.card.link{cursor:pointer;transition:background .12s}.card.link:hover,.card.link:focus-visible{background:var(--raised);outline:none}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.dim{color:var(--text-2)}
/* portraits and gear */
.pt{position:relative;display:inline-block;flex:none;width:40px;height:40px;border-radius:24%;background:var(--r0)}
.pt.r5{background:var(--r5)}.pt.r4{background:var(--r4)}
.pt.xs{width:24px;height:24px}.pt.sm{width:34px;height:34px}.pt.lg{width:58px;height:58px}.pt.xl{width:84px;height:84px}
.pt-img{position:absolute;inset:0;border-radius:inherit;background-size:cover;background-position:center}
.noimg .pt-img{display:grid;place-items:center;color:#fff;font-weight:700;font-size:12px}
.pt .cons{position:absolute;right:-4px;bottom:-4px;font-size:10px;line-height:1;font-weight:700;padding:2px 4px;border-radius:6px;background:var(--plane);color:var(--text);border:1px solid var(--line-strong);font-variant-numeric:tabular-nums}
.pt.xs .cons{display:none}.pt.lg .cons,.pt.xl .cons{font-size:12px;padding:3px 5px}
.team{display:inline-flex;gap:6px;align-items:center}
.gi{position:relative;display:inline-block;flex:none;width:34px;height:34px;border-radius:9px;background-color:var(--raised);background-size:cover;background-position:center}
.gi.set{width:30px;height:30px;background-size:contain;background-repeat:no-repeat;background-color:transparent}
.gi b{position:absolute;right:-5px;bottom:-4px;font-size:10px;line-height:1;font-weight:700;padding:2px 4px;border-radius:6px;background:var(--plane);border:1px solid var(--line-strong)}
/* bars */
.hbar{display:block;height:10px;border-radius:0 5px 5px 0;background:var(--bar-track);min-width:60px}
.hbar>span{display:block;height:100%;border-radius:0 5px 5px 0;background:var(--s1)}
.hbar.best>span{background:var(--s2)}
/* tables of teams */
table{border-collapse:collapse;width:100%}
th{font-size:12px;font-weight:550;color:var(--text-2);text-align:left;padding:6px 10px;border-bottom:1px solid var(--line-strong);white-space:nowrap}
td{padding:9px 10px;border-bottom:1px solid var(--line);vertical-align:middle}
tr:last-child td{border-bottom:0}
tr.link{cursor:pointer}
tr.link:hover td,tr.link:focus-visible td{background:var(--hover)}
tr.link:focus-visible{outline:none}
td.rank{width:36px;font-weight:700;color:var(--text-2);font-variant-numeric:tabular-nums}
td.teamcell{width:1%;white-space:nowrap}
td.dps{font-size:16px;font-weight:680}
td.bar{width:100%}
.card-head .more{margin-left:auto;font-size:13px;font-weight:650;text-decoration:none;color:var(--s1)}.card-head .more:hover{text-decoration:underline}
/* every team tested */
table.tested td.bar{width:22%}
td.what{min-width:240px}
.holders{display:flex;flex-wrap:wrap;gap:4px 10px;align-items:center}
.holder{display:inline-flex;align-items:center;gap:2px}.holder .gi.set{width:22px;height:22px}
.rline{display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin-top:5px}.rline .act{font-size:11px;padding:0 4px}.rline .sep{color:var(--text-3);font-size:12px}
.rline .rstep{display:inline-flex;gap:4px;align-items:center}.rline .acts{display:inline-flex;flex-wrap:wrap;gap:2px}
.vs{display:block;margin-top:4px;font-size:12px;color:var(--text-2)}
.copies{font-weight:650}
.tests{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(60px,1fr) auto;gap:12px 14px;align-items:center}
.tests a{display:contents;text-decoration:none}.tests .here>.num{font-weight:750}.tests .num small{color:var(--text-2);font-weight:550}
.pulls{display:inline-grid;place-items:center;min-width:28px;height:24px;padding:0 7px;border-radius:12px;background:var(--raised);font-weight:650;font-size:12.5px;font-variant-numeric:tabular-nums}
.table-wrap{overflow-x:auto;margin:0 -10px}
/* filters */
.filters{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center;margin:0 0 12px}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{border:1px solid transparent;background:none;padding:2px;border-radius:12px;cursor:pointer;opacity:.55;transition:opacity .12s}
.chip:hover{opacity:.85}.chip[aria-pressed=true]{opacity:1;border-color:var(--s1);background:var(--raised)}
.filters select{font:inherit;color:var(--text);background:var(--surface);border:1px solid var(--line-strong);border-radius:8px;padding:5px 8px}
.filters label{display:flex;gap:6px;align-items:center;font-size:12.5px;color:var(--text-2)}
.count{font-size:12.5px;color:var(--text-2);margin-left:auto}
.empty{padding:18px 10px;color:var(--text-2)}
/* hero */
.hero{display:flex;gap:22px;align-items:center;flex-wrap:wrap;margin-top:16px}
.hero .team{gap:10px}
.figure{font-size:52px;line-height:1;font-weight:760;letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.figure small{font-size:16px;font-weight:600;color:var(--text-2);margin-left:6px;letter-spacing:0}
.facts{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.fact{display:inline-flex;gap:6px;align-items:baseline;background:var(--raised);border-radius:10px;padding:5px 10px;font-size:12.5px;color:var(--text-2)}
.fact b{color:var(--text);font-size:14px;font-variant-numeric:tabular-nums}
.crumbs{display:flex;gap:8px;align-items:center;font-size:12.5px;color:var(--text-2)}
.crumbs a{text-decoration:none}.crumbs a:hover{color:var(--text)}
.crumbs .spacer{margin-left:auto}
.step-link{border:1px solid var(--line-strong);border-radius:8px;padding:3px 10px;text-decoration:none}
.step-link:hover{background:var(--hover)}
.step-link[aria-disabled=true]{opacity:.3;pointer-events:none}
/* budget ladder */
.ladder{display:grid;grid-template-columns:auto auto minmax(80px,1fr) auto;gap:10px 14px;align-items:center}
.ladder a{display:contents;text-decoration:none}
.ladder a:hover>*{opacity:.85}
.ladder .pulls{justify-self:start}
/* damage share */
.share{display:flex;gap:2px;height:30px;margin-top:4px}
.share>div{display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:650;white-space:nowrap;min-width:0;overflow:hidden;border-radius:4px}
.share>div:first-child{border-radius:8px 4px 4px 8px}.share>div:last-child{border-radius:4px 8px 8px 4px}
.share-key{display:flex;flex-wrap:wrap;gap:8px 18px;margin-top:10px}
.share-key span{display:inline-flex;gap:7px;align-items:center;font-size:13px}
.share-key i{width:10px;height:10px;border-radius:3px;background:var(--c);display:inline-block}
.share-key b{font-variant-numeric:tabular-nums}
/* rotation */
.rot{display:flex;flex-wrap:wrap;gap:8px 6px;align-items:center}
.rstep{display:inline-flex;align-items:center;gap:6px;background:var(--raised);border-radius:12px;padding:4px 8px 4px 4px}
.acts{display:inline-flex;flex-wrap:wrap;gap:3px}
.act{display:inline-flex;align-items:baseline;gap:2px;font:650 12px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace;padding:0 6px;border-radius:6px;background:var(--attack);white-space:nowrap}
.act.skill{background:var(--skill)}.act.burst{background:var(--burst)}.act.move{background:none;box-shadow:inset 0 0 0 1px var(--line-strong)}
.act.opt{box-shadow:inset 0 0 0 1px var(--text-3);background-image:none;border:1px dashed var(--text-3)}
.act.auto{background:none;box-shadow:inset 0 0 0 1.5px var(--skill);font-style:italic}
.act sup,.grp sup{font-size:10px;color:var(--text-2)}
.grp{display:inline-flex;gap:3px;align-items:baseline;padding:1px 4px;border-radius:8px;box-shadow:inset 0 0 0 1px var(--line-strong)}
.grp.opt{border:1px dashed var(--text-3);box-shadow:none}
.arrow{color:var(--text-3);font-size:13px}
.loop{display:inline-flex;align-items:center;gap:6px;color:var(--text-2);font-size:12.5px}
.rot-open{display:flex;flex-wrap:wrap;gap:8px 6px;align-items:center;margin-bottom:10px}
.rot-open .tag{font-size:12px;color:var(--text-2)}
.rot-notes{margin:10px 0 0;padding-left:18px;font-size:12.5px;color:var(--text-2)}
.rot-key{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:12px;font-size:12px;color:var(--text-2)}
.rot-key .act{font-size:11px}
/* member cards */
.grid4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-top:14px}
.mcard{background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:14px 16px;min-width:0;position:relative}
.mcard::before{content:"";position:absolute;left:16px;right:16px;top:0;height:3px;border-radius:0 0 3px 3px;background:var(--c)}
.mhead{display:flex;gap:10px;align-items:center}
.mname{font-weight:680;font-size:15px;line-height:1.2}
.mdps{font-size:20px;font-weight:700;font-variant-numeric:tabular-nums;margin-top:2px}
.mdps small{font-size:12px;font-weight:550;color:var(--text-2);margin-left:5px}
.gear{display:grid;grid-template-columns:auto minmax(0,1fr);gap:10px;align-items:center;margin-top:12px;font-size:13px}
.gear .name{min-width:0;overflow-wrap:anywhere;line-height:1.25}
.gear .name small{display:block;color:var(--text-2);font-size:11.5px}
.sets{display:inline-flex;gap:4px}
.mains{display:flex;flex-wrap:wrap;gap:4px;margin-top:12px}
.main{font-size:11.5px;background:var(--raised);border-radius:6px;padding:2px 7px}
.main i{font-style:normal;color:var(--text-2);margin-right:4px}
.er{margin-top:12px;font-size:12.5px}
.er-top{display:flex;justify-content:space-between;gap:8px}
.er-top b{font-variant-numeric:tabular-nums}
.er-bar{position:relative;height:6px;border-radius:3px;background:var(--bar-track);margin-top:5px}
.er-bar>span{position:absolute;left:0;top:0;bottom:0;border-radius:3px;background:var(--s3)}
.er-bar>i{position:absolute;top:-3px;bottom:-3px;width:2px;border-radius:1px;background:var(--text)}
.sig{font-size:10px;font-weight:700;letter-spacing:.04em;color:var(--s4);margin-left:4px}
/* other constellations */
.alts{display:grid;grid-template-columns:auto minmax(80px,1fr) auto;gap:10px 14px;align-items:center}
.alts a{display:contents;text-decoration:none}
.alts .here>*{font-weight:700}
/* pull priority */
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px;margin-top:14px}
.ccard{display:flex;gap:12px;align-items:center;text-decoration:none;background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:14px 16px}
.ccard:hover{background:var(--raised)}
.ccard .first{font-size:12.5px;color:var(--text-2);margin-top:2px}
.ccard .first b{color:var(--text)}
.order{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.link-step .pt{margin:-1px 0}
.order li{display:grid;grid-template-columns:36px auto minmax(0,1fr) auto;gap:14px;align-items:center;background:var(--raised);border-radius:14px;padding:12px 16px}
.order .n{width:32px;height:32px;border-radius:50%;display:grid;place-items:center;background:var(--s1);color:var(--on-s1);font-weight:750;font-size:15px}
.order .what{font-size:18px;font-weight:720;line-height:1.15}
.order .what small{display:block;font-size:12.5px;font-weight:500;color:var(--text-2)}
.order .gain{font-size:24px;font-weight:760;text-align:right;font-variant-numeric:tabular-nums}
.order .gain small{display:block;font-size:12px;font-weight:550;color:var(--text-2)}
.order .icons{display:inline-flex;gap:6px;align-items:center}
.path .what .team{margin-top:6px}
.path .start .n{background:var(--muted-mark);color:var(--text)}
.path-alts{grid-column:2/-1;font-size:12.5px}
.path-alts summary{cursor:pointer;color:var(--text-2)}
.path-alts ul{list-style:none;margin:8px 0 0;padding:0;display:grid;gap:6px}
.path-alts li{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;gap:10px;align-items:center}
.path-alts .what{font-weight:650}
.path-alts .what small,.path-alts .g small{display:block;font-weight:500;color:var(--text-2);font-size:11.5px}
.path-alts .g{text-align:right;font-weight:700;font-variant-numeric:tabular-nums}
.path-end{margin-top:12px}
.part{margin:28px 0 10px;font-size:13px;font-weight:720;letter-spacing:.04em;text-transform:uppercase;color:var(--text-2)}
.cols-wrap{display:flex;gap:28px;flex-wrap:wrap;margin-top:6px}
.cols-group{flex:1 1 300px;min-width:0}
.cols-title{display:flex;gap:8px;align-items:center;font-size:13px;font-weight:650;margin-bottom:8px}
.cols{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:8px;align-items:end;height:200px;padding-top:22px;border-bottom:1px solid var(--line-strong)}
.col{display:flex;flex-direction:column;justify-content:flex-end;align-items:center;height:100%;min-width:0}
.col .v{font-size:11.5px;color:var(--text-2);font-variant-numeric:tabular-nums;margin-bottom:4px;white-space:nowrap}
.col.stop .v{color:var(--text);font-weight:700}
.col .b{width:100%;max-width:44px;border-radius:5px 5px 0 0;background:var(--muted-mark);min-height:2px}
.col.stop .b{background:var(--s1)}
.col.unmet .b{background:repeating-linear-gradient(135deg,var(--muted-mark) 0 4px,transparent 4px 7px)}
.cols-x{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:8px;margin-top:6px}
.cols-x span{text-align:center;font-size:12px;font-weight:650;color:var(--text-2)}
.legend{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:12px;color:var(--text-2);margin-top:12px}
.legend span{display:inline-flex;gap:6px;align-items:center}
.legend i{width:10px;height:10px;border-radius:3px;background:var(--c);display:inline-block}
.chain{display:flex;flex-wrap:wrap;gap:8px 6px;align-items:center}
.link-step{display:inline-flex;gap:8px;align-items:center;background:var(--raised);border-radius:12px;padding:5px 10px 5px 5px;font-size:13px}
.link-step .k{font-weight:700}
.link-step .g{font-size:12px;color:var(--text-2);font-variant-numeric:tabular-nums}
.link-step.other .no{background:var(--muted-mark);color:var(--text)}
.link-step .no{display:grid;place-items:center;width:20px;height:20px;border-radius:50%;background:var(--s1);color:var(--on-s1);font-size:11px;font-weight:750}
.heat td,.heat th{text-align:center;padding:7px 6px}
.heat th:first-child,.heat td:first-child{text-align:left}
.heat td.cell{font-size:12.5px;font-weight:600;font-variant-numeric:tabular-nums;border-radius:8px;border:3px solid var(--surface);background:color-mix(in srgb,var(--s1) calc(var(--h)*100%),var(--raised));color:var(--text)}
.heat td.cell.hi{color:#fff}
.heat td.cell.none{background:none;color:var(--text-3);font-weight:400}
.heat td.cell.unmet{background:repeating-linear-gradient(135deg,var(--muted-mark) 0 3px,var(--raised) 3px 6px);color:var(--text-2)}
/* tooltip, footer */
.tip{position:fixed;z-index:20;pointer-events:none;background:var(--raised);color:var(--text);border:1px solid var(--line-strong);border-radius:8px;padding:7px 10px;font-size:12px;line-height:1.45;max-width:300px;box-shadow:0 6px 24px rgba(0,0,0,.25)}
.tip b{font-size:12.5px}
footer.method{margin-top:28px;border-top:1px solid var(--line);padding-top:18px;color:var(--text-2);font-size:13px}
footer.method h2{font-size:13px;color:var(--text);margin-bottom:12px}
footer.method dl{margin:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:10px 32px}
footer.method dl>div{display:grid;grid-template-columns:92px minmax(0,1fr);gap:12px}
footer.method dt{font-size:11.5px;font-weight:650;letter-spacing:.06em;text-transform:uppercase;color:var(--text-3);padding-top:1px}
footer.method dd{margin:0;line-height:1.5}
footer.method .by-line{display:flex;gap:12px;align-items:center;margin-top:18px;font-size:12px;color:var(--text-3)}
footer.method .by{margin-left:auto;font-weight:650;color:var(--text-2)}
@media (max-width:900px){.grid4{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:620px){footer.method dl>div{grid-template-columns:1fr;gap:2px}.grid4{grid-template-columns:1fr}.figure{font-size:40px}.tabs{padding-left:8px}.brand span{display:none}.order li{grid-template-columns:32px minmax(0,1fr) auto}.order .icons{display:none}th.bar,td.bar{display:none}td.what{min-width:0}table.tested thead{display:none}table.tested tr{display:grid;grid-template-columns:24px minmax(0,1fr) auto auto;align-items:center;column-gap:8px;padding:8px 0;border-bottom:1px solid var(--line)}table.tested td{border:0;padding:2px 4px}table.tested td.what{grid-column:1/-1;grid-row:2}.tests{grid-template-columns:minmax(0,1fr) auto}.tests .hbar{display:none}.ladder{grid-template-columns:auto auto minmax(0,1fr)}.ladder .hbar{display:none}}
@media print{.top,.theme{display:none}.js .view{display:block!important;break-before:page}.card,.mcard{break-inside:avoid}}
`

const SCRIPT = `(function(){
var root=document.documentElement;root.classList.add('js');
var store={get:function(k){try{return localStorage.getItem(k)}catch(e){return null}},set:function(k,v){try{localStorage.setItem(k,v)}catch(e){}}};
var theme=root.getAttribute('data-theme')||store.get('sheetmanTheme')||(window.matchMedia&&matchMedia('(prefers-color-scheme: light)').matches?'light':'dark');
root.setAttribute('data-theme',theme);
document.querySelector('[data-theme-toggle]').addEventListener('click',function(){theme=theme==='light'?'dark':'light';root.setAttribute('data-theme',theme);store.set('sheetmanTheme',theme)});
var views=[].slice.call(document.querySelectorAll('.view'));
var baseTitle=document.title;
function show(){var id=decodeURIComponent(location.hash.slice(1));var target=views.find(function(v){return v.id===id})||views[0];
views.forEach(function(v){v.classList.toggle('on',v===target)});
document.title=target===views[0]?baseTitle:target.getAttribute('data-label')+' · '+baseTitle;
window.scrollTo(0,0)}
window.addEventListener('hashchange',show);show();
function go(el){var href=el.getAttribute('data-href');if(href)location.hash=href}
document.addEventListener('click',function(e){var row=e.target.closest('[data-href]');if(row&&!e.target.closest('a,button'))go(row)});
document.addEventListener('keydown',function(e){if(e.key==='Enter'){var row=e.target.closest('[data-href]');if(row)go(row)}});
var tip=document.querySelector('.tip');
function place(x,y){var w=tip.offsetWidth,h=tip.offsetHeight;var left=Math.min(x+14,window.innerWidth-w-8);var top=y+16+h>window.innerHeight?y-h-12:y+16;tip.style.left=Math.max(8,left)+'px';tip.style.top=Math.max(8,top)+'px'}
function fill(el){var lines=(el.getAttribute('data-tip')||'').split('\\n');tip.textContent='';lines.forEach(function(line,i){if(i){tip.appendChild(document.createElement('br'))}var node=i===0?document.createElement('b'):document.createElement('span');node.textContent=line;tip.appendChild(node)});tip.hidden=false}
document.addEventListener('pointerover',function(e){var el=e.target.closest('[data-tip]');if(!el){tip.hidden=true;return}fill(el);place(e.clientX,e.clientY)});
document.addEventListener('pointermove',function(e){if(!tip.hidden&&e.target.closest('[data-tip]'))place(e.clientX,e.clientY)});
document.addEventListener('focusin',function(e){var el=e.target.closest('[data-tip]');if(!el){tip.hidden=true;return}fill(el);var r=el.getBoundingClientRect();place(r.left+r.width/2,r.bottom)});
document.addEventListener('focusout',function(){tip.hidden=true});
[].slice.call(document.querySelectorAll('[data-filters]')).forEach(function(box){
var table=document.getElementById(box.getAttribute('data-filters'));var rows=[].slice.call(table.querySelectorAll('tbody tr[data-members]'));var empty=table.querySelector('[data-empty]');var count=box.querySelector('[data-count]');
var picked=[],cost='',source='';
function apply(){var n=0;rows.forEach(function(r){var members=' '+r.getAttribute('data-members')+' ';var ok=picked.every(function(k){return members.indexOf(' '+k+' ')>=0})&&(cost===''||Number(r.getAttribute('data-cost'))<=Number(cost))&&(source===''||r.getAttribute('data-source')===source);r.hidden=!ok;if(ok)n++});if(empty)empty.hidden=n>0;if(count)count.textContent=n+(n===1?' team':' teams')}
[].slice.call(box.querySelectorAll('[data-pick]')).forEach(function(b){b.addEventListener('click',function(){var k=b.getAttribute('data-pick');var i=picked.indexOf(k);if(i>=0)picked.splice(i,1);else picked.push(k);b.setAttribute('aria-pressed',String(i<0));apply()})});
var c=box.querySelector('[data-cost]');if(c)c.addEventListener('change',function(){cost=c.value;apply()});
var s=box.querySelector('[data-source-pick]');if(s)s.addEventListener('change',function(){source=s.value;apply()});
apply()});
})();`
