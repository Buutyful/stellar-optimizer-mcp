import type { ReportCatalog } from './catalog'
import {
  BRAND,
  basisTags,
  type Ctx,
  compact,
  dayText,
  esc,
  gearIcon,
  gearText,
  methodSection,
  num,
  page,
  percent,
  portrait,
  pullsText,
  type ReportLink,
  type SheetBasis,
  signed,
} from './html'
import { IconSheet, type ReportIcons } from './icons'
import type { Build, Role } from './model'
import type { PathStep, PathTeam } from './path'
import {
  type CopyPoint,
  type CopyRow,
  type EnergyRow,
  type HolderTest,
  heldWeapon,
  LEVEL_PERCENT,
  median,
  type OwnEnergyPoint,
  ROLES,
  type SwapContext,
  type SwapRow,
  type Takeaways,
} from './takeaways'

/**
 * The Takeaways sheet: a character's results read across every team, in both roles. A few
 * headline findings, then the charts they come from, each with its numbers.
 */

export interface TakeawaysOptions extends SheetBasis {
  icons?: ReportIcons
  /** The other sheets beside this file, linked from the top bar */
  siblings?: ReportLink[]
}

/** Rows a chart of swaps shows at most */
const SWAP_ROWS = 12
/** Copy rows at most */
const COPY_ROWS = 14
/** A swap's gain must move this many points between teams to be a finding */
const SWAP_SPREAD = 2

const roleCls = (role: Role) => (role === 'DPS' ? 'dps' : 'sup')
const pos = (value: number) => `${value.toFixed(2)}%`
const range = (values: readonly number[], text = signed) => {
  if (!values.length) return '–'
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  return text(lo) === text(hi) ? text(lo) : `${text(lo)} to ${text(hi)}`
}
const plainPercent = (value: number) => percent(value).replace(/\.0%$/, '%')
/** +41%: a headline figure, rounded to the whole percent */
const roundSigned = (value: number) =>
  signed(Math.round(value)).replace(/\.0%$/, '%')
const plural = (count: number, word: string) =>
  `${count} ${count === 1 ? word : `${word}s`}`
