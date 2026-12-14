// The whole game as pure data: a state, a fixed-timestep `step`, and `say` for anything the kid shouts.
// No DOM, no clock, no Math.random: everything random comes from the seeded RNG in the state, so the headless
// simulation (scripts/sim.ts) and the preview frames are reproducible.

import type { Cmd } from './commands.ts';
import { labelFor } from './commands.ts';

export type Difficulty = 'easy' | 'normal' | 'hard';

/**
 * Difficulty sets how fast the cousins drive and how long Dad fumes above the sweet zone before he snaps (half
 * that at 100). Everything else is the same game. Tuned with `pnpm sim`.
 */
export const LEVELS: Record<Difficulty, { name: string; blurb: string; rivalSpeed: number; fuse: number }> = {
  easy: { name: 'Easy', blurb: 'The Hendersons stopped for gingerbread', rivalSpeed: 25.8, fuse: 2.6 },
  normal: { name: 'Normal', blurb: 'The Hendersons mean business', rivalSpeed: 26.5, fuse: 2 },
  hard: { name: 'Hard', blurb: 'Uncle Henderson used to drive rally', rivalSpeed: 29.8, fuse: 1.6 },
};

export const TUNING = {
  dt: 1 / 60,
  rageStart: 35,
  /** Rage points lost per second. */
  rageDecay: 3,
  sweetLo: 40,
  /** Above this Dad turns the car around. */
  sweetHi: 85,
  uturnReset: 30,
  uturnTime: 3,
  /** Rage added by each line: [min, max]. Negative calms Dad down. */
  gain: {
    thereyet: [13, 17],
    pee: [14, 18],
    bored: [12, 16],
    beating: [25, 25],
    sorry: [-20, -20],
    left: [3, 3],
    right: [3, 3],
    santa: [0, 0],
  } satisfies Record<Cmd, [number, number]>,
  cooldown: 1.5,
  /** A phrase's repeat count resets after this many seconds without saying it. */
  repeatReset: 5,
  /** "They're beating us!" is the big one: it takes longer to wear off. */
  repeatResetBig: 8,
  /** Speed (m/s) at rage 0 and just below 40, then at 40 and at 85: slow below the sweet zone, fastest at its top. */
  speedSlow: [10, 19] as [number, number],
  speedSweet: [22, 35] as [number, number],
  accel: 1.4,
  /** Per-run pace of the cousins (±3%) plus a slow drift (±2%): ±5% in all, never rubber-banded. */
  rivalRunVar: 0.03,
  rivalDriftVar: 0.02,
  rivalStart: -25,
  trackLength: 1850,
  forkFirst: 290,
  /** Distance between forks, metres: 10 to 12 s at about 27 m/s. */
  forkGap: [270, 320] as [number, number],
  /** The sign shows up, and calls count, from this far before the fork: about 4 s. */
  signDist: 105,
  branchLen: 110,
  shortcutGain: 1.5,
  shortcutTree: 25,
  longCost: 2,
  treeUturn: 20,
  treeDrainAbove: 80,
  treeDrainRate: 1.5,
  /** Once the cousins are at Grandma's you get this many seconds before dinner starts without you. */
  lateCutoff: 12,
};

export type Side = 'left' | 'right';
export type ForkChoice = 'shortcut' | 'plain' | 'long';

export interface Fork {
  pos: number;
  shortcut: Side;
  call: Side | null;
  signShown: boolean;
  choice: ForkChoice | null;
  /** The side the player's car took. */
  side: Side | null;
}

export type Mood = 'calm' | 'grumpy' | 'angry' | 'snap' | 'soft';

export type GameEvent =
  | { type: 'kid'; cmd: Cmd; text: string; source: Source }
  | { type: 'dad'; text: string; mood: Mood }
  | { type: 'rejected'; cmd: Cmd }
  | { type: 'uturn' }
  | { type: 'sign'; fork: number }
  | { type: 'fork'; choice: ForkChoice }
  | { type: 'treeLost' }
  | { type: 'pass'; playerAhead: boolean }
  | { type: 'finish' };

export type Source = 'voice' | 'chip' | 'bot';

export type TreeState = 'intact' | 'crooked' | 'lost';

