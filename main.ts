// main.ts — make.fun Rubik's Cube solver bounty (rubiks-cube-solver-01-run-20261129)
// STEP 2 SOLVER. Deterministic Kociemba two-phase solver, branch and bound:
// phase 1 by iterative deepening on d1 to H = <U,D,R2,L2,F2,B2>, phase 2 by
// iterative deepening from its own lower bound, keeping the shortest
// solution found within a fixed 15M-node budget per cube. Pruning tables
// (slice+flip, slice+twist, corner-perm+middle, UD-edge-perm+middle) are
// generated at runtime from compact move tables — no embedded tables.
// Practice set (2026-12-01): 10/10 solved, 16-21 moves, score 6,539/10,000
// vs house baseline two-phase 1.0.0 at 5,650; whole run ~9 s (< 60 s).
//
// Confirmed spec (from the kit, /c/rubiks-cube-solver-01-run-20261129/kit):
// - Node 22 runs `node /bot/main.ts` at the repo root; JS/TS only, nothing
//   installed; repo <= 1 MiB; 60 s wall for a set of 10 cubes; 1 CPU, 512 MB.
// - Input:  /input/<id>/cube.txt  (MAKEFUN_INPUT_DIR, default /input)
//   Output: /output/<id>/solution.txt (MAKEFUN_OUTPUT_DIR, default /output),
//   UTF-8, <= 1,024 bytes, moves separated by whitespace.
// - cube.txt: 54-letter facelet string, Kociemba order, faces U,R,F,D,L,B.
//   Solved = UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB.
// - Moves: face letter + '' | '2' | '\'' (half-turn metric, each counts 1).
//   A token that is no move leaves the instance unanswered.
// - Scoring per cube: solved = 200 + 800 * min(1, par/moves)^2, par = L-2
//   (scramble length L is 16-18, so par is 14-16); unsolved = 0.
// - Two executions must write the same bytes: no wall-clock cutoffs, no
//   randomness — the search below is bounded by a fixed NODE budget.
// - Deadline: 2026-12-02 12:00 UTC (20:00 Beijing). $175 total, 50 places,
//   1st $35. Reward needs a score strictly above the house two-phase 1.0.0.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// ---------------------------------------------------------------- cube model
// Move/permutation tables are the checker's own contract: the kit's
// generator/subject/cube.mjs (ported from cubejs 1.3.2, MIT). Using the same
// tables is what makes our moves mean the same thing as the checker's.

const FACES = 'URFDLB';

const [URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB] = [0, 1, 2, 3, 4, 5, 6, 7];
const [UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

const f = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET: number[][] = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

interface MoveDef { cp: number[]; co: number[]; ep: number[]; eo: number[]; }

/** The six face turns as cubie permutations/orientations (cubejs Cube.moves). */
const BASIC: MoveDef[] = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

export class Cube {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
  constructor(o?: Cube) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone(): Cube { return new Cube(this); }
  cornerMultiply(m: MoveDef): Cube {
    const cp = new Array<number>(8);
    const co = new Array<number>(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    this.cp = cp; this.co = co;
    return this;
  }
  edgeMultiply(m: MoveDef): Cube {
    const ep = new Array<number>(12);
    const eo = new Array<number>(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.ep = ep; this.eo = eo;
    return this;
  }
  /** Applies move number m (face x 3 + power: 0 quarter, 1 half, 2 counter-quarter). */
  turn(m: number): Cube {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }
  apply(moves: number[]): Cube { for (const m of moves) this.turn(m); return this; }
  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets(): string {
    const out = new Array<string>(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++)
      out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++)
      out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
  static fromFacelets(s: string): Cube | null {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set<number>();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j; c.co[i] = ori;
    }
    const seenE = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j; c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

/** The name of move number m: U, U2, U', R, ... */
export const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

/** A move string (whitespace-separated) as move numbers, or null on a bad token. */
export function parseMoves(text: string): number[] | null {
  const out: number[] = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const m = /^([URFDLB])([2']?)$/.exec(tok);
    if (m === null) return null;
    out.push(FACES.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2));
  }
  return out;
}

export const inverseMove = (m: number): number => {
  const p = m % 3;
  return m - p + (p === 1 ? 1 : p === 0 ? 2 : 0);
};

const OPPOSITE = [3, 4, 5, 0, 1, 2]; // U<->D, R<->L, F<->B in FACES order

// ---------------------------------------------------------- two-phase solver
// Kociemba two-phase solver (step 2). Phase 1 reaches H = <U,D,R2,L2,F2,B2>
// (twist 0, flip 0, slice = SLICE_GOAL); phase 2 solves inside H with the
// 10 moves U,U2,U',D,D2,D',R2,L2,F2,B2. Pruning tables are generated at
// runtime from compact move tables — no embedded tables. Search is bounded
// by fixed NODE budgets, never wall time, so two runs write identical bytes.

const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
// Slice coordinate: colex rank of the 4 middle-edge positions. Solved cube
// has middle edges at positions 8,9,10,11 -> rank 494 (not 0).
const SLICE_GOAL = 494;
const MAX_PHASE1 = 12;

const BINOM: number[][] = [];
for (let n = 0; n <= 12; n++) {
  const row: number[] = [0, 0, 0, 0, 0];
  BINOM.push(row);
}
for (let n = 0; n <= 12; n++) {
  BINOM[n][0] = 1;
  for (let k = 1; k <= 4 && k <= n; k++) BINOM[n][k] = BINOM[n - 1][k - 1] + BINOM[n - 1][k];
}

interface Budget { nodes: number; }

function permIndex(p: number[]): number {
  let idx = 0;
  const n = p.length;
  for (let i = 0; i < n - 1; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx = idx * (n - i) + c;
  }
  return idx;
}

function permFromIndex(idx: number, n: number): number[] {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out: number[] = [];
  let rest = idx;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const k = (rest / f) | 0;
    rest -= k * f;
    out.push(avail.splice(k, 1)[0]);
  }
  return out;
}

function twistOf(c: Cube): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + c.co[i];
  return t;
}

function flipOf(c: Cube): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + c.eo[i];
  return f;
}

function sliceOf(c: Cube): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(i);
  return BINOM[pos[0]][1] + BINOM[pos[1]][2] + BINOM[pos[2]][3] + BINOM[pos[3]][4];
}

