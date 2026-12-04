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

## Safety

The server listens on 127.0.0.1 only and accepts pages from `http://localhost:4200` and
`http://127.0.0.1:4200` (`STELLAR_AGENT_ORIGINS`, comma-separated, to change; `STELLAR_AGENT_PORT`
for the port). The last tab to connect is the one driven. `open_team` adds a team and never
changes your characters or gear; `import_database` replaces data as the site's own import does.