export interface Result {
  won: boolean;
  /** Seconds; positive means you got there first. */
  gap: number;
  playerTime: number;
  rivalTime: number;
  late: boolean;
  uturns: number;
  bestWhine: Cmd | null;
  tree: TreeState;
  finalRage: number;
  difficulty: Difficulty;
}

export interface GameState {
  rng: number;
  difficulty: Difficulty;
  /** The cousins' base pace, m/s. */
  rivalBase: number;
  /** Seconds above the sweet zone before Dad snaps. */
  fuse: number;
  t: number;
  done: boolean;
  p: number;
  v: number;
  rage: number;
  tree: number;
  treeLost: { p: number; t: number; side: number } | null;
  bumpLeft: number;
  rivalP: number;
  rivalV: number;
  rivalRun: number;
  rivalDrift: number;
  rivalDriftTarget: number;
  rivalDriftT: number;
  playerFinish: number | null;
  rivalFinish: number | null;
  uturnT: number;
  /** Seconds spent above the sweet zone so far. */
  fuseT: number;
  uturns: number;
  freezeT: number;
  credit: number;
  debt: number;
  forks: Fork[];
  nextFork: number;
  lastSaid: Record<Cmd, number>;
  repeats: Record<Cmd, number>;
  rageBy: Record<Cmd, number>;
  lastDadLine: number;
  ahead: boolean;
  events: GameEvent[];
  result: Result | null;
}

const ALL: Cmd[] = ['thereyet', 'pee', 'bored', 'beating', 'left', 'right', 'sorry', 'santa'];
const perCmd = (value: number): Record<Cmd, number> =>
  Object.fromEntries(ALL.map((c) => [c, value])) as Record<Cmd, number>;

