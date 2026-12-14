// Everything drawn on the canvas: the snowy top-down road, both cars, the tree on the roof, the rear-view mirror,
// speech bubbles, the HUD and the family Christmas photo at the end. Reads the game state, never changes it.

import { COMMAND_BY_CMD } from './commands.ts';
import type { Cmd } from './commands.ts';
import { gapSeconds, LEVELS, openFork, TUNING } from './logic.ts';
import type { Fork, GameEvent, GameState, Mood, Result, Side, TreeState } from './logic.ts';

const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smooth = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const hash = (n: number): number => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

const FONT = 'ui-rounded, "Nunito", "Trebuchet MS", system-ui, sans-serif';
const LIGHT_COLORS = ['#ff4d4d', '#ffd23f', '#3ddc97', '#4dabff', '#ff8c42', '#e75cff'];
const ROOF_COLORS = ['#7a2e2e', '#3c4f6b', '#5b4636', '#2f5d50', '#6b3a5b'];

interface Bubble {
  text: string;
  mood: Mood;
  t0: number;
}

interface Flake {
  x: number;
  y: number;
  r: number;
  drift: number;
  fall: number;
}

export interface Layout {
  W: number;
  H: number;
  /** Top of the area free for the game (below the badge). */
  top: number;
  /** Bottom of the area free for the game (above the chips). */
  bottom: number;
}

/** Visual-only state: bubbles, the spring the tree wobbles on, shakes, snowflakes. */
export class Visuals {
  dad: Bubble | null = null;
  kid: Bubble | null = null;
  treeAngle = 0;
  treeVel = 0;
  shake = 0;
  flakes: Flake[] = [];
  lastHeading = 0;
  passT = -10;
  signT = -10;
  rnd: () => number;

  constructor(seed = 1) {
    let x = seed >>> 0 || 1;
    this.rnd = () => {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      return (x >>> 0) / 4294967296;
    };
    for (let i = 0; i < 170; i++) {
      this.flakes.push({ x: this.rnd(), y: this.rnd(), r: 0.6 + this.rnd() * 2.2, drift: this.rnd() * 6.28, fall: 0.4 + this.rnd() * 0.8 });
    }
  }

  onEvent(e: GameEvent, now: number): void {
    if (e.type === 'dad') this.dad = { text: e.text, mood: e.mood, t0: now };
    else if (e.type === 'kid') this.kid = { text: e.text, mood: 'calm', t0: now };
    else if (e.type === 'uturn') {
      this.treeVel += 5;
      this.shake = 1;
    } else if (e.type === 'treeLost') this.shake = 1.2;
    else if (e.type === 'pass') this.passT = now;
    else if (e.type === 'sign') this.signT = now;
    else if (e.type === 'fork' && e.choice === 'shortcut') this.treeVel += 2;
  }

  update(dt: number, s: GameState, heading: number): void {
    // The tree sits on a damped spring, kicked by speed, steering, bumps and U-turns.
    const speedKick = (s.v / 35) ** 2 * 7;
    const steer = (heading - this.lastHeading) / Math.max(dt, 1e-3);
    this.lastHeading = heading;
    let force = -40 * this.treeAngle - 3.2 * this.treeVel + (this.rnd() - 0.5) * speedKick * 14 - steer * 1.6;
    if (s.bumpLeft > 0) force += (this.rnd() - 0.5) * 120;
    if (s.uturnT > 0) force += Math.sin(s.uturnT * 9) * 30;
    this.treeVel += force * dt;
    this.treeAngle = clamp(this.treeAngle + this.treeVel * dt, -0.7, 0.7);
    this.shake = Math.max(0, this.shake - dt * 1.6);
  }
}

interface Geo {
  W: number;
  H: number;
  top: number;
  bottom: number;
  ppu: number;
  playerY: number;
  roadW: number;
  carW: number;
  amp: number;
  cam: number;
  L: number;
}

const forkShape = (u: number): number => smooth(0, 0.28, u) * (1 - smooth(0.72, 1, u));

const forkAt = (s: GameState, pos: number): { f: Fork; shape: number } | null => {
  for (const f of s.forks) {
    if (pos >= f.pos && pos <= f.pos + TUNING.branchLen) return { f, shape: forkShape((pos - f.pos) / TUNING.branchLen) };
  }
  return null;
};

const centerX = (g: Geo, pos: number): number => {
  const env = smooth(0, 70, pos) * (1 - smooth(g.L - 160, g.L - 50, pos));
  return g.W / 2 + g.amp * env * (0.62 * Math.sin(pos / 95) + 0.38 * Math.sin(pos / 41 + 1.3));
};

const sideSign = (side: Side): number => (side === 'left' ? -1 : 1);
const plainOf = (f: Fork): Side => (f.shortcut === 'left' ? 'right' : 'left');

/** Screen x of a car at track position `pos`, in its lane, or on the branch it takes at a fork. */
const carX = (g: Geo, s: GameState, pos: number, rival: boolean): number => {
  const c = centerX(g, pos);
  const lane = (rival ? -0.22 : 0.22) * g.roadW;
  const at = forkAt(s, pos);
  if (at === null) return c + lane;
  const side: Side = rival ? plainOf(at.f) : (at.f.side ?? plainOf(at.f));
  // Keep to a lane even on a branch, so two cars on the same branch don't overlap.
  return c + lane * (1 - at.shape * 0.25) + sideSign(side) * at.shape * g.roadW;
};

const screenY = (g: Geo, pos: number): number => g.playerY - (pos - g.cam) * g.ppu;

const headingAt = (g: Geo, s: GameState, pos: number, rival: boolean): number =>
  Math.atan2(carX(g, s, pos + 3, rival) - carX(g, s, pos - 3, rival), 6 * g.ppu);

const geometry = (lay: Layout, s: GameState): Geo => {
  const { W, H, top, bottom } = lay;
  const playH = bottom - top;
  const carW = clamp(Math.min(W * 0.075, playH * 0.075), 24, 46);
  const ppu = playH / 150;
  return {
    W,
    H,
    top,
    bottom,
    ppu,
    playerY: top + playH * 0.72,
    roadW: carW * 3.1,
    carW,
    amp: Math.min(W * 0.17, 150),
    // Near the end, let the car slide down the screen so Grandma's house fits in view.
    cam: s.p + smooth(TUNING.trackLength - 160, TUNING.trackLength, s.p) * 14,
    L: TUNING.trackLength,
  };
};

export const playerHeading = (lay: Layout, s: GameState): number => headingAt(geometry(lay, s), s, s.p, false);

const roundRect = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void => {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
};

// ---------------------------------------------------------------------------------------------------------------
// The world

