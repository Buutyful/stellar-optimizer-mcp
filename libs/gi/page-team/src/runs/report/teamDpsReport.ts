import {
  type AgentComparison,
  type AgentRun,
  readRunWeapon,
} from '@genshin-optimizer/gi/ui'
import { freeConstellationMember } from '../runCost'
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
import {
  type Build,
  membersByDamage,
  runMember,
  type Scenario,
  type TeamReportModel,
} from './model'
import {
  accountCost,
  buildTeam,
  comparedTeams,
  type PathTeam,
  teamKey,
} from './path'
import {
  type ActionKind,
  burstsLeftOut,
  openerView,
  type RotationAction,
  type RotationStepView,
  rotationView,
} from './rotation'

/**
 * The Team DPS sheet: every team measured (one number per line-up at its constellations), the best
 * team for each number of pulls, and a sheet per team: who deals the damage, the rotation, and each
 * member's weapon, sets, main stats and Energy Recharge.
 */

export interface TeamReportOptions extends SheetBasis {
  /** The other sheets saved beside this one */
  siblings?: ReportLink[]
  icons?: ReportIcons
  /** The Investment comparisons: the teams they measured join the list of every team tested */
  comparisons?: readonly AgentComparison[]
}

const MAIN_STATS: Record<string, string> = {
  hp_: 'HP%',
  atk_: 'ATK%',
  def_: 'DEF%',
  eleMas: 'EM',
  enerRech_: 'ER',
  critRate_: 'CRIT Rate',
  critDMG_: 'CRIT DMG',
  heal_: 'Healing',
  physical_dmg_: 'Physical DMG',
  hp: 'HP',
  atk: 'ATK',
}
const mainStatName = (key: string | undefined) => {
  if (!key) return '—'
  const element = key.match(/^(\w+)_dmg_$/)?.[1]
  if (element && !MAIN_STATS[key])
    return `${element[0].toUpperCase()}${element.slice(1)} DMG`
  return MAIN_STATS[key] ?? key
}
const SLOTS = ['Sands', 'Goblet', 'Circlet']
const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)']
const INK = ['var(--on-s1)', 'var(--on-s2)', 'var(--on-s3)', 'var(--on-s4)']

const memberIndex = (run: AgentRun, key: string) =>
  run.members.findIndex((member) => member.key === key)

/** The pulls a team costs, part by part: each limited 5★, each signature refinement */
function costParts(run: AgentRun, catalog: ReportCatalog) {
  const parts: string[] = []
  const signatures = new Map<string, string>()
  const free = freeConstellationMember(run)
  for (const { key } of run.members) {
    const character = catalog.character(key)
    if (!character.limited) continue
    const cons = (run.constellations as Record<string, number>)[key] ?? 0
    parts.push(
      key === free
        ? `${character.name} C${cons}: ${cons} (C1 free)`
        : `${character.name} C${cons}: ${1 + cons}`
    )
    if (character.signature) signatures.set(character.signature, key)
  }
  for (const { weapon } of run.members) {
    const held = readRunWeapon(weapon)
    if (held && signatures.has(held.key))
      parts.push(
        `${catalog.weapon(held.key)} R${held.refinement}: ${held.refinement}`
      )
  }
  return parts
}

function pullsChip(build: Build, catalog: ReportCatalog) {
  const parts = costParts(build.best.run, catalog)
  const tip = [
    pullsText(build.best.cost),
    ...(parts.length ? parts : ['No limited 5★']),
  ].join('\n')
  return `<span class="pulls" tabindex="0" data-tip="${esc(tip)}">${build.best.cost}</span>`
}

const bar = (value: number, max: number, best = false) =>
  `<span class="hbar${best ? ' best' : ''}"><span style="width:${max ? Math.max(1, (value / max) * 100).toFixed(1) : 0}%"></span></span>`

