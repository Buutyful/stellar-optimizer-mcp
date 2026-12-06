import type { AgentComparison, AgentRun } from '@genshin-optimizer/gi/ui'
import type { ReportCatalog } from './catalog'
import {
  BRAND,
  type Ctx,
  dayText,
  esc,
  gearIcon,
  num,
  page,
  portrait,
  pullsText,
  type ReportLink,
  signed,
  view,
} from './html'
import { IconSheet, type ReportIcons } from './icons'
import {
  type CharacterPriority,
  type CopyValue,
  type Lineup,
  type PriorityStep,
  pullPriorities,
} from './priority'

/**
 * The Pull priority sheet: for each character, which of its copies to pull first, what each one
 * adds to its team, and the same copies in its other teams.
 */

export interface PriorityReportOptions {
  account?: string
  siblings?: ReportLink[]
  icons?: ReportIcons
}

const slug = (key: string) => `pull-${key.toLowerCase()}`

function teammates(ctx: Ctx, lineup: Lineup) {
  const { keys, base } = lineup.plan.comparison
  return `<span class="team">${keys
    .map((key, i) =>
      i === lineup.index
        ? ''
        : portrait(ctx, key, { cons: base.cons[i] ?? 0, size: 'sm' })
    )
    .join('')}</span>`
}

const stepName = (step: PriorityStep) =>
  step.kind === 'cons' ? `C${step.level}` : `R${step.level}`

function stepDetail(
  step: PriorityStep,
  weapon: string | undefined,
  catalog: ReportCatalog
) {
  const pulls = pullsText(step.pulls)
  if (step.kind === 'sig')
    return `${esc(weapon ? catalog.weapon(weapon) : 'Signature')} · ${step.pulls === 1 ? pulls : `R${step.from + 1} to R${step.level} · ${pulls}`}`
  return step.pulls === 1
    ? pulls
    : `C${step.from + 1} to C${step.level} · ${pulls}`
}

function orderCard(ctx: Ctx, priority: CharacterPriority) {
  const { main, order, key } = priority
  if (!order.length)
    return '<section class="card"><div class="card-head"><h2>Priority</h2></div><div class="empty">No copy adds much to this team.</div></section>'
  const items = order
    .map((step, i) => {
      const icon =
        step.kind === 'cons'
          ? portrait(ctx, key, { cons: step.level, size: 'md' })
          : gearIcon(
              ctx,
              'weapon',
              main.signature ?? '',
              ctx.catalog.weapon(main.signature ?? ''),
              `R${step.level}`
            )
      return `<li><span class="n">${i + 1}</span><span class="icons">${icon}</span><div class="what">${stepName(step)}<small>${stepDetail(step, main.signature ?? undefined, ctx.catalog)}</small></div><div class="gain">${signed(step.addsPercent)}<small>${signed(step.perPull)} per pull</small></div></li>`
    })
    .join('')
  return `<section class="card"><div class="card-head"><h2>Priority</h2><span class="sub">What each step adds to the team's DPS</span></div><ol class="order">${items}</ol></section>`
}

function columns(
  values: CopyValue[],
  top: number,
  label: (v: CopyValue) => string
) {
  const cols = values
    .map((v) => {
      const height = top > 0 ? Math.max(0, v.gainPercent / top) * 88 : 0
      const tip = [
        label(v),
        `${signed(v.gainPercent)} · ${num(v.dps)} DPS`,
        pullsText(v.pulls),
        ...(v.unmet ? ['Misses its Energy Recharge target'] : []),
      ].join('\n')
      return `<div class="col${v.stop ? ' stop' : ''}${v.unmet ? ' unmet' : ''}" tabindex="0" data-tip="${esc(tip)}"><span class="v">${signed(v.gainPercent)}</span><span class="b" style="height:${height.toFixed(1)}%"></span></div>`
    })
    .join('')
  const xs = values.map((v) => `<span>${esc(label(v))}</span>`).join('')
  return `<div class="cols">${cols}</div><div class="cols-x">${xs}</div>`
}

