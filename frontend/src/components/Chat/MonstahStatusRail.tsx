import { useEffect, useRef } from 'react';
import { Mic, Cpu, Volume2 } from 'lucide-react';
import { getLiveMicLevel } from '../../lib/audioLevel';
import type { MonstahCoreMode } from './MonstahCore';

interface MonstahStatusRailProps {
  mode: MonstahCoreMode;
  onListeningClick?: () => void;
  onThinkingClick?: () => void;
  onSpeakingClick?: () => void;
}

interface RingSpec {
  id: Exclude<MonstahCoreMode, 'idle'>;
  label: string;
  tag: string;
  hex: string;
  rgb: string;
  icon: typeof Mic;
  idleSub: string;
  activeSub: string;
}

const RINGS: RingSpec[] = [
  {
    id: 'listening',
    label: 'LISTENING',
    tag: 'MIC-01',
    hex: '#ffd60a',
    rgb: '255, 214, 10',
    icon: Mic,
    idleSub: 'STANDBY',
    activeSub: 'CAPTURING',
  },
  {
    id: 'thinking',
    label: 'THINKING',
    tag: 'CPU-02',
    hex: '#00ffaa',
    rgb: '0, 255, 170',
    icon: Cpu,
    idleSub: 'READY',
    activeSub: 'COMPUTING',
  },
  {
    id: 'speaking',
    label: 'SPEAKING',
    tag: 'VOX-03',
    hex: '#ff2e4c',
    rgb: '255, 46, 76',
    icon: Volume2,
    idleSub: 'MUTED',
    activeSub: 'TRANSMITTING',
  },
];