function footer(model: TeamReportModel, options: TeamReportOptions) {
  return methodSection(
    [
      [
        'DPS',
        "The team's damage over one rotation, divided by the rotation's length",
      ],
      ['Gear', gearText(options)],
      ['Talents', '10/10/10 for every member'],
      ['Rotations', "Each team's sheet draws the rotation it plays"],
      [
        'Pulls',
        'Each limited 5★ copy (C0 = 1) and each signature weapon refinement; standard and 4★ characters are free',
      ],
    ],
    model.exportedAt
  )
}

/* ---------- overview ---------- */

/** A table's filters: the characters in its teams (not the sheet's own), pulls, and where a team's number comes from */
function teamFilters(
  ctx: Ctx,
  table: string,
  items: { keys: string[]; cost: number }[],
  character: string | undefined,
  sources?: [string, string][]
) {
  const counts = new Map<string, number>()
  for (const { keys } of items)
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
  const characters = [...counts]
    .filter(([key]) => key !== character)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const costs = [...new Set(items.map((item) => item.cost))].sort(
    (a, b) => a - b
  )
  return `<div class="filters" data-filters="${esc(table)}">
${characters.length > 1 ? `<div class="chips" role="group" aria-label="Teams with">${characters.map(([key]) => `<button type="button" class="chip" data-pick="${esc(key)}" aria-pressed="false">${portrait(ctx, key, { size: 'sm' })}</button>`).join('')}</div>` : ''}
${costs.length > 1 ? `<label>Pulls up to <select data-cost><option value="">any</option>${costs.map((c) => `<option value="${c}">${c}</option>`).join('')}</select></label>` : ''}
${sources ? `<label>Show <select data-source-pick><option value="">every test</option>${sources.map(([value, text]) => `<option value="${esc(value)}">${esc(text)}</option>`).join('')}</select></label>` : ''}
<span class="count" data-count></span>
</div>`
}

function overview(
  ctx: Ctx,
  model: TeamReportModel,
  ranked: Build[],
  tested: number,
  options: TeamReportOptions
) {
  const { catalog } = ctx
  const focus = model.character
    ? catalog.character(model.character).name
    : undefined
  const best = ranked[0]
  const head = `<div class="kicker">Team DPS${focus ? ` · ${esc(focus)}` : ''}</div>
<h1>${focus ? (options.role ? `${esc(focusName(focus, options))} teams` : `Every ${esc(focus)} team`) : 'Best teams'}</h1>
<div class="sub">${ranked.length} ${ranked.length === 1 ? 'team' : 'teams'}${model.exportedAt ? ` · ${esc(dayText(model.exportedAt))}` : ''}</div>
${basisTags(options)}`
  if (!best)
    return `${head}<div class="card empty">No team measured yet.</div>${footer(model, options)}`

  const hero = `<div class="card link" data-href="${esc(best.id)}" tabindex="0" role="link" aria-label="Open the best team">
<div class="kicker">Best team</div>
<div class="hero">${teamPortraits(ctx, best.keys, best.constellations, 'lg')}
<div><div class="figure">${num(best.best.dps)}<small>DPS</small></div>
<div class="facts"><span class="fact"><b>${best.best.cost}</b>${best.best.cost === 1 ? 'pull' : 'pulls'}</span>${best.best.run.rotationSeconds ? `<span class="fact"><b>${best.best.run.rotationSeconds} s</b>rotation</span>` : ''}</div></div></div>
</div>`

  const top = best.best.dps
  const frontier = model.frontier.filter((build) => build.rank)
  const ladder = frontier.length
    ? `<section class="card"><div class="card-head"><h2>Best team for each budget</h2><span class="sub">Pulls · team · DPS</span></div>
<div class="ladder">${frontier
        .map(
          (build) =>
            `<a href="#${esc(build.id)}">${pullsChip(build, catalog)}${teamPortraits(ctx, build.keys, build.constellations, 'sm')}${bar(build.best.dps, top, build === best)}<span class="num"><b>${num(build.best.dps)}</b></span></a>`
        )
        .join('')}</div></section>`
    : ''

  const filters = teamFilters(
    ctx,
    'teams',
    ranked.map((b) => ({ keys: b.keys, cost: b.best.cost })),
    model.character
  )
  const rows = ranked
    .map(
      (build) =>
        `<tr class="link" data-href="${esc(build.id)}" data-members="${esc(build.keys.join(' '))}" data-cost="${build.best.cost}" tabindex="0">
<td class="rank">${build.rank}</td>
<td class="teamcell">${teamPortraits(ctx, build.keys, build.constellations, 'sm')}</td>
<td class="bar">${bar(build.best.dps, top, build === best)}</td>
<td class="num dps">${num(build.best.dps)}</td>
<td class="num">${pullsChip(build, catalog)}</td>
</tr>`
    )
    .join('')
  const list = `<section class="card"><div class="card-head"><h2>All teams</h2>${tested > ranked.length ? `<a class="more" href="#tested">Every team tested · ${tested} →</a>` : ''}</div>${filters}
<div class="table-wrap"><table id="teams"><thead><tr><th>#</th><th>Team</th><th class="bar"></th><th class="num">DPS</th><th class="num">Pulls</th></tr></thead>
<tbody>${rows}<tr data-empty hidden><td colspan="5" class="empty">No team matches.</td></tr></tbody></table></div></section>`

  return `${head}${hero}${ladder}${list}${footer(model, options)}`
}