function decodeTwist(t: number): number[] {
  const co = [0, 0, 0, 0, 0, 0, 0, 0];
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; t = (t / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}

function decodeFlip(f: number): number[] {
  const eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f % 2; f = (f / 2) | 0; sum += eo[i]; }
  eo[11] = sum % 2;
  return eo;
}

function decodeSlice(s: number): number[] {
  let rem = s;
  let p3 = 11;
  while (BINOM[p3][4] > rem) p3--;
  rem -= BINOM[p3][4];
  let p2 = p3 - 1;
  while (BINOM[p2][3] > rem) p2--;
  rem -= BINOM[p2][3];
  let p1 = p2 - 1;
  while (BINOM[p1][2] > rem) p1--;
  rem -= BINOM[p1][2];
  let p0 = p1 - 1;
  while (p0 > 0 && BINOM[p0][1] > rem) p0--;
  const pos = [p0, p1, p2, p3];
  const ep = new Array<number>(12);
  let mi = 0;
  let ui = 0;
  for (let i = 0; i < 12; i++) {
    if (mi < 4 && pos[mi] === i) { ep[i] = 8 + mi; mi++; }
    else { ep[i] = ui; ui++; }
  }
  return ep;
}

// Phase-2 restricted move permutations: for each of the 10 phase-2 moves,
// the permutation (as "from" indices) restricted to corners (8), UD edges
// (8) and middle edges (4). Computed once from the basic face tables.
const P2_CP_PERM: number[][] = [];
const P2_EPUD_PERM: number[][] = [];
const P2_EPM_PERM: number[][] = [];
for (const mv of P2_MOVES) {
  const face = (mv / 3) | 0;
  const power = mv % 3;
  let cp = [0, 1, 2, 3, 4, 5, 6, 7];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  for (let k = 0; k <= power; k++) {
    cp = BASIC[face].cp.map((from) => cp[from]);
    ep = BASIC[face].ep.map((from) => ep[from]);
  }
  P2_CP_PERM.push(cp);
  P2_EPUD_PERM.push(ep.slice(0, 8));
  P2_EPM_PERM.push(ep.slice(8, 12).map((e) => e - 8));
}

function applyPerm(perm: number[], facePerm: number[]): number[] {
  const out = new Array<number>(perm.length);
  for (let to = 0; to < perm.length; to++) out[to] = perm[facePerm[to]];
  return out;
}

// --- move tables + pruning tables (generated once, at first solve) ---
let twistMove: Uint16Array = new Uint16Array(0);
let flipMove: Uint16Array = new Uint16Array(0);
let sliceMove: Uint16Array = new Uint16Array(0);
let sliceFlipPrun: Uint8Array = new Uint8Array(0);
let sliceTwistPrun: Uint8Array = new Uint8Array(0);
let cpMove2: Uint16Array = new Uint16Array(0);
let epMove2: Uint16Array = new Uint16Array(0);
let epMMove2: Uint8Array = new Uint8Array(0);
let cpMPrun: Uint8Array = new Uint8Array(0);
let epMPrun: Uint8Array = new Uint8Array(0);
let tablesBuilt = false;

