// Headless tuning: plays the pure game logic with a few bot strategies and prints win rates.
//   pnpm sim            (200 runs per strategy)
//   pnpm sim 1000       (more runs)
// Targets: vary ~30-45%, spam < 10%, do nothing ~0%.

import type { Cmd } from '../src/commands.ts';
import { createGame, openFork, rand, say, step, TUNING } from '../src/logic.ts';
import type { GameState } from '../src/logic.ts';

type Bot = (s: GameState, mind: Mind) => void;
interface Mind {
  rng: number;
  next: number;
  forkSeen: number;
  forkReact: number;
}

const WHINES: Cmd[] = ['thereyet', 'pee', 'bored', 'beating'];
const ready = (s: GameState, c: Cmd): boolean => s.t - s.lastSaid[c] >= TUNING.cooldown;

const nothing: Bot = () => {};

const spam =
  (cmd: Cmd): Bot =>
  (s) => {
    if (ready(s, cmd)) say(s, cmd, 'bot');
  };

/** A sensible first-timer: keeps Dad in the green, says sorry near the top, varies whines, calls most forks. */
const vary: Bot = (s, m) => {
  const f = openFork(s);
  if (f !== null && f.call === null) {
    if (m.forkSeen !== f.pos) {
      m.forkSeen = f.pos;
      m.forkReact = s.t + 0.8 + rand(m) * 1.6; // read the sign, think, shout
    }
    if (s.t >= m.forkReact && rand(m) > 0.1 / 60) {
      if (m.forkReact > 0 && rand(m) < 0.12) {
        m.forkReact = Infinity; // missed it: distracted by a snowman
      } else {
        const wantShortcut = s.tree > 45 && rand(m) < 0.55;
        let side = wantShortcut ? f.shortcut : f.shortcut === 'left' ? 'right' : 'left';
        if (rand(m) < 0.1) side = side === 'left' ? 'right' : 'left'; // mixed up left and right
        say(s, side, 'bot');
        return;
      }
    }
  }
  if (s.t < m.next) return;
  m.next = s.t + 0.45 + rand(m) * 0.9; // human reaction / thinking time
  if (s.uturnT > 0) return;
  if (s.rage > 76 && ready(s, 'sorry')) {
    say(s, 'sorry', 'bot');
    return;
  }
  // Mostly stops whining near the top, but sometimes gets carried away.
  if (s.rage > (rand(m) < 0.15 ? 72 : 60)) return;
  if (rand(m) < 0.12) return; // got distracted
  const fresh = (c: Cmd): boolean => s.t - s.lastSaid[c] > TUNING.repeatReset;
  if (s.rage < 45 && fresh('beating')) {
    say(s, 'beating', 'bot');
    return;
  }
  // Prefer a whine whose chip has "recharged" (not "you said that already"); repeat one only when Dad is cooling off.
  const options = WHINES.filter((c) => c !== 'beating' && fresh(c));
  if (options.length > 0 && rand(m) < 0.8) {
    say(s, options[Math.floor(rand(m) * options.length)] as Cmd, 'bot');
    return;
  }
  if (s.rage < 42) {
    const stale = WHINES.filter((c) => ready(s, c)).sort((a, b) => s.lastSaid[a] - s.lastSaid[b]);
    if (stale[0] !== undefined) say(s, stale[0], 'bot');
  }
};

const play = (bot: Bot, seed: number) => {
  const s = createGame(seed);
  const m: Mind = { rng: (seed * 7919 + 17) >>> 0, next: 0, forkSeen: -1, forkReact: 0 };
  let guard = 0;
  while (!s.done && guard++ < 60 * 400) {
    bot(s, m);
    step(s);
    s.events.length = 0;
  }
  if (s.result === null) throw new Error('race never finished');
  return { ...s.result, forks: s.forks };
};

const runs = Number(process.argv[2] ?? 200);
if (process.argv[3] !== undefined) TUNING.rivalSpeed = Number(process.argv[3]);
const strategies: [string, Bot][] = [
  ['do nothing', nothing],
  ['spam "Are we there yet?"', spam('thereyet')],
  ['spam "I need to pee!"', spam('pee')],
  ['spam "They\'re beating us!"', spam('beating')],
  ['mash every whine chip', (s) => WHINES.forEach((c) => ready(s, c) && say(s, c, 'bot'))],
  ['vary the whines', vary],
];

const pct = (n: number): string => `${((100 * n) / runs).toFixed(1)}%`.padStart(6);
console.log(`${runs} runs per strategy, track ${TUNING.trackLength} m, cousins ${TUNING.rivalSpeed} m/s\n`);
for (const [name, bot] of strategies) {
  let wins = 0;
  let gap = 0;
  let time = 0;
  let uturns = 0;
  let lost = 0;
  let shortcuts = 0;
  for (let i = 0; i < runs; i++) {
    const r = play(bot, 1000 + i);
    if (r.won) wins++;
    gap += r.gap;
    time += r.playerTime;
    uturns += r.uturns;
    if (r.tree === 'lost') lost++;
    shortcuts += r.forks.filter((f) => f.choice === 'shortcut').length;
  }
  console.log(
    `${name.padEnd(28)} win ${pct(wins)}  avg gap ${(gap / runs).toFixed(1).padStart(6)} s  ` +
      `time ${(time / runs).toFixed(1)} s  U-turns ${(uturns / runs).toFixed(2)}  shortcuts ${(shortcuts / runs).toFixed(1)}  tree lost ${pct(lost)}`,
  );
}
