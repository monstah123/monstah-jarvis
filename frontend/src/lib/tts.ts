import { create } from 'zustand';
import { synthesizeSpeech, fetchTtsHealth } from './api';
import { toSpeakableText } from './message-text';
import { useAppStore } from './store';

export type TtsState = 'idle' | 'loading' | 'speaking';

/**
 * Voice output is a single shared resource: one utterance at a time, for the
 * whole app. The state lives in one store rather than per component, because a
 * per-component hook would give every message its own audio element -- two
 * replies would then talk over each other, and autoplay would make that the
 * normal case rather than the exception.
 */
interface TtsStore {
  state: TtsState;
  /** id of the message currently loading or speaking, if any. */
  speakingId: string | null;
  error: string | null;
  /** Message whose read-aloud attempt failed, if any. */
  errorId: string | null;
  /** null until the health probe has answered. */
  available: boolean | null;
  /** Last message spoken by autoplay, so a re-render never repeats it. */
  autoSpokenId: string | null;
  speak: (id: string, text: string) => Promise<void>;
  stop: () => void;
  ensureHealth: () => Promise<void>;
  markAutoSpoken: (id: string) => void;
}

// Playback handles are not render state -- keeping them out of the store avoids
// re-rendering every subscriber when an audio element is swapped.
let audio: HTMLAudioElement | null = null;
let objectUrl: string | null = null;
let controller: AbortController | null = null;
let token = 0;
let healthProbe: Promise<void> | null = null;
let healthExpiresAt = 0;

// Sentence-chunked synthesis: play the first chunk as soon as it is ready and
// synthesize the next chunk in the background while the current one speaks.
let nextChunks: string[] = [];
let nextIndex = 0;
let prefetched: Promise<Blob> | null = null;
let prefetchVoiceId: string | undefined;

/** Only a stream ending in the active conversation may trigger autoplay. */
export function shouldAutoplayFinishedReply(
  previousStreamingConversationId: string | null,
  activeId: string | null,
  streamIsActive: boolean,
  lastMessage: { id: string; role: string } | undefined,
  autoSpokenId: string | null,
): boolean {
  return previousStreamingConversationId !== null
    && previousStreamingConversationId === activeId
    && !streamIsActive
    && lastMessage !== undefined
    && lastMessage.role === 'assistant'
    && lastMessage.id !== autoSpokenId;
}

/**
 * Split long reply text into short sentence-sized synthesis chunks so audio
 * can start early instead of waiting for the whole reply to be synthesized.
 */
export function splitSpeechText(text: string, maxChars = 240): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  const sentences =
    normalized.match(/[^.!?…。！？]+[.!?…。！？]+[\s]*|[^.!?…。！？]+$/g) ?? [normalized];
  const chunks: string[] = [];
  let current = '';
  const pushCurrent = () => {
    const trimmed = current.trim();
    if (trimmed) chunks.push(trimmed);
    current = '';
  };

  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;
    if (sentence.length > maxChars) {
      pushCurrent();
      let piece = '';
      for (const part of sentence.split(/(?<=[,;:，；：])\s+|\s+/)) {
        const word = part.trim();
        if (!word) continue;
        if (piece && (piece + ' ' + word).length > maxChars) {
          chunks.push(piece);
          piece = word;
        } else {
          piece = piece ? `${piece} ${word}` : word;
        }
      }
      if (piece) chunks.push(piece);
      continue;
    }
    if (current && (current + ' ' + sentence).length > maxChars) pushCurrent();
    current = current ? `${current} ${sentence}` : sentence;
  }
  pushCurrent();
  return chunks;
}

function teardown(): void {
  nextChunks = [];
  nextIndex = 0;
  prefetched = null;
  prefetchVoiceId = undefined;
  if (audio) {
    // Detach first: clearing src re-runs the media load algorithm, which fails
    // on an empty source and dispatches an `error` event. With the handler
    // still attached that surfaces as a bogus "Playback failed" after every
    // successful utterance.
    audio.onended = null;
    audio.onerror = null;
    audio.pause();
    audio.src = '';
    audio = null;
  }
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }
  if (controller) {
    controller.abort();
    controller = null;
  }
}

function synthesizeChunk(
  text: string,
  voiceId: string | undefined,
  signal: AbortSignal,
): Promise<Blob> {
  const attempt = () => synthesizeSpeech(text, { voiceId, signal });
  // Auto-retry once on transient backend/network hiccups before falling back
  const promise = attempt().catch((err) => {
    if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw err;
    }
    return new Promise<Blob>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        if (signal.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        attempt().then(resolve, reject);
      }, 350);
      signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true });
    });
  });
  // Prevent an unhandled rejection when this prefetched chunk is discarded by
  // a newer utterance before anyone awaits it.
  promise.catch(() => {});
  return promise;
}

function speakWithBrowserFallback(text: string, mine: number, id: string): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 0.98;
    utter.pitch = 0.92;
    utter.volume = 0.95;
    utter.onstart = () => {
      if (mine !== token) return;
      useTtsStore.setState({ state: 'speaking', speakingId: id, error: null, errorId: null });
    };
    utter.onend = () => {
      if (mine !== token) return;
      useTtsStore.setState({ state: 'idle', speakingId: null, error: null, errorId: null });
    };
    utter.onerror = () => {
      if (mine !== token) return;
      useTtsStore.setState({ state: 'idle', speakingId: null, error: null, errorId: null });
    };
    useTtsStore.setState({ state: 'speaking', speakingId: id, error: null, errorId: null });
    window.speechSynthesis.speak(utter);
    return true;
  } catch {
    return false;
  }
}

