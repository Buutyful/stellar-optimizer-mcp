import { type AgentRun, readRunWeapon } from '@genshin-optimizer/gi/ui'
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
  teamPortraits,
  view,
} from './html'
import { IconSheet, type ReportIcons } from './icons'
import { type Build, runMember, type TeamReportModel } from './model'
import { type ActionKind, type RotationAction, rotationView } from './rotation'

/**
 * The Team DPS sheet: every team measured (one number per line-up at its constellations), the best
 * team for each number of pulls, and a sheet per team: who deals the damage, the rotation, and each
 * member's weapon, sets, main stats and Energy Recharge.
 */

export interface TeamReportOptions {
  /** Whose inventory the artifacts and weapons came from, for the footer */
  account?: string
  /** The other sheets saved beside this one */
  siblings?: ReportLink[]
  icons?: ReportIcons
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
  for (const { key } of run.members) {
    const character = catalog.character(key)
    if (!character.limited) continue
    const cons = (run.constellations as Record<string, number>)[key] ?? 0
    parts.push(`${character.name} C${cons}: ${1 + cons}`)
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
  return `<footer class="method">
<span>DPS: the team's damage over one rotation, divided by its length</span>
<span>Talents 10/10/10</span>
<span>Artifacts and weapons: the best found in ${esc(options.account ? `${options.account}'s` : 'one')} inventory</span>
<span>Pulls: each limited 5★ copy (C0 = 1) and signature refinement</span>
${model.exportedAt ? `<span>${esc(dayText(model.exportedAt))}</span>` : ''}
<span class="by">${BRAND}</span>
</footer>`
}

/* ---------- overview ---------- */

function overview(
  ctx: Ctx,
  model: TeamReportModel,
  ranked: Build[],
  options: TeamReportOptions
) {
  const { catalog } = ctx
  const focus = model.character
    ? catalog.character(model.character).name
    : undefined
  const best = ranked[0]
  const head = `<div class="kicker">Team DPS${focus ? ` · ${esc(focus)}` : ''}</div>
<h1>${focus ? `Every ${esc(focus)} team` : 'Best teams'}</h1>
<div class="sub">${ranked.length} ${ranked.length === 1 ? 'team' : 'teams'}${model.exportedAt ? ` · ${esc(dayText(model.exportedAt))}` : ''}</div>`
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

  const counts = new Map<string, number>()
  for (const build of ranked)
    for (const key of build.keys) counts.set(key, (counts.get(key) ?? 0) + 1)
  const characters = [...counts]
    .filter(([key]) => key !== model.character)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const costs = [...new Set(ranked.map((b) => b.best.cost))].sort(
    (a, b) => a - b
  )
  const filters = `<div class="filters" data-filters="teams">
${characters.length > 1 ? `<div class="chips" role="group" aria-label="Teams with">${characters.map(([key]) => `<button type="button" class="chip" data-pick="${esc(key)}" aria-pressed="false">${portrait(ctx, key, { size: 'sm' })}</button>`).join('')}</div>` : ''}
${costs.length > 1 ? `<label>Pulls up to <select data-cost><option value="">any</option>${costs.map((c) => `<option value="${c}">${c}</option>`).join('')}</select></label>` : ''}
<span class="count" data-count></span>
</div>`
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
  const list = `<section class="card"><div class="card-head"><h2>All teams</h2></div>${filters}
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

function rotationCard(ctx: Ctx, build: Build) {
  const run = build.best.run
  if (!run.rotation) return ''
  const members = run.members.map((m) => ({
    key: m.key as string,
    name: ctx.catalog.character(m.key).name,
  }))
  const { steps, loopsTo } = rotationView(run.rotation, members)
  if (!steps.length) return ''
  const all = steps.flatMap((s) =>
    s.actions.flatMap((a) => [a, ...(a.items ?? [])])
  )
  const kinds = new Set(all.map((a) => a.kind))
  const optional = all.some((a) => a.optional)
  const chip = (a: RotationAction): string =>
    a.items?.length
      ? `<span class="grp${a.optional ? ' opt' : ''}">${a.items.map(chip).join('')}${a.times ? `<sup>×${a.times}</sup>` : ''}</span>`
      : `<span class="act ${a.kind}${a.optional ? ' opt' : ''}">${esc(a.text)}${a.times ? `<sup>×${a.times}</sup>` : ''}</span>`
  const drawn = steps
    .map((step) => {
      const who = step.key
        ? portrait(ctx, step.key, { size: 'sm' })
        : `<b>${esc(step.name)}</b>`
      const actions = step.actions.map(chip).join('')
      return `<span class="rstep">${who}<span class="acts">${actions}</span></span>`
    })
    .join('<span class="arrow" aria-hidden="true">→</span>')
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
  ].join('')
  return `<section class="card"><div class="card-head"><h2>Rotation</h2>${run.rotationSeconds ? `<span class="sub">${run.rotationSeconds} s, repeated</span>` : ''}</div>
<div class="rot">${drawn}${loop}</div><div class="rot-key">${legend}</div></section>`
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
  const title = focus ? `${focus} teams` : 'Team DPS'
  const body = [
    view('overview', overview(ctx, model, ranked, options), title),
    ...ranked.map((build, i) =>
      view(
        build.id,
        teamSheet(ctx, model, ranked, i, options),
        build.keys.map((key) => catalog.character(key).name).join(' · ')
      )
    ),
  ].join('\n')
  return page({
    title: `${title} · ${BRAND}`,
    kind: 'Team DPS',
    body,
    iconCss: ctx.sheet.css(),
    siblings: options.siblings,
  })
}
