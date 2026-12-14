// Are We There Yet? — Christmas Edition. Wires the pure game (logic.ts) to the screen, the speakers, the chips,
// the keyboard and the microphone.

import './style.css';
import { COMMANDS, COMMAND_BY_CMD } from './commands.ts';
import type { Cmd } from './commands.ts';
import { createGame, LEVELS, openFork, repeatResetFor, say as logicSay, step, TUNING } from './logic.ts';
import type { Difficulty, GameEvent, GameState, Result } from './logic.ts';
import { playerHeading, renderEnding, renderGame, Visuals } from './render.ts';
import type { Layout } from './render.ts';
import { Sound } from './audio.ts';
import { speechSupported, startSpeech } from './speech.ts';
import type { VoiceStatus } from './speech.ts';

const params = new URLSearchParams(location.search);
const debug = params.has('debug');
const preview = params.get('preview');
/** Debug only: ?debug&speed=4 runs the race four times faster, for testing. */
const timeScale = debug ? Math.max(0.25, Math.min(10, Number(params.get('speed') ?? 1) || 1)) : 1;

const app = document.querySelector<HTMLElement>('#app');
if (app === null) throw new Error('Missing #app in index.html');

const voiceOk = speechSupported();
app.innerHTML = `
  <canvas id="game" aria-label="Top-down view of Dad's car racing the cousins to Grandma's house"></canvas>
  <div id="voice" class="pill" hidden></div>
  <button id="mute" type="button" aria-label="Mute">\u{1F50A}</button>
  <div id="chips" hidden></div>
  <div id="end" hidden>
    <div class="levels" role="radiogroup" aria-label="Difficulty">${(["easy", "normal", "hard"] as Difficulty[]).map((l) => `<button type="button" role="radio" data-level="${l}">${LEVELS[l].name}</button>`).join("")}</div>
    <div class="buttons">
      <button id="again" type="button">Again</button>
      <button id="share" type="button">Share</button>
    </div>
  </div>
  <section id="start" class="overlay">
    <div class="card">
      <h1>Are We There Yet?<small>Christmas Edition</small></h1>
      <p class="pitch">It’s Christmas Eve. The tree is on the roof, Grandma’s pierogi are getting cold, and the
      cousins’ minivan just overtook you. Dad is driving, and the only way to make Dad drive faster is to be
      <b>absolutely unbearable</b>.</p>
      <ul>
        <li>\u{1F5E3}️ Shout <b>“Are we there yet?”</b>, <b>“I need to pee!”</b> and
          <b>“They’re beating us!”</b> into your mic — or tap the buttons, or press 1–8.</li>
        <li>\u{1F440} Dad’s rage is his speed. Keep his eyes in the <b style="color:#4cff8a">green</b>. If the meter
          flashes red, shout <b>“Sorry, Dad!”</b> fast — or he WILL turn this car around.</li>
        <li>\u{1F501} Vary your whines: saying the same thing again (“You said that already”) works half as well.</li>
        <li>↔️ At forks shout <b>“Left!”</b> or <b>“Right!”</b>. The shortcut is faster but bumpy for the tree.</li>
        <li>\u{1F3E0} First family at Grandma’s gets the first present.</li>
      </ul>
      <div class="levels" role="radiogroup" aria-label="Difficulty">${(["easy", "normal", "hard"] as Difficulty[]).map((l) => `<button type="button" role="radio" data-level="${l}">${LEVELS[l].name}</button>`).join("")}</div>
      <p class="level-blurb"></p>
      <button id="go" class="go" type="button">Get in the car</button>
      <p class="note">${
        voiceOk
          ? '\u{1F3A4} Your browser will ask for the microphone. Voice works best in Chrome or Edge.'
          : '\u{1F3A4} Voice isn’t supported in this browser — use the buttons (or keys 1–8). Voice works best in Chrome or Edge.'
      }</p>
      <p class="privacy">Privacy: in Chrome, speech recognition sends your audio to Google to turn it into text.
      This page stores nothing. Rather not be overheard? The buttons do exactly the same.</p>
    </div>
  </section>
  <pre id="debug" hidden></pre>
`;

