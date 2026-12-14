// Headless tuning: plays the pure game logic with bot players and prints how each one fares.
//   pnpm sim            (200 runs per strategy)
//   pnpm sim 1000       (more runs)
//   pnpm sim 200 hard   (one difficulty only)
//   TUNE='{"rageDecay":4}' pnpm sim   (try other numbers without editing logic.ts)
//
// The "first-timer" bots play at human speed: a spoken line every 2-3 s (speaking plus recognition lag), a tap
// every 1-2 s, picking lines at random (so they repeat themselves), noticing the red zone late and sometimes
// missing a fork. Targets: first-timers spend most of the race in the green, an over-eager player does hit the
// U-turn, first-timers win roughly 1 in 3, spamming one chip < 10%, doing nothing ~0%.

import type { Cmd } from '../src/commands.ts';
import { createGame, LEVELS, openFork, rand, repeatResetFor, say, step, TUNING } from '../src/logic.ts';
import type { Difficulty, GameState } from '../src/logic.ts';

if (process.env.TUNE) Object.assign(TUNING, JSON.parse(process.env.TUNE));
// e.g. LEVELS='{"hard":{"rivalSpeed":28}}' to try another pace for one level.
if (process.env.LEVELS) {
  for (const [k, v] of Object.entries(JSON.parse(process.env.LEVELS) as Record<Difficulty, object>)) Object.assign(LEVELS[k], v);
}

type Bot = (s: GameState, mind: Mind) => void;
interface Mind {
  redReact: number;
  rng: number;
  next: number;
  forkSeen: number;
  forkReact: number;
}

const WHINES: Cmd[] = ['thereyet', 'pee', 'bored', 'beating'];
const ready = (s: GameState, c: Cmd): boolean => s.t - s.lastSaid[c] >= TUNING.cooldown;
const other = (side: 'left' | 'right'): 'left' | 'right' => (side === 'left' ? 'right' : 'left');

/** Fork calls: notice the sign after `react` seconds (or miss it), then pick a side. */
const forks = (s: GameState, m: Mind, react: [number, number], miss: number, shortcutWhen: (s: GameState, r: number) => boolean): boolean => {
  const f = openFork(s);
  if (f === null || f.call !== null) return false;
  if (m.forkSeen !== f.pos) {
    m.forkSeen = f.pos;
    m.forkReact = rand(m) < miss ? Infinity : s.t + react[0] + rand(m) * (react[1] - react[0]);
  }
  if (s.t < m.forkReact) return false;
  let side = shortcutWhen(s, rand(m)) ? f.shortcut : other(f.shortcut);
  if (rand(m) < 0.08) side = other(side); // mixed up left and right
  say(s, side, 'bot');
  m.forkReact = Infinity;
  return true;
};

const nothing: Bot = () => {};

const spam =
  (cmd: Cmd): Bot =>
  (s) => {
    if (ready(s, cmd)) say(s, cmd, 'bot');
  };

/**
 * A first-timer: one line every `gap` seconds, chosen at random from the four whines (so repeats happen), a
 * "Sorry, Dad" only once they notice the needle is deep in the danger zone, forks called late or missed.
 */
const firstTimer =
  (gap: [number, number], reactRed: [number, number], sorryChance: number): Bot =>
  (s, m) => {
    // Notices the flashing red meter after a moment (or doesn't) and shouts "Sorry, Dad".
    if (s.rage > TUNING.sweetHi && s.uturnT <= 0) {
      if (m.redReact === Infinity) m.redReact = rand(m) < sorryChance ? s.t + reactRed[0] + rand(m) * (reactRed[1] - reactRed[0]) : -1;
      if (m.redReact > 0 && s.t >= m.redReact && ready(s, 'sorry')) {
        say(s, 'sorry', 'bot');
        m.redReact = -1;
        return;
      }
    } else m.redReact = Infinity;
    if (forks(s, m, [1.2, 2.6], 0.25, (st, r) => st.tree > 40 && r < 0.5)) return;
    if (s.t < m.next) return;
    m.next = s.t + gap[0] + rand(m) * (gap[1] - gap[0]);
    if (s.uturnT > 0 || s.rage > TUNING.sweetHi) return;
    say(s, WHINES[Math.floor(rand(m) * WHINES.length)] as Cmd, 'bot');
  };

/** Over-eager: whines as fast as they can, varied, and never apologises. Should meet the U-turn. */
const eager: Bot = (s, m) => {
  if (s.t < m.next || s.uturnT > 0) return;
  m.next = s.t + 0.9 + rand(m) * 0.6;
  const options = WHINES.filter((c) => ready(s, c));
  options.sort((a, b) => s.lastSaid[a] - s.lastSaid[b]);
  if (options[0] !== undefined) say(s, options[0], 'bot');
};

