# Stellar Optimizer agent bridge (MCP)

Lets an AI agent (Claude Code, Codex, any MCP client) use Stellar Optimizer for you: you ask
"team optimize Mitya, Anastasya, Odette, Danica", the agent sets the team up in your open site tab
and you see it there.

```
agent ──stdio (MCP)──> tools/agent-mcp ──WebSocket 127.0.0.1:47821──> site tab (AgentBridge)
                                                                      runs gi/page-team/agent
                                                                      on your database
```

The work happens in the tab, on the data you see, with the site's own code: the server only
passes commands and returns a short summary to the agent.

## Use it

1. Start the site: `yarn nx serve frontend` and open http://localhost:4200. The bridge is on in
   development builds. On another build, set localStorage `agentBridge` to `1` (or to
   `ws://127.0.0.1:<port>`); `0` turns it off.
2. Claude Code: open this folder; `.mcp.json` registers the server (approve it when asked).
   Codex: add to `~/.codex/config.toml`:

   ```toml
   [mcp_servers.stellar-optimizer]
   command = "node"
   args = ["<this repo>/tools/agent-mcp/src/main.mts"]
   ```
3. Ask the agent. With an empty site, ask it to import your database export first (Settings ›
   Export on stellaroptimizer.com gives the file; keep it out of git).

Node 24 or later (it runs the TypeScript directly).

## Tools

| Tool | Does |
| --- | --- |
| `stellar_status` | Is a tab connected, its page, how much is in its database |
| `import_database` | Loads a GOOD file (site export or scanner) into the tab's database |
| `list_characters` | Your characters: level, constellation, talents, weapon, sets, main stats |
| `list_teams` | Your teams |
| `find_rotations` | Built-in rotation templates for a team |
| `open_team` | Creates the team with a template or a written rotation and shows its Team optimize page |
| `show_team` | Shows one of your teams |
| `team_options` | Reads or changes what Optimize gear does: members optimized, weapons too, artifacts of other characters, Energy Recharge minimums, a 4-piece set a member must wear |
| `set_character` | Changes a character's constellation, level or talents, for what-ifs ("with Anastasya C2"); your own characters only with `confirm: true`, after the agent asked you |
| `run_team_optimize` | Runs Optimize gear on the team's page, as its dialog's Start does, and returns the result |
| `team_results` | The team's latest result, or the progress of a run still going |

A result gives the team's damage and DPS before and after, and per member its share, weapon,
artifacts (set, main stat, substats, and `from`: who holds the piece now), final stats and unmet
requirements. Nothing is equipped: the result is on the page, with its Equip button.

The Team optimize page registers itself for the agent (`libs/gi/page-team/src/agent/teamOptPage.ts`)
while it shows a team; `run_team_optimize` opens the page when needed and starts its run there, so
leaving the page stops the run, as it does for a run started by hand. After a constellation change
it waits for the page to play the rotation again at the new constellations before it starts.

## Safety

The server listens on 127.0.0.1 only and accepts pages from `http://localhost:4200` and
`http://127.0.0.1:4200` (`STELLAR_AGENT_ORIGINS`, comma-separated, to change; `STELLAR_AGENT_PORT`
for the port). The last tab to connect is the one driven. `open_team` adds a team and never
changes your characters or gear; `set_character` changes one of your own characters only with
`confirm: true` (characters a team import added because you lack them need none);
`import_database` replaces data as the site's own import does. Nothing is equipped for you.
