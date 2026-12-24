// Interface sounds, synthesised: nothing to download, no delay. Short, soft and
// low (peak around -30 dB) so they stay under the TV's own sound.
import { settingsStore } from './storage';

type Kind = 'move' | 'edge' | 'select' | 'back' | 'open' | 'done' | 'remind';

let ctx: AudioContext | null = null;
let last = 0;

/** One struck note: fast attack, exponential decay, upper partial fading sooner. */
function note(c: AudioContext, freq: number, at: number, length: number, gain: number) {
  for (const [mult, level, len] of [
    [1, 1, 1],
    [2.76, 0.22, 0.45],
  ]) {
    const osc = c.createOscillator();
    const env = c.createGain();
    osc.frequency.value = freq * mult;
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(gain * level, at + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, at + length * len);
    osc.connect(env).connect(c.destination);
    osc.start(at);
    osc.stop(at + length * len + 0.02);
  }
}

// [frequency, start (s), length (s), gain]
const SCORE: Record<Kind, [number, number, number, number][]> = {
  move: [[740, 0, 0.045, 0.022]],
  edge: [[196, 0, 0.08, 0.035]],
  select: [
    [587, 0, 0.09, 0.03],
    [880, 0.035, 0.14, 0.026],
  ],
  back: [
    [587, 0, 0.08, 0.026],
    [440, 0.035, 0.12, 0.026],
  ],
  open: [[440, 0, 0.16, 0.028]],
  done: [
    [659, 0, 0.16, 0.032],
    [988, 0.09, 0.32, 0.03],
  ],
  remind: [
    [523, 0, 0.4, 0.05],
    [659, 0.14, 0.4, 0.05],
    [784, 0.28, 0.7, 0.05],
  ],
};

export function play(kind: Kind) {
  if (!settingsStore.get().sounds) return;
  const now = performance.now();
  if (kind === 'move' && now - last < 55) return; // held arrow key
  last = now;
  try {
    ctx ??= new AudioContext({ latencyHint: 'interactive' });
    if (ctx.state === 'suspended') void ctx.resume();
    const t = ctx.currentTime + 0.005;
    for (const [f, at, len, g] of SCORE[kind]) note(ctx, f, t + at, len, g);
  } catch {
    /* no audio output: stay silent */
  }
}
