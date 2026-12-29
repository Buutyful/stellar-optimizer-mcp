import { readFile, stat, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { BridgeError, startBridge } from './bridge.mts'

/**
 * Stellar Optimizer's MCP server: an AI agent (Claude Code, Codex…) drives the user's open
 * Stellar Optimizer tab through it. The tab does the work on the user's own data and shows it;
 * the tools return a short summary for the agent. Run: `node tools/agent-mcp/src/main.mts`.
 */
const port = Number(process.env['STELLAR_AGENT_PORT'] ?? 47821)
const origins = (
  process.env['STELLAR_AGENT_ORIGINS'] ??
  'http://localhost:4200,http://127.0.0.1:4200'
)
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)

const bridge = startBridge({
  host: '127.0.0.1',
  port,
  origins,
  connectWaitMs: 12_000,
})

const ROTATION_FORMAT = `Rotation text format (the site's simulator): steps separated by "->", each starting with the member's name (character key, or a nickname such as Tsaritsa for Anastasya) followed by actions: E tapped Skill, hE held Skill, Q Burst, N1-N6 a Normal Attack string of that many hits, CA Charged Attack, P plunge, D dash, J jump, W1.5 wait 1.5 s, 2[N5 D] a group repeated, E?/Q? only when ready. A trailing "-> Name" with no actions marks where the rotation loops. Example: "Mitya E -> Danica Q -> Odette E E -> Tsaritsa hE Q 2[N5 D] N3 D E E E -> Mitya".`

const server = new McpServer(
  { name: 'stellar-optimizer', version: '0.6.0' },
  {
    instructions: `Drives the user's Stellar Optimizer tab (a Genshin Impact build and team optimizer) so results show on their screen. Typical flow for "team optimize A B C D": stellar_status (an empty database needs import_database first), list_characters to see what the user owns and how it is built, find_rotations for the team, open_team with the best exact-team template (or a rotation you write and check with check_rotation first), search_rotations to look for a stronger one with the user's own gear, then run_team_optimize, which runs Optimize gear on the team's page and returns each member's best weapon and artifacts from the user's inventory with the team's DPS. Change what is optimized with team_options before running (members, weapons and which weapons each member may get, minimum Energy Recharge, a set a member must wear); try a weapon the user lacks with add_weapon (and remove_weapon after), and other constellations, levels or talents with set_character (ask the user first for their own characters). Every result is kept: give runs a label and compare scenarios with compare_runs, which also names the best team found (one run can beat another with fewer rules: report the best). team_options also shows the written rotation and how the ER calculator reaches each member's Energy Recharge target (energyBreakdown). A run no build can satisfy returns requirementsUnmet with an alternative (the reachable Energy Recharge as a team_options call): propose it, or pass onUnreachable "relax". Which extra pulls (constellations, signature refinements) are worth it: run_investment after run_team_optimize. Report what the tools return, including warnings, notes, unmet requirements and members the user does not own; never invent damage numbers. ${ROTATION_FORMAT}`,
  }
)

type ToolResult = {
  content: { type: 'text'; text: string }[]
  isError?: boolean
}

async function run(
  command: string,
  args: Record<string, unknown>,
  timeoutMs = 30_000
): Promise<ToolResult> {
  try {
    const value = await bridge.call(command, args, timeoutMs)
    return { content: [{ type: 'text', text: JSON.stringify(value) }] }
  } catch (error) {
    const text =
      error instanceof BridgeError
        ? error.message
        : `Unexpected error: ${error instanceof Error ? error.message : String(error)}`
    return { content: [{ type: 'text', text }], isError: true }
  }
}

const members = z
  .array(z.string())
  .min(1)
  .max(4)
  .describe(
    'Character keys or names, e.g. ["Mitya", "Anastasya", "Odette", "Danica"]'
  )