/* ---------- a team's sheet ---------- */

function shareCard(ctx: Ctx, build: Build) {
  const run = build.best.run
  const members = build.keys.map((key) => runMember(run, memberIndex(run, key)))
  const total = members.reduce((sum, m) => sum + Math.max(0, m.damage), 0)
  const shares = members.map((m) =>
    total ? (Math.max(0, m.damage) / total) * 100 : 0
  )
  const segments = members
    .map(
      (m, i) =>
        `<div style="flex:${shares[i].toFixed(2)} 1 0;background:${SERIES[i]};color:${INK[i]}" data-tip="${esc(`${ctx.catalog.character(m.key).name}\n${shares[i].toFixed(1)}% · ${num(m.dps ?? 0)} DPS`)}">${shares[i] >= 8 ? `${Math.round(shares[i])}%` : ''}</div>`
    )
    .join('')
  const key = members
    .map(
      (m, i) =>
        `<span><i style="--c:${SERIES[i]}"></i>${portrait(ctx, m.key, { size: 'xs' })}${esc(ctx.catalog.character(m.key).name)} <b>${shares[i].toFixed(1)}%</b></span>`
    )
    .join('')
  return `<section class="card"><div class="card-head"><h2>Damage share</h2></div><div class="share" role="img" aria-label="Damage share">${segments}</div><div class="share-key">${key}</div></section>`
}

const ACTION_KEY: { kind: ActionKind; sample: string; text: string }[] = [
  { kind: 'skill', sample: 'E', text: 'Skill (hE: held)' },
  { kind: 'burst', sample: 'Q', text: 'Burst' },
  { kind: 'attack', sample: 'N5', text: 'Normal Attacks (CA: Charged)' },
  { kind: 'move', sample: 'D', text: 'Dash (J: jump, W: wait)' },
]

const chip = (a: RotationAction): string =>
  a.items?.length
    ? `<span class="grp${a.optional ? ' opt' : ''}">${a.items.map(chip).join('')}${a.times ? `<sup>×${a.times}</sup>` : ''}</span>`
    : `<span class="act ${a.kind}${a.optional ? ' opt' : ''}${a.automatic ? ' auto' : ''}"${a.automatic ? ` tabindex="0" data-tip="${esc(a.automatic)}"` : ''}>${esc(a.text)}${a.times ? `<sup>×${a.times}</sup>` : ''}</span>`