/** A player who has got the hang of it: varied lines at human pace, "Sorry, Dad" near the top, calls the forks. */
const skilled: Bot = (s, m) => {
  if (forks(s, m, [0.8, 1.8], 0.08, (st, r) => st.tree > 45 && r < 0.6)) return;
  if (s.t < m.next) return;
  m.next = s.t + 1.2 + rand(m) * 0.8;
  if (s.uturnT > 0) return;
  if (s.rage > 80 && ready(s, 'sorry')) {
    say(s, 'sorry', 'bot');
    return;
  }
  if (s.rage > 66) return;
  const fresh = WHINES.filter((c) => s.t - s.lastSaid[c] > repeatResetFor(c));
  const pool = fresh.length > 0 ? fresh : WHINES.filter((c) => ready(s, c)).sort((a, b) => s.lastSaid[a] - s.lastSaid[b]).slice(0, 1);
  const choice = pool[Math.floor(rand(m) * pool.length)];
  if (choice !== undefined) say(s, choice, 'bot');
};

const play = (bot: Bot, seed: number, level: Difficulty) => {
  const s = createGame(seed, level);
  const m: Mind = { redReact: Infinity, rng: (seed * 7919 + 17) >>> 0, next: 0, forkSeen: -1, forkReact: 0 };
  let green = 0;
  let racing = 0;
  let closest = Infinity;
  let guard = 0;
  while (!s.done && guard++ < 60 * 400) {
    bot(s, m);
    step(s);
    s.events.length = 0;
    if (s.playerFinish === null && s.t > 5) {
      racing++;
      if (s.rage >= TUNING.sweetLo && s.uturnT <= 0) green++;
      if (s.p > TUNING.trackLength * 0.5) closest = Math.min(closest, Math.abs(s.p - s.rivalP) / s.rivalBase);
    }
  }
  if (s.result === null) throw new Error('race never finished');
  return { ...s.result, green: green / Math.max(1, racing), closest };
};

const runs = Number(process.argv[2] ?? 200);
const strategies: [string, Bot][] = [
  ['do nothing', nothing],
  ['spam "Are we there yet?"', spam('thereyet')],
  ['spam "They\'re beating us!"', spam('beating')],
  ['first-timer, voice (2-3 s)', firstTimer([2, 3.2], [0.9, 1.8], 0.7)],
  ['first-timer, chips (1-2 s)', firstTimer([1, 2], [0.5, 1.2], 0.75)],
  ['over-eager, never sorry', eager],
  ['got the hang of it', skilled],
  ['patient "beating" + sorry', (s) => {
    if (s.rage > 80 && ready(s, 'sorry')) say(s, 'sorry', 'bot');
    else if (s.t - s.lastSaid.beating > repeatResetFor('beating')) say(s, 'beating', 'bot');
  }],
];

const pct = (n: number, of = runs): string => `${((100 * n) / of).toFixed(0)}%`.padStart(4);
const only = process.argv[3] as Difficulty | undefined;
console.log(`${runs} runs each · track ${TUNING.trackLength} m · rage decay ${TUNING.rageDecay}/s`);
console.log('green = share of the race spent in the green zone; close = within 1.5 s of the cousins in the second half');
for (const level of ['easy', 'normal', 'hard'] as Difficulty[]) {
  if (only !== undefined && only !== level) continue;
  const L = LEVELS[level];
  console.log(`\n${L.name.toUpperCase()}: cousins ${L.rivalSpeed} m/s, fuse ${L.fuse} s`);
  console.log(`${'strategy'.padEnd(30)}  win  green  U-turns  close  |gap|<3s  avg gap  tree lost`);
  for (const [name, bot] of strategies) {
    let wins = 0;
    let gap = 0;
    let uturns = 0;
    let lost = 0;
    let green = 0;
    let near = 0;
    let close = 0;
    for (let i = 0; i < runs; i++) {
      const r = play(bot, 1000 + i, level);
      if (r.won) wins++;
      gap += r.gap;
      uturns += r.uturns;
      green += r.green;
      if (Math.abs(r.gap) < 3) near++;
      if (r.closest < 1.5) close++;
      if (r.tree === 'lost') lost++;
    }
    console.log(
      `${name.padEnd(30)} ${pct(wins)}  ${pct(green)}   ${(uturns / runs).toFixed(2).padStart(5)}   ${pct(close)}    ${pct(near)}  ` +
        `${(gap / runs).toFixed(1).padStart(7)}     ${pct(lost)}`,
    );
  }
}