function JarvisCircularGauge({
  spec,
  active,
  onClick,
  title,
}: {
  spec: RingSpec;
  active: boolean;
  onClick?: () => void;
  title?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef(active);

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const size = 148;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let rafId = 0;
    let last = performance.now();
    let t = spec.id === 'listening' ? 0 : spec.id === 'thinking' ? 2.1 : 4.2;
    let energy = activeRef.current ? 1 : 0;

    const draw = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;

      const targetEnergy = activeRef.current ? 1 : 0;
      energy += (targetEnergy - energy) * (1 - Math.exp(-dt * 5.2));

      const speed = 0.55 + energy * (spec.id === 'thinking' ? 2.6 : 2.1);
      if (!prefersReduced) t += dt * speed;

      const cx = size / 2;
      const cy = size / 2;
      const rgb = spec.rgb;
      const alphaScale = 0.52 + energy * 0.48;

      ctx.clearRect(0, 0, size, size);

      // 1. Deep radial glow halo
      const glow = ctx.createRadialGradient(cx, cy, 8, cx, cy, size * 0.49);
      glow.addColorStop(0, `rgba(${rgb}, ${0.14 + energy * 0.24})`);
      glow.addColorStop(0.55, `rgba(${rgb}, ${0.05 + energy * 0.09})`);
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, size * 0.49, 0, Math.PI * 2);
      ctx.fill();

      // 2. Outer fine guide ring
      ctx.save();
      ctx.strokeStyle = `rgba(${rgb}, ${0.18 * alphaScale})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, 67, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // 3. Outer counter-rotating segmented Jarvis brackets
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-t * 0.55);
      ctx.strokeStyle = `rgba(${rgb}, ${0.8 * alphaScale})`;
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.shadowColor = `rgba(${rgb}, ${0.9 * alphaScale})`;
      ctx.shadowBlur = 4 + energy * 10;
      const outerArcs = [
        [0.08, 0.92],
        [1.52, 2.38],
        [3.12, 3.92],
        [4.55, 5.45],
      ];
      for (const [s, e] of outerArcs) {
        ctx.beginPath();
        ctx.arc(0, 0, 62, s, e);
        ctx.stroke();
      }
      ctx.restore();

      // 4. Precision 48-tick radial compass dial
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(t * 0.24);
      const ticks = 48;
      for (let i = 0; i < ticks; i++) {
        const a = (i / ticks) * Math.PI * 2;
        const major = i % 6 === 0;
        const rIn = major ? 50 : 52.5;
        const rOut = major ? 57 : 55.5;
        ctx.strokeStyle = major
          ? `rgba(${rgb}, ${0.78 * alphaScale})`
          : `rgba(${rgb}, ${0.28 * alphaScale})`;
        ctx.lineWidth = major ? 1.6 : 0.9;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * rIn, Math.sin(a) * rIn);
        ctx.lineTo(Math.cos(a) * rOut, Math.sin(a) * rOut);
        ctx.stroke();
      }
      ctx.restore();

      // 5. Mode-specific animated inner layer
      if (spec.id === 'listening') {
        // Expanding yellow sonar ripples + real-time mic-reactive spikes
        const liveMic = activeRef.current ? getLiveMicLevel() : 0;
        for (let p = 0; p < 2; p++) {
          const ph = ((t * 0.65 + p * 0.5) % 1 + 1) % 1;
          const r = 24 + ph * (28 + liveMic * 12);
          const a = (1 - ph) * (0.28 + energy * 0.35 + liveMic * 0.35);
          ctx.strokeStyle = `rgba(${rgb}, ${a})`;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.save();
        ctx.translate(cx, cy);
        const bars = 32;
        for (let i = 0; i < bars; i++) {
          const a = (i / bars) * Math.PI * 2;
          const w = Math.abs(Math.sin(i * 0.9 + t * 3.8) * Math.cos(i * 0.4 - t * 2.1));
          const len = 3 + w * (4 + energy * 7 + liveMic * 16);
          ctx.strokeStyle = `rgba(${rgb}, ${(0.42 + w * 0.5) * alphaScale})`;
          ctx.lineWidth = 1.8;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * 31, Math.sin(a) * 31);
          ctx.lineTo(Math.cos(a) * (31 + len), Math.sin(a) * (31 + len));
          ctx.stroke();
        }
        ctx.restore();
      } else if (spec.id === 'thinking') {
        // Counter-rotating dual neural hex wireframe + orbiting comet dots
        ctx.save();
        ctx.translate(cx, cy);
        for (let layer = 0; layer < 2; layer++) {
          ctx.save();
          ctx.rotate(t * (layer === 0 ? 0.85 : -1.15) + layer * 0.52);
          const hexR = layer === 0 ? 39 : 31;
          ctx.strokeStyle = `rgba(${rgb}, ${(layer === 0 ? 0.72 : 0.48) * alphaScale})`;
          ctx.lineWidth = layer === 0 ? 1.5 : 1.1;
          ctx.shadowColor = `rgba(${rgb}, ${0.75 * alphaScale})`;
          ctx.shadowBlur = 4 + energy * 8;
          ctx.beginPath();
          for (let i = 0; i < 6; i++) {
            const a = (i / 6) * Math.PI * 2;
            const px = Math.cos(a) * hexR;
            const py = Math.sin(a) * hexR;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.stroke();

          // Vertex nodes
          for (let i = 0; i < 6; i++) {
            const a = (i / 6) * Math.PI * 2;
            ctx.fillStyle = `rgba(215, 255, 240, ${0.85 * alphaScale})`;
            ctx.beginPath();
            ctx.arc(Math.cos(a) * hexR, Math.sin(a) * hexR, layer === 0 ? 2.1 : 1.5, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }
        // Orbiting data packet comets
        for (let k = 0; k < 3; k++) {
          const a = t * 1.9 + k * ((Math.PI * 2) / 3);
          const px = Math.cos(a) * 45;
          const py = Math.sin(a) * 45;
          ctx.fillStyle = '#eafff7';
          ctx.shadowColor = `rgba(${rgb}, 0.95)`;
          ctx.shadowBlur = 10;
          ctx.beginPath();
          ctx.arc(px, py, 2.3 + energy * 0.9, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      } else {
        // SPEAKING: high-density crimson radial voice equalizer + sweeping arcs
        ctx.save();
        ctx.translate(cx, cy);
        const spokes = 40;
        for (let i = 0; i < spokes; i++) {
          const a = (i / spokes) * Math.PI * 2;
          const v =
            Math.abs(Math.sin(i * 0.55 + t * 5.2)) * 0.6 +
            Math.abs(Math.cos(i * 1.25 - t * 3.7)) * 0.4;
          const len = 3.5 + v * (6 + energy * 14);
          ctx.strokeStyle =
            v > 0.72 && energy > 0.3
              ? `rgba(255, 195, 205, ${0.95 * alphaScale})`
              : `rgba(${rgb}, ${(0.45 + v * 0.52) * alphaScale})`;
          ctx.lineWidth = 2;
          ctx.lineCap = 'round';
          ctx.shadowColor = `rgba(${rgb}, ${0.9 * alphaScale})`;
          ctx.shadowBlur = 4 + energy * 8;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * 29, Math.sin(a) * 29);
          ctx.lineTo(Math.cos(a) * (29 + len), Math.sin(a) * (29 + len));
          ctx.stroke();
        }
        // Dual sweeping red radar arcs
        ctx.rotate(t * 1.6);
        ctx.strokeStyle = `rgba(${rgb}, ${0.92 * alphaScale})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(0, 0, 45, 0, 1.1);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, 45, Math.PI, Math.PI + 1.1);
        ctx.stroke();
        ctx.restore();
      }

      // 6. Inner iris core ring
      const pulseR = 23 + Math.sin(t * 3.8) * (1.2 + energy * 2.2);
      ctx.save();
      ctx.fillStyle = `rgba(6, 8, 10, 0.78)`;
      ctx.strokeStyle = `rgba(${rgb}, ${0.82 * alphaScale})`;
      ctx.lineWidth = 1.8;
      ctx.shadowColor = `rgba(${rgb}, ${0.95 * alphaScale})`;
      ctx.shadowBlur = 6 + energy * 12;
      ctx.beginPath();
      ctx.arc(cx, cy, pulseR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      if (!prefersReduced) {
        rafId = requestAnimationFrame(draw);
      }
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [spec.id, spec.rgb]);

  const Icon = spec.icon;

  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className="relative flex flex-col items-center rounded-xl px-2 py-2.5 transition-all duration-300 cursor-pointer hover:scale-[1.03] active:scale-[0.98] focus:outline-none w-full"
      style={{
        background: active
          ? `linear-gradient(180deg, rgba(${spec.rgb}, 0.14) 0%, rgba(5, 10, 10, 0.88) 100%)`
          : 'rgba(5, 12, 11, 0.62)',
        border: `1px solid ${active ? `rgba(${spec.rgb}, 0.7)` : `rgba(${spec.rgb}, 0.22)`}`,
        boxShadow: active
          ? `0 0 26px rgba(${spec.rgb}, 0.26), inset 0 1px 0 rgba(${spec.rgb}, 0.3)`
          : `inset 0 1px 0 rgba(${spec.rgb}, 0.08)`,
      }}
    >
      {/* Top tiny HUD bar */}
      <div
        className="flex items-center justify-between w-full px-1.5 text-[9px] tracking-[0.18em] uppercase mb-1"
        style={{ fontFamily: 'var(--font-hud)', color: `rgba(${spec.rgb}, ${active ? 0.95 : 0.6})` }}
      >
        <span>{spec.tag}</span>
        <span className="flex items-center gap-1">
          <span
            className={`inline-block w-1.5 h-1.5 rounded-full ${active ? 'animate-pulse' : ''}`}
            style={{
              background: spec.hex,
              boxShadow: `0 0 ${active ? '8px' : '4px'} ${spec.hex}`,
            }}
          />
          {active ? 'LIVE' : 'IDLE'}
        </span>
      </div>

      {/* Circular animated canvas + centered icon */}
      <div className="relative flex items-center justify-center">
        <canvas ref={canvasRef} className="block" aria-hidden="true" />
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center"
          style={{
            color: active ? '#ffffff' : spec.hex,
            filter: `drop-shadow(0 0 ${active ? '10px' : '5px'} ${spec.hex})`,
          }}
        >
          <Icon size={active ? 22 : 18} />
        </div>
      </div>

      {/* Label & state readout */}
      <div className="text-center mt-0.5 leading-tight">
        <div
          className="text-[11px] font-extrabold tracking-[0.22em]"
          style={{
            fontFamily: 'var(--font-display)',
            color: active ? '#ffffff' : spec.hex,
            textShadow: `0 0 ${active ? '14px' : '8px'} rgba(${spec.rgb}, 0.85)`,
          }}
        >
          {spec.label}
        </div>
        <div
          className="text-[8.5px] tracking-[0.2em] uppercase mt-0.5"
          style={{
            fontFamily: 'var(--font-hud)',
            color: `rgba(${spec.rgb}, ${active ? 0.92 : 0.5})`,
          }}
        >
          {active ? spec.activeSub : spec.idleSub}
        </div>
      </div>
    </button>
  );
}