server.registerTool(
  'stellar_status',
  {
    title: 'Stellar Optimizer status',
    description:
      "Whether the user's Stellar Optimizer tab is connected (and in which browser: Team optimize cannot run in the Claude app's browser pane), the page it shows, and how much is in its database (characters, weapons, artifacts, teams), with a hint when it is empty. Several agent sessions share the tab: the first one's server owns the bridge (role hub), the others pass their calls through it (role relay). Call it first when unsure the site is open.",
    inputSchema: {},
  },
  async () => {
    const connection = await bridge.status()
    if (!connection.tabConnected)
      return {
        content: [{ type: 'text', text: JSON.stringify({ connection }) }],
      }
    const site = await run('status', {})
    if (site.isError) return site
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            connection,
            site: JSON.parse(site.content[0].text),
          }),
        },
      ],
    }
  }
)

const MAX_IMPORT_BYTES = 15 * 1024 * 1024

server.registerTool(
  'import_database',
  {
    title: 'Import a database file',
    description:
      "Loads a GOOD file into the user's Stellar Optimizer: an export of their database from the site (Settings › Export) or a scanner's file. It merges into the active database as the site's own import does: by default artifacts and weapons missing from the file are removed (unless the file lacks more than half of them: a partial inventory, whose others are kept) and characters missing from it are kept. A kind the file has none of (a scan of artifacts only) is left as it is. It changes the user's saved data, so ask the user first when the site already has data (see stellar_status).",
    inputSchema: {
      path: z
        .string()
        .describe(
          'The .json file, absolute or relative to the folder the agent runs in'
        ),
      keepItemsNotInFile: z
        .boolean()
        .optional()
        .describe(
          'Keep artifacts and weapons that are not in the file (default: false, true for a partial inventory)'
        ),
      keepEquipped: z
        .boolean()
        .optional()
        .describe(
          'Gear stays on whoever wears it here, whatever the file says (default false: the file says who wears what, unless it names nobody)'
        ),
      keepCharactersNotInFile: z
        .boolean()
        .optional()
        .describe('Keep characters that are not in the file (default true)'),
    },
    annotations: { destructiveHint: true },
  },
  async ({ path, ...options }) => {
    const file = resolve(path)
    const fail = (text: string): ToolResult => ({
      content: [{ type: 'text', text }],
      isError: true,
    })
    if (!file.toLowerCase().endsWith('.json'))
      return fail('Only .json files can be imported')
    let data: unknown
    try {
      if ((await stat(file)).size > MAX_IMPORT_BYTES)
        return fail('The file is larger than 15 MB')
      data = JSON.parse(await readFile(file, 'utf8'))
    } catch (error) {
      return fail(
        `Could not read ${file}: ${error instanceof Error ? error.message : String(error)}`
      )
    }
    return run('import_database', { data, ...options }, 120_000)
  }
)

server.registerTool(
  'list_characters',
  {
    title: "List the user's characters",
    description:
      "The user's characters as saved in Stellar Optimizer: level, constellation, talents, equipped weapon, equipped artifact sets and main stats. Give keys to see only those (a key the user does not own comes back with owned: false).",
    inputSchema: { keys: members.optional() },
    annotations: { readOnlyHint: true },
  },
  async ({ keys }) => run('list_characters', keys ? { keys } : {})
)

