# rubiks-solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Bangzo1708/rubiks-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Bangzo1708/rubiks-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A fast Rubik's Cube 3x3x3 solver written from scratch for the make.fun
["Build the best Rubik's Cube solver, 29 November 2026"](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
bounty ($175 USDC). It implements Herbert Kociemba's two-phase algorithm in
plain TypeScript with no dependencies: phase 1 drives the cube into the
subgroup `<U, D, R2, F2, L2, B2>`, phase 2 finishes inside it. Both phases are
iterative-deepening depth-first searches guided by pruning tables built
deterministically at startup, and the search keeps going after its first
solution until a fixed node budget is spent, so it returns the shortest
solution it can find within that budget. The search counts nodes, never the
clock, so two runs on the same set write identical bytes.

Practice score: **658.015 / 1.000.000** (solutions close to par — scrambles of
16–18 moves, solutions at or just above par).

## Run it

```sh
node main.ts
```

`main.ts` reads `/input/<id>/cube.txt` (or `MAKEFUN_INPUT_DIR`) — a 54-letter
facelet string in Kociemba order — and writes `/output/<id>/solution.txt` (or
`MAKEFUN_OUTPUT_DIR`), one line of space-separated moves in the half-turn
metric.

## Bounty

- Competition: https://make.fun/bounty/rubiks-cube-solver-01-run-20261129
- Owner: Bangzo1708
- Referral: https://make.fun/r/dkj7ja9h (referral_code: dkj7ja9h)

---

<sub>Entered on [make.fun](https://make.fun/?ref=dkj7ja9h&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