const drawRoad = (ctx: CanvasRenderingContext2D, g: Geo, s: GameState, s0: number, s1: number): void => {
  type Poly = { left: [number, number][]; right: [number, number][]; kind: 'road' | 'gravel' };
  const polys: Poly[] = [];
  const end = Math.min(s1, g.L + 14);
  const strip = (a: number, b: number, kind: Poly['kind'], cx: (pos: number) => number, w: (pos: number) => number): void => {
    if (b <= a) return;
    const poly: Poly = { left: [], right: [], kind };
    const n = Math.max(2, Math.ceil((b - a) / 1.5));
    for (let i = 0; i <= n; i++) {
      const pos = a + ((b - a) * i) / n;
      const y = screenY(g, pos);
      const x = cx(pos);
      const half = w(pos) / 2;
      poly.left.push([x - half, y]);
      poly.right.push([x + half, y]);
    }
    polys.push(poly);
  };
  let pos = s0;
  while (pos < end) {
    const next = s.forks.find((f) => f.pos + TUNING.branchLen > pos);
    if (next === undefined || next.pos >= end) {
      strip(pos, end, 'road', (q) => centerX(g, q), () => g.roadW);
      break;
    }
    if (next.pos > pos) strip(pos, next.pos, 'road', (q) => centerX(g, q), () => g.roadW);
    const a = Math.max(pos, next.pos);
    const b = Math.min(end, next.pos + TUNING.branchLen);
    const shape = (q: number): number => forkShape((q - next.pos) / TUNING.branchLen);
    const w = (q: number): number => lerp(g.roadW, g.roadW * 0.66, shape(q));
    for (const side of [next.shortcut, plainOf(next)]) {
      strip(a, b, side === next.shortcut ? 'gravel' : 'road', (q) => centerX(g, q) + sideSign(side) * shape(q) * g.roadW, w);
    }
    pos = b;
  }
  const trace = (p: Poly, grow: number): void => {
    ctx.beginPath();
    p.left.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x - grow, y) : ctx.lineTo(x - grow, y)));
    for (let i = p.right.length - 1; i >= 0; i--) {
      const pt = p.right[i] as [number, number];
      ctx.lineTo(pt[0] + grow, pt[1]);
    }
    ctx.closePath();
  };
  ctx.fillStyle = '#9fb0c6';
  for (const p of polys) {
    trace(p, 7);
    ctx.fill();
  }
  for (const p of polys) {
    trace(p, 0);
    ctx.fillStyle = p.kind === 'gravel' ? '#7a6652' : '#3b4150';
    ctx.fill();
  }
  // Tyre tracks in the snow on the road, bumps on the gravel, a dashed centre line on the main road.
  for (const p of polys) {
    if (p.kind === 'gravel') {
      ctx.fillStyle = '#5d4c3c';
      for (let i = 0; i < p.left.length; i += 2) {
        const l = p.left[i] as [number, number];
        const r = p.right[i] as [number, number];
        const k = Math.floor(g.cam) + i;
        const fx = hash(k + Math.round(l[1]));
        ctx.beginPath();
        ctx.arc(lerp(l[0], r[0], 0.15 + fx * 0.7), l[1], 2 + fx * 2.5, 0, 6.29);
        ctx.fill();
      }
    }
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = Math.max(2, g.carW * 0.08);
  ctx.setLineDash([g.ppu * 4, g.ppu * 5]);
  ctx.lineDashOffset = g.cam * g.ppu;
  for (const p of polys) {
    if (p.kind !== 'road' || p.left.length < 2) continue;
    // Only main-road strips get a centre line (their width is the full road width).
    const l0 = p.left[0] as [number, number];
    const r0 = p.right[0] as [number, number];
    if (Math.abs(r0[0] - l0[0] - g.roadW) > 1) continue;
    ctx.beginPath();
    p.left.forEach(([x, y], i) => {
      const r = p.right[i] as [number, number];
      const mx = (x + r[0]) / 2;
      if (i === 0) ctx.moveTo(mx, y);
      else ctx.lineTo(mx, y);
    });
    ctx.stroke();
  }
  ctx.setLineDash([]);
};

