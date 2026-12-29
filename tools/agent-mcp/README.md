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
3. Ask the agent. With an empty site (`stellar_status` says so), ask it to import your database
   export first (Settings › Export on stellaroptimizer.com gives the file; keep it out of git).

Node 24 or later (it runs the TypeScript directly).

[RUNBOOK.md](RUNBOOK.md) is for the agent: how to set a team up and run team tests well, from
what earlier sessions learned.

Several agent sessions can be open at once (Claude Code in two folders, Claude Code and Codex):
each starts its own server, the first one owns the port and the others pass their calls through
it, so they all drive the same tab. When the first session ends, another one takes the port over
and the tab connects to it on its own. `stellar_status` shows which role a session's server has.

Use the site in a regular browser (Chrome, Edge, Firefox). The Claude desktop app's browser pane
blocks the workers Team optimize starts from its own worker, so a run cannot work there; a tab in
the pane does not take over from one in a regular browser, and `run_team_optimize` says so
before it starts.

## Tools

| Tool | Does |
| --- | --- |
| `stellar_status` | Is a tab connected, its page, how much is in its database |
| `import_database` | Loads a GOOD file (site export or scanner) into the tab's database |
| `list_characters` | Your characters: level, constellation, talents, weapon, sets, main stats |
| `list_teams` | Your teams |
| `list_weapons` | Your weapons with their ids, who holds each, and which ones the agent added |
| `add_weapon` | Adds a hypothetical weapon (unequipped) for a what-if ("with an R1 Staff of Homa") |
| `remove_weapon` | Removes a weapon the agent added (or all of them); one of yours only with `confirm: true`, never an equipped one |
| `find_rotations` | Built-in rotation templates for a team; without one for exactly that team, how each member plays in the templates |
| `check_rotation` | Plays a written rotation in the simulator and says what does not work (unreadable steps, failed actions, waits), without creating a team |
| `search_rotations` | Searches the best rotations for a team from nothing, as the site's Search rotations window does: with the team's settings and builds from the inventory, best first; nothing of the team changes |
| `open_team` | Creates the team with a template or a written rotation and shows its Team optimize page |
| `show_team` | Shows one of your teams |
| `team_options` | Reads or changes what Optimize gear does: members optimized, weapons too and which ones each member may get (`memberWeapons`: its own, any, only some, all but some), artifacts of other characters, Energy Recharge minimums, a 4-piece set a member must wear, whether Cryo Resonance counts (`cryoResonance`). It also shows the written rotation and the ER calculator's working (`energyBreakdown`) |
| `set_character` | Changes a character's constellation, level or talents, for what-ifs ("with Anastasya C2"); your own characters only with `confirm: true`, after the agent asked you |
| `run_team_optimize` | Runs Optimize gear on the team's page, as its dialog's Start does, and returns the result (`label` names the scenario; `onUnreachable: "relax"` lowers an Energy Recharge minimum no build reaches and runs again; `cache`: `"use"`, `"refresh"` or `"off"`, see below) |
| `team_results` | The team's latest result, or the progress of a run still going |
| `compare_runs` | The results seen so far, compact, the best one marked, and what differs between the ones asked for |
| `run_investment` | Runs the Investment comparison under the team's result: for each budget of pulls (a constellation or a signature refinement each), the best ways to spend it, by team DPS |
| `investment_results` | The team's Investment comparison as its page shows it, or its progress |
| `clear_cache` | Empties Team optimize's cache: kept results, the build library and kept solves (the Run history stays) |
| `export_runs` | Writes the Run history to a `.json` file, as Run history › Export JSON does, and returns only a summary (path, size, run and comparison ids): the file the sheets are rendered from. It holds your account data: keep it out of git |

A result gives the team's damage and DPS before and after, and per member its share, weapon,
artifact sets and main stats (`movedFrom`: the pieces it takes from another character or the
inventory), final stats and unmet requirements, with notes that say what anything unusual means
(`ownWeaponNotAllowed`: its weapon was left out for it, so the run had to replace it...).
`setPlacement` flags a damage dealer wearing a team-buff set that a member dealing less could hold,
and whether a Full run of the team has tried it out of that set (`untested`, `beaten`, `held`).
`detail: "full"` adds every piece's substats. Nothing is equipped: the result is on the page,
with its Equip button.