/** "1, 3 and 5" */
const listText = (items: readonly string[]) =>
  items.length < 2
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`

const charName = (ctx: Ctx, key: string) => ctx.catalog.character(key).name
const consName = (ctx: Ctx, key: string, cons: number) =>
  `${charName(ctx, key)} C${cons}`
const teamText = (
  ctx: Ctx,
  keys: readonly string[],
  cons: Record<string, number>
) => keys.map((key) => consName(ctx, key, cons[key] ?? 0)).join(' · ')
const buildText = (ctx: Ctx, build: Build) =>
  teamText(ctx, build.keys, build.constellations)
const roleName = (ctx: Ctx, character: string, role: Role) =>
  `${charName(ctx, character)} ${role}`

/** A copy's name: "Anastasya C2", "Silverdawn R1" */
function copyName(ctx: Ctx, row: CopyRow) {
  return row.kind === 'cons'
    ? consName(ctx, row.key, row.level)
    : `${row.weapon ? ctx.catalog.weapon(row.weapon) : 'Signature'} R${row.level}`
}

/** A tidy step for an axis */
function niceStep(raw: number) {
  const power = 10 ** Math.floor(Math.log10(raw))
  for (const m of [1, 2, 2.5, 5]) if (m * power >= raw) return m * power
  return 10 * power
}

function scale(values: readonly number[], withZero = true, steps = 4) {
  let lo = Math.min(...values, ...(withZero ? [0] : []))
  let hi = Math.max(...values, ...(withZero ? [0] : []))
  if (hi === lo) hi = lo + 1
  const step = niceStep((hi - lo) / steps)
  lo = Math.floor(lo / step) * step
  hi = Math.ceil(hi / step) * step
  const ticks: number[] = []
  for (let i = 0; lo + i * step <= hi + step / 2; i++)
    ticks.push(Number((lo + i * step).toFixed(6)))
  return { ticks, at: (value: number) => ((value - lo) / (hi - lo)) * 100 }
}

const axisPercent = (value: number) =>
  `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value)}%`

interface Dot {
  x: number
  role: Role
  tip: string
  /** Misses an Energy Recharge need: drawn hollow, left out of the spread */
  miss?: boolean
  /** A swap that changes the character's role: drawn as a diamond, left out of the spread */
  switch?: boolean
}

interface DotRow {
  label: string
  dots: Dot[]
  value: string
}

const dotCls = (dot: Pick<Dot, 'role' | 'miss' | 'switch'>) =>
  `${roleCls(dot.role)}${dot.miss ? ' miss' : ''}${dot.switch ? ' sw' : ''}`

/** The dots a row's spread covers: those that meet every need, in the role the row is about */
const spreadDots = (dots: readonly Dot[]) => {
  const kept = dots.filter((dot) => !dot.miss)
  const same = kept.filter((dot) => !dot.switch)
  return same.length ? same : kept
}

/** Dots closer than this (in % of the track) would cover each other */
const DOT_NEAR = 1.6
/** The vertical offsets (px) a crowded row spreads its dots over: the line, above, below */
const LANES = [0, -8, 8]

/** Each dot's vertical offset, so that dots at about the same value stay apart */
function lanes(xs: readonly number[]) {
  const out = xs.map(() => 0)
  const last: (number | undefined)[] = LANES.map(() => undefined)
  for (const i of xs.map((_, i) => i).sort((a, b) => xs[a] - xs[b])) {
    let lane = last.findIndex((x) => x === undefined || xs[i] - x >= DOT_NEAR)
    if (lane < 0)
      lane = last.indexOf(
        Math.min(...last.map((x) => x ?? Number.NEGATIVE_INFINITY))
      )
    last[lane] = xs[i]
    out[i] = LANES[lane]
  }
  return out
}

/** Rows of dots on one shared axis: one dot per team, the line between them its spread */
function dotChart(
  rows: readonly DotRow[],
  axis: (value: number) => string,
  withZero = true
) {
  const s = scale(
    rows.flatMap((row) => row.dots.map((dot) => dot.x)),
    withZero
  )
  const grid = s.ticks
    .map(
      (tick) =>
        `<i class="g${tick === 0 && withZero ? ' z' : ''}" style="left:${pos(s.at(tick))}"></i>`
    )
    .join('')
  const head = `<div class="drow axis"><span></span><div class="dtrack">${s.ticks
    .map(
      (tick) =>
        `<span class="tick" style="left:${pos(s.at(tick))}">${esc(axis(tick))}</span>`
    )
    .join('')}</div><span></span></div>`
  const body = rows
    .map((row) => {
      const xs = spreadDots(row.dots).map((dot) => dot.x)
      const a = xs.length ? s.at(Math.min(...xs)) : 0
      const b = xs.length ? s.at(Math.max(...xs)) : 0
      const lane = lanes(row.dots.map((dot) => s.at(dot.x)))
      const dots = row.dots
        .map(
          (dot, i) =>
            `<span class="dot ${dotCls(dot)}" style="left:${pos(s.at(dot.x))}${lane[i] ? `;top:calc(50% ${lane[i] < 0 ? '-' : '+'} ${Math.abs(lane[i])}px)` : ''}" tabindex="0" data-tip="${esc(dot.tip)}"></span>`
        )
        .join('')
      return `<div class="drow"><div class="dlabel">${row.label}</div><div class="dtrack">${grid}${b > a ? `<span class="drng" style="left:${pos(a)};width:${pos(b - a)}"></span>` : ''}${dots}</div><div class="dval">${row.value}</div></div>`
    })
    .join('')
  return `<div class="dots">${head}${body}</div>`
}

function roleKey(
  ctx: Ctx,
  character: string,
  roles: readonly Role[],
  marks: { misses?: boolean; switches?: boolean } = {}
) {
  return `<div class="legend">${roles
    .map(
      (role) =>
        `<span><i class="round ${roleCls(role)}"></i>${esc(roleName(ctx, character, role))}</span>`
    )
    .join(
      ''
    )}${marks.misses ? '<span><i class="round miss"></i>Misses the Energy Recharge the rotation needs</span>' : ''}${
    marks.switches
      ? `<span><i class="sw"></i>The swap changes ${esc(charName(ctx, character))}'s role</span>`
      : ''
  }</div>`
}

/** "120–160%" */
function rangeShort(values: readonly number[]) {
  if (!values.length) return '–'
  const lo = Math.round(Math.min(...values))
  const hi = Math.round(Math.max(...values))
  return lo === hi ? `${lo}%` : `${lo}–${hi}%`
}

/** The numbers behind a chart, folded away */
function numbers(
  head: readonly string[],
  rows: readonly string[][],
  summary = 'Numbers'
) {
  return `<details class="nums"><summary>${esc(summary)}</summary><div class="table-wrap"><table><thead><tr>${head
    .map((cell, i) => `<th${i ? ' class="num"' : ''}>${esc(cell)}</th>`)
    .join('')}</tr></thead><tbody>${rows
    .map(
      (row) =>
        `<tr>${row.map((cell, i) => `<td${i ? ' class="num"' : ''}>${cell}</td>`).join('')}</tr>`
    )
    .join('')}</tbody></table></div></details>`
}

function section(title: string, sub: string, lead: string, content: string) {
  return `<section class="card"><div class="card-head"><h2>${esc(title)}</h2><span class="sub">${esc(sub)}</span></div>${lead ? `<p class="lead">${lead}</p>` : ''}${content}</section>`
}

const pointTeam = (ctx: Ctx, point: CopyPoint) =>
  teamText(ctx, point.keys, point.cons)

// ——— findings ———

/** The measurements that meet every minimum */
const met = (points: readonly CopyPoint[]) => points.filter((p) => !p.unmet)
const gains = (points: readonly CopyPoint[]) =>
  met(points).map((p) => p.gainPercent)

const perPull = (row: CopyRow, role?: Role) => {
  const list = gains(row.points.filter((p) => !role || p.role === role))
  return list.length ? median(list) / row.pulls : undefined
}

/** The character's constellation worth the most per pull, from none */
function consStop(data: Takeaways) {
  return data.copies
    .filter(
      (row) =>
        row.key === data.character && row.kind === 'cons' && row.from === 0
    )
    .sort((a, b) => (perPull(b) ?? 0) - (perPull(a) ?? 0))[0]
}

const firstRefinement = (data: Takeaways) =>
  data.copies.find(
    (row) =>
      row.key === data.character &&
      row.kind === 'sig' &&
      row.from === 0 &&
      row.level === 1
  )

/**
 * The signature's first refinement beside the character's next constellation, both measured by
 * the same comparison (so both the same way)
 */
function sigPairs(data: Takeaways, sig: CopyRow) {
  return sig.points.flatMap((point) => {
    const comparison = point.comparison
    const i = comparison?.keys.indexOf(data.character as never) ?? -1
    if (!comparison || i < 0 || !comparison.base.dps) return []
    const level = (comparison.base.cons[i] ?? 0) + 1
    const single = comparison.singles[i]?.cons[level]
    if (!single || single.unmet) return []
    return [
      {
        point,
        level,
        consGain: (single.dps / comparison.base.dps - 1) * 100,
      },
    ]
  })
}

/** The role with the most measurements of a row */
function mainRole(row: CopyRow): Role {
  const points = met(row.points)
  const dps = points.filter((p) => p.role === 'DPS').length
  return dps * 2 >= points.length ? 'DPS' : 'Support'
}

interface Finding {
  /** The finding in a few words, as a headline */
  head: string
  figure: string
  text: string
}

/** "Jade Vista R5" */
const weaponName = (
  ctx: Ctx,
  weapon: { key: string; refinement: number } | undefined
) =>
  weapon ? `${ctx.catalog.weapon(weapon.key)} R${weapon.refinement}` : undefined

/** The weapon a signature replaced in one measurement: the member's own in the run compared from */
const replaced = (ctx: Ctx, row: CopyRow, point: CopyPoint) =>
  row.kind === 'sig'
    ? weaponName(ctx, heldWeapon(point.baseRun, row.key))
    : undefined

/** The weapons a signature row replaced, the most common first */
function replacedList(
  ctx: Ctx,
  row: CopyRow,
  points: readonly CopyPoint[] = row.points
) {
  const counts = new Map<string, number>()
  for (const point of points) {
    const name = replaced(ctx, row, point)
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([name]) => name)
}

/** The members two teams of three do not share at the same constellation */
function contextChange(a: SwapContext, b: SwapContext) {
  const keys = [...new Set([...a.shared, ...b.shared])]
  return keys.filter(
    (key) =>
      !a.shared.includes(key) ||
      !b.shared.includes(key) ||
      a.cons[key] !== b.cons[key]
  )
}

interface SwapPair {
  row: SwapRow
  hi: SwapContext
  lo: SwapContext
  spread: number
  /** Set when the two teams differ only in this member's constellation */
  only?: string
}

/**
 * The finding a swap gives most clearly: two teams where it adds different amounts, the
 * character's roles the same in both, best when they differ only in one member's constellation
 * (the character's first)
 */
function swapFinding(
  swaps: readonly SwapRow[],
  character: string
): SwapPair | undefined {
  const pairs: SwapPair[] = []
  for (const row of swaps)
    for (const hi of row.contexts)
      for (const lo of row.contexts) {
        const spread = hi.gainPercent - lo.gainPercent
        if (
          hi.role !== lo.role ||
          hi.withoutRole !== lo.withoutRole ||
          spread < SWAP_SPREAD
        )
          continue
        const changed = contextChange(hi, lo)
        const only =
          changed.length === 1 &&
          hi.shared.includes(changed[0]) &&
          lo.shared.includes(changed[0])
            ? changed[0]
            : undefined
        pairs.push({ row, hi, lo, spread, ...(only ? { only } : {}) })
      }
  const rank = (pair: SwapPair) =>
    pair.only === character ? 2 : pair.only ? 1 : 0
  return pairs.sort((a, b) => rank(b) - rank(a) || b.spread - a.spread)[0]
}

/** The teammate swaps a finding lists: the ones measured in the most teams, at least this many */
const SWAPS_LISTED = 8
const SWAP_MIN_TEAMS = 3

function findings(ctx: Ctx, data: Takeaways): Finding[] {
  const name = charName(ctx, data.character)
  const out: Finding[] = []
  const stop = consStop(data)
  const sig = firstRefinement(data)

  const own = ownConstellations(ctx, data)
  if (own) out.push(own)

  if (sig) {
    const role = mainRole(sig)
    const pairs = sigPairs(data, sig).filter((p) => p.point.role === role)
    const kept = pairs.filter((p) => !p.point.unmet)
    const missed = pairs.length - kept.length
    if (kept.length) {
      const c = median(kept.map((p) => p.consGain))
      const r = median(kept.map((p) => p.point.gainPercent))
      const levels = [...new Set(kept.map((p) => p.level))].sort()
      const next = `${name} ${levels.map((level) => `C${level}`).join(' / ')}`
      const instead = replacedList(
        ctx,
        sig,
        kept.map((p) => p.point)
      )[0]
      const over = instead ? ` over ${esc(instead)}` : ''
      out.push({
        head:
          c >= r
            ? 'Constellations before the signature'
            : 'The signature before the next constellation',
        figure:
          r > 0.5 && c > r
            ? `${Math.round(c / r)}×`
            : c > 0.5 && r > c
              ? `${Math.round(r / c)}×`
              : signed(c),
        text: `Side by side in the same ${plural(kept.length, 'team')}, every other member unchanged, as ${esc(role)}: ${esc(next)} adds <b>${signed(c)}</b>, ${esc(copyName(ctx, sig))} ${r > 0 ? `<b>${signed(r)}</b>` : 'nothing'}${over} (medians, one pull each).${
          missed
            ? ` In ${plural(missed, 'more team')} the signature misses the Energy Recharge the rotation needs.`
            : ''
        }`,
      })
    }
  }

  if (stop) {
    const by = ROLES.map((role) =>
      gains(stop.points.filter((p) => p.role === role))
    )
    if (by.every((list) => list.length))
      out.push({
        head: `The role sets what ${copyName(ctx, stop)} is worth`,
        figure: `${roundSigned(median(by[0]))} / ${roundSigned(median(by[1]))}`,
        text: `<b>${range(by[0])}</b> in teams where ${esc(name)} deals the most damage, <b>${range(by[1])}</b> where ${esc(name)} supports.`,
      })
  }

  if (sig) {
    const points = met(sig.points)
      .filter((p) => p.share !== undefined)
      .sort((a, b) => (b.share ?? 0) - (a.share ?? 0))
    const hi = points[0]
    const lo = points[points.length - 1]
    const missed = sig.points.filter((p) => p.unmet)
    const missRoles = [...new Set(missed.map((p) => p.role))]
    if (hi && lo && hi.gainPercent - lo.gainPercent > 1) {
      const against = (point: CopyPoint) => {
        const weapon = replaced(ctx, sig, point)
        return weapon ? ` against ${esc(weapon)}` : ''
      }
      out.push({
        head: `${sig.weapon ? ctx.catalog.weapon(sig.weapon) : 'The signature'} pays where ${name} deals the damage`,
        figure: `${signed(hi.gainPercent)} → ${signed(lo.gainPercent)}`,
        text: `${esc(copyName(ctx, sig))}: <b>${signed(hi.gainPercent)}</b>${against(hi)} where ${esc(name)} deals ${plainPercent(hi.share ?? 0)} of the damage, <b>${signed(lo.gainPercent)}</b>${against(lo)} at ${plainPercent(lo.share ?? 0)}.${
          missRoles.length === 1
            ? ` In ${missed.length} of ${sig.points.filter((p) => p.role === missRoles[0]).length} ${missRoles[0] === 'DPS' ? 'DPS' : 'support'} teams it misses the Energy Recharge the rotation needs.`
            : ''
        }`,
      })
    }
  }

  const energy = ownEnergyFinding(ctx, data)
  if (energy) out.push(energy)

  const mate = data.copies
    .filter(
      (row) =>
        row.key !== data.character && row.from === 0 && met(row.points).length
    )
    .sort((a, b) => (perPull(b) ?? 0) - (perPull(a) ?? 0))[0]
  if (mate) {
    const list = gains(mate.points)
    out.push({
      head: `${copyName(ctx, mate)} is the biggest teammate copy`,
      figure: roundSigned(median(list)),
      text: `<b>${range(list)}</b> for ${pullsText(mate.pulls)}, across ${plural(list.length, 'team')}: the most per pull outside ${esc(name)}'s own copies.`,
    })
  }

  const beside = teammateSwaps(ctx, data)
  if (beside) out.push(beside)

  const swap = swapFinding(data.swaps, data.character)
  if (swap) {
    const { only, hi, lo } = swap
    out.push({
      head: only
        ? `${swapName(ctx, swap.row)} is worth more with ${consName(ctx, only, hi.cons[only] ?? 0)}`
        : `${swapName(ctx, swap.row)} depends on the team`,
      figure: `${roundSigned(hi.gainPercent)} → ${roundSigned(lo.gainPercent)}`,
      text: only
        ? `<b>${signed(hi.gainPercent)}</b> beside ${esc(teamText(ctx, hi.shared, hi.cons))}, <b>${signed(lo.gainPercent)}</b> with ${esc(consName(ctx, only, lo.cons[only] ?? 0))} instead.`
        : `<b>${signed(hi.gainPercent)}</b> beside ${esc(teamText(ctx, hi.shared, hi.cons))}, <b>${signed(lo.gainPercent)}</b> beside ${esc(teamText(ctx, lo.shared, lo.cons))}.`,
    })
  }

  const holders = holderSummary(data.holders)[0]
  if (holders) {
    const [best] = holders.holders
    out.push({
      head: `${charName(ctx, best.key)} holds ${ctx.catalog.set(holders.set)} best`,
      figure: esc(charName(ctx, best.key)),
      text: `The same line-up with the set on one member or another: ${holders.holders.map((h) => holderText(ctx, h)).join('; ')}.`,
    })
  }

  const split = data.energy.find((row) => row.teammate?.present)
  const other = split
    ? data.energy.find(
        (row) => row.role === split.role && row.teammate?.present === false
      )
    : undefined
  if (split?.teammate && other) {
    const needs = (row: EnergyRow) => row.points.map((p) => p.needed)
    const lowers = median(needs(split)) < median(needs(other))
    const mateName = charName(ctx, split.teammate.key)
    out.push({
      head: `${mateName} ${lowers ? 'lowers' : 'raises'} ${name}'s Energy Recharge needs`,
      figure: rangeShort(needs(split)),
      text: `As ${esc(split.role)}: <b>${range(needs(split), plainPercent)}</b> with ${esc(mateName)} (${plural(split.points.length, 'team')}), <b>${range(needs(other), plainPercent)}</b> without (${plural(other.points.length, 'team')}).`,
    })
  }
  return out
}

