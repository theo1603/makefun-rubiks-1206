# Rubik's Cube Solver

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/theo1603/makefun-rubiks-1206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/theo1603/makefun-rubiks-1206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver for the [make.fun bounty "Build the best Rubik's Cube solver, 6 December 2026"](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206). It reads each cube's 54-letter facelet string and writes a short move sequence that solves it.

## How it works

A from-scratch two-phase solver (Kociemba-style), written for this entry:

- **Cubie model** — corners and edges with orientation, all 18 face-turn move tables derived from the six quarter-turns.
- **Phase 1** into the subgroup G1 (corner twist / edge flip / slice edges), guided by combined pruning tables (slice+flip, slice+twist).
- **Phase 2** inside G1 with the 10 G1 moves, guided by combined tables (slice+corner-perm, slice+edge-perm).
- **Iterative-deepening DFS** with a fixed node-count budget, run from both the cube and its inverse and under all three whole-cube axes (U/D, R/L, F/B), keeping the shortest solution found. All pruning tables are generated at start-up by BFS; nothing large is shipped.
- **Deterministic** — the budget is counted in nodes, never wall-clock time, so two runs write identical bytes.

See [STRATEGY.md](STRATEGY.md) for the full description.

## Run

Requires Node.js 22+, no dependencies, no network.

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

This reads every `<input>/<id>/cube.txt` and writes `<output>/<id>/solution.txt` (moves separated by spaces, e.g. `U' D2 B R B' …`), creating each output directory itself. All 10 instances are solved in one run.

## Practice results

Scored with the kit's scorer on the 10-cube practice set:

- **Score: 716,323 / 1,000,000** (house two-phase baseline: 564,967)
- Move counts: 19, 20, 19, 19, 19, 19, 20, 18, 19, 16 (mean 18.8; pars 16, 14, 15, 14, 16, 14, 16, 15, 15, 15)
- Runtime: ~27 s for the whole set (limit 60 s)
- Deterministic: two runs produce byte-identical outputs

## License

MIT — see [LICENSE](LICENSE).
