# Site structure plan

Status: proposed 2026-12-01, not started. Follows the engine work (`docs/engine-repo-plan.md`):
the calculation engine is in `engine/`; this plan is for everything else (the app, its pages, the
shared UI, the datamine and the tools), so that where something lives can be read from its path.

## Today

| Part | Size | Problem |
|---|---|---|
| `libs/gi/page-team` | 236 files, 110,665 lines | Half the site in one library. `TeamOptimize/` is 132 files in one flat folder (Team optimize, KQM, the rotation writer, timeline, investments, versions, sharing, ER calculator, run hooks); 35 files are over 800 lines (`RotationWriter.tsx` 4,294, `TeamInvestment.tsx` 3,710, `KqmVersionList.tsx` 3,538, `TeamOptResults.tsx` 3,460). Also holds the old character display (`CharacterDisplay/`, 76 files, where most of the site's type errors are) |
| `libs/gi/ui` | 178 files, 32,348 lines | Shared components, mostly grouped by domain, but 16 loose components at `components/` root, domain logic in `util/` (`teamLink.ts` 1,137 lines: the team-link format), a 3,133-line `tests/teamOpt.test.ts` |
| `libs/gi/*` names | 25 libraries | Names don't say what a library is: `upopt`, `db-ui`, `assets-data`, `dm`, `char-cards`; pages, features, shared UI and build-time data all sit side by side |
| `libs/common/*` | 8 libraries | Fine as generic code; `localization` is assets only and `plugin` is the Nx plugin, which the names don't show |
| `tools/` | 8 folders | Cloudflare workers (`enka-worker`, `feedback-worker`), data generators (`dump-import`, `enka`, `stygian`, `seo-builds`) and release scripts (`site`, `scripts`) side by side |
| Root | | `migrations.json` (a finished Nx migration), `babel.config.json` (check if still needed), no map of the repo |
| Type errors | page-team 38, gi/ui 3, frontend 3 | Old: `CharacterDisplay/Tabs/TabOptimize`, char-cards' `import.meta.glob` typing, `App.scss`, `WeaponLevelSelect` |
| Checks | | The engine has `engine/tools/check.mjs` (layers, file sizes, comments); the site has none |

## Target

```
apps/frontend/            the site shell: routes, header, footer, banners, error pages
libs/
  pages/                  one library per route, lazy-loaded: home, characters, artifacts,
                          weapons, teams, team, archive, doc, scanner, settings, tools
  features/               the big areas a page is made of, each its own library:
    team-optimize/        Team optimize tab: run dialog, results, inspector
    kqm/                  KQM tab: steps, choosers, rankings, versions, investments, sharing
    rotation/             rotation writer, attack editor, timeline, compare, rotation search
    energy/               ER calculator
    enemy/                enemy setup, fight model, Stygian presets
    character-display/    the character page's tabs (overview, talents, optimize, theorycraft)
  ui/                     shared components by domain (artifact, weapon, character, team,
                          database, enemy, build card); no domain logic
  sheets/                 the display halves of the sheets (formulas are in engine/)
  app-data/               db-ui, i18n, localization, theme, assets, svgicons, char-cards
  datamine/               build-time only: dm, dm-localization, pipeline, assets-data
  common/                 generic React and UI code (no game knowledge)
engine/                   the calculation engine (done)
tools/
  workers/                enka, feedback (Cloudflare)
  data/                   dump-import, enka data, stygian, seo-builds
  release/                deploy, leak scan, publish, feedback viewer
docs/                     plans, specs, and the repo map (ARCHITECTURE.md)
```

The aliases (`@genshin-optimizer/gi/…`) stay where renaming them buys nothing; libraries that move
keep their alias unless the name is the problem (`upopt`, `db-ui`), as the engine move did.

### Rules (checked, like the engine's)

- Layers: `apps` → `pages` → `features` → `ui` → `app-data`, `common`, `engine`. Nothing
  imports a page; a feature imports no other feature (shared parts move down to `ui`); `ui`
  holds no domain logic (it moves to the engine or a feature).
- Files under 800 lines, with a shrink-only baseline for today's big ones.
- Folders by feature, not by kind; components `PascalCase.tsx`, hooks `useThing.ts`, the rest
  `camelCase.ts`; tests next to their code; no scratch tests in the tree (`zz*` files).
- One map of the repo, `docs/ARCHITECTURE.md`, kept current by the check (every library listed).

## Phases

Each step is moves and import rewrites done by codemod, checked before the next: the type checks
stay at today's counts or lower, all 18 suites pass, the browser smoke gives the same team DPS,
the production build's lazy chunks stay the same set, and `git log --follow` keeps each file's
history (moves are `git mv`).

| # | Phase | What | Effort | Risk |
|---|---|---|---|---|
| 0 | Map and rules | `docs/ARCHITECTURE.md`; a site `tools/check.mjs` with the layer rules and the size baseline (failing nothing new) | small | none |
| 1 | Housekeeping | `tools/` in workers/data/release; `migrations.json` removed, `babel.config.json` removed if nothing uses it; `zz*` scratch tests out; the 44 old type errors fixed | small | low |
| 2 | page-team in folders | `TeamOptimize/` by feature (`teamOptimize/`, `kqm/`, `rotation/`, `investment/`, `versions/`, `energy/`, `share/`, `shared/`), `CharacterDisplay/` as is; no file content changes | medium | conflicts with work in progress (see below) |
| 3 | Feature libraries | each page-team folder becomes `libs/features/*` once it has no cycles with the others; `page-team` keeps the page and its routes | medium | low after phase 2 |
| 4 | Shared UI tidy | loose `gi/ui` components into their domain folders; `teamLink.ts` to the engine (it is a data format) or its own library; the big test split by area | small | low |
| 5 | Library groups | `pages/`, `app-data/`, `datamine/` folders; `upopt` and `db-ui` get names that say what they are | small | low |
| 6 | Big files | the 35 files over 800 lines split, largest first, each with its own visual check (screenshots before and after) | large, ongoing | per file |

Phases 0, 1, 4 and 5 can go any time. Phases 2 and 3 move the files other sessions edit every
day, so they go in one short window: the other sessions are told first, merge or park their work,
and get a script that moves their changes to the new paths. Phase 6 happens file by file, when the
session that owns that screen isn't changing it.

## Before starting

- The engine branch (`refactor/teamopt-engine`) goes to main first: it moved many of the same files.
- Open branches and the main checkout's uncommitted work edit files this plan moves; they land or
  are parked before phase 2.
- Decide: feature folders inside page-team only (phase 2), or separate libraries too (phase 3).