/** The character's own constellations from none, each role's teams: C1, then C2… */
function ownConstellations(ctx: Ctx, data: Takeaways): Finding | undefined {
  const rows = data.copies
    .filter(
      (row) =>
        row.key === data.character &&
        row.kind === 'cons' &&
        row.from === 0 &&
        met(row.points).length
    )
    .sort((a, b) => a.level - b.level)
  if (!rows.length) return undefined
  const top = rows[rows.length - 1]
  const role = mainRole(top)
  const name = charName(ctx, data.character)
  const parts = ROLES.flatMap((r) => {
    const items = rows.flatMap((row) => {
      const list = gains(row.points.filter((p) => p.role === r))
      return list.length
        ? [
            `${esc(consName(ctx, row.key, row.level))} <b>${range(list)}</b> (${plural(list.length, 'team')})`,
          ]
        : []
    })
    return items.length
      ? [`${r === 'DPS' ? 'As DPS' : 'As support'}: ${items.join(', ')}`]
      : []
  })
  const figure = median(gains(top.points.filter((p) => p.role === role)))
  return {
    head: `${consName(ctx, data.character, top.level)} adds ${roundSigned(figure)} as ${role === 'DPS' ? 'DPS' : 'support'}`,
    figure: roundSigned(figure),
    text: `${esc(name)}'s own constellations, each over the same team at C0. ${parts.join('. ')}.`,
  }
}