const $ = <T extends HTMLElement>(sel: string): T => {
  const el = app.querySelector<T>(sel);
  if (el === null) throw new Error(`Missing ${sel}`);
  return el;
};
const canvas = $<HTMLCanvasElement>('#game');
const ctxOrNull = canvas.getContext('2d');
if (ctxOrNull === null) throw new Error('No 2D canvas');
const ctx = ctxOrNull;
const chipsEl = $<HTMLDivElement>('#chips');
const startEl = $<HTMLElement>('#start');
const endEl = $<HTMLDivElement>('#end');
const voiceEl = $<HTMLDivElement>('#voice');
const muteEl = $<HTMLButtonElement>('#mute');
const debugEl = $<HTMLPreElement>('#debug');
debugEl.hidden = !debug;

const sound = new Sound();
let state: GameState = createGame(14);
let vis = new Visuals(3);
let running = false;
let endAge = -1;
let speech: { stop(): void } | null = null;
if (debug) (window as unknown as { game: () => GameState }).game = () => state;

// ---------------------------------------------------------------------------------------------------------------
// Debug log (?debug)

const logLines: string[] = [];
const log = (line: string): void => {
  if (!debug) return;
  logLines.push(`${state.t.toFixed(1).padStart(5)}  ${line}`);
  while (logLines.length > 22) logLines.shift();
  debugEl.textContent = logLines.join('\n');
};

// ---------------------------------------------------------------------------------------------------------------
// Input: chips, keys and voice all go through say().

const chips = new Map<Cmd, { el: HTMLButtonElement; cd: HTMLElement; stale: HTMLElement }>();
for (const def of COMMANDS) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = `chip${def.cmd === 'beating' ? ' big' : ''}${def.cmd === 'sorry' ? ' calm' : ''}${def.cmd === 'left' || def.cmd === 'right' ? ' dir' : ''}`;
  el.innerHTML = `<span class="key">${def.key}</span>${def.label}<span class="stale" hidden>×½</span><span class="cd"></span>`;
  el.addEventListener('click', () => say(def.cmd, 'chip'));
  chipsEl.append(el);
  chips.set(def.cmd, { el, cd: el.querySelector('.cd') as HTMLElement, stale: el.querySelector('.stale') as HTMLElement });
}

/** The one entry point for everything the kid says, whether spoken or tapped. */
function say(cmd: Cmd, source: 'voice' | 'chip', phrase?: string): void {
  if (!running || state.done) return;
  const ok = logicSay(state, cmd, source, phrase);
  log(`${source.padEnd(5)} ${cmd}${ok ? '' : '  (cooldown)'}`);
  flushEvents();
}

window.addEventListener('keydown', (e) => {
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
  const def = COMMANDS.find((c) => c.key === e.key);
  if (def !== undefined && running) {
    e.preventDefault();
    say(def.cmd, 'chip');
  } else if ((e.key === 'Enter' || e.key === ' ') && !startEl.hidden && document.activeElement !== $('#go')) {
    e.preventDefault();
    begin();
  }
});

const setVoice = (status: VoiceStatus, detail?: string): void => {
  voiceEl.hidden = false;
  voiceEl.className = 'pill';
  if (status === 'listening' || status === 'restarting') {
    voiceEl.classList.add('ok');
    voiceEl.textContent = '\u{1F3A4} Listening… be unbearable';
  } else if (status === 'unsupported') {
    voiceEl.classList.add('warn');
    voiceEl.textContent = 'Voice not supported here — use the buttons';
  } else if (status === 'denied') {
    voiceEl.classList.add('warn');
    voiceEl.textContent = 'Mic blocked — use the buttons';
  } else {
    voiceEl.classList.add('warn');
    voiceEl.textContent = `Voice hiccup (${detail ?? 'error'}) — buttons always work`;
  }
  log(`voice: ${status}${detail ? ` ${detail}` : ''}`);
};

const startVoice = (): void => {
  if (speech !== null) return;
  speech = startSpeech({
    onCommand: (m, text) => {
      log(`heard "${text.trim()}" -> ${m.cmd}`);
      say(m.cmd, 'voice', m.phrase);
    },
    onStatus: setVoice,
    onTranscript: (text, isFinal, session, index) => {
      if (isFinal) log(`[${session}:${index}] final "${text.trim()}"`);
    },
  });
};

// ---------------------------------------------------------------------------------------------------------------
// Events from the game: speech bubbles and sounds.

const now = (): number => performance.now() / 1000;

