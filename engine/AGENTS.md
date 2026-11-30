# stellar-engine

The calculation engine behind Stellar Optimizer: the rotation simulator, energy and fight
models, team setup, and every optimizer. It has no UI. The site
([s-naveen/stellar-optimizer](https://github.com/s-naveen/stellar-optimizer)) includes this repo
as a git subtree at `engine/` and imports its packages by alias.

This file is the single place for how the repo works. Anything a contributor or agent must
know goes here. What changed goes in `CHANGELOG.md`.

## Packages

| Package | Alias | Holds |
| --- | --- | --- |
| `packages/sim` | `@genshin-optimizer/engine/sim` | Rotation text parser, simulator, reactions, ICD, character kits, weapon and set procs, templates (kit guide: `packages/sim/AGENTS.md`) |
| `packages/energy` | `@genshin-optimizer/engine/energy` | Energy recharge calculator (ERC rules), particle data, energy timeline |
| `packages/fight` | `@genshin-optimizer/engine/fight` | Stygian bosses, enemy presets, fight-time model |
| `packages/team` | `@genshin-optimizer/engine/team` | Team members and their calc data, item and rule conditionals, weapon candidates, the written rotation played on a team, rotation damage nodes |
| `packages/optimizers/team` | `@genshin-optimizer/engine/optimizers/team` | Team optimize: gear search, prefilter, runs, workers, sensitivity, result display data |
| `packages/optimizers/kqm` | `@genshin-optimizer/engine/optimizers/kqm` | KQM standard builds, investment, weapon sources, build workers |
| `packages/worker-env` | `@genshin-optimizer/engine/worker-env` | Dev-only worker setup every worker entry imports first; goes away once no engine module loads JSX |
| `packages/optimizers/rotation` | `@genshin-optimizer/engine/optimizers/rotation` | Rotation search, burst scenarios, constellation rotation hints |

Packages that will move here from the site's `libs/`: `common` (util, database, pipeline),
`data` (consts, stats, keymap, dm), `model` (good, schema, util, db), `calc` (wr-types, wr,
uidata), `formulas` (the formula half of sheets), and `optimizers/{character,theorycraft,upgrade}`
(solver, solver-tc, upopt). Until they move, packages import them from the site by their
`@genshin-optimizer/gi/*` and `@genshin-optimizer/common/*` aliases. Progress is tracked in
`CHANGELOG.md`.

## Dependency rules

1. A package imports only the packages listed for it in `tools/allowed-deps.json`, through their
   aliases. Never use a relative path into another package.
2. No import cycles, between packages or between files. `node tools/check.mjs` fails on both.
3. The engine never imports UI: no `react`, `@mui/*`, `@emotion/*`, `i18next`, or site UI
   libraries (`gi/ui`, `gi/page-*`, `gi/db-ui`, `common/ui`, `gi/svgicons`, `gi/i18n`,
   `gi/assets`). Biome blocks these.
4. Adding an npm dependency or a new allowed import needs a reason in the changelog entry.
   Prefer a small local function over a library.
5. A package's public API is the explicit export list in its `src/index.ts`. Export only what
   another package or the site uses. No `export *`.

## Code rules

- TypeScript strict, plus `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns`,
  `noFallthroughCasesInSwitch` and `noImplicitOverride`. No `any`, no `@ts-ignore`; use
  `unknown` and narrow. `@ts-expect-error` only with a reason after it.
- Pure functions by default. No module-level mutable state except explicit caches, which must
  be bounded or keyed by `WeakMap`.
- Deterministic: no `Date.now()` or `Math.random()` in calculations. Randomness goes through
  the seeded generator in `sim`.
- Workers: entry files are named `*.worker.ts` and hold only message handling. Pools and clients
  live in `*Pool.ts` or `*Client.ts`. Logic modules never import a pool, a client or a worker.
- Files stay under 800 lines. `tools/file-size-baseline.json` lists the older files that are
  still over; they may only shrink, and leave the list once they are under.
- Names: files `camelCase.ts`; kits `<CharacterKey>.ts`; types and interfaces `PascalCase`;
  constants `UPPER_SNAKE_CASE` only for fixed game values; no abbreviations a reader has to
  guess.
- No `console.log`, `info` or `debug` outside tests (env-gated report tests may print).
  `console.warn`/`error` only where an unexpected error is caught and the run carries on.
- No default exports, no enums (use `as const` objects or unions).

## Known debt

Shrink-only lists; a file leaves its list when it is fixed, and no file joins one:

- `tools/file-size-baseline.json`: files over 800 lines.
- `jsx` in `tsconfig.base.json`: only so the site's sheets (.tsx) compile while the engine is
  type-checked through them; goes with the sheets split. Engine files are never `.tsx`.
- The `noExplicitAny: off` override in `biome.json`: kit state is `any` in `sim/src/types.ts`
  (to be typed per kit through a `defineKit` helper that infers it from `init`), and sheet
  documents are read untyped in `team/src/itemConditionals.ts` (goes with the sheets split).

## Comments

Code explains itself through names and structure. Write a comment only for a reason the code
cannot show:
- a game rule or frame count and its source (game files, gcsim, kqmsim, KQM);
- a non-obvious performance choice;
- a trap that would otherwise come back.

Keep it to one short line. No narration of what the code does, no section banners, no
commented-out code, no change notes or dates, no TODOs (open an issue instead).
`tools/check.mjs` rejects banners, TODO, FIXME, HACK and XXX.

## Changelog

Every change adds one line at the top of `CHANGELOG.md`, in the same commit:

```
- 2026-11-30 23:10 +05:30 · pending · sim: what changed, in one sentence
```

- **Timestamp:** local time with its UTC offset.
- **Scope:** a package name, or `engine` for repo-wide changes.
- **Commit:** the line starts as `pending`. After committing, run
  `node tools/changelog.mjs stamp`. It finds the commit that added each pending line and writes
  its short id; the stamp rides along with the next commit.
- **After the subtree split:** ids recorded while the engine lived in the site refer to site
  commits. The split re-stamps them with `stamp --all`, which recomputes every id from the
  current repo's history.

`node tools/check.mjs` fails if:
- a line is malformed or out of order;
- an id does not match the commit that added its line;
- a committed line is still `pending` (other than in the latest commit);
- source files changed without a changelog line.

## Checks

From the engine root:

```
node tools/check.mjs                       dependencies, cycles, file sizes, source rules, changelog
npx biome check .                          lint and format
npx nx run-many -t typecheck --projects='engine-*' --parallel=1
npx nx run engine-sim:test -- --maxWorkers=1
```

Use Node 24 (`.nvmrc`); Node 26 replaces jsdom's `localStorage` and breaks tests. All of these
must pass before a commit. Run test projects one at a time with one worker: the
full suites are memory heavy.

## Tests

- Tests live in each package's `src/tests/` (fixtures in `src/tests/fixtures/`), or next to the
  file as `<name>.test.ts` for unit tests.
- Every bug fix comes with a test that fails without it. Every behaviour change updates or adds
  a test.
- Damage and timing fixtures record their source (game files, gcsim, kqmsim, or a KQM sheet)
  in the test name or the fixture.
- Snapshots are not used for numbers; assert the values with an explicit tolerance.

## Performance

The solvers' hot loops run on compiled formula graphs inside the engine. Keep boundaries
(site to engine, package to package) at setup time, never per candidate. Changes to `sim`,
`optimizers/*` search loops, or worker messaging report before/after timings on the fixed
fixtures in the changelog line.

## Commits

One-line conventional subject: `type(scope): summary`, with the scope being the package
(`feat(sim): …`, `fix(optimizers/kqm): …`, `refactor(engine): …`). No body bullets, no trailers.

## Sources and licence

Kit frame data and mechanics follow the game files first, then gcsim and kqmsim. Parts derive
from gcsim and Genshin Optimizer. The repo is licensed AGPL-3.0, with the Genshin Optimizer
notice kept in `LICENSE-GENSHIN-OPTIMIZER`.