/** A constellation moves the character's own Energy Recharge needs by at least this many points (median) */
const OWN_ENERGY_POINTS = 10

/** The first of the character's own constellations that changes its Energy Recharge needs */
function ownEnergyFinding(ctx: Ctx, data: Takeaways): Finding | undefined {
  const groups = new Map<string, OwnEnergyPoint[]>()
  for (const point of data.ownEnergy) {
    const id = `${point.role}:${point.from}:${point.level}`
    groups.set(id, [...(groups.get(id) ?? []), point])
  }
  const change = (points: readonly OwnEnergyPoint[]) =>
    median(points.map((p) => p.after - p.before))
  const [points] = [...groups.values()]
    .filter((list) => Math.abs(change(list)) >= OWN_ENERGY_POINTS)
    .sort(
      (a, b) =>
        a[0].from - b[0].from || a[0].level - b[0].level || b.length - a.length
    )
  if (!points) return undefined
  const { role, from, level } = points[0]
  const name = charName(ctx, data.character)
  const short = (value: number) => `${Math.round(value)}%`
  const sorted = [...points].sort((a, b) => b.before - a.before)
  return {
    head: `At C${level}, ${name} needs ${change(points) < 0 ? 'less' : 'more'} Energy Recharge`,
    figure: `${short(median(points.map((p) => p.before)))} → ${short(median(points.map((p) => p.after)))}`,
    text: `The same line-up, rotation and weapons at C${from} and at C${level}, as ${role === 'DPS' ? 'DPS' : 'support'}: ${sorted
      .map(
        (p) =>
          `<b>${short(p.before)} → ${short(p.after)}</b> beside ${esc(
            teamText(
              ctx,
              p.build.keys.filter((key) => key !== data.character),
              p.build.constellations
            )
          )}`
      )
      .join('; ')}.`,
  }
}

/** The teammate swaps measured in the most teams: one teammate for another beside the character */
function teammateSwaps(ctx: Ctx, data: Takeaways): Finding | undefined {
  const rows = data.swaps
    .filter(
      (row) => row.add.key !== data.character && row.drop.key !== data.character
    )
    .map((row) => ({
      row,
      gains: row.contexts.map((c) => c.gainPercent),
    }))
    .filter(({ gains }) => gains.length >= SWAP_MIN_TEAMS)
    .sort(
      (a, b) =>
        b.gains.length - a.gains.length ||
        Math.abs(median(b.gains)) - Math.abs(median(a.gains))
    )
    .slice(0, SWAPS_LISTED)
  if (!rows.length) return undefined
  const [first] = rows
  return {
    head: `Who to play beside ${charName(ctx, data.character)}`,
    figure: roundSigned(median(first.gains)),
    text: `The same three members with one teammate or the other: ${rows
      .map(
        ({ row, gains }) =>
          `${esc(swapName(ctx, row))} <b>${range(gains)}</b> (${plural(gains.length, 'team')})`
      )
      .join('; ')}.`,
  }
}

const swapName = (ctx: Ctx, row: SwapRow) =>
  `${consName(ctx, row.add.key, row.add.cons)} for ${consName(ctx, row.drop.key, row.drop.cons)}`

interface HolderScore {
  key: string
  wins: number
  losses: number
  level: number
}

const isLevel = (test: HolderTest) => test.marginPercent < LEVEL_PERCENT

/** Per set, each holder's record (a gap under LEVEL_PERCENT is level), the best record first */
function holderSummary(tests: readonly HolderTest[]) {
  const sets = new Map<string, Map<string, HolderScore>>()
  for (const test of tests) {
    const scores = sets.get(test.set) ?? new Map<string, HolderScore>()
    for (const [key, won] of [
      [test.winner.key, true],
      [test.loser.key, false],
    ] as const) {
      const score = scores.get(key) ?? { key, wins: 0, losses: 0, level: 0 }
      if (isLevel(test)) score.level++
      else if (won) score.wins++
      else score.losses++
      scores.set(key, score)
    }
    sets.set(test.set, scores)
  }
  return [...sets]
    .map(([set, scores]) => ({
      set,
      tests: tests.filter((t) => t.set === set).length,
      holders: [...scores.values()].sort(
        (a, b) =>
          b.wins - b.losses - (a.wins - a.losses) ||
          b.wins - a.wins ||
          a.key.localeCompare(b.key)
      ),
    }))
    .sort((a, b) => b.tests - a.tests)
}

/** "Danica won 4 of 4, 2 level" */
const holderText = (ctx: Ctx, score: HolderScore) => {
  const decided = score.wins + score.losses
  return `${esc(charName(ctx, score.key))} ${[
    decided ? `won ${score.wins} of ${decided}` : '',
    score.level ? `${score.level} level` : '',
  ]
    .filter(Boolean)
    .join(', ')}`
}

// ——— sections ———