function drawSteps(ctx: Ctx, steps: RotationStepView[]) {
  return steps
    .map((step) => {
      const who = step.key
        ? portrait(ctx, step.key, { size: 'sm' })
        : `<b>${esc(step.name)}</b>`
      return `<span class="rstep">${who}<span class="acts">${step.actions.map(chip).join('')}</span></span>`
    })
    .join('<span class="arrow" aria-hidden="true">→</span>')
}

function rotationCard(ctx: Ctx, build: Build) {
  const run = build.best.run
  if (!run.rotation) return ''
  const members = run.members.map((m) => ({
    key: m.key as string,
    name: ctx.catalog.character(m.key).name,
  }))
  const loopView = rotationView(run.rotation, members)
  const { steps, loopsTo } = loopView
  if (!steps.length) return ''
  const opener = run.opener
    ? openerView(run.opener, run.rotation, members)
    : undefined
  const all = [...steps, ...(opener?.steps ?? [])].flatMap((s) =>
    s.actions.flatMap((a) => [a, ...(a.items ?? [])])
  )
  const kinds = new Set(all.map((a) => a.kind))
  const optional = all.some((a) => a.optional)
  const automatic = all.some((a) => a.automatic)
  const first = opener
    ? `<div class="rot-open"><span class="tag">${opener.whole ? 'First rotation' : 'First rotation only'}</span>${drawSteps(ctx, opener.steps)}${opener.whole ? '' : '<span class="arrow" aria-hidden="true">→</span><span class="tag">then the loop</span>'}</div>`
    : ''
  const loop = loopsTo
    ? `<span class="arrow" aria-hidden="true">→</span><span class="loop" data-tip="The rotation loops here">↺ ${portrait(ctx, loopsTo, { size: 'xs' })}</span>`
    : ''
  const legend = [
    ...ACTION_KEY.filter((k) => kinds.has(k.kind)).map(
      (k) =>
        `<span><span class="act ${k.kind}">${k.sample}</span> ${esc(k.text)}</span>`
    ),
    ...(optional
      ? ['<span><span class="act opt">E?</span> only when ready</span>']
      : []),
    ...(automatic
      ? ['<span><span class="act skill auto">E</span> plays by itself</span>']
      : []),
  ].join('')
  const notes = burstsLeftOut(loopView).map(
    ({ key, why }) =>
      `<li>${esc(ctx.catalog.character(key).name)}: no Burst${why ? `, ${esc(why)}` : ' in this rotation'}</li>`
  )
  return `<section class="card"><div class="card-head"><h2>Rotation</h2>${run.rotationSeconds ? `<span class="sub">${run.rotationSeconds} s, repeated</span>` : ''}</div>
${first}<div class="rot">${drawSteps(ctx, steps)}${loop}</div>${notes.length ? `<ul class="rot-notes">${notes.join('')}</ul>` : ''}<div class="rot-key">${legend}</div></section>`
}

function energy(member: ReturnType<typeof runMember>) {
  const have = member.energyRecharge
  if (have === undefined) return ''
  const need = member.energyNeeded
  const top = Math.max(200, have, need ?? 0) + 10
  const at = (value: number) =>
    `${(Math.max(0, Math.min(1, (value - 100) / (top - 100))) * 100).toFixed(1)}%`
  const needText =
    need === undefined
      ? ''
      : need <= 100
        ? 'no Energy Recharge needed'
        : `needs ${need}%`
  return `<div class="er"><div class="er-top"><span class="dim">Energy Recharge</span><b>${have}%</b></div>
<div class="er-bar" role="img" aria-label="${esc(`Energy Recharge ${have}%${needText ? `, ${needText}` : ''}`)}"><span style="width:${at(have)}"></span>${need !== undefined && need > 100 ? `<i style="left:${at(need)}" data-tip="${esc(needText)}"></i>` : ''}</div>
${needText ? `<div class="sub">${esc(needText)}</div>` : ''}</div>`
}

