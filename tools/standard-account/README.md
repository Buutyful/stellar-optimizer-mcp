# Standard account

A generated account whose artifacts follow one standard, so that team tests compare kits, sets,
weapons and rotations instead of the luck of one inventory. Every set gets the same pieces (the
**base**); the optimizer picks from them as from any account.

## The standard: Good tier, a step above KQM Standards

**KQM Standards** (KQMS 3.0, [compendium.keqingmains.com](https://compendium.keqingmains.com/),
November 2026): 5★ artifacts at +20; 20 fixed rolls (2 of every substat) and 20 distributed rolls,
at most 2 of a substat per piece whose main stat is another; each roll at the average value
(CRIT Rate 3.31%, CRIT DMG 6.62%, ATK% 4.96%, ER 5.51%, EM 19.82, ...); a 4★ piece 0.8× and
2 rolls fewer. gcsim's substat optimizer uses the same defaults (20 liquid, 10 at most on one
stat, 2 fixed). KQM publishes no higher standard.

KQMS's rolls are fluid: they are spread as each character wants them, on pieces no game makes
(every set has 2 rolls of flat DEF, flat HP...). A real account holds fixed pieces. So the
standard here is the site's **Good** tier (KQM Theorycrafting, `KQM_TIERS.good`), which models
artifacts as the game makes them:

| | per 5★ piece | set of five |
| --- | --- | --- |
| Rolls | 4 lines + 5 upgrades = 9 | 45 |
| On wanted stats | 3 lines + 3 upgrades (flower: 4) | **31** |
| Elsewhere | the 4th line and its 2 upgrades (flower: 1) | 14 |

KQMS puts about 28 rolls on what a character uses (its 20 distributed and the fixed rolls of
those stats). Good puts 31, as a well-farmed account has: on a crit carry with a crit circlet
about 160 CRIT Value in substats (24 crit rolls), against at most 146 (22) in KQMS.

- **Roll values**: KQM's averages. A pair of rolls is the two middle roll sizes (their average is
  KQM's value); an odd count adds one middle roll, the upper and lower one in turn across the
  set. Every value is one the game can roll, so the site reads each piece back with no error and
  the same rolls.