function copiesCard(ctx: Ctx, priority: CharacterPriority) {
  const { main, key } = priority
  const all = [...main.cons, ...main.sig]
  const top = Math.max(0.1, ...all.map((v) => v.gainPercent))
  const groups: string[] = []
  if (main.cons.length)
    groups.push(
      `<div class="cols-group"><div class="cols-title">${portrait(ctx, key, { size: 'xs' })}Constellations</div>${columns(main.cons, top, (v) => `C${v.level}`)}</div>`
    )
  if (main.sig.length && main.signature)
    groups.push(
      `<div class="cols-group"><div class="cols-title">${gearIcon(ctx, 'weapon', main.signature, ctx.catalog.weapon(main.signature))}${esc(ctx.catalog.weapon(main.signature))}</div>${columns(main.sig, top, (v) => `R${v.level}`)}</div>`
    )
  const unmet = all.some((v) => v.unmet)
  return `<section class="card"><div class="card-head"><h2>Every copy</h2><span class="sub">Team DPS gain, each copy on its own</span></div>
<div class="cols-wrap">${groups.join('')}</div>
<div class="legend"><span><i style="--c:var(--s1)"></i>In the priority</span><span><i style="--c:var(--muted-mark)"></i>Passed through</span>${unmet ? '<span><i style="--c:repeating-linear-gradient(135deg,var(--muted-mark) 0 3px,transparent 3px 5px)"></i>Misses its Energy Recharge target</span>' : ''}</div></section>`
}

function teamOrderCard(ctx: Ctx, priority: CharacterPriority) {
  const { plan } = priority.main
  // (shown when it mixes this character's copies with the team's)
  const own = (step: (typeof plan.steps)[number]) =>
    step.changes.some((change) => change.key === priority.key)
  if (plan.steps.length < 2 || !plan.steps.some(own)) return ''
  const chain = plan.steps
    .map((step, i) => {
      const parts = step.changes
        .map((change) =>
          change.kind === 'cons'
            ? `${portrait(ctx, change.key, { size: 'sm' })}<span class="k">C${change.to}</span>`
            : `${gearIcon(ctx, 'weapon', change.weapon ?? '', ctx.catalog.weapon(change.weapon ?? ''))}<span class="k">R${change.to}</span>`
        )
        .join('')
      const names = step.changes
        .map((change) =>
          change.kind === 'cons'
            ? `${ctx.catalog.character(change.key).name} C${change.to}`
            : `${ctx.catalog.weapon(change.weapon ?? '')} R${change.to}`
        )
        .join(' + ')
      return `<span class="link-step${own(step) ? '' : ' other'}" tabindex="0" data-tip="${esc(`${names}\n${signed(step.addsPercent)} this pull · ${signed(step.gainPercent)} in all`)}"><span class="no">${i + 1}</span>${parts}<span class="g">${signed(step.gainPercent)}</span></span>`
    })
    .join('<span class="arrow" aria-hidden="true">→</span>')
  return `<section class="card"><div class="card-head"><h2>With the team's copies too</h2><span class="sub">One pull at a time, total gain</span></div>
<div class="chain">${chain}</div></section>`
}

