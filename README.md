# make.fun Rubik's Cube solver — step 1 skeleton

Bounty: [Build the best Rubik's Cube solver, 29 November 2026](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
— $175 total, 50 paid places, 1st $35. Deadline **2026-12-02 12:00 UTC
(20:00 Beijing)**. Final set drawn from drand round 34470012.

## Confirmed spec (from the kit)

- `main.ts` at repo root; grader runs `node /bot/main.ts` (Node 22), no
  installs, JS/TS only, repo ≤ 1 MiB, 60 s wall for 10 cubes, 1 CPU / 512 MB.
- Input `/input/<id>/cube.txt`, output `/output/<id>/solution.txt` (UTF-8,
  ≤ 1,024 bytes, whitespace-separated moves). Env overrides:
  `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` (starter uses the same).
- `cube.txt`: 54-letter facelet string, Kociemba order, faces U,R,F,D,L,B.
  Solved = `UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB`.
- Moves `U U2 U'` etc., half-turn metric. Bad token = unanswered.
- Scoring per cube: solved = `200 + 800·min(1, par/moves)²`, par = scramble
  length − 2 (14–16); unsolved = 0. Reward needs a score **strictly above**
  the house baseline, two-phase 1.0.0.
- Two runs must write identical bytes — no wall-clock cutoffs, no randomness.

## Step 1 contents

- `main.ts` — cube model (facelet ↔ cubie, 18 moves, same tables as the
  kit's `cube.mjs` checker contract), I/O loop, and the **two-phase
  solver** (step 2): deterministic Kociemba search, branch and bound —
  phase 1 by iterative deepening on d1 to H, phase 2 by iterative
  deepening from its own lower bound, 15M-node budget per cube. Pruning
  tables are generated at runtime from compact move tables (no embedded
  tables). Short scrambles are still solved optimally (4/6/7 moves).
- `test/harness.mjs` — model unit tests + end-to-end on 3 known scrambles
  + practice-set format/budget check.
- `LICENSE` — MIT.

## Run

```sh
node test/harness.mjs            # full step-1 verification
# practice set by hand:
mkdir -p out && MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Step 1 results (2026-12-01)

- All harness checks pass. 3 test cubes solved optimally (4/6/7 moves,
  400/556/608 pts vs par 2/4/5), byte-identical across two runs.
- Practice set: 10/10 well-formed outputs, 14.2 s total (< 60 s), but
  0/10 solved — expected: 16–18 move scrambles exceed the placeholder's
  depth-12 cap. Step 2 (two-phase solver) is required to score.

## Step 2 results (2026-12-01)

- All harness checks pass. 3 test cubes solved (4/7 moves optimal, sexy
  4-move in 4), byte-identical across two runs.
- Practice set: **10/10 solved, 16–21 moves, score 6,539/10,000**
  (i001 16 moves/813 pts, i005 19/767, i008 19/699; worst i004/i002/i010
  21 moves). Whole run ~9 s (< 60 s), two full runs byte-identical.
- House baseline two-phase 1.0.0 run on the same practice set: 5,650
  (all 21–22 moves). **Step 2 beats it by 889 points.**
- Budget note: 1M nodes/cube left 2 cubes unsolved; 5M gave 6,378;
  15M gave 6,539; 30M gave 6,623 in 13.3 s — diminishing returns, so
  15M is the shipped setting (margin over a slower grader's 60 s wall).