const drawPine = (ctx: CanvasRenderingContext2D, x: number, y: number, r: number, seed: number): void => {
  ctx.fillStyle = 'rgba(30,45,80,0.25)';
  ctx.beginPath();
  ctx.ellipse(x + r * 0.35, y + r * 0.3, r, r * 0.8, 0, 0, 6.29);
  ctx.fill();
  const layers = [
    ['#1d4d34', 1],
    ['#26623f', 0.72],
    ['#2f7a4b', 0.45],
  ] as const;
  for (const [col, k] of layers) {
    ctx.fillStyle = col;
    ctx.beginPath();
    const n = 8;
    for (let i = 0; i < n * 2; i++) {
      const a = (i / (n * 2)) * Math.PI * 2 + seed;
      const rr = r * k * (i % 2 === 0 ? 1 : 0.62);
      const px = x + Math.cos(a) * rr;
      const py = y + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  for (let i = 0; i < 4; i++) {
    const a = seed * 3 + i * 1.7;
    ctx.beginPath();
    ctx.arc(x + Math.cos(a) * r * 0.5, y + Math.sin(a) * r * 0.5 - r * 0.1, r * 0.16, 0, 6.29);
    ctx.fill();
  }
};

const drawHouse = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, seed: number, now: number, grandma = false): void => {
  const h = w * 0.62;
  const wall = h * 0.55;
  const roofCol = grandma ? '#8c2f39' : (ROOF_COLORS[Math.floor(seed * ROOF_COLORS.length)] ?? '#7a2e2e');
  // Shadow, roof (seen from above, covered in snow), then the front wall with lit windows.
  ctx.fillStyle = 'rgba(30,45,80,0.25)';
  ctx.fillRect(x - w / 2 + 8, y - h / 2 + 8, w, h + wall * 0.3);
  ctx.fillStyle = roofCol;
  ctx.fillRect(x - w / 2, y - h / 2, w, h);
  ctx.fillStyle = '#eef3fa';
  ctx.fillRect(x - w / 2 + 3, y - h / 2 + 2, w - 6, h * 0.42);
  ctx.fillStyle = '#d5deea';
  ctx.fillRect(x - w / 2 + 3, y - h / 2 + h * 0.5, w - 6, h * 0.42);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(x - w / 2, y - 1, w, 2);
  // Chimney.
  ctx.fillStyle = '#6d5146';
  ctx.fillRect(x + w * 0.22, y - h * 0.38, w * 0.1, h * 0.22);
  // Front wall.
  const wy = y + h / 2;
  ctx.fillStyle = grandma ? '#e9d8b4' : '#c9b79a';
  ctx.fillRect(x - w / 2, wy, w, wall);
  const nWin = grandma ? 4 : 2 + Math.floor(seed * 2);
  for (let i = 0; i < nWin; i++) {
    const wx = x - w / 2 + ((i + 0.5) / nWin) * w;
    if (grandma && (i === 1 || i === 2)) continue;
    const flick = 0.85 + 0.15 * Math.sin(now * 3 + seed * 20 + i);
    const glow = ctx.createRadialGradient(wx, wy + wall * 0.45, 1, wx, wy + wall * 0.45, w * 0.22);
    glow.addColorStop(0, `rgba(255,214,120,${0.55 * flick})`);
    glow.addColorStop(1, 'rgba(255,214,120,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(wx - w * 0.22, wy - w * 0.1, w * 0.44, wall + w * 0.3);
    ctx.fillStyle = `rgb(255,${Math.round(205 * flick)},110)`;
    ctx.fillRect(wx - w * 0.06, wy + wall * 0.22, w * 0.12, wall * 0.46);
    ctx.fillStyle = '#5a3d2b';
    ctx.fillRect(wx - 1, wy + wall * 0.22, 2, wall * 0.46);
  }
  // Lights along the eaves.
  const n = Math.max(5, Math.floor(w / 9));
  for (let i = 0; i < n; i++) {
    const lx = x - w / 2 + ((i + 0.5) / n) * w;
    const on = Math.sin(now * 4 + i * 1.3 + seed * 9) > -0.3;
    ctx.fillStyle = on ? (LIGHT_COLORS[(i + Math.floor(seed * 6)) % LIGHT_COLORS.length] ?? '#fff') : '#555';
    ctx.beginPath();
    ctx.arc(lx, wy + 1 + Math.sin((i / n) * Math.PI * 6) * 1.2, 2, 0, 6.29);
    ctx.fill();
  }
};

const drawSnowman = (ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void => {
  ctx.fillStyle = 'rgba(30,45,80,0.22)';
  ctx.beginPath();
  ctx.ellipse(x + r * 0.5, y + r * 0.5, r * 1.1, r * 0.8, 0, 0, 6.29);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#b8c6d8';
  for (const [dy, k] of [
    [0, 1],
    [-r * 1.1, 0.72],
    [-r * 1.9, 0.5],
  ] as const) {
    ctx.beginPath();
    ctx.arc(x, y + dy, r * k, 0, 6.29);
    ctx.fill();
    ctx.stroke();
  }
  ctx.fillStyle = '#ff8c1a';
  ctx.beginPath();
  ctx.moveTo(x, y - r * 1.9);
  ctx.lineTo(x + r * 0.7, y - r * 1.8);
  ctx.lineTo(x, y - r * 1.75);
  ctx.fill();
  ctx.fillStyle = '#b8232f';
  ctx.fillRect(x - r * 0.6, y - r * 1.5, r * 1.2, r * 0.18);
};

/** Pines, snowmen and houses by the road, placed from a hash of 14 m cells so they never move. */
const drawScenery = (ctx: CanvasRenderingContext2D, g: Geo, s: GameState, s0: number, s1: number, now: number): void => {
  const cell = 14;
  for (let i = Math.floor(s0 / cell) - 2; i <= Math.ceil(s1 / cell) + 1; i++) {
    for (const side of [-1, 1]) {
      const h = hash(i * 2 + (side > 0 ? 1 : 0));
      const h2 = hash(i * 7.3 + side * 3.1);
      const pos = i * cell + h2 * cell;
      if (pos > g.L + 40) continue;
      let clear = g.roadW / 2 + 26;
      for (const f of s.forks) {
        if (pos > f.pos - 20 && pos < f.pos + TUNING.branchLen + 20) clear += g.roadW * 1.05;
      }
      const y = screenY(g, pos);
      const c = centerX(g, pos);
      const type = h < 0.5 ? 'pine' : h < 0.58 ? 'snowman' : h < 0.68 && pos < g.L - 120 ? 'house' : 'none';
      if (type === 'none') continue;
      const extra = type === 'house' ? 40 + h2 * 50 : h2 * Math.max(40, g.W * 0.3);
      const x = c + side * (clear + extra);
      if (type === 'pine') drawPine(ctx, x, y, g.carW * (0.5 + hash(i + 99) * 0.5), h * 10);
      else if (type === 'snowman') drawSnowman(ctx, x, y, g.carW * 0.22);
      else drawHouse(ctx, x + side * g.carW, y, g.carW * 2.4, h2, now);
    }
  }
};

/** Christmas lights strung on posts along every road edge. */
const drawLights = (ctx: CanvasRenderingContext2D, g: Geo, s: GameState, s0: number, s1: number, now: number): void => {
  const step = 7;
  type Bulb = [number, number, string, number] | null;
  const lines: Bulb[][] = [[], [], [], []];
  for (let k = Math.floor(s0 / step); k * step <= Math.min(s1, g.L); k++) {
    const pos = k * step;
    const y = screenY(g, pos);
    const c = centerX(g, pos);
    const at = forkAt(s, pos);
    const shape = at?.shape ?? 0;
    const w = lerp(g.roadW, g.roadW * 0.66, shape);
    const off = shape * g.roadW;
    const edge = 10;
    const xs = [c - off - w / 2 - edge, c + off + w / 2 + edge, c - off + w / 2 + edge, c + off - w / 2 - edge];
    xs.forEach((x, j) => {
      const line = lines[j] as Bulb[];
      if (j >= 2 && shape < 0.55) {
        line.push(null); // inner edges of a fork only exist where the roads are apart
        return;
      }
      const col = LIGHT_COLORS[(k + j * 2) % LIGHT_COLORS.length] ?? '#fff';
      const tw = 0.55 + 0.45 * Math.sin(now * 3.1 + k * 1.7 + j);
      line.push([x, y, col, tw]);
    });
  }
  ctx.strokeStyle = 'rgba(20,25,35,0.6)';
  ctx.lineWidth = 1;
  for (const line of lines) {
    ctx.beginPath();
    line.forEach((bulb, i) => {
      if (bulb === null) return;
      const [x, y] = bulb;
      const prev = line[i - 1];
      if (prev === undefined || prev === null) ctx.moveTo(x, y);
      else ctx.quadraticCurveTo((x + prev[0]) / 2 + 3, (y + prev[1]) / 2, x, y);
    });
    ctx.stroke();
  }
  ctx.globalCompositeOperation = 'lighter';
  for (const line of lines) {
    for (const bulb of line) {
      if (bulb === null) continue;
      const [x, y, col, tw] = bulb;
      ctx.globalAlpha = 0.35 * tw;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, 6.29);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  for (const line of lines) {
    for (const bulb of line) {
      if (bulb === null) continue;
      const [x, y, col, tw] = bulb;
      ctx.fillStyle = tw > 0.25 ? col : '#444';
      ctx.beginPath();
      ctx.arc(x, y, 2.6, 0, 6.29);
      ctx.fill();
    }
  }
};

const drawSigns = (ctx: CanvasRenderingContext2D, g: Geo, s: GameState): void => {
  const scale = clamp(g.carW / 36, 0.75, 1.25);
  s.forks.forEach((f) => {
    // Warning sign on the roadside, then the fork sign in the middle, where the roads split.
    const wy = screenY(g, f.pos - 70);
    if (wy > g.top - 40 && wy < g.H + 40) {
      const wx = centerX(g, f.pos - 70) + g.roadW / 2 + 26 * scale;
      ctx.save();
      ctx.translate(wx, wy);
      ctx.scale(scale, scale);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#ffcc33';
      ctx.strokeStyle = '#222';
      ctx.lineWidth = 2;
      ctx.fillRect(-11, -11, 22, 22);
      ctx.strokeRect(-11, -11, 22, 22);
      ctx.rotate(-Math.PI / 4);
      ctx.strokeStyle = '#222';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(0, 9);
      ctx.lineTo(0, 0);
      ctx.lineTo(-6, -7);
      ctx.moveTo(0, 0);
      ctx.lineTo(6, -7);
      ctx.stroke();
      ctx.restore();
    }
    const pos = f.pos + 32;
    const y = screenY(g, pos);
    if (y < g.top - 60 || y > g.H + 60) return;
    const x = centerX(g, pos);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.fillStyle = '#4a3020';
    ctx.fillRect(-3, 0, 6, 26);
    const left = f.shortcut === 'left' ? '← Shortcut?' : '← Grandma’s';
    const right = f.shortcut === 'right' ? 'Shortcut? →' : 'Grandma’s →';
    ctx.font = `800 13px ${FONT}`;
    const tw = Math.max(ctx.measureText(left).width, ctx.measureText(right).width) + 18;
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    roundRect(ctx, -tw / 2 + 4, -40, tw, 46, 6);
    ctx.fill();
    ctx.fillStyle = '#8a5a35';
    roundRect(ctx, -tw / 2, -44, tw, 46, 6);
    ctx.fill();
    ctx.strokeStyle = '#5b3a20';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-tw / 2 + 3, -46, tw - 6, 4);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = f.shortcut === 'left' ? '#ffd27a' : '#fff8ea';
    ctx.fillText(left, 0, -30);
    ctx.fillStyle = f.shortcut === 'right' ? '#ffd27a' : '#fff8ea';
    ctx.fillText(right, 0, -12);
    ctx.restore();
  });
};

const drawGrandma = (ctx: CanvasRenderingContext2D, x: number, y: number, k: number, now: number, wave = true): void => {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.fillStyle = '#7d4fa0';
  ctx.beginPath();
  ctx.moveTo(-9, 0);
  ctx.lineTo(9, 0);
  ctx.lineTo(6, -20);
  ctx.lineTo(-6, -20);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(-5, -16, 10, 9);
  ctx.fillStyle = '#f2c9a5';
  ctx.beginPath();
  ctx.arc(0, -26, 6.5, 0, 6.29);
  ctx.fill();
  ctx.fillStyle = '#d9d9e0';
  ctx.beginPath();
  ctx.arc(0, -31, 5.5, Math.PI, 0);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, -35, 3.2, 0, 6.29);
  ctx.fill();
  ctx.fillStyle = '#333';
  ctx.fillRect(-3, -27, 2, 1.5);
  ctx.fillRect(1, -27, 2, 1.5);
  ctx.strokeStyle = '#7d4fa0';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  const a = wave ? -2.2 + Math.sin(now * 8) * 0.5 : -0.4;
  ctx.beginPath();
  ctx.moveTo(6, -17);
  ctx.lineTo(6 + Math.cos(a) * 11, -17 + Math.sin(a) * 11);
  ctx.stroke();
  ctx.restore();
};

const drawGrandmasHouse = (ctx: CanvasRenderingContext2D, g: Geo, now: number): void => {
  const y = screenY(g, g.L + 30);
  if (y > g.H + 200 || y < g.top - 300) return;
  const x = centerX(g, g.L + 30);
  const w = clamp(g.roadW * 2, 170, 260);
  drawHouse(ctx, x, y, w, 0.3, now, true);
  const wy = y + w * 0.31;
  const wall = w * 0.62 * 0.55;
  // Open door with warm light, Grandma waving, wreath above.
  const glow = ctx.createRadialGradient(x, wy + wall, 4, x, wy + wall, w * 0.5);
  glow.addColorStop(0, 'rgba(255,200,110,0.65)');
  glow.addColorStop(1, 'rgba(255,200,110,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(x - w * 0.5, wy, w, w * 0.6);
  ctx.fillStyle = '#ffd98a';
  ctx.fillRect(x - w * 0.09, wy + wall * 0.18, w * 0.18, wall * 0.82);
  drawGrandma(ctx, x, wy + wall, w / 170, now);
  ctx.strokeStyle = '#2e7d4f';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(x, wy + wall * 0.05, 7, 0, 6.29);
  ctx.stroke();
  ctx.fillStyle = '#c62828';
  ctx.fillRect(x - 3, wy + wall * 0.05 + 5, 6, 4);
  ctx.font = `800 ${Math.round(clamp(w / 13, 12, 18))}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff6e0';
  ctx.strokeStyle = 'rgba(40,20,10,0.6)';
  ctx.lineWidth = 3;
  ctx.strokeText('GRANDMA’S', x, y - w * 0.36);
  ctx.fillText('GRANDMA’S', x, y - w * 0.36);
};

const drawTreeShape = (ctx: CanvasRenderingContext2D, len: number, wid: number): void => {
  // A pine lying flat, tip forward, trunk sticking out the back.
  ctx.fillStyle = '#5a3a22';
  ctx.fillRect(-wid * 0.09, len * 0.42, wid * 0.18, len * 0.16);
  ctx.fillStyle = '#1f5a37';
  ctx.beginPath();
  ctx.moveTo(0, -len * 0.5);
  const steps = 5;
  for (let i = 1; i <= steps; i++) {
    const yy = -len * 0.5 + (len * 0.92 * i) / steps;
    const ww = (wid / 2) * (i / steps) + 2;
    ctx.lineTo(ww, yy);
    ctx.lineTo(ww * 0.6, yy - 2);
  }
  for (let i = steps; i >= 1; i--) {
    const yy = -len * 0.5 + (len * 0.92 * i) / steps;
    const ww = (wid / 2) * (i / steps) + 2;
    ctx.lineTo(-ww * 0.6, yy - 2);
    ctx.lineTo(-ww, yy);
  }
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#2f7a4b';
  ctx.beginPath();
  ctx.moveTo(0, -len * 0.45);
  ctx.lineTo(wid * 0.18, len * 0.3);
  ctx.lineTo(-wid * 0.18, len * 0.3);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  for (let i = 0; i < 5; i++) {
    ctx.beginPath();
    ctx.arc(((i % 2) - 0.5) * wid * 0.35, -len * 0.3 + i * len * 0.15, 1.6, 0, 6.29);
    ctx.fill();
  }
};

const drawCar = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  w: number,
  kind: 'dad' | 'rival',
  opts: { tree?: { angle: number; tilt: number } | null; brake?: boolean; now: number; wave?: boolean },
): void => {
  const len = kind === 'dad' ? w * 1.95 : w * 2.15;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  // Headlights.
  ctx.globalCompositeOperation = 'lighter';
  const beam = ctx.createLinearGradient(0, -len / 2, 0, -len / 2 - w * 3.2);
  beam.addColorStop(0, 'rgba(255,240,190,0.35)');
  beam.addColorStop(1, 'rgba(255,240,190,0)');
  ctx.fillStyle = beam;
  ctx.beginPath();
  ctx.moveTo(-w * 0.35, -len / 2);
  ctx.lineTo(w * 0.35, -len / 2);
  ctx.lineTo(w * 1.1, -len / 2 - w * 3.2);
  ctx.lineTo(-w * 1.1, -len / 2 - w * 3.2);
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
  // Shadow and body.
  ctx.fillStyle = 'rgba(20,30,50,0.35)';
  roundRect(ctx, -w / 2 + 4, -len / 2 + 5, w, len, w * 0.28);
  ctx.fill();
  ctx.fillStyle = kind === 'dad' ? '#c0392b' : '#2f7fb8';
  roundRect(ctx, -w / 2, -len / 2, w, len, w * 0.28);
  ctx.fill();
  ctx.strokeStyle = kind === 'dad' ? '#7f1d14' : '#1b4f75';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // Windows.
  ctx.fillStyle = '#1c2a3f';
  roundRect(ctx, -w * 0.38, -len * 0.3, w * 0.76, len * 0.16, 4);
  ctx.fill();
  roundRect(ctx, -w * 0.36, len * 0.27, w * 0.72, len * 0.11, 3);
  ctx.fill();
  ctx.fillStyle = kind === 'dad' ? '#d65548' : '#4d98cf';
  roundRect(ctx, -w * 0.4, -len * 0.13, w * 0.8, len * 0.39, 5);
  ctx.fill();
  // Lights.
  ctx.fillStyle = '#fff4c2';
  ctx.fillRect(-w * 0.42, -len / 2 + 1, w * 0.2, 3);
  ctx.fillRect(w * 0.22, -len / 2 + 1, w * 0.2, 3);
  ctx.fillStyle = opts.brake ? '#ff2a2a' : '#8b1a1a';
  ctx.fillRect(-w * 0.44, len / 2 - 4, w * 0.22, 3);
  ctx.fillRect(w * 0.22, len / 2 - 4, w * 0.22, 3);
  if (opts.brake) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = 'rgba(255,40,40,0.35)';
    ctx.beginPath();
    ctx.ellipse(0, len / 2 + 4, w * 0.7, 8, 0, 0, 6.29);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }
  if (kind === 'rival') {
    // Wreath on the front, the cousins' arms waving out of the windows.
    ctx.strokeStyle = '#2e7d4f';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, -len / 2 + 6, 4, 0, 6.29);
    ctx.stroke();
    if (opts.wave) {
      ctx.strokeStyle = '#f2c9a5';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      for (const side of [-1, 1]) {
        const a = Math.sin(opts.now * 12 + side) * 0.6;
        ctx.beginPath();
        ctx.moveTo(side * w * 0.5, len * 0.05);
        ctx.lineTo(side * (w * 0.5 + Math.cos(a) * 9), len * 0.05 + Math.sin(a) * 9 - 4);
        ctx.stroke();
      }
    }
  }
  if (opts.tree) {
    ctx.save();
    ctx.rotate(opts.tree.angle + opts.tree.tilt);
    ctx.translate(opts.tree.angle * 4, 0);
    drawTreeShape(ctx, len * 1.08, w * 0.95);
    ctx.restore();
    // Straps.
    ctx.strokeStyle = '#e0b040';
    ctx.lineWidth = 2;
    for (const yy of [-len * 0.08, len * 0.16]) {
      ctx.beginPath();
      ctx.moveTo(-w / 2, yy);
      ctx.lineTo(w / 2, yy + opts.tree.angle * 6);
      ctx.stroke();
    }
  }
  ctx.restore();
};

const drawBubble = (
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  opts: { maxW: number; tail: 'up' | 'down'; tailX?: number; color: string; ink: string; size: number; alpha: number; shout?: boolean },
): void => {
  ctx.save();
  ctx.globalAlpha = opts.alpha;
  ctx.font = `${opts.shout ? 900 : 800} ${opts.size}px ${FONT}`;
  const words = text.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const test = cur === '' ? w : `${cur} ${w}`;
    if (ctx.measureText(test).width > opts.maxW && cur !== '') {
      lines.push(cur);
      cur = w;
    } else cur = test;
  }
  lines.push(cur);
  const lh = opts.size * 1.2;
  const bw = Math.min(opts.maxW, Math.max(...lines.map((l) => ctx.measureText(l).width))) + opts.size * 1.2;
  const bh = lines.length * lh + opts.size * 0.8;
  const bx = clamp(x - bw / 2, 6, ctx.canvas.clientWidth - bw - 6);
  const by = opts.tail === 'up' ? y + 10 : y - bh - 10;
  const tx = clamp(opts.tailX ?? x, bx + 12, bx + bw - 12);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  roundRect(ctx, bx + 3, by + 4, bw, bh, 12);
  ctx.fill();
  ctx.fillStyle = opts.color;
  roundRect(ctx, bx, by, bw, bh, 12);
  ctx.fill();
  ctx.beginPath();
  if (opts.tail === 'up') {
    ctx.moveTo(tx - 8, by + 1);
    ctx.lineTo(tx, by - 10);
    ctx.lineTo(tx + 8, by + 1);
  } else {
    ctx.moveTo(tx - 8, by + bh - 1);
    ctx.lineTo(tx, by + bh + 10);
    ctx.lineTo(tx + 8, by + bh - 1);
  }
  ctx.fill();
  ctx.fillStyle = opts.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((l, i) => ctx.fillText(l, bx + bw / 2, by + opts.size * 0.4 + lh * (i + 0.5)));
  ctx.restore();
};

// ---------------------------------------------------------------------------------------------------------------
// HUD

const label = (ctx: CanvasRenderingContext2D, text: string, x: number, y: number, fill: string): void => {
  ctx.strokeStyle = 'rgba(8,12,28,0.85)';
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
};

const rageColor = (rage: number): string => (rage > TUNING.sweetHi ? '#ff3b30' : rage >= TUNING.sweetLo ? '#34c759' : '#8fa3bf');

/** The rear-view mirror with Dad's eyes: the star of the show. Returns the bottom of the mirror block. */
const drawMirror = (ctx: CanvasRenderingContext2D, lay: Layout, s: GameState, vis: Visuals, now: number): number => {
  const { W } = lay;
  const mw = clamp(W * 0.36, 150, 300);
  const mh = mw * 0.32;
  const r = clamp(s.rage / 100, 0, 1);
  const hot = smooth(0.55, 0.95, r);
  const jitter = (hot * 2.5 + vis.shake * 5) * Math.sin(now * 47);
  const x = W / 2 - mw / 2 + jitter;
  const y = lay.top + 6;
  ctx.save();
  // Stem and frame.
  ctx.fillStyle = '#20242c';
  ctx.fillRect(W / 2 - 4, lay.top - 6, 8, 12);
  roundRect(ctx, x - 5, y - 5, mw + 10, mh + 10, mh * 0.5);
  ctx.fill();
  roundRect(ctx, x, y, mw, mh, mh * 0.45);
  ctx.save();
  ctx.clip();
  // Car interior behind Dad, then his face band.
  ctx.fillStyle = '#4a5468';
  ctx.fillRect(x, y, mw, mh);
  const skin = `rgb(${Math.round(lerp(236, 240, r))},${Math.round(lerp(196, 128, hot))},${Math.round(lerp(160, 108, hot))})`;
  ctx.fillStyle = skin;
  ctx.fillRect(x, y + mh * 0.18, mw, mh);
  // Hair.
  ctx.fillStyle = '#4b3423';
  ctx.fillRect(x, y, mw, mh * 0.2);
  const cy = y + mh * 0.58;
  const ex = mw * 0.19;
  for (const side of [-1, 1]) {
    const cx = W / 2 + jitter + side * ex;
    const ew = mw * 0.13;
    const squint = lerp(1, 0.55, hot);
    const eh = mh * 0.24 * squint;
    // Sclera turns red, with veins.
    ctx.fillStyle = `rgb(255,${Math.round(lerp(255, 120, hot))},${Math.round(lerp(255, 110, hot))})`;
    ctx.beginPath();
    ctx.ellipse(cx, cy, ew, eh, 0, 0, 6.29);
    ctx.fill();
    if (hot > 0.2) {
      ctx.strokeStyle = `rgba(190,0,0,${hot * 0.8})`;
      ctx.lineWidth = 1;
      for (let i = 0; i < 4; i++) {
        const a = i * 1.6 + side;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * ew, cy + Math.sin(a) * eh);
        ctx.lineTo(cx + Math.cos(a) * ew * 0.45, cy + Math.sin(a) * eh * 0.4);
        ctx.stroke();
      }
    }
    // Pupils dart to the back seat (towards you) when angry.
    const look = lerp(0, 0.35, r) * ew;
    ctx.fillStyle = '#3a2a1a';
    ctx.beginPath();
    ctx.arc(cx + side * -0.1 * ew, cy + look * 0.3, eh * lerp(0.62, 0.42, hot), 0, 6.29);
    ctx.fill();
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.arc(cx + side * -0.1 * ew, cy + look * 0.3, eh * lerp(0.35, 0.18, hot), 0, 6.29);
    ctx.fill();
    // Eyebrows: relaxed, then a furious V.
    ctx.strokeStyle = '#3b2616';
    ctx.lineWidth = mh * 0.08;
    ctx.lineCap = 'round';
    const tilt = lerp(-0.08, 0.55, r) * side;
    const by = cy - eh - mh * 0.1 + hot * mh * 0.05;
    ctx.beginPath();
    ctx.moveTo(cx - ew * 1.05, by - Math.sin(tilt) * ew * -1 * side * side);
    ctx.lineTo(cx + ew * 1.05, by + Math.sin(tilt) * ew);
    ctx.stroke();
  }
  // Steam and sweat when it's bad.
  if (hot > 0.5) {
    ctx.fillStyle = `rgba(255,255,255,${(hot - 0.5) * 0.9})`;
    for (let i = 0; i < 3; i++) {
      const t = (now * 0.8 + i / 3) % 1;
      ctx.beginPath();
      ctx.arc(x + mw * (0.08 + i * 0.4), y + mh * (0.3 - t * 0.4), 3 + t * 6, 0, 6.29);
      ctx.fill();
    }
  }
  ctx.restore();
  // Glass glare.
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath();
  ctx.moveTo(x + mw * 0.1, y);
  ctx.lineTo(x + mw * 0.3, y);
  ctx.lineTo(x + mw * 0.18, y + mh);
  ctx.lineTo(x, y + mh);
  ctx.fill();
  ctx.restore();

  // Rage meter: slow (grey-blue), sweet zone (green), U-turn (red).
  const by = y + mh + 9;
  const bh = 12;
  const bx = W / 2 - mw / 2;
  ctx.fillStyle = 'rgba(10,14,24,0.75)';
  roundRect(ctx, bx - 3, by - 3, mw + 6, bh + 6, 8);
  ctx.fill();
  const seg = (a: number, b: number, col: string): void => {
    ctx.fillStyle = col;
    ctx.fillRect(bx + (mw * a) / 100, by, (mw * (b - a)) / 100, bh);
  };
  seg(0, TUNING.sweetLo, '#3a4a63');
  seg(TUNING.sweetLo, TUNING.sweetHi, '#1f5e35');
  seg(TUNING.sweetHi, 100, '#6b1d1d');
  ctx.fillStyle = rageColor(s.rage);
  ctx.fillRect(bx, by + 2, (mw * clamp(s.rage, 0, 100)) / 100, bh - 4);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(bx + (mw * clamp(s.rage, 0, 100)) / 100 - 1.5, by - 3, 3, bh + 6);
  ctx.font = `800 ${Math.round(clamp(mw / 22, 9, 12))}px ${FONT}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  label(ctx, mw < 230 ? 'RAGE' : 'DAD’S RAGE = SPEED', bx, by + bh + 5, '#cfe0ff');
  ctx.textAlign = 'right';
  const red = s.uturnT <= 0 && s.rage > TUNING.sweetHi;
  const zone = s.uturnT > 0 ? 'U-TURN!' : red ? 'DANGER' : s.rage >= TUNING.sweetLo ? 'FAST' : 'SLOW';
  label(ctx, `${Math.round(s.v * 3.6)} km/h · ${zone}`, bx + mw, by + bh + 5, rageColor(s.rage));
  if (red) {
    // The fuse: a shrinking bar and a flashing hint, so there's time to say sorry.
    const left = clamp(1 - s.fuseT / s.fuse, 0, 1);
    const flash = Math.sin(now * 18) > 0;
    ctx.strokeStyle = flash ? '#ff3b30' : '#ffd23f';
    ctx.lineWidth = 3;
    roundRect(ctx, bx - 5, by - 5, mw + 10, bh + 10, 9);
    ctx.stroke();
    ctx.fillStyle = '#ffd23f';
    ctx.fillRect(bx, by + bh + 2, mw * left, 3);
    const fs = Math.round(clamp(mw / 14, 13, 20));
    ctx.font = `900 ${fs}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const msg = 'SAY “SORRY, DAD”!';
    const tw = ctx.measureText(msg).width + 20;
    ctx.fillStyle = flash ? '#ff3b30' : '#b8232f';
    roundRect(ctx, W / 2 - tw / 2, y - fs * 0.55, tw, fs * 1.5, fs * 0.5);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(msg, W / 2, y + fs * 0.2 + 1);
  }
  return by + bh + 26;
};

const drawHud = (ctx: CanvasRenderingContext2D, lay: Layout, s: GameState, vis: Visuals, g: Geo, now: number): void => {
  const { W } = lay;
  const mirrorBottom = drawMirror(ctx, lay, s, vis, now);
  const mw = clamp(W * 0.36, 150, 300);
  const colW = (W - mw) / 2 - 18;
  const small = W < 600;

  // Gap to the cousins, top left.
  const gap = gapSeconds(s);
  const ahead = gap >= 0;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = `800 ${small ? 10 : 12}px ${FONT}`;
  label(ctx, `${small ? 'COUSINS' : 'VS THE HENDERSONS'} · ${LEVELS[s.difficulty].name.toUpperCase()}`, 12, lay.top + 6, '#cfe0ff');
  ctx.font = `900 ${Math.round(clamp(colW / 4.2, 18, 34))}px ${FONT}`;
  ctx.fillStyle = ahead ? '#4cff8a' : '#ff5a52';
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = 4;
  const gapText = `${ahead ? '+' : '−'}${Math.abs(gap).toFixed(1)} s`;
  ctx.strokeText(gapText, 12, lay.top + 20);
  ctx.fillText(gapText, 12, lay.top + 20);
  ctx.font = `700 ${small ? 10 : 12}px ${FONT}`;
  label(ctx, ahead ? 'you’re ahead' : 'behind', 12, lay.top + 22 + clamp(colW / 4.2, 18, 34), '#ffffff');

  // Tree stability, top right (below the badge).
  const tx = W - 12;
  const tree = s.treeLost ? 0 : s.tree;
  ctx.textAlign = 'right';
  ctx.font = `800 ${small ? 10 : 12}px ${FONT}`;
  label(ctx, 'TREE ON ROOF', tx, lay.top + 6, '#cfe0ff');
  const tbw = clamp(colW, 70, 150);
  ctx.fillStyle = 'rgba(10,14,24,0.75)';
  roundRect(ctx, tx - tbw - 2, lay.top + 21, tbw + 4, 14, 7);
  ctx.fill();
  ctx.fillStyle = tree > 55 ? '#3ddc97' : tree > 25 ? '#ffcc33' : '#ff5a52';
  roundRect(ctx, tx - tbw, lay.top + 23, (tbw * tree) / 100, 10, 5);
  ctx.fill();
  ctx.font = `800 ${small ? 11 : 13}px ${FONT}`;
  label(ctx, s.treeLost ? 'IN A SNOWBANK' : `${Math.round(tree)}%`, tx, lay.top + 40, '#ffffff');

  // Dad's speech bubble, under the mirror.
  if (vis.dad !== null) {
    const age = now - vis.dad.t0;
    const life = vis.dad.mood === 'snap' ? 3.2 : 2.6;
    if (age < life) {
      const snap = vis.dad.mood === 'snap';
      drawBubble(ctx, vis.dad.text, W / 2, mirrorBottom, {
        maxW: Math.min(W * 0.7, 330),
        tail: 'up',
        color: snap ? '#ff3b30' : vis.dad.mood === 'angry' ? '#ffe1dc' : vis.dad.mood === 'soft' ? '#e6f6ff' : '#fff8ea',
        ink: snap ? '#ffffff' : '#2a1a12',
        size: snap ? clamp(W / 32, 15, 22) : clamp(W / 50, 13, 17),
        alpha: Math.min(1, (life - age) * 3),
        shout: snap,
      });
    }
  }

  // Fork call prompt.
  const f = openFork(s);
  if (f !== null) {
    const y = Math.max(lay.top + (lay.bottom - lay.top) * 0.3, mirrorBottom + (vis.dad !== null && now - vis.dad.t0 < 2.6 ? 64 : 8));
    const left = f.shortcut === 'left' ? 'SHORTCUT (bumpy)' : 'GRANDMA’S';
    const right = f.shortcut === 'right' ? 'SHORTCUT (bumpy)' : 'GRANDMA’S';
    const bw = Math.min(W - 24, 420);
    const bx = W / 2 - bw / 2;
    ctx.fillStyle = 'rgba(12,18,32,0.82)';
    roundRect(ctx, bx, y, bw, 66, 14);
    ctx.fill();
    const pulse = 0.6 + 0.4 * Math.sin(now * 10);
    ctx.strokeStyle = `rgba(255,210,63,${pulse})`;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = `900 ${small ? 13 : 15}px ${FONT}`;
    ctx.fillStyle = '#ffd23f';
    ctx.fillText('FORK AHEAD! Shout “Left!” or “Right!”', W / 2, y + 7);
    const half = bw / 2 - 10;
    for (const side of ['left', 'right'] as Side[]) {
      const cx = side === 'left' ? bx + 10 : W / 2;
      const chosen = f.call === side;
      ctx.fillStyle = chosen ? '#ffd23f' : 'rgba(255,255,255,0.1)';
      roundRect(ctx, cx, y + 29, half, 28, 8);
      ctx.fill();
      ctx.fillStyle = chosen ? '#1c1a17' : '#ffffff';
      ctx.font = `800 ${small ? 11 : 13}px ${FONT}`;
      ctx.fillText(side === 'left' ? `← ${left}` : `${right} →`, cx + half / 2, y + 36);
    }
    const left01 = clamp((f.pos - s.p) / TUNING.signDist, 0, 1);
    ctx.fillStyle = '#ffd23f';
    ctx.fillRect(bx + 10, y + 61, (bw - 20) * left01, 3);
  }

  // Progress strip above the chips: both cars, the forks, Grandma's house.
  const py = lay.bottom - 14;
  const px0 = 24;
  const px1 = W - 40;
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(px0, py);
  ctx.lineTo(px1, py);
  ctx.stroke();
  const at = (pos: number): number => px0 + (px1 - px0) * clamp(pos / g.L, 0, 1);
  for (const fk of s.forks) {
    ctx.fillStyle = fk.choice === 'shortcut' ? '#ffd23f' : fk.choice === 'long' ? '#ff5a52' : 'rgba(255,255,255,0.6)';
    ctx.fillRect(at(fk.pos) - 1, py - 6, 2, 12);
  }
  ctx.font = `16px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('\u{1F3E0}', px1 + 2, py);
  for (const [pos, col] of [
    [s.rivalP, '#4da3e0'],
    [s.p, '#ff5a4a'],
  ] as const) {
    ctx.fillStyle = col;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(at(pos), py, 6, 0, 6.29);
    ctx.fill();
    ctx.stroke();
  }
};

// ---------------------------------------------------------------------------------------------------------------

export const renderGame = (ctx: CanvasRenderingContext2D, lay: Layout, s: GameState, vis: Visuals, now: number): void => {
  const g = geometry(lay, s);
  const { W, H } = lay;
  const shake = vis.shake > 0 ? vis.shake * 6 : 0;
  ctx.save();
  if (shake > 0) ctx.translate(Math.sin(now * 61) * shake, Math.cos(now * 53) * shake);

  // Snowy ground with a faint texture of drifts that scroll with the road.
  ctx.fillStyle = '#d7e2f0';
  ctx.fillRect(-10, -10, W + 20, H + 20);
  const s0 = g.cam - (H - g.playerY) / g.ppu - 20;
  const s1 = g.cam + (g.playerY + 40) / g.ppu + 20;
  ctx.fillStyle = 'rgba(160,180,210,0.35)';
  for (let k = Math.floor(s0 / 9); k * 9 < s1; k++) {
    const y = screenY(g, k * 9);
    for (let j = 0; j < 3; j++) {
      const hx = hash(k * 3 + j);
      ctx.beginPath();
      ctx.ellipse(hx * W, y, 30 + hx * 60, 5 + hx * 5, 0, 0, 6.29);
      ctx.fill();
    }
  }

  drawRoad(ctx, g, s, Math.max(-40, s0), s1);
  drawScenery(ctx, g, s, s0, s1, now);
  drawLights(ctx, g, s, s0, s1, now);
  drawSigns(ctx, g, s);
  drawGrandmasHouse(ctx, g, now);

  // The lost tree, in its snowbank.
  if (s.treeLost !== null) {
    const age = s.t - s.treeLost.t;
    const u = clamp(age / 1.1, 0, 1);
    const startX = carX(g, s, s.treeLost.p, false);
    const landPos = s.treeLost.p + 22;
    const landX = centerX(g, landPos) + s.treeLost.side * (g.roadW / 2 + g.carW * 1.4);
    const pos = lerp(s.treeLost.p, landPos, u);
    const x = lerp(startX, landX, u);
    const y = screenY(g, pos);
    const lift = Math.sin(Math.PI * u);
    ctx.save();
    ctx.translate(x, y - lift * 30);
    ctx.rotate(u < 1 ? age * 9 * s.treeLost.side : 1.1 * s.treeLost.side);
    ctx.scale(1 + lift * 0.7, 1 + lift * 0.7);
    drawTreeShape(ctx, g.carW * 2, g.carW * 0.95);
    ctx.restore();
    if (u >= 1) {
      ctx.fillStyle = '#f4f8ff';
      ctx.beginPath();
      ctx.ellipse(landX, y + g.carW * 0.4, g.carW * 0.9, g.carW * 0.45, 0, 0, 6.29);
      ctx.fill();
      if (age < 2) {
        for (let i = 0; i < 10; i++) {
          const a = i * 0.63;
          const d = (age - 1.1) * 60;
          ctx.globalAlpha = clamp(1 - (age - 1.1), 0, 1);
          ctx.beginPath();
          ctx.arc(landX + Math.cos(a) * d, y + Math.sin(a) * d * 0.6, 3, 0, 6.29);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
    }
  }

  // The cousins' minivan.
  const ry = screenY(g, s.rivalP);
  const near = Math.abs(s.p - s.rivalP) < 40;
  const waving = near || now - vis.passT < 3;
  if (ry > g.top - 30 && ry < H + 40) {
    drawCar(ctx, carX(g, s, s.rivalP, true), ry, headingAt(g, s, s.rivalP, true), g.carW * 1.02, 'rival', { now, wave: waving });
    ctx.font = `800 11px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#d8ecff';
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 3;
    const lx = carX(g, s, s.rivalP, true);
    ctx.strokeText('HENDERSONS', lx, ry + g.carW * 1.35);
    ctx.fillText('HENDERSONS', lx, ry + g.carW * 1.35);
  }

  // Dad's car: spins round during a U-turn.
  const px = carX(g, s, s.p, false);
  let heading = headingAt(g, s, s.p, false);
  let ox = 0;
  if (s.uturnT > 0) {
    const u = 1 - s.uturnT / TUNING.uturnTime;
    const e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
    heading += e * Math.PI * 2;
    ox = Math.sin(u * Math.PI) * g.roadW * 0.3;
  }
  const crooked = s.treeLost === null && s.tree < 55 ? (1 - s.tree / 55) * 0.45 : 0;
  drawCar(ctx, px + ox, g.playerY, heading, g.carW, 'dad', {
    tree: s.treeLost === null ? { angle: vis.treeAngle, tilt: crooked } : null,
    brake: s.uturnT > 0 || s.debt > 0,
    now,
  });

  // Snow, falling and streaming past with speed.
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  for (const f of vis.flakes) {
    const y = ((f.y + now * 0.05 * f.fall + (g.cam * g.ppu * 0.6 * f.r) / H) % 1) * H;
    const x = ((f.x + Math.sin(now * 0.7 + f.drift) * 0.01) % 1) * W;
    ctx.beginPath();
    ctx.arc(x, y, f.r, 0, 6.29);
    ctx.fill();
  }

  // Night: dark vignette with a warm pool of light around the cars.
  const vg = ctx.createRadialGradient(W / 2, g.playerY - H * 0.15, Math.min(W, H) * 0.25, W / 2, g.playerY - H * 0.1, Math.max(W, H) * 0.85);
  vg.addColorStop(0, 'rgba(10,16,48,0.08)');
  vg.addColorStop(1, 'rgba(10,16,48,0.72)');
  ctx.fillStyle = vg;
  ctx.fillRect(-10, -10, W + 20, H + 20);

  // Kid's speech bubble, from Dad's car.
  if (vis.kid !== null) {
    const age = now - vis.kid.t0;
    if (age < 1.8) {
      drawBubble(ctx, vis.kid.text, px - g.carW * 1.8, g.playerY - g.carW * 1.4, {
        maxW: Math.min(W * 0.5, 240),
        tail: 'down',
        tailX: px - g.carW * 0.3,
        color: '#ffffff',
        ink: '#b8232f',
        size: clamp(W / 45, 14, 19),
        alpha: Math.min(1, (1.8 - age) * 4) * Math.min(1, age * 10 + 0.2),
        shout: true,
      });
    }
  }

  // The cousins off screen: a tag under the gap readout, so they are never out of sight.
  if (ry < g.top + 60 || ry > lay.bottom - 30) {
    const above = ry < g.top + 60;
    const tag = `${above ? '▲' : '▼'} ${W < 600 ? '' : 'Hendersons '}${Math.round(Math.abs(s.rivalP - s.p))} m`;
    ctx.font = `800 12px ${FONT}`;
    const tw = ctx.measureText(tag).width + 18;
    const ax = 10;
    const ay = lay.top + clamp((W - clamp(W * 0.36, 150, 300)) / 2 / 4.2, 18, 34) + 44;
    ctx.fillStyle = 'rgba(47,127,184,0.95)';
    roundRect(ctx, ax, ay, tw, 22, 11);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, ax + 9, ay + 11.5);
  }
  ctx.restore();

  drawHud(ctx, lay, s, vis, g, now);
};

// ---------------------------------------------------------------------------------------------------------------
// The family Christmas photo

const TREE_TEXT: Record<TreeState, string> = {
  intact: 'ON THE ROOF',
  crooked: 'CROOKED BUT ALIVE',
  lost: 'LOST IN A SNOWBANK',
};

export const endingLines = (r: Result): { title: string; stats: string[]; stamp: string } => {
  const ord = r.won ? '1st' : '2nd';
  const best = r.bestWhine === null ? 'silence' : `‘${COMMAND_BY_CMD[r.bestWhine as Cmd].label.replace(/[!?]$/, '')}’`;
  const gap = Math.abs(r.gap).toFixed(1);
  return {
    title: r.won ? `1st at Grandma’s! (+${gap} s)` : r.late ? 'Dinner started without you' : `2nd at Grandma’s (−${gap} s)`,
    stats: [
      `${ord} at Grandma’s · ${LEVELS[r.difficulty].name} · Dad turned around ${r.uturns}×`,
      `Most effective whine: ${best}`,
      `Tree: ${TREE_TEXT[r.tree]}`,
    ],
    stamp: r.won ? 'FIRST PRESENT: SECURED' : 'FIRST PRESENT: DENIED',
  };
};

export const renderEnding = (ctx: CanvasRenderingContext2D, lay: Layout, r: Result, now: number, age: number): void => {
  const { W, H } = lay;
  ctx.fillStyle = 'rgba(8,12,28,0.78)';
  ctx.fillRect(0, 0, W, H);
  const lines = endingLines(r);
  const avail = lay.bottom - lay.top - 16;
  const cw = Math.min(W * 0.92, 600, avail * 0.95);
  const photoH = cw * 0.58;
  const ch = photoH + cw * 0.07 + 118;
  const cx = W / 2 - cw / 2;
  const cy = lay.top + Math.max(8, (avail - ch) / 2);
  const drop = Math.max(0, 1 - age * 2.5);
  ctx.save();
  ctx.translate(W / 2, cy + ch / 2 - drop * 80);
  ctx.rotate(-0.025 + drop * 0.2);
  ctx.translate(-W / 2, -(cy + ch / 2));
  // Polaroid.
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.fillRect(cx + 8, cy + 10, cw, ch);
  ctx.fillStyle = '#fbf7ee';
  ctx.fillRect(cx, cy, cw, ch);
  const m = cw * 0.035;
  const px = cx + m;
  const py = cy + m;
  const pw = cw - 2 * m;
  ctx.save();
  ctx.beginPath();
  ctx.rect(px, py, pw, photoH);
  ctx.clip();
  const sky = ctx.createLinearGradient(0, py, 0, py + photoH);
  sky.addColorStop(0, '#0f1a3d');
  sky.addColorStop(0.6, '#2c3d74');
  sky.addColorStop(1, '#c9d6e8');
  ctx.fillStyle = sky;
  ctx.fillRect(px, py, pw, photoH);
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = `rgba(255,255,255,${0.4 + hash(i) * 0.6})`;
    ctx.fillRect(px + hash(i * 3) * pw, py + hash(i * 5) * photoH * 0.45, 1.5, 1.5);
  }
  // Grandma's house (front view).
  const hx = px + pw * 0.5;
  const ground = py + photoH * 0.72;
  const hw = pw * 0.5;
  const hh = photoH * 0.36;
  ctx.fillStyle = '#e9d8b4';
  ctx.fillRect(hx - hw / 2, ground - hh, hw, hh);
  ctx.fillStyle = '#8c2f39';
  ctx.beginPath();
  ctx.moveTo(hx - hw / 2 - 12, ground - hh);
  ctx.lineTo(hx, ground - hh - photoH * 0.2);
  ctx.lineTo(hx + hw / 2 + 12, ground - hh);
  ctx.fill();
  ctx.fillStyle = '#f4f8ff';
  ctx.beginPath();
  ctx.moveTo(hx - hw / 2 - 12, ground - hh);
  ctx.lineTo(hx, ground - hh - photoH * 0.2);
  ctx.lineTo(hx + hw / 2 + 12, ground - hh);
  ctx.lineTo(hx + hw / 2 + 4, ground - hh + 6);
  ctx.lineTo(hx, ground - hh - photoH * 0.15);
  ctx.lineTo(hx - hw / 2 - 4, ground - hh + 6);
  ctx.fill();
  for (const wx of [-0.32, 0.32]) {
    ctx.fillStyle = '#ffd36e';
    ctx.fillRect(hx + wx * hw - hw * 0.08, ground - hh * 0.75, hw * 0.16, hh * 0.3);
  }
  ctx.fillStyle = '#ffd98a';
  ctx.fillRect(hx - hw * 0.08, ground - hh * 0.62, hw * 0.16, hh * 0.62);
  drawGrandma(ctx, hx, ground, photoH / 260, now);
  for (let i = 0; i < 14; i++) {
    ctx.fillStyle = LIGHT_COLORS[i % LIGHT_COLORS.length] ?? '#fff';
    ctx.beginPath();
    ctx.arc(hx - hw / 2 + (i / 13) * hw, ground - hh + 3 + Math.sin(i) * 1.5, 2.2, 0, 6.29);
    ctx.fill();
  }
  ctx.fillStyle = '#eef3fa';
  ctx.fillRect(px, ground, pw, photoH);
  // The family car, side view, left; the tree on it, crooked, or a sad strap.
  const carX0 = px + pw * 0.06;
  const carW = pw * 0.3;
  const carY = ground + photoH * 0.06;
  ctx.fillStyle = '#c0392b';
  roundRect(ctx, carX0, carY - photoH * 0.09, carW, photoH * 0.09, 6);
  ctx.fill();
  roundRect(ctx, carX0 + carW * 0.15, carY - photoH * 0.16, carW * 0.62, photoH * 0.08, 6);
  ctx.fill();
  ctx.fillStyle = '#1c2a3f';
  ctx.fillRect(carX0 + carW * 0.2, carY - photoH * 0.145, carW * 0.24, photoH * 0.05);
  ctx.fillRect(carX0 + carW * 0.48, carY - photoH * 0.145, carW * 0.24, photoH * 0.05);
  ctx.fillStyle = '#222';
  for (const wx of [0.22, 0.78]) {
    ctx.beginPath();
    ctx.arc(carX0 + carW * wx, carY, photoH * 0.035, 0, 6.29);
    ctx.fill();
  }
  if (r.tree !== 'lost') {
    ctx.save();
    ctx.translate(carX0 + carW * 0.47, carY - photoH * 0.19);
    ctx.rotate(Math.PI / 2 + (r.tree === 'crooked' ? 0.35 : 0));
    drawTreeShape(ctx, carW * 0.95, photoH * 0.1);
    ctx.restore();
  } else {
    ctx.strokeStyle = '#e0b040';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(carX0 + carW * 0.3, carY - photoH * 0.16);
    ctx.quadraticCurveTo(carX0 + carW * 0.35, carY - photoH * 0.05, carX0 + carW * 0.28, carY - photoH * 0.02);
    ctx.stroke();
  }
  // The family: Dad (face as red as his final rage), you, Mum.
  const person = (x: number, h: number, body: string, face: string, extra?: (y: number) => void): void => {
    const fy = ground + photoH * 0.14;
    ctx.fillStyle = body;
    roundRect(ctx, x - h * 0.22, fy - h * 0.62, h * 0.44, h * 0.62, h * 0.12);
    ctx.fill();
    ctx.fillStyle = face;
    ctx.beginPath();
    ctx.arc(x, fy - h * 0.78, h * 0.17, 0, 6.29);
    ctx.fill();
    ctx.fillStyle = '#222';
    ctx.fillRect(x - h * 0.08, fy - h * 0.8, h * 0.04, h * 0.04);
    ctx.fillRect(x + h * 0.04, fy - h * 0.8, h * 0.04, h * 0.04);
    extra?.(fy - h * 0.78);
  };
  const rage01 = clamp(r.finalRage / 100, 0, 1);
  const dadFace = `rgb(${Math.round(lerp(236, 235, rage01))},${Math.round(lerp(196, 70, rage01))},${Math.round(lerp(160, 60, rage01))})`;
  const fh = photoH * 0.36;
  const famX = px + pw * 0.72;
  person(famX - fh * 0.55, fh, '#3d5a80', dadFace, (y) => {
    ctx.strokeStyle = '#222';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(famX - fh * 0.66, y - fh * 0.08 - rage01 * 3);
    ctx.lineTo(famX - fh * 0.58, y - fh * 0.05);
    ctx.moveTo(famX - fh * 0.44, y - fh * 0.08 - rage01 * 3);
    ctx.lineTo(famX - fh * 0.52, y - fh * 0.05);
    ctx.stroke();
    if (rage01 > 0.6) {
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.beginPath();
      ctx.arc(famX - fh * 0.75, y - fh * 0.3, 4, 0, 6.29);
      ctx.arc(famX - fh * 0.35, y - fh * 0.33, 3, 0, 6.29);
      ctx.fill();
    }
  });
  person(famX + fh * 0.55, fh * 0.95, '#a2577a', '#f2c9a5', (y) => {
    ctx.fillStyle = '#7a4b2a';
    ctx.beginPath();
    ctx.arc(famX + fh * 0.55, y - fh * 0.05, fh * 0.19, Math.PI, 0);
    ctx.fill();
  });
  person(famX, fh * 0.68, '#2e7d4f', '#f6d2b2', (y) => {
    ctx.fillStyle = '#c62828';
    ctx.beginPath();
    ctx.moveTo(famX - fh * 0.12, y - fh * 0.07);
    ctx.lineTo(famX + fh * 0.12, y - fh * 0.07);
    ctx.lineTo(famX + fh * 0.02, y - fh * 0.3);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(famX + fh * 0.02, y - fh * 0.3, 2.5, 0, 6.29);
    ctx.fill();
  });
  // Snow on the photo.
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  for (let i = 0; i < 50; i++) {
    const y = py + ((hash(i * 9) + now * 0.04 * (0.5 + hash(i))) % 1) * photoH;
    ctx.beginPath();
    ctx.arc(px + hash(i * 13) * pw, y, 1 + hash(i * 2) * 1.6, 0, 6.29);
    ctx.fill();
  }
  ctx.restore();

  // Caption and stats.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  let ty = py + photoH + cw * 0.025;
  ctx.fillStyle = '#2a1a12';
  ctx.font = `900 ${Math.round(clamp(cw / 22, 16, 26))}px ${FONT}`;
  ctx.fillText(lines.title, W / 2, ty);
  ty += clamp(cw / 22, 16, 26) + 8;
  ctx.font = `700 ${Math.round(clamp(cw / 36, 11, 16))}px ${FONT}`;
  ctx.fillStyle = '#5b4636';
  for (const l of lines.stats) {
    ctx.fillText(l, W / 2, ty);
    ty += clamp(cw / 36, 11, 16) + 6;
  }
  ctx.font = `italic 600 ${Math.round(clamp(cw / 40, 10, 14))}px Georgia, serif`;
  ctx.fillStyle = '#8a7a66';
  ctx.fillText('Christmas Eve 2026 · Are We There Yet?', W / 2, ty + 2);
  ctx.restore();

  // The stamp slams down.
  const sa = clamp((age - 0.6) * 4, 0, 1);
  if (sa > 0) {
    const scale = lerp(2.4, 1, sa);
    ctx.save();
    ctx.globalAlpha = sa;
    ctx.translate(cw < 500 ? W / 2 : cx + cw * 0.66, cy + photoH * 0.26);
    ctx.rotate(-0.22);
    ctx.scale(scale, scale);
    const fs = Math.round(clamp(cw / 21, 13, 30));
    ctx.font = `900 ${fs}px ${FONT}`;
    const tw = ctx.measureText(lines.stamp).width + fs;
    const col = r.won ? '#1e9e55' : '#d21f2b';
    ctx.strokeStyle = col;
    ctx.lineWidth = 4;
    roundRect(ctx, -tw / 2, -fs * 0.85, tw, fs * 1.7, 6);
    ctx.stroke();
    ctx.lineWidth = 1.5;
    roundRect(ctx, -tw / 2 + 5, -fs * 0.85 + 5, tw - 10, fs * 1.7 - 10, 4);
    ctx.stroke();
    ctx.fillStyle = r.won ? 'rgba(30,158,85,0.12)' : 'rgba(210,31,43,0.12)';
    ctx.fill();
    ctx.fillStyle = col;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lines.stamp, 0, 2);
    ctx.restore();
  }
};
