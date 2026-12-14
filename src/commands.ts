// The things a kid can say from the back seat, and how a spoken transcript is turned into them.
// Pure: no DOM, so the headless simulation can import it too.

export type Cmd = 'thereyet' | 'pee' | 'bored' | 'beating' | 'left' | 'right' | 'sorry' | 'santa';

export interface CommandDef {
  cmd: Cmd;
  /** What the kid's speech bubble says when the line comes from a chip. */
  label: string;
  /** Keyboard key, also shown on the chip. */
  key: string;
  /** Whole words or whole phrases (already normalised) that trigger this command. */
  phrases: string[];
}

export const COMMANDS: CommandDef[] = [
  { cmd: 'thereyet', label: 'Are we there yet?', key: '1', phrases: ['are we there yet', 'there yet', 'how long', 'how much longer', 'much longer'] },
  { cmd: 'pee', label: 'I need to pee!', key: '2', phrases: ['pee', 'toilet', 'bathroom', 'potty'] },
  { cmd: 'bored', label: "I'm bored!", key: '3', phrases: ['bored', 'boring'] },
  { cmd: 'beating', label: "They're beating us!", key: '4', phrases: ['faster', 'hurry', 'beating', 'overtake', 'overtaking', 'overtook'] },
  { cmd: 'left', label: 'Left!', key: '5', phrases: ['left'] },
  { cmd: 'right', label: 'Right!', key: '6', phrases: ['right'] },
  { cmd: 'sorry', label: 'Sorry, Dad', key: '7', phrases: ['sorry', 'love you'] },
  { cmd: 'santa', label: 'Is Santa real?', key: '8', phrases: ['santa'] },
];

export const COMMAND_BY_CMD = Object.fromEntries(COMMANDS.map((c) => [c.cmd, c])) as Record<Cmd, CommandDef>;

/** Lowercase, apostrophes dropped ("they're" -> "theyre"), other punctuation turned into spaces, spaces collapsed. */
export const normalise = (text: string): string =>
  text
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export interface Match {
  cmd: Cmd;
  /** The phrase that matched, for the debug log and for "Love you, Dad" vs "Sorry, Dad". */
  phrase: string;
  index: number;
}

/**
 * Every command present in a transcript, in the order they were said. Matching is on whole words / whole phrases
 * only, so "speed" doesn't contain "pee" and "alright" or "bright" don't contain "right".
 */
export const matchAll = (transcript: string): Match[] => {
  const padded = ` ${normalise(transcript)} `;
  const found: Match[] = [];
  for (const def of COMMANDS) {
    let best: Match | null = null;
    for (const phrase of def.phrases) {
      const at = padded.indexOf(` ${phrase} `);
      if (at >= 0 && (best === null || at < best.index)) best = { cmd: def.cmd, phrase, index: at };
    }
    if (best !== null) found.push(best);
  }
  return found.sort((a, b) => a.index - b.index);
};

/** The kid's line for a match: "love you" shows as "Love you, Dad!", everything else as its chip label. */
export const labelFor = (cmd: Cmd, phrase?: string): string =>
  cmd === 'sorry' && phrase === 'love you' ? 'Love you, Dad!' : COMMAND_BY_CMD[cmd].label;