const onEvent = (e: GameEvent): void => {
  vis.onEvent(e, now());
  switch (e.type) {
    case 'dad':
      sound.mumble(e.text, 'dad', e.mood);
      break;
    case 'kid':
      if (e.source !== 'voice') sound.mumble(e.text, 'kid');
      break;
    case 'rejected': {
      const chip = chips.get(e.cmd);
      if (chip !== undefined) {
        chip.el.classList.remove('nope');
        void chip.el.offsetWidth;
        chip.el.classList.add('nope');
      }
      break;
    }
    case 'uturn':
      sound.screech();
      log('U-TURN');
      break;
    case 'sign':
      sound.ding();
      break;
    case 'fork':
      if (e.choice === 'shortcut') sound.bump();
      log(`fork: ${e.choice}`);
      break;
    case 'treeLost':
      sound.whooshThud();
      break;
    case 'pass':
      sound.horn();
      break;
    case 'finish':
      sound.jingle();
      window.setTimeout(() => sound.mumble('Merry Christmas my darlings come in come in', 'grandma'), 900);
      break;
  }
};

const flushEvents = (): void => {
  const evs = state.events.splice(0);
  for (const e of evs) onEvent(e);
};

// ---------------------------------------------------------------------------------------------------------------
// Layout and the loop.

let lay: Layout = { W: 0, H: 0, top: 36, bottom: 0 };
const resize = (): void => {
  const W = preview !== null ? 1200 : window.innerWidth;
  const H = preview !== null ? 630 : window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const chipsH = chipsEl.hidden ? 0 : chipsEl.offsetHeight;
  const bottom = H - (chipsH > 0 ? chipsH + 4 : endEl.hidden ? 8 : 118);
  lay = { W, H, top: 36, bottom };
  voiceEl.style.bottom = `${H - bottom + 26}px`;
  muteEl.style.bottom = `${H - bottom + 26}px`;
};
window.addEventListener('resize', resize);

const updateChips = (): void => {
  const fork = openFork(state);
  for (const [cmd, chip] of chips) {
    const since = state.t - state.lastSaid[cmd];
    const cd = running ? Math.max(0, 1 - since / TUNING.cooldown) : 0;
    chip.cd.style.setProperty('--cd', cd.toFixed(3));
    const whine = cmd !== 'left' && cmd !== 'right' && cmd !== 'santa';
    chip.stale.hidden = !(running && whine && since <= repeatResetFor(cmd));
    if (cmd === 'sorry') chip.el.classList.toggle('urgent', running && state.uturnT <= 0 && state.rage > TUNING.sweetHi);
    if (cmd === 'left' || cmd === 'right') {
      chip.el.classList.toggle('open', fork !== null);
      chip.el.classList.toggle('chosen', fork !== null && fork.call === cmd);
    }
  }
};

let last = now();
let acc = 0;
const frame = (): void => {
  const t = now();
  const dt = Math.min(0.1, t - last);
  last = t;
  if (running && !state.done) {
    acc += dt * timeScale;
    while (acc >= TUNING.dt) {
      step(state);
      acc -= TUNING.dt;
    }
    flushEvents();
  }
  vis.update(dt, state, playerHeading(lay, state));
  sound.engine(state.v, running && !state.done);
  renderGame(ctx, lay, state, vis, t);
  if (state.done && state.result !== null) {
    if (endAge < 0) endAge = 0;
    endAge += dt;
    if (endAge > 1.8) {
      if (endEl.hidden) showEnd();
      renderEnding(ctx, lay, state.result, t, endAge - 1.8);
    }
  }
  updateChips();
  requestAnimationFrame(frame);
};

const showEnd = (): void => {
  chipsEl.hidden = true;
  endEl.hidden = false;
  resize();
  $<HTMLButtonElement>('#again').focus();
};

function begin(): void {
  sound.start();
  sound.jingle();
  if (voiceOk) startVoice();
  else setVoice('unsupported');
  state = createGame((Math.random() * 2 ** 32) >>> 0, level);
  vis = new Visuals((Math.random() * 2 ** 32) >>> 0);
  running = true;
  endAge = -1;
  acc = 0;
  startEl.hidden = true;
  endEl.hidden = true;
  chipsEl.hidden = false;
  resize();
  flushEvents();
  log('new race');
}

