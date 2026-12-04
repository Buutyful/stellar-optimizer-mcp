import { readFile, stat } from 'node:fs/promises'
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
  { name: 'stellar-optimizer', version: '0.1.0' },
  {
    instructions: `Drives the user's Stellar Optimizer tab (a Genshin Impact build and team optimizer) so results show on their screen. Typical flow for "team optimize A B C D": list_characters to see what the user owns and how it is built, find_rotations for the team, then open_team with the best exact-team template (or a rotation you write). The team opens on its Team optimize page in the user's tab. Report what the tools return, including warnings and members the user does not own; never invent damage numbers. ${ROTATION_FORMAT}`,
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
      "Whether the user's Stellar Optimizer tab is connected, the page it shows, and how much is in its database (characters, weapons, artifacts, teams). Call it first when unsure the site is open.",
    inputSchema: {},
  },
  async () => {
    const connection = bridge.status()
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
      "Loads a GOOD file into the user's Stellar Optimizer: an export of their database from the site (Settings › Export) or a scanner's file. It merges into the active database as the site's own import does: by default artifacts and weapons missing from the file are removed and characters missing from it are kept. It changes the user's saved data, so ask the user first when the site already has data (see stellar_status).",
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
          'Keep artifacts and weapons that are not in the file (default false)'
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
  'find_rotations',
  {
    title: 'Find rotation templates',
    description:
      'Built-in rotation templates (from KQM guides and community calcs, each checked in the simulator) for a team: those written for exactly these members first (exactTeam: true), then those sharing the most members. Each has its rotation text, opener, length in seconds and source.',
    inputSchema: { members },
    annotations: { readOnlyHint: true },
  },
  async (args) => run('find_rotations', args)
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

await server.connect(new StdioServerTransport())

const shutdown = () => {
  bridge.close()
  process.exit(0)
}
process.stdin.on('close', shutdown)
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