function memberCard(ctx: Ctx, build: Build, key: string, slot: number) {
  const { catalog } = ctx
  const run = build.best.run
  const m = runMember(run, memberIndex(run, key))
  const character = catalog.character(key)
  const total = run.members.reduce((sum, x) => sum + Math.max(0, x.damage), 0)
  const share = total ? (Math.max(0, m.damage) / total) * 100 : 0
  const held = m.weaponHeld
  const signature = held && held.key === character.signature
  const weapon = held
    ? `<div class="gear">${gearIcon(ctx, 'weapon', held.key, catalog.weapon(held.key))}<div class="name">${esc(catalog.weapon(held.key))}<small>R${held.refinement}${signature ? '<span class="sig">SIGNATURE</span>' : ''}</small></div></div>`
    : ''
  const bonuses = m.setBonuses
  const sets = bonuses.length
    ? `<div class="gear"><span class="sets">${bonuses.map((b) => gearIcon(ctx, 'set', b.key, catalog.set(b.key), String(b.pieces))).join('')}</span><div class="name">${bonuses.map((b) => esc(catalog.set(b.key))).join(' + ')}<small>${bonuses.map((b) => `${b.pieces}-piece`).join(' + ')}</small></div></div>`
    : '<div class="gear"><span class="gi set"></span><div class="name dim">No set bonus</div></div>'
  const mains = `<div class="mains">${m.mainStatList.map((stat, i) => `<span class="main"><i>${SLOTS[i]}</i>${esc(mainStatName(stat))}</span>`).join('')}</div>`
  return `<article class="mcard" style="--c:${SERIES[slot]}">
<div class="mhead">${portrait(ctx, key, { cons: m.constellation, size: 'lg' })}<div><div class="mname">${esc(character.name)}</div><div class="mdps">${num(m.dps ?? 0)}<small>DPS · ${share.toFixed(0)}%</small></div></div></div>
${weapon}${sets}${mains}${energy(m)}
</article>`
}

function constellationsCard(ctx: Ctx, build: Build, ranked: Build[]) {
  const same = (b: Build) =>
    [...b.keys].sort().join() === [...build.keys].sort().join()
  const others = ranked
    .filter(same)
    .sort((a, b) => a.best.cost - b.best.cost || b.best.dps - a.best.dps)
  if (others.length < 2) return ''
  const top = Math.max(...others.map((b) => b.best.dps))
  return `<section class="card"><div class="card-head"><h2>Same team, other constellations</h2></div><div class="alts">${others
    .map(
      (b) =>
        `<a href="#${esc(b.id)}"${b === build ? ' class="here" aria-current="true"' : ''}>${teamPortraits(ctx, build.keys, b.constellations, 'sm')}${bar(b.best.dps, top, b === build)}<span class="num">${num(b.best.dps)} <span class="pulls">${b.best.cost}</span></span></a>`
    )
    .join('')}</div></section>`
}

/* ---------- every team tested ---------- */

/**
 * A team tested: a house-standard run of a ranked team (any rotation or set placement tried, with
 * its gear), or a team a comparison measured with other copies (its DPS only)
 */
type Tested = {
  dps: number
  cost: number
  keys: string[]
  constellations: Record<string, number>
} & (
  | { source: 'run'; build: Build; scenario: Scenario; view: string }
  | { source: 'copies'; team: PathTeam }
)

/** The house-standard runs of a ranked team, its best first */
const triedOn = (build: Build) =>
  build.scenarios.filter((s) => s.quality === 'standard')

/** The view of a team's run: its best keeps the team's own view */
const variantId = (build: Build, index: number) =>
  index ? `${build.id}-v${index + 1}` : build.id