function othersCard(ctx: Ctx, priority: CharacterPriority) {
  if (!priority.others.length) return ''
  const lineups = [priority.main, ...priority.others]
  const consLevels = [
    ...new Set(lineups.flatMap((l) => l.cons.map((v) => v.level))),
  ].sort((a, b) => a - b)
  const sigLevels = [
    ...new Set(lineups.flatMap((l) => l.sig.map((v) => v.level))),
  ].sort((a, b) => a - b)
  const top = Math.max(
    0.1,
    ...lineups.flatMap((l) => [...l.cons, ...l.sig].map((v) => v.gainPercent))
  )
  const cell = (value: CopyValue | undefined) => {
    if (!value) return '<td class="cell none">·</td>'
    const h = Math.max(0, Math.min(1, value.gainPercent / top))
    return `<td class="cell${h > 0.55 ? ' hi' : ''}" style="--h:${h.toFixed(2)}" data-tip="${esc(`${value.kind === 'cons' ? 'C' : 'R'}${value.level}\n${signed(value.gainPercent)} · ${num(value.dps)} DPS`)}">${signed(value.gainPercent).replace('%', '')}</td>`
  }
  const rows = lineups
    .map(
      (l) =>
        `<tr><td>${teammates(ctx, l)}</td>${consLevels.map((level) => cell(l.cons.find((v) => v.level === level))).join('')}${sigLevels.map((level) => cell(l.sig.find((v) => v.level === level))).join('')}</tr>`
    )
    .join('')
  return `<section class="card"><div class="card-head"><h2>In other teams</h2><span class="sub">Team DPS gain in %, each copy on its own</span></div>
<div class="table-wrap"><table class="heat"><thead><tr><th>With</th>${consLevels.map((l) => `<th>C${l}</th>`).join('')}${sigLevels.map((l) => `<th>R${l}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div></section>`
}

function footer(
  exportedAt: string | undefined,
  options: PriorityReportOptions
) {
  return `<footer class="method">
<span>Gain: the team's DPS over the team as it starts, each copy on its own</span>
<span>Pull: one constellation or one signature refinement (50/50 and pity not counted)</span>
<span>Talents 10/10/10, gear optimized from ${esc(options.account ? `${options.account}'s` : 'one')} inventory</span>
${exportedAt ? `<span>${esc(dayText(exportedAt))}</span>` : ''}
<span class="by">${BRAND}</span>
</footer>`
}

function characterView(
  ctx: Ctx,
  priority: CharacterPriority,
  withOverview: boolean,
  exportedAt: string | undefined,
  options: PriorityReportOptions
) {
  const { main, key } = priority
  const character = ctx.catalog.character(key)
  const start = `C${main.baseCons}${main.baseSig ? ` R${main.baseSig}` : ''}`
  return `${withOverview ? '<nav class="crumbs"><a href="#overview">← All characters</a></nav>' : ''}
<div class="hero">${portrait(ctx, key, { cons: main.baseCons, size: 'xl' })}
<div><div class="kicker">Pull priority</div><h1>${esc(character.name)}</h1>
<div class="facts"><span class="fact">from <b>${start}</b></span><span class="fact">with ${teammates(ctx, main)}</span><span class="fact"><b>${num(main.plan.comparison.base.dps)}</b>DPS</span></div></div></div>
${orderCard(ctx, priority)}
${copiesCard(ctx, priority)}
${teamOrderCard(ctx, priority)}
${othersCard(ctx, priority)}
${footer(exportedAt, options)}`
}

function overview(
  ctx: Ctx,
  priorities: CharacterPriority[],
  exportedAt: string | undefined,
  options: PriorityReportOptions
) {
  const cards = priorities
    .map((p) => {
      const first = p.order[0]
      return `<a class="ccard" href="#${slug(p.key)}">${portrait(ctx, p.key, { cons: p.main.baseCons, size: 'lg' })}<div><div class="mname">${esc(ctx.catalog.character(p.key).name)}</div><div class="first">${first ? `First: <b>${stepName(first)}</b> ${signed(first.addsPercent)}` : 'No copy adds much'}</div></div></a>`
    })
    .join('')
  return `<div class="kicker">Pull priority</div><h1>Which copies to pull first</h1>
<div class="sub">${priorities.length} ${priorities.length === 1 ? 'character' : 'characters'}${exportedAt ? ` · ${esc(dayText(exportedAt))}` : ''}</div>
${priorities.length ? `<div class="cards">${cards}</div>` : '<div class="card empty">No character measured yet.</div>'}
${footer(exportedAt, options)}`
}

export function pullPriorityReport(
  comparisons: readonly AgentComparison[],
  model: {
    runs: readonly AgentRun[]
    db: number
    exportedAt?: string
    character?: string
  },
  catalog: ReportCatalog,
  options: PriorityReportOptions = {}
) {
  const ctx: Ctx = { catalog, sheet: new IconSheet(options.icons) }
  const priorities = pullPriorities(
    comparisons,
    model.runs,
    model.db,
    model.character
  )
  const single = !!model.character && priorities.length === 1
  const views = priorities.map((p) =>
    view(
      slug(p.key),
      characterView(ctx, p, !single, model.exportedAt, options),
      catalog.character(p.key).name
    )
  )
  const body = single
    ? views.join('\n')
    : [
        view(
          'overview',
          overview(ctx, priorities, model.exportedAt, options),
          'Pull priority'
        ),
        ...views,
      ].join('\n')
  const title = single
    ? `${catalog.character(priorities[0].key).name} pull priority`
    : 'Pull priority'
  return page({
    title: `${title} · ${BRAND}`,
    kind: 'Pull priority',
    body,
    iconCss: ctx.sheet.css(),
    siblings: options.siblings,
  })
}