function copiesSection(ctx: Ctx, data: Takeaways) {
  const rows = data.copies.slice(0, COPY_ROWS)
  if (!rows.length) return ''
  const name = charName(ctx, data.character)
  const sigs = rows.some((row) => row.kind === 'sig')
  const chart = dotChart(
    rows.map((row) => {
      const instead = replacedList(ctx, row)
      return {
        label: `${
          row.kind === 'cons'
            ? portrait(ctx, row.key, { size: 'sm' })
            : row.weapon
              ? gearIcon(
                  ctx,
                  'weapon',
                  row.weapon,
                  ctx.catalog.weapon(row.weapon)
                )
              : ''
        }<span class="dtext"><b>${row.kind === 'cons' ? `C${row.level}` : `R${row.level}`}</b><small>${esc(row.kind === 'cons' ? charName(ctx, row.key) : row.weapon ? ctx.catalog.weapon(row.weapon) : 'Signature')}${row.from ? ` from ${row.kind === 'cons' ? 'C' : 'R'}${row.from}` : ''} · ${pullsText(row.pulls)}</small>${
          instead.length
            ? `<small class="vs">in place of ${esc(instead.join(' / '))}</small>`
            : ''
        }</span>`,
        dots: row.points.map((point) => {
          const weapon = replaced(ctx, row, point)
          return {
            x: point.gainPercent,
            role: point.role,
            miss: point.unmet,
            tip: `${signed(point.gainPercent)} · ${num(point.dps)} DPS${point.unmet ? ' · misses Energy Recharge' : ''}${weapon ? `\nin place of ${weapon}` : ''}\n${pointTeam(ctx, point)}\nfrom ${num(point.baseDps)} DPS (${point.role})`,
          }
        }),
        value: `<b>${range(gains(row.points))}</b>${row.points.some((p) => p.unmet) ? `<small>${row.points.filter((p) => p.unmet).length} miss ER</small>` : ''}`,
      }
    }),
    axisPercent
  )
  const table = numbers(
    [
      'Copy',
      ...(sigs ? ['In place of'] : []),
      'Team as it started',
      'Role',
      'From',
      'With the copy',
      'Gain',
    ],
    rows.flatMap((row) =>
      row.points.map((point) => [
        esc(copyName(ctx, row)),
        ...(sigs ? [esc(replaced(ctx, row, point) ?? '')] : []),
        esc(pointTeam(ctx, point)),
        esc(point.role),
        num(point.baseDps),
        num(point.dps),
        `${signed(point.gainPercent)}${point.unmet ? ' (misses ER)' : ''}`,
      ])
    )
  )
  const roles = ROLES.filter((role) =>
    rows.some((row) => row.points.some((p) => p.role === role))
  )
  const misses = rows.some((row) => row.points.some((p) => p.unmet))
  return section(
    'What each copy adds, team by team',
    `${plural(data.counts.comparisons, 'team')} measured`,
    `Each dot is one team: the copy added to the team as it started, every other member at the same constellation.${sigs ? ' A signature refinement takes the place of the weapon the member held there, named under it.' : ''}${roles.length > 1 ? ` Blue: ${esc(name)} deals the most damage. Orange: ${esc(name)} supports.` : ''}${misses ? ' A hollow dot misses the Energy Recharge its rotation needs, so its number is left out of the range.' : ''}`,
    `${roleKey(ctx, data.character, roles, { misses })}${chart}${table}`
  )
}

interface PlotDot {
  x: number
  y: number
  role: Role
  miss?: boolean
  tip: string
}

/** Dots on two axes, the x axis from 0 to 100% */
function scatter(title: string, dots: readonly PlotDot[]) {
  const y = scale(
    dots.map((dot) => dot.y),
    true,
    3
  )
  const xTicks = [0, 25, 50, 75, 100]
  return `<div class="panel"><div class="panel-title">${title}</div><div class="plot">${y.ticks
    .map(
      (tick) =>
        `<i class="hg${tick === 0 ? ' z' : ''}" style="bottom:${pos(y.at(tick))}"></i><span class="yl" style="bottom:${pos(y.at(tick))}">${esc(axisPercent(tick))}</span>`
    )
    .join('')}${xTicks
    .map((tick) => `<span class="xl" style="left:${pos(tick)}">${tick}%</span>`)
    .join('')}${dots
    .map(
      (dot) =>
        `<span class="fdot ${dotCls(dot)}" style="left:${pos(dot.x)};bottom:${pos(y.at(dot.y))}" tabindex="0" data-tip="${esc(dot.tip)}"></span>`
    )
    .join('')}</div></div>`
}

function shareSection(ctx: Ctx, data: Takeaways) {
  const name = charName(ctx, data.character)
  const rows = [consStop(data), firstRefinement(data)].filter(
    (row): row is CopyRow =>
      !!row && row.points.filter((p) => p.share !== undefined).length >= 3
  )
  if (!rows.length) return ''
  const panels = rows
    .map((row) =>
      scatter(
        `${esc(copyName(ctx, row))} <small>${pullsText(row.pulls)}</small>`,
        row.points
          .filter((p) => p.share !== undefined)
          .map((point) => ({
            x: point.share ?? 0,
            y: point.gainPercent,
            role: point.role,
            miss: point.unmet,
            tip: `${signed(point.gainPercent)} where ${name} deals ${plainPercent(point.share ?? 0)}${point.unmet ? ' · misses Energy Recharge' : ''}\n${pointTeam(ctx, point)}`,
          }))
      )
    )
    .join('')
  const roles = ROLES.filter((role) =>
    rows.some((row) => row.points.some((p) => p.role === role))
  )
  const misses = rows.some((row) => row.points.some((p) => p.unmet))
  return section(
    `The more damage ${name} deals, the more ${name}'s copies add`,
    'each dot: one team',
    `Across: ${esc(name)}'s share of the team's damage as the team started. Up: what the copy adds there.`,
    `${roleKey(ctx, data.character, roles, { misses })}<div class="panels">${panels}</div><div class="x-title">${esc(name)}'s share of the team's damage</div>`
  )
}

/** "1 changes the role" */
const switchText = (count: number) =>
  `${count} ${count === 1 ? 'changes' : 'change'} the role`