/**
 * Create an audio element for *blob*, start playback, and resolve once play
 * has begun. On natural end, revoke the URL and continue with the next
 * prefetched chunk (or return to idle).
 */
function attachAndPlay(blob: Blob, mine: number, id: string): Promise<void> {
  const url = URL.createObjectURL(blob);
  objectUrl = url;
  const el = new Audio(url);
  audio = el;

  return new Promise<void>((resolve, reject) => {
    let playSettled = false;
    const detachUrl = () => {
      if (objectUrl === url) {
        URL.revokeObjectURL(url);
        objectUrl = null;
      }
      if (audio === el) audio = null;
    };

    el.onended = () => {
      if (mine !== token) {
        resolve();
        return;
      }
      el.onended = null;
      el.onerror = null;
      detachUrl();
      if (nextIndex < nextChunks.length) {
        void playNextChunk(mine, id);
      } else {
        nextChunks = [];
        prefetched = null;
        useTtsStore.setState({ state: 'idle', speakingId: null });
      }
      resolve();
    };

    el.onerror = () => {
      el.onended = null;
      el.onerror = null;
      detachUrl();
      if (mine !== token) {
        resolve();
        return;
      }
      if (!playSettled) {
        playSettled = true;
        reject(new Error('Playback failed'));
      }
      teardown();
      useTtsStore.setState({
        state: 'idle',
        speakingId: null,
        error: 'Playback failed',
        errorId: id,
      });
    };

    el.play().then(
      () => {
        if (playSettled) return;
        playSettled = true;
        resolve();
      },
      (err) => {
        if (playSettled) return;
        playSettled = true;
        reject(err instanceof Error ? err : new Error('Playback failed'));
      },
    );
  });
}

async function playNextChunk(mine: number, id: string): Promise<void> {
  if (mine !== token || !controller) return;
  const idx = nextIndex++;
  const pending = prefetched;
  prefetched =
    nextIndex < nextChunks.length
      ? synthesizeChunk(
          nextChunks[nextIndex],
          prefetchVoiceId,
          controller.signal,
        )
      : null;
  if (!pending) return;
  try {
    const blob = await pending;
    if (mine !== token) return;
    await attachAndPlay(blob, mine, id);
  } catch (err) {
    if (mine !== token) return;
    if (err instanceof DOMException && err.name === 'AbortError') return;
    teardown();
    const remaining = nextChunks.slice(idx).join(' ');
    if (remaining && speakWithBrowserFallback(remaining, mine, id)) {
      return;
    }
    useTtsStore.setState({
      state: 'idle',
      speakingId: null,
      error: null,
      errorId: null,
    });
  }
}

export const useTtsStore = create<TtsStore>((set, get) => ({
  state: 'idle',
  speakingId: null,
  error: null,
  errorId: null,
  available: null,
  autoSpokenId: null,

  ensureHealth: () => {
    if (healthProbe) return healthProbe;
    if (get().available === true && Date.now() < healthExpiresAt) {
      return Promise.resolve();
    }
    healthProbe = fetchTtsHealth()
      .then((health) => {
        set({ available: health.available });
        if (health.available) {
          healthExpiresAt = Date.now() + 5 * 60 * 1000;
        } else {
          healthProbe = null;
        }
      })
      .catch(() => {
        // A transient probe failure while we already know the backend works
        // must not flip the UI to "Not configured".
        set((state) => ({ available: state.available === true }));
        healthProbe = null;
      });
    return healthProbe;
  },

  markAutoSpoken: (id: string) => set({ autoSpokenId: id }),

  speak: async (id: string, text: string) => {
    const trimmed = toSpeakableText(text);
    if (!trimmed) return;

    // Bump before teardown so a synthesis still in flight is both aborted and
    // fenced off by the token, even if the abort loses the race.
    token += 1;
    const mine = token;
    teardown();
    const chunks = splitSpeechText(trimmed);
    if (chunks.length === 0) {
      set({ state: 'idle', speakingId: null });
      return;
    }
    set({ state: 'loading', speakingId: id, error: null, errorId: null });

    const ac = new AbortController();
    controller = ac;
    const voiceId = useAppStore.getState().settings.ttsVoiceId || undefined;
    prefetchVoiceId = voiceId;
    nextChunks = chunks;
    nextIndex = 1;

    try {
      const firstBlob = await synthesizeChunk(chunks[0], voiceId, ac.signal);
      if (mine !== token) return;

      prefetched =
        chunks.length > 1
          ? synthesizeChunk(chunks[1], voiceId, ac.signal)
          : null;

      await attachAndPlay(firstBlob, mine, id);
      if (mine !== token) return;
      set({ state: 'speaking', speakingId: id });
    } catch (err) {
      if (mine !== token) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      teardown();
      // Gracefully fall back to browser speech synthesis so the user never sees
      // an intermittent "Speech synthesis failed" error or silent reply.
      const fullText = chunks.join(' ');
      if (speakWithBrowserFallback(fullText, mine, id)) {
        return;
      }
      set({
        state: 'idle',
        speakingId: null,
        error: null,
        errorId: null,
      });
    }
  },

  stop: () => {
    token += 1;
    teardown();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch {}
    }
    set({ state: 'idle', speakingId: null, error: null, errorId: null });
  },
}));

/** Test seam: reset module-level playback handles between cases. */
export function __resetTtsForTests(): void {
  teardown();
  token = 0;
  healthProbe = null;
  healthExpiresAt = 0;
  useTtsStore.setState({
    state: 'idle',
    speakingId: null,
    error: null,
    errorId: null,
    available: null,
    autoSpokenId: null,
  });
}
