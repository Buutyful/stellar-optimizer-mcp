import type { AgentComparison, AgentRun } from '@genshin-optimizer/gi/ui'
import type { ReportCatalog } from './catalog'
import {
  BRAND,
  basisTags,
  type Ctx,
  dayText,
  esc,
  focusName,
  gearIcon,
  gearText,
  methodSection,
  num,
  page,
  portrait,
  pullsText,
  type ReportLink,
  type SheetBasis,
  signed,
  teamPortraits,
  view,
} from './html'
import { IconSheet, type ReportIcons } from './icons'
import type { Build } from './model'
import {
  PATH_MIN_PER_PULL,
  PATH_PULLS,
  type PathPull,
  type PathTeam,
  type PullPath,
  pullPath,
} from './path'
import {
  type CharacterPriority,
  type CopyValue,
  type Lineup,
  type PriorityStep,
  pullPriorities,
} from './priority'

/**
 * The Pull priority sheet. For one character: the pull path from its free team (new characters and
 * copies ranked together by the DPS each pull adds), then its own copies in detail: which to pull
 * first, what each one adds to its team, and the same copies in its other teams.
 */

export interface PriorityReportOptions extends SheetBasis {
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
  const values = lineups.flatMap((l) => [...l.cons, ...l.sig])
  // (a copy that misses a minimum is no house-standard number: no heat, and it sets no scale)
  const top = Math.max(
    0.1,
    ...values.filter((v) => !v.unmet).map((v) => v.gainPercent)
  )
  const misses = values.some((v) => v.unmet)
  const cell = (value: CopyValue | undefined) => {
    if (!value) return '<td class="cell none">·</td>'
    const h = value.unmet
      ? 0
      : Math.max(0, Math.min(1, value.gainPercent / top))
    const tip = `${value.kind === 'cons' ? 'C' : 'R'}${value.level}\n${signed(value.gainPercent)} · ${num(value.dps)} DPS${value.unmet ? '\nMisses its Energy Recharge target' : ''}`
    return `<td class="cell${h > 0.55 ? ' hi' : ''}${value.unmet ? ' unmet' : ''}" style="--h:${h.toFixed(2)}" data-tip="${esc(tip)}">${signed(value.gainPercent).replace('%', '')}</td>`
  }
  const rows = lineups
    .map(
      (l) =>
        `<tr><td>${teammates(ctx, l)}</td>${consLevels.map((level) => cell(l.cons.find((v) => v.level === level))).join('')}${sigLevels.map((level) => cell(l.sig.find((v) => v.level === level))).join('')}</tr>`
    )
    .join('')
  return `<section class="card"><div class="card-head"><h2>In other teams</h2><span class="sub">Team DPS gain in %, each copy on its own</span></div>
<div class="table-wrap"><table class="heat"><thead><tr><th>With</th>${consLevels.map((l) => `<th>C${l}</th>`).join('')}${sigLevels.map((l) => `<th>R${l}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>${
    misses
      ? '<div class="legend"><span><i style="--c:repeating-linear-gradient(135deg,var(--muted-mark) 0 3px,transparent 3px 5px)"></i>Misses its Energy Recharge target</span></div>'
      : ''
  }</section>`
}

function pullIcon(ctx: Ctx, pull: PathPull, size: 'sm' | 'md' = 'md') {
  return pull.kind === 'character'
    ? portrait(ctx, pull.key, { cons: pull.to, size })
    : gearIcon(
        ctx,
        'weapon',
        pull.key,
        ctx.catalog.weapon(pull.key),
        `R${pull.to}`
      )
}

const pullName = (ctx: Ctx, pull: PathPull) =>
  pull.kind === 'character'
    ? `${ctx.catalog.character(pull.key).name} C${pull.to}`
    : `${ctx.catalog.weapon(pull.key)} R${pull.to}`

function pullDetail(pull: PathPull) {
  const what =
    pull.from < 0
      ? pull.kind === 'character'
        ? 'new character'
        : 'new weapon'
      : pull.kind === 'character'
        ? pull.pulls > 1
          ? `C${pull.from + 1} and C${pull.to}`
          : 'constellation'
        : pull.pulls > 1
          ? `R${pull.from + 1} and R${pull.to}`
          : 'refinement'
  return `${what} · ${pullsText(pull.pulls)}`
}

const teamOf = (ctx: Ctx, team: PathTeam) =>
  teamPortraits(ctx, team.keys, team.constellations, 'xs')

function alternativesOf(ctx: Ctx, pulls: PathPull[], label: string) {
  if (!pulls.length) return ''
  const items = pulls
    .map(
      (pull) =>
        `<li>${pullIcon(ctx, pull, 'sm')}<span class="what">${esc(pullName(ctx, pull))}<small>${esc(pullDetail(pull))}</small></span>${teamOf(ctx, pull.team)}<span class="g">${signed(pull.perPull)}<small>per pull</small></span></li>`
    )
    .join('')
  return `<details class="path-alts"><summary>${esc(label)}</summary><ul>${items}</ul></details>`
}

/** Whether the path's first team needs no limited 5★ but the character (a support's carry does) */
const startIsFree = (path: PullPath, focus: string) =>
  [...path.start.team.needs.keys()].every(
    (unit) => !unit.startsWith('c:') || unit === `c:${focus}`
  )

function pathCard(ctx: Ctx, path: PullPath, focus: string) {
  const { start, steps } = path
  const last = steps[steps.length - 1]
  const free = startIsFree(path, focus)
  const startRow = `<li class="start"><span class="n">0</span><span class="icons">${portrait(ctx, focus, { cons: start.team.constellations[focus] ?? 0, size: 'md' })}</span><div class="what">${free ? 'Free team' : 'Cheapest team'}<small>${pullsText(start.pulls)} · ${esc(ctx.catalog.character(focus).name)} ${free ? 'with 4★ and standard characters' : 'in the team with the fewest pulls measured'}</small>${teamOf(ctx, start.team)}</div><div class="gain">${num(start.team.dps)}<small>DPS</small></div>${
    start.alternatives.length
      ? `<details class="path-alts"><summary>${free ? 'Other free teams' : 'Other teams at these pulls'}</summary><ul>${start.alternatives
          .map(
            (team) =>
              `<li>${teamOf(ctx, team)}<span class="g">${num(team.dps)}<small>DPS</small></span></li>`
          )
          .join('')}</ul></details>`
      : ''
  }</li>`
  const rows = steps
    .map(
      (step, i) =>
        `<li><span class="n">${i + 1}</span><span class="icons">${pullIcon(ctx, step)}</span><div class="what">${esc(pullName(ctx, step))}<small>${esc(pullDetail(step))} · ${pullsText(step.total)} in all</small>${teamOf(ctx, step.team)}</div><div class="gain">${signed(step.gainPercent)}${step.pulls > 1 ? `<small>${signed(step.perPull)} per pull</small>` : ''}<small>${num(step.team.dps)} DPS</small></div>${alternativesOf(ctx, step.alternatives, 'Other pulls at this step')}</li>`
    )
    .join('')
  const ending =
    path.end === 'pulls'
      ? `The path stops at ${PATH_PULLS} pulls.`
      : path.end === 'gain'
        ? `No next pull adds ${PATH_MIN_PER_PULL}% per pull.`
        : 'No further pull was measured.'
  const summary = last
    ? `${pullsText(last.total)}: ${num(start.team.dps)} → ${num(last.team.dps)} DPS (${signed((last.team.dps / start.team.dps - 1) * 100)}). ${ending}`
    : ending
  return `<section class="card"><div class="card-head"><h2>Pull path</h2><span class="sub">At each step, the pull that adds the most DPS per pull</span></div>
<ol class="order path">${startRow}${rows}</ol><div class="path-end sub">${esc(summary)}</div></section>`
}

function footer(
  exportedAt: string | undefined,
  options: PriorityReportOptions
) {
  return methodSection(
    [
      [
        'Pull path',
        "Each step's gain is over the best team before it. A new line-up gets all its gear chosen again; another copy of a member keeps the team's gear, so it can be worth more, most where it lowers the Energy Recharge a member needs",
      ],
      [
        'Copies',
        'Each copy is measured on its own, over the team as it starts',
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

function ownCopies(ctx: Ctx, priority: CharacterPriority) {
  return `${orderCard(ctx, priority)}
${copiesCard(ctx, priority)}
${teamOrderCard(ctx, priority)}
${othersCard(ctx, priority)}`
}

function characterView(
  ctx: Ctx,
  priority: CharacterPriority | undefined,
  key: string,
  path: PullPath | undefined,
  withOverview: boolean,
  exportedAt: string | undefined,
  options: PriorityReportOptions
) {
  const character = ctx.catalog.character(key)
  const crumbs = withOverview
    ? '<nav class="crumbs"><a href="#overview">← All characters</a></nav>'
    : ''
  if (path) {
    const last = path.steps[path.steps.length - 1]
    return `${crumbs}
<div class="hero">${portrait(ctx, key, { cons: path.start.team.constellations[key] ?? 0, size: 'xl' })}
<div><div class="kicker">Pull priority</div><h1>${esc(focusName(character.name, options))}</h1>
<div class="facts"><span class="fact">${startIsFree(path, key) ? 'free team' : 'cheapest team'} <b>${num(path.start.team.dps)}</b>DPS</span>${last ? `<span class="fact">${pullsText(last.total)} <b>${num(last.team.dps)}</b>DPS</span>` : ''}</div>
${basisTags(options)}</div></div>
${pathCard(ctx, path, key)}
${priority ? `<div class="part">${esc(character.name)}'s own copies</div>${ownCopies(ctx, priority)}` : ''}
${footer(exportedAt, options)}`
  }
  if (!priority) return `${crumbs}${footer(exportedAt, options)}`
  const { main } = priority
  const start = `C${main.baseCons}${main.baseSig ? ` R${main.baseSig}` : ''}`
  return `${crumbs}
<div class="hero">${portrait(ctx, key, { cons: main.baseCons, size: 'xl' })}
<div><div class="kicker">Pull priority</div><h1>${esc(focusName(character.name, options))}</h1>
<div class="facts"><span class="fact">from <b>${start}</b></span><span class="fact">with ${teammates(ctx, main)}</span><span class="fact"><b>${num(main.plan.comparison.base.dps)}</b>DPS</span></div>
${basisTags(options)}</div></div>
${ownCopies(ctx, priority)}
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
    /** The measured teams (teamReportModel's): with a character, the page leads with its pull path */
    builds?: Build[]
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
  const { character } = model
  const path =
    character && model.builds
      ? pullPath(
          {
            builds: model.builds,
            runs: model.runs,
            db: model.db,
            character,
          },
          comparisons
        )
      : undefined
  const single =
    !!character && priorities.length <= 1 && (!!path || priorities.length === 1)
  const views = single
    ? [
        view(
          slug(character),
          characterView(
            ctx,
            priorities[0],
            character,
            path,
            false,
            model.exportedAt,
            options
          ),
          catalog.character(character).name
        ),
      ]
    : priorities.map((p) =>
        view(
          slug(p.key),
          characterView(
            ctx,
            p,
            p.key,
            undefined,
            true,
            model.exportedAt,
            options
          ),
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
  const focus = character ? catalog.character(character).name : undefined
  const title =
    single && focus
      ? `${focusName(focus, options)} pull priority`
      : 'Pull priority'
  return page({
    title: `${title} · ${BRAND}`,
    kind: 'Pull priority',
    body,
    iconCss: ctx.sheet.css(),
    siblings: options.siblings,
    meta: { sheet: 'pull-priority', character: focus, role: options.role },
  })
}
