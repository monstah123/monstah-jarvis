import { useEffect, useRef } from 'react';
import { Mic, Cpu, Volume2, Radio } from 'lucide-react';
import { getLiveMicLevel } from '../../lib/audioLevel';
import type { MonstahCoreMode } from './MonstahCore';

interface MonstahVoiceBarProps {
  mode: MonstahCoreMode;
}

const MODE_META: Record<
  MonstahCoreMode,
  { label: string; hex: string; rgb: string; peakRgb: string; icon: typeof Mic }
> = {
  idle: {
    label: 'STANDBY',
    hex: '#00ffaa',
    rgb: '0, 255, 170',
    peakRgb: '185, 255, 232',
    icon: Radio,
  },
  listening: {
    label: 'LISTENING',
    hex: '#ffd60a',
    rgb: '255, 214, 10',
    peakRgb: '255, 244, 170',
    icon: Mic,
  },
  thinking: {
    label: 'THINKING',
    hex: '#00ffaa',
    rgb: '0, 255, 170',
    peakRgb: '190, 255, 235',
    icon: Cpu,
  },
  speaking: {
    label: 'SPEAKING',
    hex: '#ff2e4c',
    rgb: '255, 46, 76',
    peakRgb: '255, 190, 200',
    icon: Volume2,
  },
};

export function MonstahVoiceBar({ mode }: MonstahVoiceBarProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const modeRef = useRef<MonstahCoreMode>(mode);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const width = 460;
    const height = 38;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let rafId = 0;
    let last = performance.now();
    let t = 0;
    let smoothAmp = 0.2;

    const render = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;

      const current = modeRef.current;
      const meta = MODE_META[current];
      const liveMic = current === 'listening' ? getLiveMicLevel() : 0;
      const targetAmp =
        current === 'speaking'
          ? 0.98
          : current === 'listening'
            ? Math.max(0.28, Math.min(1.0, 0.28 + liveMic * 1.15))
            : current === 'thinking'
              ? 0.56
              : 0.16;
      const speed =
        current === 'speaking'
          ? 7.8
          : current === 'listening'
            ? 6.0
            : current === 'thinking'
              ? 4.2
              : 1.5;

      smoothAmp += (targetAmp - smoothAmp) * (1 - Math.exp(-dt * 6));
      if (!prefersReduced) t += dt * speed;

      ctx.clearRect(0, 0, width, height);

      const midY = height / 2;
      const barCount = 60;
      const gap = width / barCount;

      // Center baseline glow in the active mode's color
      const lineGrad = ctx.createLinearGradient(0, 0, width, 0);
      lineGrad.addColorStop(0, `rgba(${meta.rgb}, 0)`);
      lineGrad.addColorStop(0.25, `rgba(${meta.rgb}, 0.36)`);
      lineGrad.addColorStop(0.5, `rgba(${meta.rgb}, 0.8)`);
      lineGrad.addColorStop(0.75, `rgba(${meta.rgb}, 0.36)`);
      lineGrad.addColorStop(1, `rgba(${meta.rgb}, 0)`);
      ctx.fillStyle = lineGrad;
      ctx.fillRect(0, midY - 0.5, width, 1);

      for (let i = 0; i < barCount; i++) {
        const norm = i / (barCount - 1);
        const envelope = Math.sin(norm * Math.PI);
        const envPow = Math.pow(envelope, 1.3);
        const wave1 = Math.sin(i * 0.42 + t);
        const wave2 = Math.cos(i * 0.71 - t * 1.35);
        const wave3 = Math.sin(i * 0.19 + t * 0.75);
        const energy = Math.abs(wave1 * 0.45 + wave2 * 0.35 + wave3 * 0.2);

        const barH = Math.max(
          2,
          envPow * (height * 0.46) * smoothAmp * (0.28 + energy * 0.94),
        );
        const x = i * gap + gap * 0.22;
        const barW = Math.max(2, gap * 0.52);

        const alpha = 0.28 + envPow * 0.72;
        const isPeak = barH > height * 0.24;
        ctx.fillStyle = isPeak
          ? `rgba(${meta.peakRgb}, ${alpha})`
          : `rgba(${meta.rgb}, ${alpha})`;
        ctx.shadowColor = `rgba(${meta.rgb}, 0.75)`;
        ctx.shadowBlur = current === 'idle' ? 3 : 9;

        ctx.beginPath();
        ctx.roundRect(x, midY - barH, barW, barH * 2, 2);
        ctx.fill();
      }

      if (!prefersReduced) {
        rafId = requestAnimationFrame(render);
      }
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const meta = MODE_META[mode];
  const Icon = meta.icon;
  const isActive = mode !== 'idle';

  return (
    <div className="px-4 pt-2 pb-1 shrink-0 max-w-[var(--chat-max-width)] mx-auto w-full">
      <div
        className="flex items-center gap-3 px-3 py-1.5 rounded-xl backdrop-blur-md transition-all duration-300"
        style={{
          background: isActive
            ? `linear-gradient(90deg, rgba(${meta.rgb}, 0.1), rgba(4, 12, 11, 0.88), rgba(${meta.rgb}, 0.1))`
            : 'rgba(5, 14, 11, 0.65)',
          border: `1px solid rgba(${meta.rgb}, ${isActive ? 0.58 : 0.2})`,
          boxShadow: isActive
            ? `0 0 24px rgba(${meta.rgb}, 0.2), inset 0 1px 0 rgba(${meta.rgb}, 0.25)`
            : 'inset 0 1px 0 rgba(0, 255, 170, 0.08)',
        }}
      >
        {/* Left Arc Emblem */}
        <div
          className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition-all duration-300 ${isActive ? 'animate-pulse' : ''}`}
          style={{
            background: `rgba(${meta.rgb}, ${isActive ? 0.2 : 0.08})`,
            border: `1px solid rgba(${meta.rgb}, 0.58)`,
            boxShadow: `0 0 ${isActive ? '14px' : '6px'} rgba(${meta.rgb}, ${isActive ? 0.6 : 0.25})`,
            color: meta.hex,
          }}
        >
          <Icon size={13} />
        </div>

        {/* Center Live Waveform */}
        <div className="flex-1 min-w-0 flex items-center justify-center overflow-hidden">
          <canvas
            ref={canvasRef}
            className="w-full h-[38px] max-w-[460px] block"
            aria-label={`MONSTAH!!! audio waveform: ${mode}`}
          />
        </div>

        {/* Compact Color-Coded Mode Indicator */}
        <div
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[9px] font-bold tracking-[0.2em] uppercase shrink-0 transition-all duration-300"
          style={{
            fontFamily: 'var(--font-hud)',
            background: `rgba(${meta.rgb}, ${isActive ? 0.2 : 0.08})`,
            border: `1px solid rgba(${meta.rgb}, ${isActive ? 0.72 : 0.28})`,
            color: isActive ? '#ffffff' : meta.hex,
            boxShadow: isActive ? `0 0 14px rgba(${meta.rgb}, 0.42)` : 'none',
          }}
        >
          <span
            className={`inline-block w-1.5 h-1.5 rounded-full ${isActive ? 'animate-pulse' : ''}`}
            style={{
              background: meta.hex,
              boxShadow: `0 0 8px ${meta.hex}`,
            }}
          />
          <span>{meta.label}</span>
        </div>
      </div>
    </div>
  );
}