function buildCoordMoves(): void {
  twistMove = new Uint16Array(2187 * 18);
  flipMove = new Uint16Array(2048 * 18);
  sliceMove = new Uint16Array(495 * 18);
  for (let tw = 0; tw < 2187; tw++) {
    const co = decodeTwist(tw);
    for (let m = 0; m < 18; m++) {
      const c = new Cube();
      c.co = co.slice();
      c.turn(m);
      twistMove[tw * 18 + m] = twistOf(c);
    }
  }
  for (let fl = 0; fl < 2048; fl++) {
    const eo = decodeFlip(fl);
    for (let m = 0; m < 18; m++) {
      const c = new Cube();
      c.eo = eo.slice();
      c.turn(m);
      flipMove[fl * 18 + m] = flipOf(c);
    }
  }
  for (let sl = 0; sl < 495; sl++) {
    const ep = decodeSlice(sl);
    for (let m = 0; m < 18; m++) {
      const c = new Cube();
      c.ep = ep.slice();
      c.turn(m);
      sliceMove[sl * 18 + m] = sliceOf(c);
    }
  }
}

function buildPhase2Moves(): void {
  cpMove2 = new Uint16Array(40320 * 10);
  epMove2 = new Uint16Array(40320 * 10);
  epMMove2 = new Uint8Array(24 * 10);
  for (let idx = 0; idx < 40320; idx++) {
    const cp = permFromIndex(idx, 8);
    const ep = permFromIndex(idx, 8);
    for (let mi = 0; mi < 10; mi++) {
      cpMove2[idx * 10 + mi] = permIndex(applyPerm(cp, P2_CP_PERM[mi]));
      epMove2[idx * 10 + mi] = permIndex(applyPerm(ep, P2_EPUD_PERM[mi]));
    }
  }
  for (let idx = 0; idx < 24; idx++) {
    const mp = permFromIndex(idx, 4);
    for (let mi = 0; mi < 10; mi++) {
      epMMove2[idx * 10 + mi] = permIndex(applyPerm(mp, P2_EPM_PERM[mi]));
    }
  }
}

/** BFS distance-to-goal table over a joint coordinate (a, b). Index a*nB+b. */
function bfsJoint(nA: number, nB: number, moveA: Uint16Array, moveB: Uint16Array, nMoves: number, root: number): Uint8Array {
  const size = nA * nB;
  const prun = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  prun[root] = 0;
  queue[0] = root;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const idx = queue[head++];
    const d = prun[idx];
    const a = (idx / nB) | 0;
    const b = idx - a * nB;
    const baseA = a * nMoves;
    const baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ni = moveA[baseA + m] * nB + moveB[baseB + m];
      if (prun[ni] === 255) {
        prun[ni] = d + 1;
        queue[tail++] = ni;
      }
    }
  }
  return prun;
}

function ensureTables(): void {
  if (tablesBuilt) return;
  buildCoordMoves();
  sliceFlipPrun = bfsJoint(495, 2048, sliceMove, flipMove, 18, SLICE_GOAL * 2048);
  sliceTwistPrun = bfsJoint(495, 2187, sliceMove, twistMove, 18, SLICE_GOAL * 2187);
  buildPhase2Moves();
  cpMPrun = bfsJoint(40320, 24, cpMove2, epMMove2, 10, 0);
  epMPrun = bfsJoint(40320, 24, epMove2, epMMove2, 10, 0);
  tablesBuilt = true;
}

function h1Of(tw: number, fl: number, sl: number): number {
  const a = sliceFlipPrun[sl * 2048 + fl];
  const b = sliceTwistPrun[sl * 2187 + tw];
  return a > b ? a : b;
}

function phase2Coords(c: Cube): { cp: number; epUD: number; epM: number } {
  return {
    cp: permIndex(c.cp),
    epUD: permIndex(c.ep.slice(0, 8)),
    epM: permIndex(c.ep.slice(8, 12).map((e) => e - 8)),
  };
}

function h2Of(cp: number, epUD: number, epM: number): number {
  const a = cpMPrun[cp * 24 + epM];
  const b = epMPrun[epUD * 24 + epM];
  return a > b ? a : b;
}

