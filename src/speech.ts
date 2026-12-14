// Voice input through the Web Speech API (Chrome and Edge; in Chrome, audio goes to Google for recognition).
// Matches on interim results for speed, fires each command once per (session, result index, command), and keeps
// itself running by restarting after every end, except when the mic was refused.

import { matchAll } from './commands.ts';
import type { Match } from './commands.ts';

interface SRAlternative {
  transcript: string;
}
interface SRResult {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SRAlternative;
}
interface SRResultList {
  readonly length: number;
  [index: number]: SRResult;
}
interface SREvent {
  resultIndex: number;
  results: SRResultList;
}
interface SRErrorEvent {
  error: string;
}
interface SR {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onresult: ((e: SREvent) => void) | null;
  onerror: ((e: SRErrorEvent) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type SRConstructor = new () => SR;

export type VoiceStatus = 'listening' | 'restarting' | 'unsupported' | 'denied' | 'error';

export interface SpeechHooks {
  onCommand(match: Match, transcript: string): void;
  onStatus(status: VoiceStatus, detail?: string): void;
  onTranscript?(transcript: string, isFinal: boolean, session: number, index: number): void;
}

export const speechSupported = (): boolean => recognitionCtor() !== null;

const recognitionCtor = (): SRConstructor | null => {
  const w = window as unknown as { SpeechRecognition?: SRConstructor; webkitSpeechRecognition?: SRConstructor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

export const startSpeech = (hooks: SpeechHooks): { stop(): void } | null => {
  const Ctor = recognitionCtor();
  if (Ctor === null) {
    hooks.onStatus('unsupported');
    return null;
  }
  const rec = new Ctor();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = 'en-US';
  rec.maxAlternatives = 1;

  let session = 0;
  let blocked = false;
  let stopped = false;
  let startedAt = 0;
  let quickEnds = 0;
  // Keys "session:resultIndex:command": an interim result keeps growing under the same index, and indices start
  // again at 0 after every restart, so all three are needed to fire each command exactly once.
  const fired = new Set<string>();

  rec.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const result = e.results[i];
      const alt = result?.[0];
      if (result === undefined || alt === undefined) continue;
      const text = alt.transcript;
      hooks.onTranscript?.(text, result.isFinal, session, i);
      for (const m of matchAll(text)) {
        const key = `${session}:${i}:${m.cmd}`;
        if (fired.has(key)) continue;
        fired.add(key);
        hooks.onCommand(m, text);
      }
    }
  };

  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      blocked = true;
      hooks.onStatus('denied', e.error);
    } else if (e.error !== 'no-speech' && e.error !== 'aborted') hooks.onStatus('error', e.error);
  };

  rec.onstart = () => {
    if (!blocked) hooks.onStatus('listening');
  };

  const begin = (): void => {
    if (blocked || stopped) return;
    session += 1;
    fired.clear();
    startedAt = performance.now();
    try {
      rec.start();
    } catch {
      window.setTimeout(begin, 400);
    }
  };

  rec.onend = () => {
    if (blocked || stopped) return;
    // Keep listening. If it keeps dying straight away (no network, say), back off a little.
    quickEnds = performance.now() - startedAt < 1500 ? quickEnds + 1 : 0;
    hooks.onStatus('restarting');
    window.setTimeout(begin, quickEnds > 3 ? 3000 : 150);
  };

  begin();
  return {
    stop() {
      stopped = true;
      try {
        rec.abort();
      } catch {
        /* already stopped */
      }
    },
  };
};
