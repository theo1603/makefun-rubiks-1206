# Strategy

## Goal

Solve each of 10 scrambled cubes (16–18 random face turns) in as few moves as
possible. Score per cube is 200 if solved plus 800·(par/moves)², where
par = scramble length − 2 (14–16), so a 19-move answer on a par-16 cube scores
~767 while a 16-move answer scores 1000. Every move saved matters, and a
solved cube is worth far more than an unsolved one — so the solver must never
fail to find a solution, then keep shortening it.

## Model

The cube is a cubie model: 8 corners (permutation + twist) and 12 edges
(permutation + flip). All 18 face-turn move tables are built from the six
quarter-turns, so the tables are provably consistent with the kit's move
definitions (verified by differential testing against the kit's `cube.mjs` on
random move sequences).

## Two-phase search

- **Phase 1** reaches the subgroup G1 (all corners untwisted, all edges
  unflipped, slice edges in the slice). Coordinates: corner twist (3⁷),
  edge flip (2¹¹), slice-edge position (C(12,4)). Pruning uses two combined
  tables built by BFS at start-up: slice+flip and slice+twist, which together
  bound the remaining phase-1 depth much tighter than either alone.
- **Phase 2** stays inside G1 using only the 10 G1 moves (quarter/half turns
  of U and D, half turns of R, L, F, B). Coordinates: corner permutation,
  edge permutation, slice permutation. Pruning again uses two combined tables:
  slice+corner-perm and slice+edge-perm.
- The search is iterative-deepening DFS over phase-1 depth, running the
  phase-2 search at every G1 node, in an anytime style: it keeps the best
  solution found and only looks for shorter ones.

## Diversity: inverse + three axes

One search rarely finds the shortest answer, so each cube is attacked several
ways and the shortest result wins:

- **Forward and inverse.** Solving the inverse cube and inverting its
  solution gives a different, often shorter, answer for the same cube.
- **Three whole-cube axes.** The same search is run with the phase-1 axis on
  U/D, R/L, and F/B (a physical rotation of the cube before solving, mapped
  back afterwards). Each axis explores a different part of the search space.
- **Budget split.** Each cube gets 60M nodes, split evenly across the three
  axes; within an axis, 55% goes to the forward search and the rest to the
  inverse (plus any forward leftover). Once a 16-move solution is found, the
  remaining axes are skipped — 16 is already at or near par, and the time is
  better spent on the next cube.

## Determinism and limits

The budget is counted in search nodes, never in wall-clock time, and there is
no randomness, no network, and no clock read anywhere in the solver — so two
runs on the same input write identical bytes. All pruning tables are generated
at start-up by BFS (about 0.6 s); the shipped file is ~25 KiB, far under the
1 MiB repo limit. The whole 10-cube practice set runs in ~27 s, inside the
60 s wall limit.

## Measured results (practice set)

Score **716,323** vs the house two-phase baseline's 564,967. Move counts
19, 20, 19, 19, 19, 19, 20, 18, 19, 16 (mean 18.8). The main tuning findings
along the way: the slice+twist table was the single biggest gain (+~20k);
three axes beat one (+~13k at the same total budget); dynamic move ordering
and a single-pass (non-iterative-deepening) search both tested worse and were
dropped; and the score saturates around 60M nodes per cube, so extra budget
beyond that buys nothing.
