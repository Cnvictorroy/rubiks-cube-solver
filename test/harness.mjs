// Test harness for step 1 — run: node test/harness.mjs
// Checks, in order:
//  1. Cube model unit tests (solved facelets, round-trip on practice cubes,
//     move/inverse round-trip, random scramble + inverse = solved).
//  2. End-to-end: 3 scrambled cubes from KNOWN scrambles (4, 6, 7 moves —
//     inside the placeholder IDA* depth cap) are solved by `node main.ts`,
//     solutions are valid tokens, replay to solved, and two runs are
//     byte-identical (determinism, required by the bounty).
//  3. Practice set (kit practice/input, if PRACTICE_DIR exists): all 10
//     cubes get a well-formed solution.txt within the 60 s budget. The
//     placeholder is NOT expected to solve 16-18 move cubes — those are
//     reported honestly as 0 points, step 2's two-phase solver fixes that.
// Exit 0 only if 1 and 2 pass and 3's format checks pass.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, parseMoves, moveName, inverseMove } from '../main.ts';

const ROOT = new URL('..', import.meta.url).pathname;
const PRACTICE_DIR = process.env.PRACTICE_DIR ?? '/tmp/rubiks-kit/kit/rubiks-cube-solver-01-run-20261129-kit/practice/input';
const TMP = join(ROOT, 'test', '.tmp');

let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (!ok) failures++;
};

function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function runMain(inputDir, outputDir) {
  const t0 = Date.now();
  execFileSync('node', ['main.ts'], {
    cwd: ROOT, stdio: 'pipe',
    env: { ...process.env, MAKEFUN_INPUT_DIR: inputDir, MAKEFUN_OUTPUT_DIR: outputDir },
  });
  return Date.now() - t0;
}

function pointsFor(moves, par) {
  return 200 + 800 * Math.min(1, par / moves) ** 2;
}

// --- 1. model unit tests ---
const SOLVED = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';
check('solved cube facelets', new Cube().toFacelets() === SOLVED);
check('solved cube isSolved()', new Cube().isSolved());

let roundTrip = true;
if (existsSync(PRACTICE_DIR)) {
  for (const id of readdirSync(PRACTICE_DIR).sort()) {
    const s = readFileSync(join(PRACTICE_DIR, id, 'cube.txt'), 'utf8').trim();
    const c = Cube.fromFacelets(s);
    if (!c || c.toFacelets() !== s) { roundTrip = false; console.log('  bad round-trip:', id); }
  }
}
check('fromFacelets/toFacelets round-trip on 10 practice cubes', roundTrip);

let movesOk = true;
for (let m = 0; m < 18; m++) {
  const parsed = parseMoves(moveName(m));
  if (!parsed || parsed.length !== 1 || parsed[0] !== m) movesOk = false;
  const c = new Cube().turn(m).turn(inverseMove(m));
  if (!c.isSolved()) movesOk = false;
}
check('all 18 moves: name/parse round-trip + move+inverse = solved', movesOk);

const rnd = mulberry32(20261129);
let scrambleOk = true;
for (let t = 0; t < 5; t++) {
  const seq = [];
  let prevFace = -1;
  for (let i = 0; i < 18; i++) {
    let face;
    do { face = Math.floor(rnd() * 6); } while (face === prevFace);
    prevFace = face;
    seq.push(face * 3 + Math.floor(rnd() * 3));
  }
  const inv = seq.slice().reverse().map(inverseMove);
  if (!new Cube().apply(seq).apply(inv).isSolved()) scrambleOk = false;
}
check('5 random 18-move scrambles + inverse = solved', scrambleOk);

// --- 2. end-to-end on 3 known scrambles ---
const TESTS = [
  { id: 't01', scramble: "R U R' U'", L: 4 },
  { id: 't02', scramble: "F R U R' U' F'", L: 6 },
  { id: 't03', scramble: "R U R' U R U2 R'", L: 7 },
];
rmSync(TMP, { recursive: true, force: true });
const inDir = join(TMP, 'in');
const outDir1 = join(TMP, 'out1');
const outDir2 = join(TMP, 'out2');
for (const t of TESTS) {
  const moves = parseMoves(t.scramble);
  const cube = new Cube().apply(moves);
  mkdirSync(join(inDir, t.id), { recursive: true });
  writeFileSync(join(inDir, t.id, 'cube.txt'), cube.toFacelets() + '\n');
}
const ms1 = runMain(inDir, outDir1);
const ms2 = runMain(inDir, outDir2);
check('main.ts runs on 3-cube test set (2 runs)', true, `${ms1} ms + ${ms2} ms`);

for (const t of TESTS) {
  const solText1 = readFileSync(join(outDir1, t.id, 'solution.txt'), 'utf8');
  const solText2 = readFileSync(join(outDir2, t.id, 'solution.txt'), 'utf8');
  const moves = parseMoves(solText1);
  const scrambled = Cube.fromFacelets(readFileSync(join(inDir, t.id, 'cube.txt'), 'utf8').trim());
  const solved = moves !== null && scrambled !== null && scrambled.apply(moves).isSolved();
  const par = t.L - 2;
  const pts = solved ? Math.round(pointsFor(moves.length, par)) : 0;
  check(`${t.id} solved by main.ts (${t.scramble})`, solved,
    moves ? `${moves.length} moves, par ${par}, ${pts} pts` : 'invalid/empty solution');
  check(`${t.id} deterministic (run1 == run2 bytes)`, solText1 === solText2);
  check(`${t.id} solution.txt <= 1024 bytes`, Buffer.byteLength(solText1) <= 1024);
}

// --- 3. practice set: format + budget (placeholder may score 0 — expected) ---
if (existsSync(PRACTICE_DIR)) {
  const outP = join(TMP, 'out-practice');
  const ms = runMain(PRACTICE_DIR, outP);
  let fmtOk = true;
  let solvedCount = 0;
  for (const id of readdirSync(PRACTICE_DIR).sort()) {
    const solText = readFileSync(join(outP, id, 'solution.txt'), 'utf8');
    const moves = parseMoves(solText);
    if (moves === null || Buffer.byteLength(solText) > 1024) { fmtOk = false; console.log('  bad format:', id); continue; }
    const cube = Cube.fromFacelets(readFileSync(join(PRACTICE_DIR, id, 'cube.txt'), 'utf8').trim());
    if (cube && cube.apply(moves).isSolved()) solvedCount++;
  }
  check('practice set: 10 well-formed solution.txt files', fmtOk);
  check('practice set: whole run < 60 s budget', ms < 60000, `${ms} ms`);
  console.log(`INFO  practice solved: ${solvedCount}/10 (placeholder IDA* caps at depth 12; step 2 two-phase solver is expected to fix this)`);
} else {
  console.log('SKIP  practice set: PRACTICE_DIR not found:', PRACTICE_DIR);
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