/** mulberry32: a tiny seedable RNG whose whole state is one uint32 kept in the game state. */
export const rand = (s: { rng: number }): number => {
  s.rng = (s.rng + 0x6d2b79f5) >>> 0;
  let x = s.rng;
  x = Math.imul(x ^ (x >>> 15), x | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
};
const between = (s: { rng: number }, lo: number, hi: number): number => lo + (hi - lo) * rand(s);
const pick = <T>(s: { rng: number }, list: readonly T[]): T => list[Math.floor(rand(s) * list.length)] as T;

export const createGame = (seed: number, difficulty: Difficulty = 'normal'): GameState => {
  const s: GameState = {
    rng: seed >>> 0,
    difficulty,
    rivalBase: LEVELS[difficulty].rivalSpeed,
    fuse: LEVELS[difficulty].fuse,
    t: 0,
    done: false,
    p: 0,
    v: 0,
    rage: TUNING.rageStart,
    tree: 100,
    treeLost: null,
    bumpLeft: 0,
    rivalP: TUNING.rivalStart,
    rivalV: LEVELS[difficulty].rivalSpeed,
    rivalRun: 1,
    rivalDrift: 0,
    rivalDriftTarget: 0,
    rivalDriftT: 0,
    playerFinish: null,
    rivalFinish: null,
    uturnT: 0,
    fuseT: 0,
    uturns: 0,
    freezeT: 0,
    credit: 0,
    debt: 0,
    forks: [],
    nextFork: 0,
    lastSaid: perCmd(-1e9),
    repeats: perCmd(0),
    rageBy: perCmd(0),
    lastDadLine: 0,
    ahead: false,
    events: [],
    result: null,
  };
  s.rivalRun = 1 + between(s, -TUNING.rivalRunVar, TUNING.rivalRunVar);
  let pos = TUNING.forkFirst;
  while (pos < TUNING.trackLength - TUNING.branchLen - 120) {
    s.forks.push({ pos, shortcut: rand(s) < 0.5 ? 'left' : 'right', call: null, signShown: false, choice: null, side: null });
    pos += between(s, TUNING.forkGap[0], TUNING.forkGap[1]);
  }
  s.events.push({ type: 'dad', text: 'Nobody talk to me.', mood: 'grumpy' });
  return s;
};

/** Seconds without saying a line before it works at full strength again. */
export const repeatResetFor = (cmd: Cmd): number => (cmd === 'beating' ? TUNING.repeatResetBig : TUNING.repeatReset);

/** Target speed for a rage level: slow below the sweet zone, then rising all the way to just below the U-turn. */
export const speedFor = (rage: number): number => {
  const { sweetLo, sweetHi, speedSlow, speedSweet } = TUNING;
  if (rage < sweetLo) return speedSlow[0] + (speedSlow[1] - speedSlow[0]) * (Math.max(0, rage) / sweetLo);
  const u = (Math.min(rage, sweetHi) - sweetLo) / (sweetHi - sweetLo);
  return speedSweet[0] + (speedSweet[1] - speedSweet[0]) * u;
};

export const rivalSpeedNow = (s: GameState): number => s.rivalBase * (s.rivalRun + s.rivalDrift);

/** The fork whose call window is open (its sign is up and it isn't reached yet), or null. */
export const openFork = (s: GameState): Fork | null => {
  const f = s.forks[s.nextFork];
  if (f === undefined) return null;
  const dist = f.pos - s.p;
  return dist > 0 && dist <= TUNING.signDist ? f : null;
};

/** Gap to the cousins in seconds, "+" when you are ahead. */
export const gapSeconds = (s: GameState): number => (s.p - s.rivalP) / s.rivalBase;

export const treeState = (tree: number, lost: boolean): TreeState => (lost ? 'lost' : tree >= 55 ? 'intact' : 'crooked');

const LINES = {
  thereyet: ['We get there when we get there.', 'No.', 'Ask me ONE more time.', 'Does it LOOK like we’re there?'],
  pee: ['You JUST went at the gas station!', 'Hold it.', 'Cross your legs, buddy.', 'There’s a bottle back there somewhere.'],
  bored: ['Count the snowmen.', 'Look at the pretty lights!', 'Bored kids get socks.', 'I was bored in 1993. Built character.'],
  beating: ['Not on my watch!', 'HOLD ON TO THE TREE!', 'Henderson, you clown!', 'Oh, it is ON.'],
  sorry: ['…thank you.', 'Deep breaths. Deep breaths.', 'It’s fine. I’m fine.'],
  love: ['…love you too, buddy.', 'Aww. Okay. Okay.'],
  santa: ['…', 'Ask your mother.', 'Of course he is. Why?'],
  repeat: ['You said that already.', 'Heard you the first time.', 'Broken record back there?'],
  uturnDeaf: ['I’m not listening.', 'La la la la.'],
  afterUturn: ['…okay. Okay. We’re going.', 'Is everybody calm now? Good.'],
  red: ['Oh, that’s IT…', 'One. More. Word.', 'I SWEAR…'],
  hot: ['I am THIS close.', 'I swear, I will turn this car around…', 'Do NOT test me.'],
  fast: ['FINE. Faster. Happy?', 'Okay, okay, I’m going!'],
  calm: ['Ahh. Peace and quiet.', 'Nice and slow. Safety first.', 'Lovely evening for a drive.'],
  noTurn: ['There’s no turn here!', 'Left WHAT? Right WHERE?'],
};

const dad = (s: GameState, text: string, mood: Mood): void => {
  s.events.push({ type: 'dad', text, mood });
  s.lastDadLine = s.t;
};

const moodFor = (rage: number): Mood => (rage > 70 ? 'angry' : rage > 40 ? 'grumpy' : 'calm');

const addRage = (s: GameState, amount: number, cmd: Cmd | null): void => {
  const before = s.rage;
  s.rage = Math.max(0, Math.min(100, s.rage + amount));
  if (cmd !== null && amount > 0) s.rageBy[cmd] += s.rage - before;
  if (before <= TUNING.sweetHi && s.rage > TUNING.sweetHi) dad(s, pick(s, LINES.red), 'angry');
  else if (before <= 70 && s.rage > 70 && s.t - s.lastDadLine > 0.3) dad(s, pick(s, LINES.hot), 'angry');
};

const startUturn = (s: GameState): void => {
  s.uturnT = TUNING.uturnTime;
  s.uturns += 1;
  s.fuseT = 0;
  s.rage = TUNING.uturnReset;
  s.credit = 0;
  hurtTree(s, TUNING.treeUturn);
  s.events.push({ type: 'uturn' });
  dad(s, 'THAT’S IT. I’M TURNING THIS CAR AROUND.', 'snap');
};

const hurtTree = (s: GameState, amount: number): void => {
  if (s.treeLost !== null) return;
  s.tree = Math.max(0, s.tree - amount);
  if (s.tree <= 0) {
    s.treeLost = { p: s.p, t: s.t, side: rand(s) < 0.5 ? -1 : 1 };
    s.events.push({ type: 'treeLost' });
    dad(s, 'WAS THAT THE TREE?!', 'snap');
  }
};

/**
 * Anything the kid says, by voice or by chip: same rules for both. Returns false when the line was ignored
 * because of its cooldown.
 */
export const say = (s: GameState, cmd: Cmd, source: Source, phrase?: string): boolean => {
  if (s.done) return false;
  const since = s.t - s.lastSaid[cmd];
  if (since < TUNING.cooldown) {
    s.events.push({ type: 'rejected', cmd });
    return false;
  }
  s.repeats[cmd] = since > repeatResetFor(cmd) ? 0 : s.repeats[cmd] + 1;
  s.lastSaid[cmd] = s.t;
  const factor = 0.5 ** s.repeats[cmd];
  s.events.push({ type: 'kid', cmd, text: labelFor(cmd, phrase), source });

  if (cmd === 'left' || cmd === 'right') {
    const f = openFork(s);
    if (f !== null) {
      f.call = cmd;
      dad(s, cmd === f.shortcut ? (cmd === 'left' ? 'Left, shortcut. Hold on!' : 'Right, shortcut. Hold on!') : (cmd === 'left' ? 'Left. Grandma’s way.' : 'Right. Grandma’s way.'), moodFor(s.rage));
    } else dad(s, pick(s, LINES.noTurn), moodFor(s.rage));
    if (s.uturnT <= 0) addRage(s, TUNING.gain[cmd][0] * factor, null);
    return true;
  }

  if (s.uturnT > 0) {
    dad(s, pick(s, LINES.uturnDeaf), 'snap');
    return true;
  }

  if (cmd === 'santa') {
    const roll = rand(s);
    s.freezeT = 2;
    if (roll < 0.5) dad(s, '…', 'calm');
    else if (roll < 0.75) {
      dad(s, 'Ask your mother.', 'grumpy');
      addRage(s, 6 * factor, 'santa');
    } else {
      dad(s, 'Of course he is. Why?', 'soft');
      addRage(s, -6 * factor, null);
    }
    return true;
  }

  const [lo, hi] = TUNING.gain[cmd];
  const amount = between(s, lo, hi) * factor;
  const repeated = s.repeats[cmd] > 0;
  if (cmd === 'sorry') {
    addRage(s, amount, null);
    dad(s, repeated ? pick(s, LINES.repeat) : pick(s, phrase === 'love you' ? LINES.love : LINES.sorry), 'soft');
    return true;
  }
  const crossedFast = s.rage < TUNING.sweetLo && s.rage + amount >= TUNING.sweetLo;
  addRage(s, amount, cmd);
  if (s.uturnT > 0) return true; // the U-turn already said its line
  if (repeated) dad(s, pick(s, LINES.repeat), moodFor(s.rage));
  else if (crossedFast && rand(s) < 0.5) dad(s, pick(s, LINES.fast), 'grumpy');
  else dad(s, pick(s, LINES[cmd]), moodFor(s.rage));
  return true;
};

/** One fixed timestep of the race. */
export const step = (s: GameState): void => {
  if (s.done) return;
  const dt = TUNING.dt;
  s.t += dt;

  // Rage: decays unless Dad is busy U-turning or pondering Santa.
  if (s.uturnT > 0) {
    s.uturnT -= dt;
    if (s.uturnT <= 0) {
      dad(s, pick(s, LINES.afterUturn), 'grumpy');
      s.v = speedFor(s.rage); // pointing the right way again, foot down
    }
  } else if (s.freezeT > 0) s.freezeT -= dt;
  else {
    const before = s.rage;
    s.rage = Math.max(0, s.rage - TUNING.rageDecay * dt);
    if (before >= 25 && s.rage < 25 && s.t - s.lastDadLine > 4) dad(s, pick(s, LINES.calm), 'calm');
  }

  // The fuse: too long above the sweet zone and Dad snaps.
  if (s.uturnT <= 0 && s.rage > TUNING.sweetHi) {
    s.fuseT += dt * (1 + (s.rage - TUNING.sweetHi) / (100 - TUNING.sweetHi)); // burns twice as fast at 100
    if (s.fuseT >= s.fuse) startUturn(s);
  } else s.fuseT = 0;

  if (s.rage > TUNING.treeDrainAbove && s.uturnT <= 0) hurtTree(s, TUNING.treeDrainRate * dt);
  if (s.bumpLeft > 0) {
    const bit = Math.min(s.bumpLeft, (TUNING.shortcutTree / 2.5) * dt);
    s.bumpLeft -= bit;
    hurtTree(s, bit);
  }

  // Speed follows rage, with a bit of inertia. Stopped while turning around.
  const target = s.uturnT > 0 ? 0 : speedFor(s.rage);
  s.v += (target - s.v) * Math.min(1, TUNING.accel * dt);

  let mult = 1;
  if (s.uturnT > 0) mult = 0;
  else if (s.credit > 0) {
    mult = 1.5;
    s.credit -= 0.5 * dt;
  } else if (s.debt > 0) {
    mult = 0.5;
    s.debt -= 0.5 * dt;
  }
  const prevP = s.p;
  s.p += s.v * mult * dt;

  // Forks.
  const f = s.forks[s.nextFork];
  if (f !== undefined) {
    if (!f.signShown && f.pos - s.p <= TUNING.signDist) {
      f.signShown = true;
      s.events.push({ type: 'sign', fork: s.nextFork });
    }
    if (s.p >= f.pos) {
      const plain: Side = f.shortcut === 'left' ? 'right' : 'left';
      if (f.call === null) {
        f.choice = 'long';
        f.side = plain;
        s.debt += TUNING.longCost;
        dad(s, 'Nobody told me…', 'grumpy');
      } else if (f.call === f.shortcut) {
        f.choice = 'shortcut';
        f.side = f.shortcut;
        s.credit += TUNING.shortcutGain;
        s.bumpLeft += TUNING.shortcutTree;
      } else {
        f.choice = 'plain';
        f.side = plain;
      }
      s.events.push({ type: 'fork', choice: f.choice });
      s.nextFork += 1;
    }
  }

  // The cousins: a steady pace with a slow drift, always the plain road.
  s.rivalDriftT -= dt;
  if (s.rivalDriftT <= 0) {
    s.rivalDriftT = 5;
    s.rivalDriftTarget = between(s, -TUNING.rivalDriftVar, TUNING.rivalDriftVar);
  }
  s.rivalDrift += (s.rivalDriftTarget - s.rivalDrift) * Math.min(1, 0.5 * dt);
  const prevR = s.rivalP;
  if (s.rivalFinish === null) s.rivalP += rivalSpeedNow(s) * dt;

  const L = TUNING.trackLength;
  if (s.rivalFinish === null && s.rivalP >= L) s.rivalFinish = s.t - dt + dt * ((L - prevR) / (s.rivalP - prevR));
  if (s.playerFinish === null && s.p >= L) s.playerFinish = s.t - dt + dt * ((L - prevP) / Math.max(1e-6, s.p - prevP));

  const ahead = s.p > s.rivalP;
  if (ahead !== s.ahead && s.t > 1) s.events.push({ type: 'pass', playerAhead: ahead });
  s.ahead = ahead;

  if (s.playerFinish !== null || (s.rivalFinish !== null && s.t - s.rivalFinish >= TUNING.lateCutoff)) finish(s);
};

const finish = (s: GameState): void => {
  s.done = true;
  const late = s.playerFinish === null;
  const playerTime = s.playerFinish ?? s.t + (TUNING.trackLength - s.p) / Math.max(s.v, TUNING.speedSlow[0]);
  const rivalTime = s.rivalFinish ?? s.t + (TUNING.trackLength - s.rivalP) / rivalSpeedNow(s);
  let bestWhine: Cmd | null = null;
  for (const c of ['thereyet', 'pee', 'bored', 'beating'] as Cmd[]) {
    if (s.rageBy[c] > 0 && (bestWhine === null || s.rageBy[c] > s.rageBy[bestWhine])) bestWhine = c;
  }
  s.result = {
    won: playerTime < rivalTime,
    gap: rivalTime - playerTime,
    playerTime,
    rivalTime,
    late,
    uturns: s.uturns,
    bestWhine,
    tree: treeState(s.tree, s.treeLost !== null),
    finalRage: s.rage,
    difficulty: s.difficulty,
  };
  s.events.push({ type: 'finish' });
};
