import { useState, useCallback, useRef, useEffect } from 'react';
import { transcribeAudio, fetchSpeechHealth } from '../lib/api';
import { useAppStore } from '../lib/store';
import { setLiveMicLevel } from '../lib/audioLevel';

export type SpeechState = 'idle' | 'recording' | 'transcribing';

interface UseSpeechOptions {
  /** Called when a pause is detected while recording (auto-submit). */
  onSilencePause?: () => void;
}

export function useSpeech(options: UseSpeechOptions = {}) {
  const [state, setState] = useState<SpeechState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [available, setAvailable] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);

  // Silence-detection refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const silenceStartRef = useRef<number | null>(null);
  const hasSpeechRef = useRef(false);
  const onSilencePauseRef = useRef(options.onSilencePause);
  const autoSubmitRef = useRef(false);
  const silencePauseMsRef = useRef(2000);

  const micDeviceId = useAppStore((s) => s.settings.micDeviceId);
  const autoSubmitOnPause = useAppStore((s) => s.settings.autoSubmitOnPause);
  const silencePauseMs = useAppStore((s) => s.settings.silencePauseMs);

  useEffect(() => {
    onSilencePauseRef.current = options.onSilencePause;
  }, [options.onSilencePause]);

  useEffect(() => {
    autoSubmitRef.current = autoSubmitOnPause;
    silencePauseMsRef.current = silencePauseMs;
  }, [autoSubmitOnPause, silencePauseMs]);

  const stopSilenceMonitor = useCallback(() => {
    if (silenceTimerRef.current !== null) {
      clearInterval(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    silenceStartRef.current = null;
    hasSpeechRef.current = false;
    setLiveMicLevel(0);
  }, []);

  const startSilenceMonitor = useCallback(
    (stream: MediaStream) => {
      stopSilenceMonitor();
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        // getUserMedia is async and may lose the user-gesture activation;
        // resume explicitly so the analyser actually processes audio.
        ctx.resume().catch(() => {});
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        source.connect(analyser);
        audioCtxRef.current = ctx;

        const data = new Uint8Array(analyser.fftSize);
        const RMS_THRESHOLD = 0.015;

        silenceTimerRef.current = window.setInterval(() => {
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / data.length);
          // Push scaled real-time energy (0..1) for live HUD waveform & ring
          setLiveMicLevel(Math.min(1, rms * 5.2));
          if (!autoSubmitRef.current) return;
          const now = Date.now();
          if (rms > RMS_THRESHOLD) {
            hasSpeechRef.current = true;
            silenceStartRef.current = null;
          } else if (hasSpeechRef.current) {
            if (silenceStartRef.current === null) {
              silenceStartRef.current = now;
            } else if (now - silenceStartRef.current >= silencePauseMsRef.current) {
              stopSilenceMonitor();
              onSilencePauseRef.current?.();
            }
          }
        }, 50);
      } catch {
        // Silence detection is best-effort; manual click still works.
      }
    },
    [stopSilenceMonitor],
  );

  // Check if speech backend is available on mount. Retry briefly: on a cold
  // start the API/whisper model can take a few seconds to answer, and a single
  // transient failure must not leave the mic permanently disabled.
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const check = (attempt: number) => {
      fetchSpeechHealth()
        .then((health) => {
          if (cancelled) return;
          setAvailable(health.available);
          if (!health.available && attempt < 4) {
            timer = window.setTimeout(() => check(attempt + 1), 1200);
          }
        })
        .catch(() => {
          if (cancelled) return;
          setAvailable(false);
          if (attempt < 4) {
            timer = window.setTimeout(() => check(attempt + 1), 1200);
          }
        });
    };
    check(0);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, []);

  // Enumerate audio input devices and listen for changes
  const refreshDevices = useCallback(async (requestPermission = false) => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    if (requestPermission && navigator.mediaDevices.getUserMedia) {
      try {
        const tempStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        tempStream.getTracks().forEach((track) => track.stop());
      } catch (err) {
        setError('Microphone permission denied — allow access in the app window to list external mics.');
        return;
      }
    }
    try {
      const ds = await navigator.mediaDevices.enumerateDevices();
      const inputs = ds.filter((d) => d.kind === 'audioinput');
      // Deduplicate by deviceId while keeping the first labeled entry
      const seen = new Set<string>();
      const unique: MediaDeviceInfo[] = [];
      for (const d of inputs) {
        const key = d.deviceId || d.label;
        if (!key || !seen.has(key)) {
          if (key) seen.add(key);
          unique.push(d);
        }
      }
      setDevices(unique);
    } catch {
      // Ignore enumeration errors
    }
  }, []);

  useEffect(() => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    void refreshDevices(false);
    const onChange = () => void refreshDevices(false);
    navigator.mediaDevices.addEventListener('devicechange', onChange);
    return () => navigator.mediaDevices.removeEventListener('devicechange', onChange);
  }, [refreshDevices]);

  // Clean up monitor on unmount
  useEffect(() => stopSilenceMonitor, [stopSilenceMonitor]);

  const startRecording = useCallback(async (): Promise<void> => {
    setError(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Microphone not supported in this browser');
      return;
    }

    // Try with exact device first; on failure, fall back to default
    const tryGetUserMedia = async (constraints: MediaStreamConstraints) => {
      return navigator.mediaDevices.getUserMedia(constraints);
    };

    try {
      let stream: MediaStream;
      if (micDeviceId) {
        try {
          stream = await tryGetUserMedia({ audio: { deviceId: { exact: micDeviceId } } });
        } catch {
          // Exact device not available (unplugged/ID changed) — fall back to default
          stream = await tryGetUserMedia({ audio: true });
        }
      } else {
        stream = await tryGetUserMedia({ audio: true });
      }

      streamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.start();
      mediaRecorderRef.current = recorder;
      setState('recording');

      // Always run the analyser while recording so the live waveform & ring
      // react in real time to your voice (silence auto-submit stays gated).
      startSilenceMonitor(stream);
    } catch (err) {
      setError('Microphone access denied');
      setState('idle');
    }
  }, [micDeviceId, startSilenceMonitor]);

  const stopRecording = useCallback(async (): Promise<string> => {
    return new Promise((resolve, reject) => {
      const recorder = mediaRecorderRef.current;
      if (!recorder || recorder.state !== 'recording') {
        reject(new Error('Not recording'));
        return;
      }

      stopSilenceMonitor();

      recorder.onstop = async () => {
        setState('transcribing');

        // Stop all audio tracks
        streamRef.current?.getTracks().forEach((track) => track.stop());
        streamRef.current = null;

        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        chunksRef.current = [];

        try {
          const result = await transcribeAudio(blob);
          setState('idle');
          resolve(result.text);
        } catch (err) {
          setState('idle');
          const msg = err instanceof Error ? err.message : 'Transcription failed';
          setError(msg);
          reject(err);
        }
      };

      recorder.stop();
    });
  }, [stopSilenceMonitor]);

  return {
    state,
    error,
    available,
    devices,
    refreshDevices,
    startRecording,
    stopRecording,
    isRecording: state === 'recording',
    isTranscribing: state === 'transcribing',
  };
}
