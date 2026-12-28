// Bridge to the Android app (android/). In a normal browser `bridge` is
// undefined and the app keeps using the web player and the Node proxy.

/** Quiet voices raised, sudden action held back: off, usual, or stronger for the night. */
export type Leveling = 'OFF' | 'NORMAL' | 'NIGHT';

/** Updates: Updater.kt on Android, desktop/updater.mjs on a computer. */
interface Updater {
  /** macOS: the new version has to be downloaded and put in place by hand. */
  manualUpdate?: boolean;
  appVersion(): string;
  updateState(): string;
  checkUpdate(): void;
  installUpdate(): void;
  autoUpdate(): boolean;
  setAutoUpdate(on: boolean): void;
}

interface Bridge extends Updater {
  isTv(): boolean;
  getAccounts(): string;
  setAccounts(json: string): void;
  play(json: string): void;
  channelLink?(ticket: string, url: string): void;
  /** Positions kept by the player: {key: {pos, dur, t, mark?}}. */
  progress(): string;
  forgetProgress(key: string): void;
  // Phone remote (RemoteServer.kt on the TV, RemoteActivity.kt on the phone).
  stopPlayer(): boolean;
  isPlaying(): boolean;
  remoteKey(key: string, value: number): void;
  remoteReply(id: string, json: string): void;
  startPairing(): string;
  stopPairing(): void;
  forgetPhones(): void;
  openRemote(): void;
  /** {"level":0-100,"fixed":bool} ; fixed: the amplifier or TV handles the volume. */
  volume(): string;
  /** Moves towards `target` without exceeding `max`; returns the new level. */
  setVolume(target: number, max: number): number;
  /** Evened-out volume (Leveler.kt). */
  leveler(): string;
  setLeveler(mode: Leveling): void;
  setReminders(json: string): void;
  /** Programme on air for the channel shown in the player. */
  nowNext(id: number, json: string): void;
}

export const bridge = (window as unknown as { LumenNative?: Bridge }).LumenNative;

/** Undefined in a browser: nothing to update there. */
export const updater = bridge ?? (window as unknown as { LumenDesktop?: Updater }).LumenDesktop;

export const isNative = !!bridge;
export const isTv = !!bridge && (() => {
  try {
    return bridge.isTv();
  } catch {
    return false;
  }
})();

export interface NativeItem {
  hls?: boolean;
  resolveOnZap?: boolean;
  /** Live channel id: programme info in the player. */
  id?: number;
  url: string;
  /** Second format tried by the native player if the first one fails. */
  fallback?: string;
  title: string;
  subtitle?: string;
  /** Progress key (see storage.progressKey). */
  key?: string;
  /** Episode: which series it belongs to, to resume at the right one. */
  mark?: { show: string; epId: string; season: string; label: string };
  /** Replay: other addresses to try. */
  alts?: string[];
}

export interface NativeResult {
  /** Index of the item playing when the player was closed. */
  index: number;
}

let onClosed: () => void = () => {};
/** Runs each time the player closes, before anything else. */
export const whenPlayerCloses = (run: () => void) => {
  onClosed = run;
};
let onStopped: (() => void) | null = null;
type ChannelResolver = (id: number) => Promise<string>;
let resolveLink: ChannelResolver | undefined;

// Ask for a short-lived URL only when the viewer stops on a new channel.
(window as unknown as Record<string, unknown>).lumenChannelLink = async (ticket: string, id: number) => {
  const current = resolveLink;
  if (!current) return;
  const url = await current(id).catch(() => '');
  if (current === resolveLink) bridge?.channelLink?.(ticket, url);
};

let pending: ((r: NativeResult) => void) | null = null;

(window as unknown as Record<string, unknown>).lumenNativeResult = (json: string) => {
  const cb = pending;
  pending = null;
  resolveLink = undefined;
  onClosed();
  try {
    cb?.(JSON.parse(json));
  } catch {
    /* malformed result: ignore */
  }
  onStopped?.();
};

export function playNative(
  req: { live: boolean; items: NativeItem[]; index: number; startAt?: number; replay?: { start: string; minutes: number } },
  onResult?: (r: NativeResult) => void,
  resolver?: ChannelResolver,
) {
  resolveLink = resolver;
  pending = onResult ?? null;
  bridge!.play(JSON.stringify(req));
}

/** Closes the native player, and waits until its progress has been saved. */
export async function stopPlayer() {
  if (!bridge?.stopPlayer()) return;
  await new Promise<void>((done) => {
    onStopped = done;
    window.setTimeout(done, 3000);
  });
  onStopped = null;
}

export function loadNativeAccounts(): unknown {
  try {
    return JSON.parse(bridge!.getAccounts() || 'null');
  } catch {
    return null;
  }
}

export function saveNativeAccounts(data: unknown) {
  bridge!.setAccounts(JSON.stringify(data));
}

/** Keeps the bridge payload small with huge lists: ±500 items around `index`. */
export function windowAround<T>(items: T[], index: number, radius = 500) {
  const start = Math.max(0, index - radius);
  return { items: items.slice(start, index + radius + 1), index: index - start };
}
