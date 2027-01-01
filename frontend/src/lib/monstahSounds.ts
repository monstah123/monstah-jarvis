/**
 * MONSTAH!!! Sci-Fi / Robotic HUD Sound Engine (Web Audio API).
 * Zero external audio files — generates crisp, movie-grade cybernetic cues
 * directly in the browser with automatic autoplay-unlock handling.
 */

const SOUND_PREF_KEY = 'monstah-hud-sounds-enabled';
export const MONSTAH_WELCOME_TEXT =
  'MONSTAH online. Machine Operating Network System and Task AI Host initialized. Standing by for your command.';

let sharedCtx: AudioContext | null = null;
let welcomePlayed = false;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedCtx || sharedCtx.state === 'closed') {
    sharedCtx = new Ctx();
  }
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

export function isHudSoundEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const val = localStorage.getItem(SOUND_PREF_KEY);
    return val !== 'false';
  } catch {
    return true;
  }
}

export function setHudSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_PREF_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

/**
 * 1. STANDBY / BOOT — Smooth ascending sci-fi power-up chime & crystalline lock-on.
 */
export function playStandbySound(): void {
  if (!isHudSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx || ctx.state !== 'running') return;

  const now = ctx.currentTime;

  // Deep harmonic hum sweep
  const hum = ctx.createOscillator();
  const humGain = ctx.createGain();
  hum.type = 'sawtooth';
  hum.frequency.setValueAtTime(110, now);
  hum.frequency.exponentialRampToValueAtTime(220, now + 0.42);
  humGain.gain.setValueAtTime(0.0001, now);
  humGain.gain.exponentialRampToValueAtTime(0.032, now + 0.08);
  humGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(420, now);
  filter.frequency.exponentialRampToValueAtTime(1400, now + 0.45);

  hum.connect(filter).connect(humGain).connect(ctx.destination);
  hum.start(now);
  hum.stop(now + 0.68);

  // Ascending crystalline lock-on tones (C5 -> G5 -> C6)
  [523.25, 783.99, 1046.5].forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const t = now + 0.14 + i * 0.095;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.06, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
    osc.connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.36);
  });
}

/**
 * 2. LISTENING — Crisp rising two-tone sonar activation ping.
 */
export function playListeningSound(): void {
  if (!isHudSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx || ctx.state !== 'running') return;

  const now = ctx.currentTime;
  const notes = [
    { f1: 660, f2: 880, offset: 0, dur: 0.11 },
    { f1: 988, f2: 1318, offset: 0.095, dur: 0.16 },
  ];

  for (const n of notes) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const t = now + n.offset;
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(n.f1, t);
    osc.frequency.exponentialRampToValueAtTime(n.f2, t + n.dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.085, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + n.dur + 0.05);
    osc.connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + n.dur + 0.08);
  }
}

/**
 * 3. LOADING / THINKING — Subtle futuristic neural telemetry chirp sequence.
 */
export function playThinkingSound(): void {
  if (!isHudSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx || ctx.state !== 'running') return;

  const now = ctx.currentTime;
  const freqs = [440, 587.33, 523.25, 698.46];
  freqs.forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const t = now + i * 0.065;
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, t);
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(freq * 1.4, t);
    filt.Q.setValueAtTime(4, t);

    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.045, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);

    osc.connect(filt).connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.075);
  });
}

/**
 * 4. SPEAKING — Short low-to-high comms lock chirp before voice playback.
 */
export function playSpeakingSound(): void {
  if (!isHudSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx || ctx.state !== 'running') return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(340, now);
  osc.frequency.exponentialRampToValueAtTime(680, now + 0.09);
  g.gain.setValueAtTime(0.0001, now);
  g.gain.exponentialRampToValueAtTime(0.055, now + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
  osc.connect(g).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.16);
}

/**
 * Speak the MONSTAH!!! boot welcome message once per launch.
 * Uses the app's configured TTS backend first, with browser speech fallback.
 */
export async function playWelcomeSequence(
  speakWithBackend: (id: string, text: string) => Promise<void>,
  backendAvailable: boolean | null,
): Promise<void> {
  if (welcomePlayed || !isHudSoundEnabled()) return;
  welcomePlayed = true;

  playStandbySound();

  // Slight pause so the power-up chime lands right before the voice
  await new Promise((r) => window.setTimeout(r, 420));

  try {
    if (backendAvailable === true) {
      await speakWithBackend('monstah-welcome', MONSTAH_WELCOME_TEXT);
      return;
    }
  } catch {
    // Fall through to browser speechSynthesis
  }

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(MONSTAH_WELCOME_TEXT);
      utter.rate = 0.98;
      utter.pitch = 0.9;
      utter.volume = 0.92;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore speech synthesis errors
    }
  }
}

/**
 * Ensure AudioContext unlocks on the first user gesture if autoplay was blocked.
 */
export function registerAudioUnlock(onUnlocked: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const ctx = getAudioContext();
  if (ctx && ctx.state === 'running') {
    onUnlocked();
    return () => {};
  }

  let done = false;
  const unlock = () => {
    if (done) return;
    done = true;
    const c = getAudioContext();
    if (c && c.state === 'suspended') {
      c.resume()
        .then(() => onUnlocked())
        .catch(() => onUnlocked());
    } else {
      onUnlocked();
    }
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };

  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
  return () => {
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
}