A team's page keeps only its latest result, so the agent keeps each result it sees (compact, with
the settings and constellations it was found with; the latest 100, in the browser's localStorage
`agentRuns`, which the Run history page exports as a JSON file and imports back) for
`compare_runs`. Team optimize improves one member at a time, so a run can settle
below a team another run found, even one with more rules: the best run is the best team known.

Team optimize caches its work in the browser's IndexedDB (`stellar-opt-cache`, apart from the
site's database):
- **Results**, kept per question: the members, their gear and characters, the settings, the
  rotation and the engine's code. Asking the same question again returns the result found before
  at once, with `cache.hit: "exact"` and the earlier `runId`.
- **A library of builds** earlier runs found, 30 per character. A new question starts from the
  best of two warm starts when it beats the members' own builds: the earlier run sharing the most
  members (`start.from: "team"`), or each member's build found in the most alike context
  (`"members"`). A warm start meets every member's minimums. The result's `start` says which, for
  whom, and the damage it began at; a run never ends below a warm start (`kind: "cold"` is the
  members' own gear, which a result can end below when that gear misses a minimum).
- **The solves** of each member's problem, the latest 2,000, so a worker started later (after a
  reload or a pause) does not search them again. While the bridge is connected, the worker itself
  stays warm for 15 minutes between runs (2 otherwise).

`cache: "refresh"` searches again, still from earlier builds; `cache: "off"` is a cold reference
run from the members' own gear, reading nothing cached. The page shows "From cache · found …" or
"Started from earlier builds: …" under a result, and the Run history page has **Clear optimizer
cache** next to Export and Import, as `clear_cache` does.

**Cryo Resonance** (+15% CRIT Rate against an enemy with a Cryo aura) is left out of a team
`open_team` makes with two or more Electro members: they use up the aura, though the simulator
still finds it up on about half the hits. It is a setting of the team's rotation
(`RotationTimingSettings.noCryoResonance`), so Team optimize, the rotation search and the DPS on
the page all follow it. `cryoResonance: true` (`open_team`, `team_options`) counts it; teams made
before keep what they had until `team_options` changes it.

**Importing** follows the site's Upload card: a kind the file has none of (a scan of artifacts
only) is left as it is, a file that lacks more than half of the gear here removes nothing, and
`keepEquipped` leaves gear on whoever wears it. The answer counts what was new, changed and removed.

`energyBreakdown` (in `team_options`) is the ER calculator's working with the weapons the members
hold now, member by member: the target, which Burst sets it (the first one of a fight that starts
with no energy, the tightest one in the rotation, or the rotation's average), Bursts per rotation
and the energy they spend, particle energy at 100% ER by source (its own, each teammate's,
Favonius, the enemies, Electro resonance), flat energy, and its Skill uses. A run works the
targets out again for the weapons each build holds.

When no build reaches a minimum, the run's error says what each member needs and reaches
(`requirementsUnmet`), with an `alternative`: the Energy Recharge minimums lowered to what was
reached, as a `team_options` call (energy becomes manual). `run_team_optimize` with
`onUnreachable: "relax"` applies it and runs once more, saying so in `relaxed`. Minimums set by
hand on a member's Optimize tab other than Energy Recharge are only reported: the user changes
them on the page.

`run_investment` needs a Team optimize result on the team's page: the Investment comparison
shows under it once its other builds are ranked, registers itself for the agent
(`libs/gi/page-team/src/agent/investmentPanel.ts`), and is set to the options given, so the user
sees them. Its plan is kept only while the page shows the same result.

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
`add_weapon` adds an unequipped weapon, remembered as the agent's (localStorage
`agentWeapons_<database>`) so `remove_weapon` takes it away without touching yours;
`import_database` replaces data as the site's own import does. Nothing is equipped for you.

Another session's server joins the bridge with a WebSocket subprotocol and no Origin header; a
browser always sends an Origin, so no page can pose as one.