function swapsSection(ctx: Ctx, data: Takeaways) {
  const rows = [...data.swaps]
    .sort(
      (a, b) =>
        b.contexts.length - a.contexts.length ||
        median(b.contexts.map((c) => c.gainPercent)) -
          median(a.contexts.map((c) => c.gainPercent))
    )
    .slice(0, SWAP_ROWS)
  if (!rows.length) return ''
  const name = charName(ctx, data.character)
  const switches = (context: SwapContext) =>
    context.role !== context.withoutRole
  const chart = dotChart(
    rows.map((row) => {
      const dots: Dot[] = row.contexts.map((context) => ({
        x: context.gainPercent,
        role: context.role,
        switch: switches(context),
        tip: `${signed(context.gainPercent)} · ${num(context.with.best.dps)} vs ${num(context.without.best.dps)} DPS${
          switches(context)
            ? `\n${name} ${context.role} with ${charName(ctx, row.add.key)}, ${context.withoutRole} with ${charName(ctx, row.drop.key)}`
            : ''
        }\nbeside ${teamText(ctx, context.shared, context.cons)}`,
      }))
      return {
        label: `${portrait(ctx, row.add.key, { cons: row.add.cons, size: 'sm' })}${portrait(ctx, row.drop.key, { cons: row.drop.cons, size: 'sm' })}<span class="dtext"><b>${esc(charName(ctx, row.add.key))}</b><small>for ${esc(charName(ctx, row.drop.key))}</small></span>`,
        dots,
        value: `<b>${range(spreadDots(dots).map((dot) => dot.x))}</b>${
          dots.some((dot) => dot.switch) && dots.some((dot) => !dot.switch)
            ? `<small>${switchText(dots.filter((dot) => dot.switch).length)}</small>`
            : ''
        }`,
      }
    }),
    axisPercent
  )
  const table = numbers(
    ['Swap', 'Beside', 'Role with / without', 'With', 'Without', 'Gain'],
    rows.flatMap((row) =>
      row.contexts.map((context) => [
        esc(swapName(ctx, row)),
        esc(teamText(ctx, context.shared, context.cons)),
        esc(
          switches(context)
            ? `${context.role} / ${context.withoutRole}`
            : context.role
        ),
        num(context.with.best.dps),
        num(context.without.best.dps),
        signed(context.gainPercent),
      ])
    )
  )
  const roles = ROLES.filter((role) =>
    rows.some((row) => row.contexts.some((c) => c.role === role))
  )
  const anySwitch = rows.some((row) => row.contexts.some(switches))
  return section(
    'Which teammate',
    plural(rows.length, 'swap'),
    `Two line-ups that differ in one member, the other three the same at the same constellations. Each dot: the three members it was measured beside, colored by ${esc(name)}'s role with the first member.${
      anySwitch
        ? ` A diamond: the swap changes ${esc(name)}'s role (damage dealer with one member, support with the other), so it compares two different jobs and stays out of the range.`
        : ''
    }`,
    `${roleKey(ctx, data.character, roles, { switches: anySwitch })}${chart}${table}`
  )
}

function holdersSection(ctx: Ctx, data: Takeaways) {
  const summary = holderSummary(data.holders)
  if (!summary.length) return ''
  const lead = summary
    .map(
      (s) =>
        `<b>${esc(ctx.catalog.set(s.set))}</b>: ${s.holders.map((h) => holderText(ctx, h)).join('; ')}`
    )
    .join('. ')
  const holder = (key: string) =>
    `<span class="who">${portrait(ctx, key, { size: 'xs' })}${esc(charName(ctx, key))}</span>`
  const rows = data.holders
    .map(
      (test) =>
        `<tr><td>${gearIcon(ctx, 'set', test.set, ctx.catalog.set(test.set))}</td><td class="hold">${holder(test.winner.key)}<span class="dim">${isLevel(test) ? 'level with' : 'over'}</span>${holder(test.loser.key)}</td><td class="num"><b>${isLevel(test) ? 'level' : signed(test.marginPercent)}</b><small class="dim">${num(test.winner.dps)} vs ${num(test.loser.dps)}</small></td><td class="dim">${esc(buildText(ctx, test.build))}</td></tr>`
    )
    .join('')
  return section(
    'Who holds the team-buff sets',
    plural(data.holders.length, 'test'),
    `The same line-up and rotation with the set on one member or another. A gap under ${LEVEL_PERCENT}% counts as level. ${lead}.`,
    `<div class="table-wrap"><table class="holders-t"><thead><tr><th>Set</th><th>Holder</th><th class="num">Better by</th><th>Line-up</th></tr></thead><tbody>${rows}</tbody></table></div>`
  )
}

function energySection(ctx: Ctx, data: Takeaways) {
  if (!data.energy.length) return ''
  const name = charName(ctx, data.character)
  const label = (row: EnergyRow) =>
    `${portrait(ctx, row.teammate?.key ?? data.character, { size: 'sm' })}<span class="dtext"><b>${esc(row.role)}</b><small>${
      row.teammate
        ? `${row.teammate.present ? 'with' : 'without'} ${esc(charName(ctx, row.teammate.key))} · `
        : ''
    }${plural(row.points.length, 'team')}</small></span>`
  const chart = dotChart(
    data.energy.map((row) => ({
      label: `<span class="who${row.teammate?.present === false ? ' off' : ''}">${label(row)}</span>`,
      dots: row.points.map((point) => ({
        x: point.needed,
        role: point.role,
        tip: `${plainPercent(point.needed)} Energy Recharge\n${buildText(ctx, point.build)}`,
      })),
      value: `<b>${range(
        row.points.map((p) => p.needed),
        plainPercent
      )}</b>`,
    })),
    (value) => `${value}%`,
    false
  )
  const table = numbers(
    ['Line-up', 'Role', 'Energy Recharge needed'],
    data.energy.flatMap((row) =>
      row.points.map((point) => [
        esc(buildText(ctx, point.build)),
        esc(point.role),
        plainPercent(point.needed),
      ])
    )
  )
  const splitters = [
    ...new Set(
      data.energy.flatMap((row) =>
        row.teammate?.present ? [row.teammate.key] : []
      )
    ),
  ]
  return section(
    `How much Energy Recharge ${name} needs`,
    'what each rotation asks',
    `What each team's rotation asks of ${esc(name)}, line-up by line-up.${
      splitters.length
        ? ` The teammate that changes it the most: ${listText(splitters.map((key) => esc(charName(ctx, key))))}.`
        : ''
    }`,
    `${chart}${table}`
  )
}

interface PathPoint {
  pulls: number
  dps: number
  what: string
  team: PathTeam
}

function stepName(ctx: Ctx, step: PathStep) {
  return step.kind === 'character'
    ? consName(ctx, step.key, step.to)
    : `${ctx.catalog.weapon(step.key)} R${step.to}`
}

function pathPoints(ctx: Ctx, data: Takeaways, role: Role): PathPoint[] {
  const path = data.roles.find((r) => r.role === role)?.path
  if (!path) return []
  return [
    {
      pulls: path.start.pulls,
      dps: path.start.team.dps,
      what: 'Cheapest team',
      team: path.start.team,
    },
    ...path.steps.map((step) => ({
      pulls: step.total,
      dps: step.team.dps,
      what: stepName(ctx, step),
      team: step.team,
    })),
  ]
}

/** The best DPS a path reaches for a number of pulls */
const atPulls = (points: readonly PathPoint[], pulls: number) =>
  [...points].reverse().find((point) => point.pulls <= pulls)

/** For each number of pulls both paths reach: which role's best team is ahead */
function pathsLead(series: { role: Role; points: PathPoint[] }[]) {
  if (series.length !== 2) return ''
  const [a, b] = series
  const first = Math.max(a.points[0].pulls, b.points[0].pulls)
  const last = Math.min(
    a.points[a.points.length - 1].pulls,
    b.points[b.points.length - 1].pulls
  )
  const ahead: Record<string, number[]> = { [a.role]: [], [b.role]: [] }
  const level: number[] = []
  for (let pulls = first; pulls <= last; pulls++) {
    const pa = atPulls(a.points, pulls)
    const pb = atPulls(b.points, pulls)
    if (!pa || !pb) continue
    const gap = (pa.dps / pb.dps - 1) * 100
    if (Math.abs(gap) < 2) level.push(pulls)
    else ahead[gap > 0 ? a.role : b.role].push(pulls)
  }
  const said = [
    ...[a.role, b.role]
      .filter((role) => ahead[role].length)
      .map(
        (role) => `as ${role} at ${listText(ahead[role].map(String))} pulls`
      ),
    ...(level.length
      ? [`level (within 2%) at ${listText(level.map(String))}`]
      : []),
  ]
  return said.length
    ? ` For the same pulls, the best team is ahead ${listText(said)}.`
    : ''
}

function pathsSection(ctx: Ctx, data: Takeaways) {
  const name = charName(ctx, data.character)
  const series = ROLES.map((role) => ({
    role,
    points: pathPoints(ctx, data, role),
  })).filter((s) => s.points.length)
  if (!series.length) return ''
  const all = series.flatMap((s) => s.points)
  const minPulls = Math.min(...all.map((p) => p.pulls))
  const maxPulls = Math.max(...all.map((p) => p.pulls), minPulls + 1)
  const y = scale(
    all.map((p) => p.dps),
    true,
    4
  )
  const x = (pulls: number) =>
    ((pulls - minPulls) / (maxPulls - minPulls)) * 100
  const lines = series
    .map((s) => {
      const coords: string[] = []
      s.points.forEach((point, i) => {
        if (i)
          coords.push(
            `${x(point.pulls).toFixed(2)},${(100 - y.at(s.points[i - 1].dps)).toFixed(2)}`
          )
        coords.push(
          `${x(point.pulls).toFixed(2)},${(100 - y.at(point.dps)).toFixed(2)}`
        )
      })
      return `<polyline class="${roleCls(s.role)}" points="${coords.join(' ')}"/>`
    })
    .join('')
  const dots = series
    .flatMap((s) =>
      s.points.map(
        (point) =>
          `<span class="fdot ${roleCls(s.role)}" style="left:${pos(x(point.pulls))};bottom:${pos(y.at(point.dps))}" tabindex="0" data-tip="${esc(`${s.role} · ${pullsText(point.pulls)}: ${point.what}\n${num(point.dps)} DPS\n${teamText(ctx, point.team.keys, point.team.constellations)}`)}"></span>`
      )
    )
    .join('')
  const ends = series
    .map((s) => {
      const last = s.points[s.points.length - 1]
      return `<span class="plab" style="left:${pos(x(last.pulls))};bottom:${pos(y.at(last.dps))}">${esc(s.role)} ${compact(last.dps)}</span>`
    })
    .join('')
  const frame = `<div class="plot tall">${y.ticks
    .map(
      (tick) =>
        `<i class="hg${tick === 0 ? ' z' : ''}" style="bottom:${pos(y.at(tick))}"></i><span class="yl" style="bottom:${pos(y.at(tick))}">${esc(compact(tick))}</span>`
    )
    .join('')}${Array.from(
    { length: maxPulls - minPulls + 1 },
    (_, i) =>
      `<span class="xl" style="left:${pos(x(minPulls + i))}">${minPulls + i}</span>`
  ).join(
    ''
  )}<svg class="ln" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${lines}</svg>${dots}${ends}</div><div class="x-title">Pulls (${esc(name)} C0 counts 1)</div>`

  const lead = `The pull path of each role: from the cheapest team, the pull that adds the most per pull, one at a time.${pathsLead(series)}`
  const table = numbers(
    ['Role', 'Pulls', 'Pull', 'Team', 'DPS'],
    series.flatMap((s) =>
      s.points.map((point) => [
        esc(s.role),
        String(point.pulls),
        esc(point.what),
        esc(teamText(ctx, point.team.keys, point.team.constellations)),
        num(point.dps),
      ])
    )
  )
  return section(
    `${name} as DPS or as Support, pull by pull`,
    'best team for each budget',
    lead,
    `${roleKey(
      ctx,
      data.character,
      series.map((s) => s.role)
    )}${frame}${table}`
  )
}

/** What every number on the page takes as given: weapons, gear, talents, Energy Recharge, rotations */
function assumptionsSection(
  ctx: Ctx,
  data: Takeaways,
  options: TakeawaysOptions
) {
  const name = charName(ctx, data.character)
  const usual = data.weapons.map(
    (w) =>
      `<b>${esc(weaponName(ctx, w) ?? '')}</b> as ${esc(w.role)} (${w.teams} of ${plural(w.of, 'team')})`
  )
  const owned = data.weapons.length
    ? data.weapons.every((w) => w.hypothetical && w.refinement === 5)
    : false
  const seconds = (value: number) => `${value.toFixed(1)} s`
  const lengths = ROLES.flatMap((role) => {
    const list = data.rotations
      .filter((r) => r.role === role)
      .map((r) => r.seconds)
    return list.length
      ? [
          `<b>${range(list, seconds)}</b> as ${esc(role)} (${median(list).toFixed(1)} s in the middle, ${plural(list.length, 'line-up')})`,
        ]
      : []
  })
  const lines: [string, string][] = [
    [
      'Weapons',
      `${owned ? 'Every weapon that costs no pull is at R5, as if owned. ' : ''}${
        usual.length ? `${esc(name)} holds ${listText(usual)}. ` : ''
      }A signature is a pull: it takes that weapon's place, and each refinement counts one.`,
    ],
    ['Artifacts', gearText(options)],
    ['Talents', '10/10/10 for every member.'],
    [
      'Energy Recharge',
      "Every member reaches the Energy Recharge the team's rotation needs.",
    ],
    [
      'Rotation',
      `DPS is the damage of one rotation divided by its length${
        lengths.length ? `. The rotations last ${listText(lengths)}` : ''
      }. A longer rotation of the same actions gives a lower DPS.`,
    ],
  ]
  const list = `<dl class="assume">${lines
    .map(([term, text]) => `<div><dt>${esc(term)}</dt><dd>${text}</dd></div>`)
    .join('')}</dl>`
  const table = data.rotations.length
    ? numbers(
        ['Line-up', 'Role', 'Rotation'],
        [...data.rotations]
          .sort((a, b) => a.seconds - b.seconds)
          .map((r) => [
            esc(buildText(ctx, r.build)),
            esc(r.role),
            seconds(r.seconds),
          ]),
        "Every line-up's rotation"
      )
    : ''
  return `<section class="card assume-card"><div class="card-head"><h2>What the numbers assume</h2><span class="sub">the same for every team</span></div>${list}${table}</section>`
}