- **Main stats**: 5★ +20 (4★ +16: 4 lines and 3 upgrades, all wanted; KQMS's 2 rolls fewer).

## The base

Each piece belongs to a **kit**, a kind of character. Its wanted lines are the kit's first three
stats that are not the piece's main stat; its wanted upgrades go where the kit says. The 4th line
is flat DEF (flat HP in DEF kits), which almost no one reads.

| Kit | Wanted lines | Upgrades | Sands | Circlet |
| --- | --- | --- | --- | --- |
| `critATK/cr`, `/cd` | CRIT Rate, CRIT DMG, ATK% (flat ATK) | CRIT Rate first, or CRIT DMG | ATK%, ER, EM | CR, CD, ATK% |
| `critHP/…` | CRIT Rate, CRIT DMG, HP% (flat HP) | as above | HP%, ER, EM | CR, CD, HP% |
| `critDEF/…` | CRIT Rate, CRIT DMG, DEF% (flat DEF) | as above | DEF%, ER | CR, CD, DEF% |
| `critEM/…` | CRIT Rate, CRIT DMG, EM (ATK%) | as above | EM, ATK%, ER | CR, CD, EM |
| `critER/cr`, `/cd`, `/mid`, `/er` | CRIT Rate, CRIT DMG, ER | on crit; or ER 2 or ER 4 in all | ATK%, HP%, DEF%, EM | — |
| `erATK/er`, `/stat` | ER, ATK%, flat ATK (CRIT Rate) | on ER, or on ATK% | ATK%, ER | ATK% |
| `erHP/…` | ER, HP%, flat HP (CRIT Rate) | on ER, or on HP% | HP%, ER | HP%, Healing |
| `erDEF/…` | ER, DEF%, flat DEF (CRIT Rate) | on ER, or on DEF% | DEF%, ER | DEF% |
| `erEM/…` | ER, EM, ATK% (CRIT Rate) | on ER, or on EM | EM, ER | EM |

Goblets: crit kits on their stat% and the 8 DMG Bonus goblets (critER on the DMG Bonus goblets),
utility kits on their stat%. The same piece from two kits is kept once: 213 pieces in all (19
flowers, 20 plumes, 44 sands, 22 circlets, 108 goblets). `generate.ts --base` lists them.

The optimizer mixes kits: CRIT Rate and CRIT DMG pieces to the ratio a character's weapon and kit
need, crit and ER pieces to reach an Energy Recharge minimum a roll at a time, a support's ER and
stat pieces.

## How it compares (`generate.ts --check`)

Best build per kind of character (simple damage formulas, the usual main stats), as a share of
the Good tier's best, which places every roll for that character:

| Kind of character | KQMS | Base | Great |
| --- | --- | --- | --- |
| ATK carry (CRIT Rate, CRIT DMG or ATK% weapon) | 92–93% | 99.7–100% | 112% |
| ATK carry, 140% / 180% / 220% ER | 95% / 94% / unreachable | 98.5–98.7% | 112–113% |
| HP carry (CRIT DMG, CRIT Rate weapon) | 93% | 98.7–100% | 112% |
| HP carry, 160% ER | 95% | 98.5% | 112% |
| DEF carry | 93% | 101.6% | 112% |
| Aggravate carry; EM crit carry | 94–95% | 99.3–99.8% | 111–112% |
| Reaction driver (EM), 160% ER | 95% | 98.4% | 103% |
| Supports: HP 200% / 230% ER, ATK 200%, DEF 160% | 94–95% (230%: unreachable) | 97.8–98.5% | 105–110% |

So the account sits **2.7–9% above KQMS** for every kind of character (where KQMS reaches the
Energy Recharge at all), within 2.2% of the Good tier. Known lean: DEF scalers read the flat DEF line of other kits' pieces (about +1.6%). The
test (`standard.test.ts`) keeps every kind between 97% and 102% of Good and above KQMS.

## The account

- **Every 5★ set** (48) gets the base's flowers, plumes, sands and circlets, **twice** (two
  members of a team can wear the same set and kit). The 4★ sets supports still wear, Instructor
  and The Exile, get the 4★ base.
- **Goblets** are all in one set, Lavawalker (its 2-piece is Pyro RES), **4 of each**: a 4-piece
  bonus needs 4 of the 5 pieces, so the goblet can always be the 5th, and a 2 + 2 build takes its
  goblet there too. This keeps the account to 10,936 artifacts instead of about 21,000. Builds
  show a Lavawalker goblet: it is the standard goblet.
- Every artifact is locked and unequipped. The solver drops pieces another one beats (the same
  pieces in other sets, the kits a character does not read), so the size costs little search time.

## Make it

```
npx vite-node --config tools/standard-account/vite.config.mts tools/standard-account/generate.ts -- \
  [--out reports/standard-account.json] [--with Database_1_….json] [--sets all|A,B] \
  [--four-star Instructor,TheExile|none] [--copies 2] [--goblet-copies 4] [--goblet-set Lavawalker] \
  [--base] [--check]
```

- `--with` takes the characters and weapons of a site export (not its artifacts): the same
  characters with standard artifacts. That file holds the user's account: keep it out of git
  (`reports/` is excluded on the user's machine).
- **Import it into an empty database** (the site's Database 2, 3 or 4), never over the user's
  own: an import replaces the artifacts not in the file. Team tests on it follow the house
  standard (talents 10/10/10, TC rotations, Full search; see the agent RUNBOOK); their sheets come
  from `tools/report/render.ts` with `--db` set to that database.

## Test

```
cd tools/standard-account && npx vitest run --config vitest.config.mts
```

Every piece's lines and rolls, the site reading each piece back as made, every set holding the
same pieces, and the comparison above.