/** Every team tested, the most DPS first: the ranked teams' runs, then the teams only comparisons measured */
function testedTeams(
  model: TeamReportModel,
  ranked: Build[],
  comparisons: readonly AgentComparison[]
): Tested[] {
  const rows: Tested[] = []
  const fielded = new Set<string>()
  for (const build of ranked) {
    triedOn(build).forEach((scenario, i) =>
      rows.push({
        source: 'run',
        build,
        scenario,
        view: variantId(build, i),
        dps: scenario.dps,
        cost: scenario.cost,
        keys: build.keys,
        constellations: build.constellations,
      })
    )
    fielded.add(teamKey(buildTeam(build)))
  }
  const copies = new Map<string, PathTeam>()
  for (const team of comparedTeams(model, comparisons)) {
    const key = teamKey(team)
    if (fielded.has(key)) continue
    const kept = copies.get(key)
    if (!kept || team.dps > kept.dps) copies.set(key, team)
  }
  for (const team of copies.values())
    rows.push({
      source: 'copies',
      team,
      dps: team.dps,
      cost: accountCost(team.needs),
      keys: team.keys,
      constellations: team.constellations,
    })
  return rows.sort((a, b) => b.dps - a.dps)
}

/** What a run tried: who wears each 4-piece set, and the rotation (the order, with the actions of the member dealing the most damage) */
function variantCell(ctx: Ctx, run: AgentRun) {
  const holders = run.members.flatMap((m, i) =>
    runMember(run, i)
      .setBonuses.filter((b) => b.pieces >= 4)
      .map(
        (b) =>
          `<span class="holder">${gearIcon(ctx, 'set', b.key, `${ctx.catalog.set(b.key)}: ${ctx.catalog.character(m.key).name}`)}${portrait(ctx, m.key, { size: 'xs' })}</span>`
      )
  )
  const members = run.members.map((m) => ({
    key: m.key as string,
    name: ctx.catalog.character(m.key).name,
  }))
  const carry = run.members[membersByDamage(run)[0]]?.key as string | undefined
  const steps = run.rotation ? rotationView(run.rotation, members).steps : []
  const line = steps
    .map((step) => {
      const who = step.key
        ? portrait(ctx, step.key, { size: 'xs' })
        : `<b>${esc(step.name)}</b>`
      return step.key && step.key === carry
        ? `<span class="rstep">${who}<span class="acts">${step.actions.map(chip).join('')}</span></span>`
        : who
    })
    .join('<span class="sep" aria-hidden="true">›</span>')
  return `${holders.length ? `<span class="holders">${holders.join('')}</span>` : ''}${line ? `<span class="rline" tabindex="0" data-tip="${esc(`Rotation\n${run.rotation}`)}">${line}</span>` : ''}`
}

/** The copies a comparison's team has beyond the team it was measured from */
function copiesText(ctx: Ctx, team: PathTeam) {
  const parts = (team.copies ?? []).map(([unit, level]) => {
    const key = unit.slice(2)
    if (unit.startsWith('c:'))
      return `${ctx.catalog.character(key).name} C${level}`
    return level
      ? `${ctx.catalog.weapon(key)} R${level}`
      : `no ${ctx.catalog.weapon(key)}`
  })
  return parts.length ? parts.join(' · ') : 'Other copies'
}