function footer(data: Takeaways) {
  return methodSection(
    [
      [
        'Copies',
        'Each constellation or signature refinement is added on its own, every other member as the team started',
      ],
      [
        'Pulls',
        'Each limited 5★ copy (C0 = 1) and each signature weapon refinement; standard and 4★ characters are free',
      ],
      [
        'Measured',
        data.since
          ? `Teams measured since ${esc(dayText(data.since))}, all on the same weapons and rules`
          : undefined,
      ],
    ],
    data.exportedAt
  )
}

const CSS = `
.view-static{padding-top:22px}
.tk-head{display:flex;gap:18px;align-items:center;flex-wrap:wrap;margin-top:6px}
.flist{list-style:none;margin:24px 0 8px;padding:0;display:grid;grid-template-columns:max-content minmax(0,1fr) max-content minmax(0,1fr);column-gap:44px;border-bottom:1px solid var(--line)}
.flist li{grid-column:span 2;display:grid;grid-template-columns:subgrid;column-gap:18px;align-items:baseline;padding:15px 0 17px;border-top:1px solid var(--line)}
.flist li:nth-child(-n+2){border-top-color:var(--line-strong)}
.ffig{font-size:22px;line-height:1.15;font-weight:760;letter-spacing:-.02em;font-variant-numeric:tabular-nums;white-space:nowrap}
.flist h3{margin:0 0 5px;font-size:15.5px;line-height:1.35;font-weight:680;letter-spacing:-.005em}
.flist p{margin:0;font-size:13px;line-height:1.55;color:var(--text-2);max-width:64ch}.flist p b{color:var(--text);font-weight:650}
.assume{margin:0 0 4px;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,440px),1fr));gap:14px 40px}
.assume>div{display:grid;grid-template-columns:124px minmax(0,1fr);gap:14px}
.assume dt{font-size:13px;font-weight:650}
.assume dd{margin:0;font-size:13px;line-height:1.5;color:var(--text-2)}.assume dd b{color:var(--text);font-weight:600}
.lead{margin:-4px 0 12px;color:var(--text-2);max-width:780px;line-height:1.55;font-size:13.5px}.lead b{color:var(--text)}
.legend i.round{border-radius:50%}.legend i.dps{background:var(--s1)}.legend i.sup{background:var(--s2)}
.legend i.miss{background:none;box-shadow:inset 0 0 0 2px var(--text-2)}
.legend i.sw{width:9px;height:9px;border-radius:2px;transform:rotate(45deg);background:var(--text-2)}
.dots{display:grid;gap:0;margin-top:12px}
.drow{display:grid;grid-template-columns:minmax(170px,240px) minmax(0,1fr) minmax(104px,auto);gap:14px;align-items:center;min-height:46px;border-bottom:1px solid var(--line)}
.drow:last-child{border-bottom:0}
.drow.axis{min-height:20px;border-bottom:0}
.dlabel,.dlabel .who{display:flex;gap:8px;align-items:center;font-size:13px;min-width:0}
.dlabel .dtext{display:flex;flex-direction:column;min-width:0}
.dlabel b{font-size:13.5px}.dlabel small{display:block;color:var(--text-2);font-size:11.5px;line-height:1.3}
.dlabel .pt+.pt{margin-left:-6px;box-shadow:0 0 0 2px var(--surface)}
.dlabel .off .pt{opacity:.35}
.dtrack{position:relative;height:30px}
.drow.axis .dtrack{height:16px}
.dtrack .g{position:absolute;top:0;bottom:0;width:1px;background:var(--line)}
.dtrack .g.z{background:var(--line-strong)}
.tick{position:absolute;top:0;transform:translateX(-50%);font-size:11px;color:var(--text-3);white-space:nowrap;font-variant-numeric:tabular-nums}
.drng{position:absolute;top:50%;height:2px;margin-top:-1px;background:var(--muted-mark);border-radius:1px}
.dot,.fdot{position:absolute;width:11px;height:11px;border-radius:50%;box-shadow:0 0 0 2px var(--surface)}
.dot{top:50%;margin:-5.5px 0 0 -5.5px}
.fdot{margin:0 0 -5.5px -5.5px}
.dot::after,.fdot::after{content:"";position:absolute;inset:-6px;border-radius:50%}
.dot.dps,.fdot.dps{background:var(--s1)}.dot.sup,.fdot.sup{background:var(--s2)}
.dot.miss,.fdot.miss{background:var(--surface)}
.dot.miss.dps,.fdot.miss.dps{box-shadow:inset 0 0 0 2px var(--s1),0 0 0 2px var(--surface)}
.dot.miss.sup,.fdot.miss.sup{box-shadow:inset 0 0 0 2px var(--s2),0 0 0 2px var(--surface)}
.dot.sw{border-radius:2px;transform:rotate(45deg) scale(.9)}
.dot:focus-visible,.fdot:focus-visible{outline:2px solid var(--text);outline-offset:2px}
.dval{font-size:12.5px;font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}
.dval small{display:block;color:var(--text-2);font-size:11px}
.panels{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:18px 28px;margin-top:10px}
.panel-title{font-size:13px;font-weight:650;margin-bottom:8px}.panel-title small{font-weight:500;color:var(--text-2);margin-left:4px}
.plot{position:relative;height:190px;margin:4px 8px 24px 46px}
.plot.tall{height:240px;margin-right:84px}
.plot .hg{position:absolute;left:0;right:0;height:1px;background:var(--line)}
.plot .hg.z{background:var(--line-strong)}
.plot .yl{position:absolute;right:calc(100% + 8px);transform:translateY(50%);font-size:11px;color:var(--text-3);white-space:nowrap;font-variant-numeric:tabular-nums}
.plot .xl{position:absolute;top:calc(100% + 6px);transform:translateX(-50%);font-size:11px;color:var(--text-3);font-variant-numeric:tabular-nums}
.x-title{text-align:center;font-size:12px;color:var(--text-2);margin-top:-2px}
.ln{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.ln polyline{fill:none;stroke-width:2;vector-effect:non-scaling-stroke;stroke-linejoin:round}
.ln .dps{stroke:var(--s1)}.ln .sup{stroke:var(--s2)}
.plab{position:absolute;transform:translate(10px,50%);font-size:12px;font-weight:650;white-space:nowrap;font-variant-numeric:tabular-nums}
.nums{margin-top:12px;font-size:12.5px}.nums summary{cursor:pointer;color:var(--text-2)}
.nums table{margin-top:8px}.nums td{padding:6px 10px;font-size:12.5px}
.holders-t td.hold{white-space:nowrap}.holders-t td.hold>*{vertical-align:middle;margin-right:8px}
.holders-t .who{display:inline-flex;gap:6px;align-items:center;font-weight:600}
.holders-t td.num small{display:block;font-size:11.5px}
@media (max-width:920px){.flist{grid-template-columns:max-content minmax(0,1fr)}.flist li:nth-child(2){border-top-color:var(--line)}}
@media (max-width:620px){.drow{grid-template-columns:minmax(0,1fr) auto;column-gap:10px;padding:6px 0}.drow .dlabel{grid-column:1/-1}.drow.axis>span{display:none}.plot.tall{margin-right:70px}.flist{grid-template-columns:minmax(0,1fr)}.flist li{grid-column:auto;display:block}.ffig{margin-bottom:6px}.assume>div{grid-template-columns:1fr;gap:2px}}
`