server.registerTool(
  'list_teams',
  {
    title: "List the user's teams",
    description:
      'The teams saved in Stellar Optimizer, most recently edited first: id, name, members.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  async () => run('list_teams', {})
)

server.registerTool(
  'list_weapons',
  {
    title: "List the user's weapons",
    description:
      "The weapons in the user's Stellar Optimizer inventory, with ids (team_options memberWeapons and remove_weapon take them), level, refinement, who holds each (heldBy) and whether it is a hypothetical one the agent added. 4★ and up by default.",
    inputSchema: {
      member: z
        .string()
        .optional()
        .describe('Only the weapons this character can wield'),
      type: z
        .enum(['sword', 'claymore', 'polearm', 'bow', 'catalyst'])
        .optional(),
      key: z.string().optional().describe('Only copies of this weapon key'),
      minRarity: z
        .number()
        .int()
        .min(1)
        .max(5)
        .optional()
        .describe('Lowest rarity listed (default 4)'),
      hypotheticalOnly: z
        .boolean()
        .optional()
        .describe('Only the weapons the agent added'),
    },
    annotations: { readOnlyHint: true },
  },
  async (args) => run('list_weapons', args)
)

server.registerTool(
  'add_weapon',
  {
    title: 'Add a hypothetical weapon',
    description:
      "Adds a weapon to the user's inventory, unequipped, for what-ifs (\"with an R1 Staff of Homa\"): a run with optimizeWeapons on can then give it to a member, or team_options memberWeapons can make a member use only it. The agent's weapons are marked hypothetical in results and remove_weapon takes them away without touching the user's own. Remove them once the what-if is answered.",
    inputSchema: {
      key: z.string().describe('Weapon key, e.g. "StaffOfHoma"'),
      level: z.number().int().min(1).max(90).optional().describe('Default 90'),
      refinement: z
        .number()
        .int()
        .min(1)
        .max(5)
        .optional()
        .describe('Default 1'),
    },
  },
  async (args) => run('add_weapon', args)
)

server.registerTool(
  'remove_weapon',
  {
    title: 'Remove a weapon',
    description:
      "Removes a weapon from the user's inventory: a hypothetical one the agent added (no confirm needed), or all of them with allHypothetical. Nothing else changes. A weapon of the user's own needs confirm: true, after asking the user. An equipped weapon is never removed.",
    inputSchema: {
      weaponId: z
        .string()
        .optional()
        .describe('An id from list_weapons or add_weapon'),
      allHypothetical: z
        .boolean()
        .optional()
        .describe('Remove every weapon the agent added'),
      confirm: z
        .boolean()
        .optional()
        .describe(
          'true once the user agreed to remove one of their own weapons'
        ),
    },
    annotations: { destructiveHint: true },
  },
  async (args) => run('remove_weapon', args)
)

server.registerTool(
  'find_rotations',
  {
    title: 'Find rotation templates',
    description:
      "Built-in rotation templates (from KQM guides and community calcs, each checked in the simulator) for a team: those written for exactly these members first (exactTeam: true), then those sharing the most members. Each has its rotation text, opener, length in seconds and source. Without one for exactly this team it also gives each member's parts (how it plays as main DPS or support in the templates, whether the simulator has its kit) to write one from; check what you write with check_rotation.",
    inputSchema: { members },
    annotations: { readOnlyHint: true },
  },
  async (args) => run('find_rotations', args)
)

server.registerTool(
  'check_rotation',
  {
    title: 'Check a written rotation',
    description: `Plays a rotation in the site's simulator for a team, as the site does before it uses one, without creating a team: whether it plays cleanly (ok), the steps it could not read, actions that failed (an action the member cannot do then, a Burst without its Energy...), members the simulator has no kit for, waits of half a second or more (an action not ready yet), its length, each member's actions and field time, and the actions as they played. It uses the user's constellations and equipped weapons and sets unless constellations are given. Check a rotation you wrote before open_team. ${ROTATION_FORMAT}`,
    inputSchema: {
      members,
      rotation: z.string().describe('Rotation text'),
      opener: z
        .string()
        .optional()
        .describe('The first rotation, when it differs from the loop'),
      constellations: z
        .record(z.string(), z.number().int().min(0).max(6))
        .optional()
        .describe(
          'Constellations to play at instead of the user\'s, e.g. {"Mitya": 2}'
        ),
    },
    annotations: { readOnlyHint: true },
  },
  async (args) => run('check_rotation', args, 60_000)
)

server.registerTool(
  'search_rotations',
  {
    title: 'Search rotations',
    description:
      "Searches the best rotations for a team from nothing, as the site's Search rotations window does: it plays thousands of them with the team's settings (team_options: weapons, required sets, Energy Recharge) and finds builds from the user's inventory for the best few. Each has its text, opener, length, DPS with those builds and the Energy Recharge it needs; written is the team's own rotation, when it has one. Nothing of the team changes: to use one, look at it as a player would, check_rotation, then open_team and run_team_optimize. It cannot run in the Claude app's browser pane.",
    inputSchema: {
      teamId: z.string().describe('A teamId from list_teams or open_team'),
      mainDps: z
        .string()
        .optional()
        .describe(
          "Who is on the field (default: the written rotation's main DPS)"
        ),
      seconds: z
        .number()
        .int()
        .min(10)
        .max(900)
        .optional()
        .describe(
          'How long to search once it has first builds (default 120); the first and last builds take longer on top'
        ),
      longestSeconds: z
        .number()
        .int()
        .min(8)
        .max(60)
        .optional()
        .describe('The longest a rotation may be (default 25)'),
      top: z
        .number()
        .int()
        .min(1)
        .max(10)
        .optional()
        .describe('Rotations returned, best first (default 5)'),
    },
    annotations: { readOnlyHint: true },
  },
  async (args) =>
    run('search_rotations', args, ((args.seconds ?? 120) + 420) * 1000)
)

const cryoResonance = z
  .boolean()
  .optional()
  .describe(
    "Whether the team's rotation counts Cryo Resonance (+15% CRIT Rate against an enemy with a Cryo aura). With two Electro members it is left out unless this is true: they use up the aura, though the simulator still finds it up on many hits"
  )

server.registerTool(
  'open_team',
  {
    title: 'Open a team in Stellar Optimizer',
    description: `Creates a new team in the user's Stellar Optimizer (their own characters, with the weapons and artifacts they have equipped; nothing of theirs is changed) with a rotation, and shows its Team optimize page in their tab. The rotation is the exact-team template by default; pass templateId to pick one from find_rotations, or rotation (and opener) to use your own text. The first member of a template (or of members, with your own rotation) starts on field. ${ROTATION_FORMAT}`,
    inputSchema: {
      members,
      templateId: z
        .string()
        .optional()
        .describe(
          'A templateId from find_rotations (its members must be this team)'
        ),
      rotation: z
        .string()
        .optional()
        .describe('Rotation text, instead of a template'),
      opener: z
        .string()
        .optional()
        .describe('The first rotation, when it differs from the loop'),
      name: z
        .string()
        .optional()
        .describe("The team's name (60 characters at most)"),
      show: z
        .boolean()
        .optional()
        .describe('Show the team in the tab (default true)'),
      cryoResonance,
    },
  },
  async (args) => run('open_team', args, 180_000)
)

server.registerTool(
  'show_team',
  {
    title: 'Show a team',
    description:
      "Shows one of the user's teams in their tab, on its Team optimize page by default.",
    inputSchema: {
      teamId: z.string().describe('A teamId from list_teams or open_team'),
      tab: z
        .string()
        .optional()
        .describe('The team page\'s tab, "optimize" by default'),
    },
  },
  async (args) => run('show_team', args)
)

const teamId = z.string().describe('A teamId from list_teams or open_team')
const detail = z
  .enum(['compact', 'full'])
  .optional()
  .describe(
    "compact (default): sets and main stats per member; full: also every artifact's substats"
  )

server.registerTool(
  'team_options',
  {
    title: 'Team optimize settings',
    description:
      'Reads a team\'s Optimize gear settings and changes the ones given: which members are optimized (the others keep their current build), whether weapons are chosen too and which weapons each member may get, whether artifacts equipped on characters outside the team may be taken, Energy Recharge minimums, a 4-piece set a member must wear, the lowest artifact level taken (16 for 4★ sets), and whether Cryo Resonance counts. Energy "auto" works each minimum out from the rotation; giving minEnergyRecharge switches to "manual". Its weapons field says, per member, what weapon it can end up with. It also returns the team\'s written rotation and energyBreakdown: the ER calculator\'s working with the weapons held now, per member (the target and which Burst sets it, Bursts per rotation and the energy they spend, particle energy at 100% ER by source, flat energy, Skill uses). Call it with only teamId to read the settings.',
    inputSchema: {
      teamId,
      optimize: members
        .optional()
        .describe('The members to optimize; the others keep their build'),
      optimizeWeapons: z
        .boolean()
        .optional()
        .describe(
          "Also choose each optimized member's weapon from the inventory"
        ),
      memberWeapons: z
        .record(
          z.string(),
          z.union([
            z.enum(['own', 'any']),
            z.object({ only: z.array(z.string()).min(1) }).strict(),
            z.object({ exclude: z.array(z.string()).min(1) }).strict(),
          ])
        )
        .optional()
        .describe(
          'Per member, the weapons it may get when optimizeWeapons is on: "own" keeps its weapon (its artifacts are still optimized), "any" allows every weapon allowed for the team, {"exclude": [...]} those but the ones named, {"only": [...]} only the ones named (even a weapon the team leaves out, such as a 3★), with weapon ids (list_weapons) or keys (every copy), e.g. {"Danica": "own", "Mitya": {"only": ["StaffOfHoma"]}}. A member left with no allowed weapon keeps its own.'
        ),
      useOtherCharacters: z
        .boolean()
        .optional()
        .describe(
          'Also take artifacts equipped on characters outside the team'
        ),
      minArtifactLevel: z
        .number()
        .int()
        .min(0)
        .max(20)
        .optional()
        .describe(
          'Lowest artifact level the optimizer takes (default 20). 4★ pieces stop at 16, so a 4★ set such as Instructor needs 16 or it fails with setRulesUnmet'
        ),
      energy: z
        .enum(['auto', 'manual'])
        .optional()
        .describe(
          'Energy Recharge minimums: worked out from the rotation (auto) or set by hand (manual)'
        ),
      minEnergyRecharge: z
        .record(z.string(), z.number())
        .optional()
        .describe(
          'Manual minimum Energy Recharge per member, in percent, e.g. {"Mitya": 160}; 100 or less removes it'
        ),
      requireSet: z
        .record(z.string(), z.string().nullable())
        .optional()
        .describe(
          'Make a member wear 4 pieces of one artifact set (its key, e.g. {"Danica": "HeartOfTheFurnace"}); null allows any sets again (and clears set rules made by hand on the page)'
        ),
      cryoResonance,
    },
  },
  async (args) => run('team_options', args, 60_000)
)

server.registerTool(
  'set_character',
  {
    title: "Change a character's constellation, level or talents",
    description:
      "Changes a character's constellation, level or talent levels in the user's Stellar Optimizer, for what-ifs such as \"with Anastasya C2\". Every team that plays the character with its own gear uses the change (an open Team optimize page plays its rotation again at a new constellation; run_team_optimize waits for that). The user's own characters are their saved account data: ask the user before changing one, then pass confirm: true (characters a team import added because the user lacks them need no confirm). It returns the values before, to put them back later.",
    inputSchema: {
      character: z.string().describe('Character key or name, e.g. "Anastasya"'),
      constellation: z.number().int().min(0).max(6).optional(),
      level: z
        .number()
        .int()
        .min(1)
        .max(90)
        .optional()
        .describe('Character level (its ascension follows)'),
      talents: z
        .object({
          auto: z.number().int().min(1).max(10).optional(),
          skill: z.number().int().min(1).max(10).optional(),
          burst: z.number().int().min(1).max(10).optional(),
        })
        .optional()
        .describe('Base talent levels, without constellation bonuses'),
      confirm: z
        .boolean()
        .optional()
        .describe(
          "true once the user agreed to change their own character's saved data"
        ),
    },
  },
  async (args) => run('set_character', args)
)

server.registerTool(
  'run_team_optimize',
  {
    title: 'Run Team optimize',
    description:
      'Runs Optimize gear for a team in the user\'s tab (opening its Team optimize page), with its saved settings (see team_options), and waits for the result: the team\'s damage and DPS before and after, and per member its damage share, chosen weapon, artifact sets and main stats (movedFrom: the pieces it takes from another character or the inventory), final stats and any unmet requirement, with notes that explain anything unusual. setPlacement flags a member dealing 10% or more of the damage in a team-buff set (Furnace, Noblesse, TotM, VV) that a member dealing less could hold: untested (run it again with the set moved before reporting), beaten (report the run named in tried) or held. detail "full" adds every piece\'s substats. Nothing is equipped: the user sees the result on the page and equips it there. Each result is kept with a runId for compare_runs. When no build reaches a minimum, the error gives requirementsUnmet (needs and reaches) and an alternative: the Energy Recharge minimums lowered to what was reached, as a team_options call. It cannot run in the Claude app\'s browser pane. A long run comes back as "running": call team_results later. Runs are cached: the same question as an earlier run (same members, gear, settings, rotation and engine) returns that result at once, with cache.hit "exact" and the earlier runId; a new question starts from builds earlier runs found when they beat the members\' own (start: kind "warm", from "team" or "members", and the members given earlier builds) and never ends below that start. Cached and warm-started numbers are as good as a fresh run\'s.',
    inputSchema: {
      teamId,
      label: z
        .string()
        .optional()
        .describe(
          'A name for this scenario in compare_runs, e.g. "Furnace on Danica"'
        ),
      detail,
      onUnreachable: z
        .enum(['stop', 'relax'])
        .optional()
        .describe(
          'When no build meets an Energy Recharge minimum: "stop" (default) returns requirementsUnmet with an alternative (the reachable ER as a team_options call); "relax" applies it (energy becomes manual) and runs once more'
        ),
      cache: z
        .enum(['use', 'refresh', 'off'])
        .optional()
        .describe(
          '"use" (default): the result found before for the same question, else a search from the best earlier builds; "refresh": search again, still from earlier builds when they are better; "off": a cold reference run from the members\' own gear, with no cached result, earlier build or kept solve'
        ),
      waitSeconds: z
        .number()
        .optional()
        .describe(
          'How long to wait for the result (default 240, at most 1200)'
        ),
    },
  },
  async (args) =>
    run('run_team_optimize', args, ((args.waitSeconds ?? 240) + 60) * 1000)
)

server.registerTool(
  'team_results',
  {
    title: 'Team optimize result',
    description:
      "A team's latest Optimize gear result, in the same form as run_team_optimize returns it (kept for compare_runs), or the progress of a run still going.",
    inputSchema: { teamId, detail },
    annotations: { readOnlyHint: true },
  },
  async (args) => run('team_results', args, 60_000)
)

server.registerTool(
  'compare_runs',
  {
    title: 'Compare Team optimize results',
    description:
      "The Team optimize results kept so far (each run_team_optimize or team_results result; the latest 100 are kept and the latest 40 listed, older ones by runIds), compact: label, settings and constellations it was found with, team DPS, and per member DPS, weapon, sets, main stats and Energy Recharge; the best one marked and how far each is from it. With runIds (2 to 6), also what differs between them, member by member and in their settings. A team's page keeps only its latest result: this is how to compare scenarios.",
    inputSchema: {
      teamId: z.string().optional().describe("Only this team's runs"),
      runIds: z
        .array(z.string())
        .optional()
        .describe('Only these runs, e.g. ["r3", "r5"]'),
    },
    annotations: { readOnlyHint: true },
  },
  async (args) => run('compare_runs', args)
)

const investmentView = {
  top: z
    .number()
    .int()
    .min(1)
    .max(5)
    .optional()
    .describe('Paths shown per pull budget, best first (default 3)'),
  detail: z
    .enum(['compact', 'full'])
    .optional()
    .describe(
      '"full" adds each path\'s rotation text and every single pull on its own (each constellation and refinement)'
    ),
}

server.registerTool(
  'run_investment',
  {
    title: 'Run Investment comparison',
    description:
      "Runs the Investment comparison under a team's Team optimize result in the user's tab (call run_team_optimize first) and waits for it: which extra pulls raise the team's DPS most. A pull is one constellation or one signature-weapon refinement. For each budget from 1 pull up, the best ways to spend exactly that many (upgrade, team DPS, gain in percent and per pull, rotation adapted to the new constellation, requirementsUnmet when the path misses an Energy Recharge minimum, energyRechargeLowered when it lowers a member's Energy Recharge target), plus bestPerPull. Every member keeps the artifacts and weapon the Team optimize result found: a path with energyRechargeLowered can gain much more in a Team optimize run at those constellations (the kept artifacts still carry the old target), so confirm it with run_team_optimize before ranking it. The options are shown on the page. It cannot run in the Claude app's browser pane. A long comparison comes back as \"running\": call investment_results later.",
    inputSchema: {
      teamId,
      budget: z
        .union([z.number().int().min(1).max(44), z.literal('all')])
        .optional()
        .describe(
          'Pulls to compare up to (default: the page\'s choice, 3), or "all" for every pull there is room for (slow with many members)'
        ),
      members: z
        .array(z.string())
        .optional()
        .describe(
          "The members whose pulls are compared (default: the page's choice, the pullable 5★)"
        ),
      signatures: z
        .boolean()
        .optional()
        .describe('Count signature weapon refinements as pulls (default true)'),
      fourStars: z
        .boolean()
        .optional()
        .describe(
          'Count 4★ constellations too (default off unless a 4★ is in members)'
        ),
      autoAdapt: z
        .boolean()
        .optional()
        .describe(
          'Let the rotation adapt to a new constellation (default true)'
        ),
      every: z
        .boolean()
        .optional()
        .describe(
          'Work out every set of copies up to the budget, none skipped, and keep them all in the Run history (the Team builder sheet reads them). Each set is the damage formulas on the hits already played (tens of milliseconds); only a copy that changes the rotation itself (more Bursts from its Energy, an extra hit) is played, once, and reused in every set with it (two members with signatures at budget 4: 70 sets)'
        ),
      ...investmentView,
      waitSeconds: z
        .number()
        .optional()
        .describe('How long to wait for it (default 300, at most 1200)'),
    },
  },
  async (args) =>
    run('run_investment', args, ((args.waitSeconds ?? 300) + 90) * 1000)
)

server.registerTool(
  'clear_cache',
  {
    title: 'Clear the Team optimize cache',
    description:
      'Empties the site\'s Team optimize cache: the results kept per question, the library of builds earlier runs found (where warm starts come from) and the solves kept between runs. The Run history (compare_runs) stays. Rarely needed: run_team_optimize with cache "off" makes one cold reference run instead.',
    inputSchema: {},
    annotations: { destructiveHint: true },
  },
  async () => run('clear_cache', {})
)

server.registerTool(
  'export_runs',
  {
    title: 'Export the Run history to a file',
    description:
      "Writes the Run history to a JSON file on this machine, as Run history › Export JSON does (every run and comparison the site keeps, with the shown database's team records): the file TheSheetMan's sheets are rendered from. Only a summary comes back (path, size, the run and comparison ids), not the file's content. The file holds the user's account data: keep it out of git.",
    inputSchema: {
      path: z
        .string()
        .describe(
          'Where to write it, a .json path (relative paths start from the folder the server runs in)'
        ),
      overwrite: z
        .boolean()
        .optional()
        .describe('Replace a file already there (default false)'),
    },
  },
  async ({ path, overwrite }) => {
    const target = resolve(path)
    if (!/\.json$/i.test(target))
      return {
        content: [{ type: 'text', text: 'path: a .json file' }],
        isError: true,
      }
    if (!overwrite && (await stat(target).catch(() => undefined)))
      return {
        content: [
          {
            type: 'text',
            text: `${target} already exists: pass overwrite: true to replace it`,
          },
        ],
        isError: true,
      }
    try {
      const text = String(await bridge.call('export_runs', {}, 60_000))
      const data = JSON.parse(text) as {
        runs?: { runId: string }[]
        comparisons?: { id: string }[]
      }
      await writeFile(target, text, 'utf8')
      const ids = (list: { id: string }[] = []) =>
        list.length ? `${list[0].id}–${list[list.length - 1].id}` : 'none'
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              path: target,
              bytes: Buffer.byteLength(text),
              runs: data.runs?.length ?? 0,
              runIds: ids(data.runs?.map((run) => ({ id: run.runId }))),
              comparisons: data.comparisons?.length ?? 0,
              comparisonIds: ids(data.comparisons),
            }),
          },
        ],
      }
    } catch (error) {
      const text =
        error instanceof BridgeError
          ? error.message
          : `Unexpected error: ${error instanceof Error ? error.message : String(error)}`
      return { content: [{ type: 'text', text }], isError: true }
    }
  }
)

server.registerTool(
  'investment_results',
  {
    title: 'Investment comparison result',
    description:
      "A team's Investment comparison as its page shows it, in the same form as run_investment returns it, or its progress while it runs. It is kept while the page shows the same Team optimize result.",
    inputSchema: { teamId, ...investmentView },
    annotations: { readOnlyHint: true },
  },
  async (args) => run('investment_results', args, 60_000)
)

await server.connect(new StdioServerTransport())

const shutdown = () => {
  bridge.close()
  process.exit(0)
}
process.stdin.on('close', shutdown)
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