function dfs2(cp: number, epUD: number, epM: number, depth: number, limit: number, prevFace: number, path: number[], budget: Budget): boolean {
  if (cp === 0 && epUD === 0 && epM === 0) return true;
  if (budget.nodes <= 0) return false;
  if (depth + h2Of(cp, epUD, epM) > limit) return false;
  if (depth >= limit) return false;
  for (let mi = 0; mi < 10; mi++) {
    const mv = P2_MOVES[mi];
    const face = (mv / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && OPPOSITE[prevFace] === face && face < prevFace) continue;
    budget.nodes--;
    if (budget.nodes < 0) return false;
    path.push(mv);
    if (dfs2(cpMove2[cp * 10 + mi], epMove2[epUD * 10 + mi], epMMove2[epM * 10 + mi], depth + 1, limit, face, path, budget)) return true;
    path.pop();
  }
  return false;
}

/** Phase-2 search by iterative deepening from its own lower bound, so the
 *  first solution found for a phase-1 state is that state's shortest. */
function solvePhase2(cp: number, epUD: number, epM: number, maxDepth: number, budget: Budget): number[] | null {
  const h2 = h2Of(cp, epUD, epM);
  for (let d2 = h2; d2 <= maxDepth; d2++) {
    const p2: number[] = [];
    if (dfs2(cp, epUD, epM, 0, d2, -1, p2, budget)) return p2;
    if (budget.nodes <= 0) return null;
  }
  return null;
}

interface SearchState { best: number[] | null; bestLen: number; }

/** Try phase 2 from a phase-1 solution `path` (already in H). Only accepts
 *  a solution strictly shorter than the best so far (branch and bound). */
function startPhase2(path: number[], root: Cube, budget: Budget, state: SearchState): void {
  const d1 = path.length;
  const maxD2 = state.bestLen - d1 - 1;
  if (maxD2 < 0) return;
  const c = root.clone();
  for (const m of path) c.turn(m);
  const pc = phase2Coords(c);
  const p2 = solvePhase2(pc.cp, pc.epUD, pc.epM, maxD2, budget);
  if (p2 !== null) {
    state.best = path.concat(p2);
    state.bestLen = d1 + p2.length;
  }
}

/** Phase-1 DFS by iterative deepening on the phase-1 depth `togo`: prune
 *  with dist1 > togo (tight), and only at togo == 0 in H start phase 2.
 *  A G1 state whose last move is itself a phase-2 move is skipped — the
 *  state before that move was already in H and was tried at d1 - 1. */
function phase1dfs(tw: number, fl: number, sl: number, depth: number, togo: number, prevFace: number, path: number[], budget: Budget, root: Cube, state: SearchState): void {
  if (budget.nodes <= 0) return;
  if (togo === 0) {
    if (tw === 0 && fl === 0 && sl === SLICE_GOAL && (depth === 0 || !P2_MOVES.includes(path[depth - 1]))) {
      startPhase2(path, root, budget, state);
    }
    return;
  }
  if (h1Of(tw, fl, sl) > togo) return;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && OPPOSITE[prevFace] === face && face < prevFace) continue;
    budget.nodes--;
    if (budget.nodes <= 0) return;
    path.push(m);
    phase1dfs(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], depth + 1, togo - 1, face, path, budget, root, state);
    path.pop();
    if (budget.nodes <= 0) return;
  }
}

/** Two-phase solver, branch and bound: phase 1 by iterative deepening on
 *  d1 (0..12), phase 2 by iterative deepening from its own lower bound,
 *  keeping the shortest solution found within a fixed NODE budget. Returns
 *  move numbers, or null if nothing was found (caller writes an empty
 *  solution). Deterministic: fixed move order, fixed node budget. */
export function solveTwoPhase(cube: Cube): number[] | null {
  ensureTables();
  if (cube.isSolved()) return [];
  const state: SearchState = { best: null, bestLen: 25 };
  const budget: Budget = { nodes: 15000000 };
  const tw0 = twistOf(cube);
  const fl0 = flipOf(cube);
  const sl0 = sliceOf(cube);
  for (let d1 = 0; d1 <= MAX_PHASE1 && d1 < state.bestLen; d1++) {
    const path: number[] = [];
    phase1dfs(tw0, fl0, sl0, 0, d1, -1, path, budget, cube, state);
    if (budget.nodes <= 0) break;
  }
  return state.best;
}

// ------------------------------------------------------------------- entry
function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(inputDir).sort()) {
    const raw = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
    const cube = Cube.fromFacelets(raw);
    let text = '\n';
    if (cube !== null) {
      const sol = solveTwoPhase(cube);
      if (sol !== null) text = sol.map(moveName).join(' ') + '\n';
    }
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), text, 'utf8');
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