export function takeawaysReport(
  data: Takeaways,
  catalog: ReportCatalog,
  options: TakeawaysOptions = {}
) {
  const ctx: Ctx = { catalog, sheet: new IconSheet(options.icons) }
  const character = catalog.character(data.character)
  const found = findings(ctx, data)
  const sections = [
    copiesSection(ctx, data),
    shareSection(ctx, data),
    pathsSection(ctx, data),
    swapsSection(ctx, data),
    holdersSection(ctx, data),
    energySection(ctx, data),
  ].filter(Boolean)
  const body = `<div class="view-static">
<div class="tk-head">${portrait(ctx, data.character, { size: 'xl' })}<div><div class="kicker">Takeaways</div><h1>${esc(character.name)}</h1>
<div class="sub">${data.counts.lineups} line-ups tested, ${data.counts.comparisons} measured copy by copy${data.exportedAt ? ` · ${esc(dayText(data.exportedAt))}` : ''}</div>
${basisTags(options)}</div></div>
${found.length ? `<ol class="flist" aria-label="Findings">${found.map((f) => `<li><div class="ffig">${f.figure}</div><div><h3>${esc(f.head)}</h3><p>${f.text}</p></div></li>`).join('')}</ol>` : ''}
${assumptionsSection(ctx, data, options)}
${sections.join('\n')}
${footer(data)}
</div>`
  return page({
    title: `${character.name} takeaways · ${BRAND}`,
    kind: 'Takeaways',
    body,
    css: CSS,
    iconCss: ctx.sheet.css(),
    siblings: options.siblings,
    meta: { sheet: 'takeaways', character: character.name },
  })
}