function testedView(
  ctx: Ctx,
  model: TeamReportModel,
  rows: Tested[],
  options: TeamReportOptions
) {
  const focus = model.character
    ? ctx.catalog.character(model.character).name
    : undefined
  const runs = rows.filter((row) => row.source === 'run').length
  const top = rows[0]?.dps ?? 0
  const filters = teamFilters(ctx, 'tested', rows, model.character, [
    ['run', 'with their gear'],
    ['copies', 'other copies (DPS only)'],
  ])
  const body = rows
    .map((row, i) => {
      const lead = `<td class="rank">${i + 1}</td>
<td class="teamcell">${teamPortraits(ctx, row.keys, row.constellations, 'sm')}</td>`
      const tail = `<td class="bar">${bar(row.dps, top, i === 0)}</td>
<td class="num dps">${num(row.dps)}</td>`
      if (row.source === 'copies')
        return `<tr data-members="${esc(row.keys.join(' '))}" data-cost="${row.cost}" data-source="copies">
${lead}<td class="what"><span class="copies">${esc(copiesText(ctx, row.team))}</span><span class="vs">DPS only</span></td>
${tail}<td class="num"><span class="pulls" tabindex="0" data-tip="${esc(pullsText(row.cost))}">${row.cost}</span></td></tr>`
      const { build, scenario } = row
      const vs =
        scenario === build.best
          ? `#${build.rank} in All teams`
          : `${signed((scenario.dps / build.best.dps - 1) * 100)} vs this team's best`
      return `<tr class="link" data-href="${esc(row.view)}" data-members="${esc(row.keys.join(' '))}" data-cost="${row.cost}" data-source="run" tabindex="0">
${lead}<td class="what">${variantCell(ctx, scenario.run)}<span class="vs">${esc(vs)}</span></td>
${tail}<td class="num">${pullsChip({ ...build, best: scenario }, ctx.catalog)}</td></tr>`
    })
    .join('')
  return `<nav class="crumbs"><a href="#overview">← All teams</a></nav>
<div class="kicker">Team DPS${focus ? ` · ${esc(focusName(focus, options))}` : ''}</div>
<h1>Every team tested</h1>
<div class="sub">${rows.length} teams: ${runs} with their gear and rotation, each rotation and set placement tried; ${rows.length - runs} with other copies, DPS only (a tested team with more constellations or refinements, the raised member's gear fitted again)</div>
<section class="card">${filters}
<div class="table-wrap"><table id="tested" class="tested"><thead><tr><th>#</th><th>Team</th><th>Tested</th><th class="bar"></th><th class="num">DPS</th><th class="num">Pulls</th></tr></thead>
<tbody>${body}<tr data-empty hidden><td colspan="6" class="empty">No team matches.</td></tr></tbody></table></div></section>
${footer(model, options)}`
}

/** A team's house-standard runs side by side, when it was tested more than once */
function testsCard(ctx: Ctx, build: Build, current: string) {
  const tried = triedOn(build)
  if (tried.length < 2) return ''
  const top = tried[0].dps
  return `<section class="card"><div class="card-head"><h2>Tested on this team</h2><span class="sub">Each rotation and set placement tried, with its gear</span></div><div class="tests">${tried
    .map((scenario, i) => {
      const view = variantId(build, i)
      return `<a href="#${esc(view)}"${view === current ? ' class="here" aria-current="true"' : ''}><span class="what">${variantCell(ctx, scenario.run)}</span>${bar(scenario.dps, top, i === 0)}<span class="num">${num(scenario.dps)}${i ? ` <small>${signed((scenario.dps / top - 1) * 100)}</small>` : ''}</span></a>`
    })
    .join('')}</div></section>`
}

/** The sheet of a team's other run: its gear and rotation, against the team's best */
function variantSheet(
  ctx: Ctx,
  model: TeamReportModel,
  build: Build,
  index: number,
  options: TeamReportOptions
) {
  const scenario = triedOn(build)[index]
  const view = variantId(build, index)
  const shown: Build = { ...build, id: view, best: scenario }
  const run = scenario.run
  return `<nav class="crumbs"><a href="#tested">← Every team tested</a><span class="spacer"></span><a href="#${esc(build.id)}">This team's best: ${num(build.best.dps)} DPS ›</a></nav>
<div class="hero">${teamPortraits(ctx, build.keys, build.constellations, 'xl')}
<div><div class="kicker">Team DPS · tested</div><div class="figure">${num(scenario.dps)}<small>DPS</small></div>
<div class="facts"><span class="fact">${pullsChip(shown, ctx.catalog)}${scenario.cost === 1 ? 'pull' : 'pulls'}</span>${run.rotationSeconds ? `<span class="fact"><b>${run.rotationSeconds} s</b>rotation</span>` : ''}<span class="fact"><b>${signed((scenario.dps / build.best.dps - 1) * 100)}</b>vs this team's best</span></div></div></div>
${shareCard(ctx, shown)}
${rotationCard(ctx, shown)}
<div class="grid4">${build.keys.map((key, i) => memberCard(ctx, shown, key, i)).join('')}</div>
${testsCard(ctx, build, view)}
${footer(model, options)}`
}