// Difficulty: chosen on the start screen or after a race, remembered in this browser, or set with ?level=hard.
const LEVEL_KEY = 'are-we-there-yet:level';
const isLevel = (v: string | null): v is Difficulty => v === 'easy' || v === 'normal' || v === 'hard';
let level: Difficulty = (() => {
  const fromUrl = params.get('level');
  if (isLevel(fromUrl)) return fromUrl;
  try {
    const saved = localStorage.getItem(LEVEL_KEY);
    if (isLevel(saved)) return saved;
  } catch {
    /* storage blocked: fine */
  }
  return 'normal';
})();
const showLevel = (): void => {
  for (const b of app.querySelectorAll<HTMLButtonElement>('.levels button')) {
    const on = b.dataset.level === level;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
  }
  $<HTMLElement>('.level-blurb').textContent = LEVELS[level].blurb;
};
for (const b of app.querySelectorAll<HTMLButtonElement>('.levels button')) {
  b.addEventListener('click', () => {
    if (!isLevel(b.dataset.level ?? null)) return;
    level = b.dataset.level as Difficulty;
    try {
      localStorage.setItem(LEVEL_KEY, level);
    } catch {
      /* storage blocked: fine */
    }
    showLevel();
  });
}
showLevel();

$<HTMLButtonElement>('#go').addEventListener('click', begin);
$<HTMLButtonElement>('#again').addEventListener('click', begin);
$<HTMLButtonElement>('#share').addEventListener('click', (e) => {
  // Open the badge's own Share menu.
  e.stopPropagation();
  const badgeShare = document.querySelector('advent-badge')?.shadowRoot?.querySelector<HTMLButtonElement>('button.share');
  badgeShare?.click();
});
muteEl.addEventListener('click', () => {
  sound.setMuted(!sound.muted);
  muteEl.textContent = sound.muted ? '\u{1F507}' : '\u{1F50A}';
});

// ---------------------------------------------------------------------------------------------------------------
// Fixed preview frames for the link picture: ?preview=race and ?preview=end (add &download to save a PNG).

const previewState = (): GameState => {
  const s = createGame(14);
  s.events.length = 0;
  const f0 = s.forks[0];
  const f1 = s.forks[1];
  const f2 = s.forks[2];
  if (f0 === undefined || f1 === undefined || f2 === undefined) throw new Error('not enough forks');
  f0.choice = 'shortcut';
  f0.side = f0.shortcut;
  f1.choice = 'plain';
  f1.side = f1.shortcut === 'left' ? 'right' : 'left';
  s.nextFork = 2;
  s.p = f2.pos - 118;
  s.t = 31.4;
  s.v = 33.6;
  s.rage = 82;
  s.rivalP = s.p + 13;
  s.tree = 61;
  s.uturns = 1;
  s.lastSaid.beating = s.t - 0.3;
  s.lastSaid.pee = s.t - 4;
  s.repeats.pee = 1;
  return s;
};

const renderPreview = (): void => {
  document.body.classList.add('preview');
  startEl.hidden = true;
  const t = 12.3;
  state = previewState();
  vis = new Visuals(5);
  vis.treeAngle = 0.3;
  if (preview === 'end') {
    const result: Result = { won: false, gap: -1.4, playerTime: 71.2, rivalTime: 69.8, late: false, uturns: 2, bestWhine: 'pee', tree: 'lost', finalRage: 78, difficulty: 'normal' };
    state.done = true;
    state.result = result;
    state.treeLost = { p: state.p - 200, t: 0, side: 1 };
    endEl.hidden = false;
    resize();
    renderGame(ctx, lay, state, vis, t);
    renderEnding(ctx, lay, result, t, 3);
  } else {
    running = true;
    chipsEl.hidden = false;
    resize();
    vis.dad = { text: 'I am THIS close.', mood: 'angry', t0: t - 0.4 };
    vis.kid = { text: COMMAND_BY_CMD.beating.label, mood: 'calm', t0: t - 0.3 };
    renderGame(ctx, lay, state, vis, t);
    updateChips();
    running = false;
  }
  if (params.has('download')) {
    canvas.toBlob((blob) => {
      if (blob === null) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `preview-${preview}.png`;
      a.click();
    }, 'image/png');
  }
};

if (preview !== null) {
  void document.fonts?.ready.then(renderPreview);
  renderPreview();
} else {
  resize();
  requestAnimationFrame(frame);
}