export function MonstahStatusRail({
  mode,
  onListeningClick,
  onThinkingClick,
  onSpeakingClick,
}: MonstahStatusRailProps) {
  const actionMap = {
    listening: {
      onClick: onListeningClick,
      title: mode === 'listening' ? 'Click to stop & send voice' : 'Click to start listening',
    },
    thinking: {
      onClick: onThinkingClick,
      title: 'Click to focus command input',
    },
    speaking: {
      onClick: onSpeakingClick,
      title: mode === 'speaking' ? 'Click to stop voice playback' : 'Voice output idle',
    },
  };

  return (
    <aside
      aria-label="MONSTAH!!! voice and neural core status"
      className="flex flex-col justify-center gap-3 w-[196px] xl:w-[216px] shrink-0 px-3 py-3 border-l overflow-y-auto"
      style={{
        borderColor: 'rgba(0, 255, 170, 0.14)',
        background:
          'linear-gradient(180deg, rgba(0, 255, 170, 0.035) 0%, rgba(2, 8, 7, 0.55) 50%, rgba(255, 46, 76, 0.03) 100%)',
      }}
    >
      <div
        className="flex items-center justify-center gap-2 text-[9px] tracking-[0.26em] uppercase"
        style={{ fontFamily: 'var(--font-hud)', color: 'rgba(0, 255, 170, 0.72)' }}
      >
        <span className="inline-block w-3 h-px bg-[#00ffaa]/40" />
        <span>CORE STATUS</span>
        <span className="inline-block w-3 h-px bg-[#00ffaa]/40" />
      </div>

      {RINGS.map((spec) => (
        <JarvisCircularGauge
          key={spec.id}
          spec={spec}
          active={mode === spec.id}
          onClick={actionMap[spec.id].onClick}
          title={actionMap[spec.id].title}
        />
      ))}
    </aside>
  );
}
