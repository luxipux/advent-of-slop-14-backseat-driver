# Are We There Yet? — Christmas Edition

My [Advent of AI Slop](https://advent-of-slop.quesma.com) entry for **Day 14: Backseat driver** — *"Make a racing
game, entirely voice-controlled."*

**Play:** https://luxipux.github.io/advent-of-slop-14-backseat-driver/

![A mid-race frame: Dad's furious eyes in the rear-view mirror, the cousins' minivan just ahead](public/preview.png)

It's Christmas Eve. The tree is on the roof, Grandma's pierogi are getting cold, and the cousins' minivan just
overtook you. Dad is driving, and the only way to make Dad drive faster is to be absolutely unbearable. Shout
"Are we there yet?", "I need to pee!" and "They're beating us!" into your mic (or tap the buttons if you'd rather not
be overheard), and watch his eyes in the rear-view mirror turn red. Push him too far and he WILL turn this car
around — and the tree might not survive. First family at Grandma's gets the first present. Voice works best in
Chrome or Edge.

## How to play

You never steer. You whine. Pick a difficulty first (it's remembered, or link straight to one with `?level=easy`,
`?level=normal` or `?level=hard`):

| Level  | The Hendersons…                       | Their pace | Fuse before a U-turn |
| ------ | ------------------------------------- | ---------- | -------------------- |
| Easy   | stopped for gingerbread               | 25.8 m/s   | 2.6 s                |
| Normal | mean business                         | 26.5 m/s   | 2 s                  |
| Hard   | Uncle Henderson used to drive rally   | 29.8 m/s   | 1.6 s                |

- **Dad's rage is his speed.** Below 40 he dawdles; in the green zone (40–85) he gets faster the angrier he is.
  Rage drains on its own (3 points a second), so keep at it.
- **Past 85 the meter flashes red** and Dad fumes: you have about 2 seconds on Normal (less the closer he is to 100) to say
  **"Sorry, Dad"** (−20), or he snaps, U-turns (about 3 s lost) and calms back down to 30.
- **Vary your whines.** Saying the same line again within 5 s works half as well each time ("You said that
  already"); "They're beating us!" takes 8 s to wear off. Each line has a 1.5 s cooldown. Chips marked **×½**
  haven't recharged yet.
- **Forks** come every 10–12 s. When the sign shows up, shout **"Left!"** or **"Right!"** (the last call counts).
  The shortcut is 1.5 s faster but bumpy (−25% tree). Say nothing and Dad dithers ("Nobody told me…"): −2 s.
- **The tree** wobbles with speed and turns, and loses stability on U-turns, shortcuts and when Dad's rage stays
  above 80. At zero it flies off into a snowbank. It only changes the family photo at the end, not the result.
- **"Is Santa real?"** makes Dad go quiet for 2 seconds. Results may vary.

| Say (or tap / press)        | Also heard as                        | Key |
| --------------------------- | ------------------------------------ | --- |
| "Are we there yet?"         | there yet, how long, how much longer | 1   |
| "I need to pee!"            | pee, toilet, bathroom, potty         | 2   |
| "I'm bored!"                | bored, boring                        | 3   |
| "They're beating us!"       | faster, hurry, beating, overtake     | 4   |
| "Left!" / "Right!"          | left / right                         | 5/6 |
| "Sorry, Dad"                | sorry, love you                      | 7   |
| "Is Santa real?"            | santa                                | 8   |

Voice and buttons run through the same `say()` with the same cooldowns. Without speech recognition (Firefox, most
of Safari) or with the mic blocked, the game is fully playable with the buttons or keys 1–8. Add `?debug` to the
address to see what the recogniser heard.

## Tuning

The game logic is a pure, seedable fixed-timestep simulation (`src/logic.ts`), separate from the canvas. A headless
script plays it with bots that play at human speed: a spoken line every 2–3 s (talking plus recognition lag), random
choices that repeat themselves, a late "Sorry, Dad", missed forks.

```sh
pnpm sim                            # 200 runs per strategy and level; `pnpm sim 1000` for more
pnpm sim 500 hard                   # one level only
TUNE='{"rageDecay":4}' pnpm sim     # try other numbers without editing the code
LEVELS='{"hard":{"rivalSpeed":29}}' pnpm sim
```

Win rates, 500 runs each:

| Strategy                                         | Easy | Normal | Hard |
| ------------------------------------------------ | ---- | ------ | ---- |
| First-timer by voice (a line every 2–3 s)        | 70%  | 29%    | 0%   |
| First-timer on chips (a tap every 1–2 s)         | 76%  | 46%    | 4%   |
| Got the hang of it (varied, sorry near the top)  | 100% | 100%   | 61%  |
| Over-eager, never says sorry                     | 0%   | 0%     | 0%   |
| "They're beating us!" every 8 s + "Sorry, Dad"   | 0%   | 0%     | 0%   |
| Spam one chip / do nothing                       | 0%   | 0%     | 0%   |

First-timers spend about 80% of the race in the green zone. On Normal they come within 1.5 s of the cousins in
the second half of ~80–90% of races; on Hard, so do practised players in ~70%.

`?preview=race` and `?preview=end` render fixed 1200×630 frames (add `&download` to save a PNG).

## Sources

- All graphics are drawn procedurally on a canvas; there are no image files apart from `public/preview.png`,
  which is a screenshot of the game.
- All sounds (engine, horn, mumbled "speech", tyre screech, the whoosh-thud of a departing tree) are synthesised
  with the Web Audio API. The bell tune is the opening of "Jingle Bells" by James Lord Pierpont (1857, public
  domain).
- Voice input uses the browser's [Web Speech API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API).
  In Chrome, speech recognition sends your audio to Google's servers to be transcribed. This page stores nothing.
- No text-to-speech: the mic would hear it, so Dad and Grandma speak in gibberish.

## How it was made

- Model: Claude Opus 5.5 (`claude-opus-5-5`)
- Agent: Claude (claude.ai agent with a cloud workspace), working from a written build brief
- Tokens used: _TODO_

Vite + TypeScript, no runtime dependencies.

```sh
pnpm install
pnpm dev      # http://localhost:5173/
pnpm build
pnpm sim
```