function teamSheet(
  ctx: Ctx,
  model: TeamReportModel,
  ranked: Build[],
  index: number,
  options: TeamReportOptions
) {
  const build = ranked[index]
  const run = build.best.run
  const prev = ranked[index - 1]
  const next = ranked[index + 1]
  const stepLink = (target: Build | undefined, text: string, label: string) =>
    target
      ? `<a class="step-link" href="#${esc(target.id)}" aria-label="${label}">${text}</a>`
      : `<span class="step-link" aria-disabled="true">${text}</span>`
  return `<nav class="crumbs"><a href="#overview">← All teams</a><span class="spacer"></span>${stepLink(prev, '‹', 'Better team')}<span>${index + 1} / ${ranked.length}</span>${stepLink(next, '›', 'Next team')}</nav>
<div class="hero">${teamPortraits(ctx, build.keys, build.constellations, 'xl')}
<div><div class="kicker">Team DPS · #${build.rank}</div><div class="figure">${num(build.best.dps)}<small>DPS</small></div>
<div class="facts"><span class="fact">${pullsChip(build, ctx.catalog)}${build.best.cost === 1 ? 'pull' : 'pulls'}</span>${run.rotationSeconds ? `<span class="fact"><b>${run.rotationSeconds} s</b>rotation</span>` : ''}${index ? `<span class="fact"><b>${signed(((build.best.dps - ranked[0].best.dps) / ranked[0].best.dps) * 100)}</b>vs #1</span>` : ''}</div></div></div>
${shareCard(ctx, build)}
${rotationCard(ctx, build)}
<div class="grid4">${build.keys.map((key, i) => memberCard(ctx, build, key, i)).join('')}</div>
${testsCard(ctx, build, build.id)}
${constellationsCard(ctx, build, ranked)}
${footer(model, options)}`
}

export function teamDpsReport(
  model: TeamReportModel,
  catalog: ReportCatalog,
  options: TeamReportOptions = {}
) {
  const ctx: Ctx = { catalog, sheet: new IconSheet(options.icons) }
  const ranked = model.builds.filter((build) => build.rank)
  const focus = model.character
    ? catalog.character(model.character).name
    : undefined
  const title = focus ? `${focusName(focus, options)} teams` : 'Team DPS'
  const tested = testedTeams(model, ranked, options.comparisons ?? [])
  const names = (build: Build) =>
    build.keys.map((key) => catalog.character(key).name).join(' · ')
  const body = [
    view(
      'overview',
      overview(ctx, model, ranked, tested.length, options),
      title
    ),
    ...ranked.map((build, i) =>
      view(build.id, teamSheet(ctx, model, ranked, i, options), names(build))
    ),
    ...(tested.length > ranked.length
      ? [
          view(
            'tested',
            testedView(ctx, model, tested, options),
            'Every team tested'
          ),
        ]
      : []),
    ...ranked.flatMap((build) =>
      triedOn(build)
        .slice(1)
        .map((_, i) =>
          view(
            variantId(build, i + 1),
            variantSheet(ctx, model, build, i + 1, options),
            `${names(build)} · tested`
          )
        )
    ),
  ].join('\n')
  return page({
    title: `${title} · ${BRAND}`,
    kind: 'Team DPS',
    body,
    iconCss: ctx.sheet.css(),
    siblings: options.siblings,
    meta: { sheet: 'team-dps', character: focus, role: options.role },
  })
}
