import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';

export type MonstahCoreMode = 'idle' | 'listening' | 'thinking' | 'speaking';

interface MonstahCoreProps {
  mode: MonstahCoreMode;
  variant?: 'hero' | 'compact';
  modelName?: string | null;
  connectedCount?: number | null;
  voiceReady?: boolean | null;
  chatCount?: number;
  tokensUsed?: number;
  onCpuClick?: () => void;
  className?: string;
}

interface SphereNode {
  x: number;
  y: number;
  z: number;
  phase: number;
}

interface Edge {
  a: number;
  b: number;
}

interface Particle {
  angle: number;
  radius: number;
  speed: number;
  size: number;
  alpha: number;
  tilt: number;
  gold: boolean;
}

const MODE_CONFIG: Record<
  MonstahCoreMode,
  {
    label: string;
    sublabel: string;
    speed: number;
    pulseAmp: number;
    glow: number;
    accentHex: string;
    accentRgb: string;
    secondaryRgb: string;
    ringExpand: number;
  }
> = {
  idle: {
    label: 'ONLINE',
    sublabel: 'AWAITING COMMAND',
    speed: 0.45,
    pulseAmp: 0.025,
    glow: 0.65,
    accentHex: '#00ffaa',
    accentRgb: '0, 255, 170',
    secondaryRgb: '255, 214, 10',
    ringExpand: 1,
  },
  listening: {
    label: 'LISTENING',
    sublabel: 'VOICE INPUT ACTIVE',
    speed: 1.45,
    pulseAmp: 0.08,
    glow: 1.05,
    accentHex: '#ffd60a',
    accentRgb: '255, 214, 10',
    secondaryRgb: '255, 170, 0',
    ringExpand: 1.09,
  },
  thinking: {
    label: 'THINKING',
    sublabel: 'NEURAL COMPUTATION',
    speed: 2.15,
    pulseAmp: 0.055,
    glow: 0.95,
    accentHex: '#00ffaa',
    accentRgb: '0, 255, 170',
    secondaryRgb: '255, 214, 10',
    ringExpand: 1.05,
  },
  speaking: {
    label: 'SPEAKING',
    sublabel: 'VOICE SYNTHESIS LIVE',
    speed: 1.85,
    pulseAmp: 0.1,
    glow: 1.15,
    accentHex: '#ff2e4c',
    accentRgb: '255, 46, 76',
    secondaryRgb: '255, 110, 90',
    ringExpand: 1.12,
  },
};

function createFibonacciSphere(count: number): { nodes: SphereNode[]; edges: Edge[] } {
  const nodes: SphereNode[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    nodes.push({
      x: Math.cos(theta) * r,
      y,
      z: Math.sin(theta) * r,
      phase: Math.random() * Math.PI * 2,
    });
  }

  const edges: Edge[] = [];
  const maxDist = count > 40 ? 0.62 : 0.95;
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const dx = nodes[i].x - nodes[j].x;
      const dy = nodes[i].y - nodes[j].y;
      const dz = nodes[i].z - nodes[j].z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist < maxDist) {
        edges.push({ a: i, b: j });
      }
    }
  }
  return { nodes, edges };
}

function createParticles(count: number): Particle[] {
  const list: Particle[] = [];
  for (let i = 0; i < count; i++) {
    list.push({
      angle: Math.random() * Math.PI * 2,
      radius: 1.18 + Math.random() * 0.62,
      speed: (0.2 + Math.random() * 0.55) * (Math.random() > 0.25 ? 1 : -1),
      size: 0.9 + Math.random() * 1.9,
      alpha: 0.25 + Math.random() * 0.65,
      tilt: (Math.random() - 0.5) * 0.9,
      gold: i % 5 === 0,
    });
  }
  return list;
}

export function MonstahCore({
  mode,
  variant = 'hero',
  modelName,
  connectedCount,
  voiceReady,
  chatCount = 0,
  tokensUsed = 0,
  onCpuClick,
  className = '',
}: MonstahCoreProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const modeRef = useRef<MonstahCoreMode>(mode);
  const [clock, setClock] = useState(() => formatClock(new Date()));
  const [sysStats, setSysStats] = useState<{
    cpu_percent: number;
    memory_percent: number;
    memory_used_gb: number;
    memory_total_gb: number;
  } | null>(null);
  const [refreshingMem, setRefreshingMem] = useState(false);
  const [freedLabel, setFreedLabel] = useState<string | null>(null);
  const freedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (variant !== 'hero') return;
    const id = window.setInterval(() => setClock(formatClock(new Date())), 1000);
    return () => window.clearInterval(id);
  }, [variant]);

  useEffect(() => {
    if (variant !== 'hero') return;
    let cancelled = false;
    const fetchStats = () => {
      fetch('/v1/system/stats')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!cancelled && data && typeof data.cpu_percent === 'number') {
            setSysStats(data);
          }
        })
        .catch(() => {});
    };
    fetchStats();
    const id = window.setInterval(fetchStats, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [variant]);

  const handleRefreshMemory = async () => {
    if (refreshingMem) return;
    setRefreshingMem(true);
    try {
      const res = await fetch('/v1/system/refresh-memory', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        if (typeof data.cpu_percent === 'number') {
          setSysStats(data);
        }
        const mb = typeof data.freed_mb === 'number' ? data.freed_mb : 0;
        const objs = typeof data.freed_objects === 'number' ? data.freed_objects : 0;
        const label =
          mb >= 1
            ? `Freed ${mb.toFixed(mb >= 100 ? 0 : 1)} MB`
            : objs > 0
              ? `Freed ${objs} obj · clean`
              : 'Freed 0 MB · clean';
        setFreedLabel(label);
        if (freedTimerRef.current !== null) window.clearTimeout(freedTimerRef.current);
        freedTimerRef.current = window.setTimeout(() => setFreedLabel(null), 4500);
      }
    } catch {
      // ignore transient error
    } finally {
      window.setTimeout(() => setRefreshingMem(false), 350);
    }
  };

  useEffect(() => {
    return () => {
      if (freedTimerRef.current !== null) window.clearTimeout(freedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  const isHero = variant === 'hero';
  const cfg = MODE_CONFIG[mode];

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const size = isHero ? 360 : 44;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const { nodes, edges } = createFibonacciSphere(isHero ? 56 : 18);
    const particles = createParticles(isHero ? 42 : 8);

    let rafId = 0;
    let lastTime = performance.now();
    let simTime = 0;
    let smoothSpeed = MODE_CONFIG[modeRef.current].speed;
    let smoothPulse = MODE_CONFIG[modeRef.current].pulseAmp;
    let smoothGlow = MODE_CONFIG[modeRef.current].glow;
    let smoothExpand = MODE_CONFIG[modeRef.current].ringExpand;

    const drawFrame = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const active = MODE_CONFIG[modeRef.current];
      const lerp = 1 - Math.exp(-dt * 4.5);
      smoothSpeed += (active.speed - smoothSpeed) * lerp;
      smoothPulse += (active.pulseAmp - smoothPulse) * lerp;
      smoothGlow += (active.glow - smoothGlow) * lerp;
      smoothExpand += (active.ringExpand - smoothExpand) * lerp;

      if (!prefersReduced) {
        simTime += dt * smoothSpeed;
      }

      const cx = size / 2;
      const cy = size / 2;
      const baseRadius = isHero ? size * 0.275 : size * 0.36;
      const breath = 1 + Math.sin(simTime * 2.2) * smoothPulse;
      const speakingJitter =
        modeRef.current === 'speaking'
          ? 1 + Math.sin(simTime * 11.3) * 0.025 + Math.cos(simTime * 17.1) * 0.018
          : modeRef.current === 'listening'
            ? 1 + Math.sin(simTime * 6.5) * 0.022
            : 1;
      const sphereR = baseRadius * breath * speakingJitter;

      ctx.clearRect(0, 0, size, size);

      // ── 1. Ambient Core Backlight ──
      const bgGrad = ctx.createRadialGradient(cx, cy, sphereR * 0.1, cx, cy, size * 0.49);
      bgGrad.addColorStop(0, `rgba(${active.accentRgb}, ${0.22 * smoothGlow})`);
      bgGrad.addColorStop(0.42, `rgba(${active.accentRgb}, ${0.09 * smoothGlow})`);
      bgGrad.addColorStop(0.74, `rgba(${active.secondaryRgb}, ${0.03 * smoothGlow})`);
      bgGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = bgGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, size * 0.49, 0, Math.PI * 2);
      ctx.fill();

      // ── 2. Concentric Arc-Reactor HUD Rings (hero) ──
      if (isHero) {
        const ringR1 = baseRadius * 1.38 * smoothExpand;
        const ringR2 = baseRadius * 1.56 * smoothExpand;
        const ringR3 = baseRadius * 1.24 * smoothExpand;

        // Subtle outer reticle circle
        ctx.save();
        ctx.strokeStyle = `rgba(${active.accentRgb}, 0.14)`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, ringR2 + 8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        // Segmented rotating arc ring (outer)
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-simTime * 0.28);
        ctx.strokeStyle = `rgba(${active.accentRgb}, 0.42)`;
        ctx.lineWidth = 2;
        ctx.shadowColor = `rgba(${active.accentRgb}, 0.65)`;
        ctx.shadowBlur = 8;
        const outerSegs = [
          [0.05, 0.7],
          [1.0, 1.55],
          [2.1, 2.9],
          [3.35, 4.2],
          [4.65, 5.4],
          [5.65, 6.05],
        ];
        for (const [s, e] of outerSegs) {
          ctx.beginPath();
          ctx.arc(0, 0, ringR2, s, e);
          ctx.stroke();
        }
        ctx.restore();

        // Tick marks ring
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(simTime * 0.18);
        const tickCount = 60;
        for (let i = 0; i < tickCount; i++) {
          const a = (i / tickCount) * Math.PI * 2;
          const isMajor = i % 5 === 0;
          const rIn = ringR1 - (isMajor ? 6 : 3);
          const rOut = ringR1 + (isMajor ? 5 : 2);
          ctx.strokeStyle = isMajor
            ? `rgba(${active.accentRgb}, 0.6)`
            : `rgba(${active.accentRgb}, 0.22)`;
          ctx.lineWidth = isMajor ? 1.6 : 0.9;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * rIn, Math.sin(a) * rIn);
          ctx.lineTo(Math.cos(a) * rOut, Math.sin(a) * rOut);
          ctx.stroke();
        }
        ctx.restore();

        // Inner energy segmented arcs
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(simTime * 0.52);
        ctx.lineWidth = 2.6;
        ctx.lineCap = 'round';
        ctx.shadowColor = `rgba(${active.accentRgb}, 0.85)`;
        ctx.shadowBlur = 10;
        for (let i = 0; i < 3; i++) {
          const start = i * ((Math.PI * 2) / 3);
          ctx.strokeStyle =
            i === 1
              ? `rgba(${active.secondaryRgb}, 0.72)`
              : `rgba(${active.accentRgb}, 0.68)`;
          ctx.beginPath();
          ctx.arc(0, 0, ringR3, start, start + 1.05);
          ctx.stroke();
        }
        ctx.restore();

        // Expanding sonar pulse when listening or speaking
        if (modeRef.current === 'listening' || modeRef.current === 'speaking') {
          for (let p = 0; p < 2; p++) {
            const wavePhase = ((simTime * 0.7 + p * 0.5) % 1 + 1) % 1;
            const pulseR = baseRadius * (1.05 + wavePhase * 0.78);
            const alpha = (1 - wavePhase) * 0.35;
            ctx.strokeStyle = `rgba(${active.accentRgb}, ${alpha})`;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(cx, cy, pulseR, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }

      // ── 3. Tilted Orbital Ring (back half) ──
      const drawOrbit = (
        tiltDeg: number,
        rx: number,
        ry: number,
        rotOffset: number,
        rgb: string,
        lineWidth: number,
        comet: boolean,
      ) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate((tiltDeg * Math.PI) / 180);

        ctx.strokeStyle = `rgba(${rgb}, ${isHero ? 0.58 : 0.7})`;
        ctx.lineWidth = lineWidth;
        ctx.shadowColor = `rgba(${rgb}, 0.85)`;
        ctx.shadowBlur = isHero ? 12 : 4;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();

        if (comet) {
          const cometA = simTime * 1.1 + rotOffset;
          const cometX = Math.cos(cometA) * rx;
          const cometY = Math.sin(cometA) * ry;
          const cGrad = ctx.createRadialGradient(
            cometX,
            cometY,
            0,
            cometX,
            cometY,
            isHero ? 10 : 3,
          );
          cGrad.addColorStop(0, '#ffffff');
          cGrad.addColorStop(0.35, `rgba(${rgb}, 0.95)`);
          cGrad.addColorStop(1, `rgba(${rgb}, 0)`);
          ctx.fillStyle = cGrad;
          ctx.beginPath();
          ctx.arc(cometX, cometY, isHero ? 10 : 3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      };

      // ── 4. 3D Rotating Neural-Mesh Geodesic Sphere ──
      const rotY = simTime * 0.42;
      const rotX = Math.sin(simTime * 0.23) * 0.35 + 0.25;
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);
      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);

      const projected = nodes.map((n) => {
        // Rotate Y
        const x1 = n.x * cosY - n.z * sinY;
        const z1 = n.x * sinY + n.z * cosY;
        // Rotate X
        const y2 = n.y * cosX - z1 * sinX;
        const z2 = n.y * sinX + z1 * cosX;
        const perspective = 2.8 / (2.8 - z2 * 0.65);
        return {
          px: cx + x1 * sphereR * perspective,
          py: cy + y2 * sphereR * perspective,
          z: z2,
          phase: n.phase,
        };
      });

      // Sphere inner core shell gradient
      const coreGrad = ctx.createRadialGradient(cx, cy, sphereR * 0.08, cx, cy, sphereR * 1.05);
      coreGrad.addColorStop(0, `rgba(${active.accentRgb}, ${0.28 * smoothGlow})`);
      coreGrad.addColorStop(0.55, `rgba(${active.accentRgb}, ${0.1 * smoothGlow})`);
      coreGrad.addColorStop(0.88, `rgba(${active.accentRgb}, ${0.26 * smoothGlow})`);
      coreGrad.addColorStop(1, `rgba(${active.accentRgb}, 0)`);
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, sphereR * 1.04, 0, Math.PI * 2);
      ctx.fill();

      // Sphere outer neon rim
      ctx.save();
      ctx.strokeStyle = `rgba(${active.accentRgb}, 0.72)`;
      ctx.lineWidth = isHero ? 1.8 : 1.1;
      ctx.shadowColor = `rgba(${active.accentRgb}, 0.9)`;
      ctx.shadowBlur = isHero ? 16 : 6;
      ctx.beginPath();
      ctx.arc(cx, cy, sphereR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Draw geodesic mesh edges
      ctx.save();
      ctx.lineWidth = isHero ? 0.9 : 0.6;
      for (const e of edges) {
        const a = projected[e.a];
        const b = projected[e.b];
        const avgZ = (a.z + b.z) * 0.5;
        const depthAlpha = Math.max(0.05, Math.min(0.62, (avgZ + 1) * 0.34));
        ctx.strokeStyle = `rgba(${active.accentRgb}, ${depthAlpha * smoothGlow})`;
        ctx.beginPath();
        ctx.moveTo(a.px, a.py);
        ctx.lineTo(b.px, b.py);
        ctx.stroke();
      }
      ctx.restore();

      // Draw glowing mesh nodes
      for (const p of projected) {
        const depth = (p.z + 1) * 0.5;
        const nodePulse = 0.75 + 0.25 * Math.sin(simTime * 3.1 + p.phase);
        const r = (isHero ? 1.0 + depth * 1.65 : 0.8 + depth * 0.7) * nodePulse;
        const alpha = 0.2 + depth * 0.75;
        ctx.fillStyle =
          depth > 0.72
            ? `rgba(220, 255, 240, ${alpha})`
            : `rgba(${active.accentRgb}, ${alpha})`;
        ctx.beginPath();
        ctx.arc(p.px, p.py, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // ── 5. Dual Tilted Orbital Rings (Mark 85 style) ──
      drawOrbit(
        -22,
        sphereR * 1.52,
        sphereR * 0.42,
        0,
        active.secondaryRgb,
        isHero ? 1.9 : 1.0,
        true,
      );
      drawOrbit(
        18,
        sphereR * 1.64,
        sphereR * 0.36,
        Math.PI,
        active.accentRgb,
        isHero ? 1.5 : 0.9,
        true,
      );

      // ── 6. Orbiting Energy Particles ──
      for (const pt of particles) {
        const a = pt.angle + simTime * pt.speed * 0.6;
        const px = cx + Math.cos(a) * sphereR * pt.radius;
        const py = cy + Math.sin(a) * sphereR * pt.radius * 0.58 + Math.sin(a * 2) * sphereR * pt.tilt * 0.25;
        const rgb = pt.gold ? active.secondaryRgb : active.accentRgb;
        ctx.fillStyle = `rgba(${rgb}, ${pt.alpha * smoothGlow})`;
        ctx.beginPath();
        ctx.arc(px, py, pt.size * (isHero ? 1 : 0.6), 0, Math.PI * 2);
        ctx.fill();
      }

      // Center core glow (compact orb only)
      if (!isHero) {
        const dotGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, sphereR * 0.55);
        dotGrad.addColorStop(0, 'rgba(235, 255, 248, 0.95)');
        dotGrad.addColorStop(0.5, `rgba(${active.accentRgb}, 0.7)`);
        dotGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = dotGrad;
        ctx.beginPath();
        ctx.arc(cx, cy, sphereR * 0.55, 0, Math.PI * 2);
        ctx.fill();
      }

      if (!prefersReduced) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    rafId = requestAnimationFrame(drawFrame);
    return () => cancelAnimationFrame(rafId);
  }, [isHero]);

  if (!isHero) {
    return (
      <div
        className={`inline-flex items-center gap-2.5 px-2.5 py-1 rounded-full ${className}`}
        style={{
          background: `rgba(${cfg.accentRgb}, 0.08)`,
          border: `1px solid rgba(${cfg.accentRgb}, 0.34)`,
          boxShadow: `0 0 18px rgba(${cfg.accentRgb}, 0.16)`,
        }}
      >
        <canvas ref={canvasRef} className="shrink-0" aria-hidden="true" />
        <div className="flex flex-col leading-none pr-1">
          <span
            className="text-xs font-extrabold tracking-[0.16em] monstah-wordmark"
            style={{ fontFamily: 'var(--font-display)', color: cfg.accentHex }}
          >
            MONSTAH!!!
          </span>
          <span
            className="text-[9px] tracking-[0.2em] uppercase mt-0.5 flex items-center gap-1.5"
            style={{ fontFamily: 'var(--font-hud)', color: 'var(--color-text-secondary)' }}
          >
            <span
              className={`inline-block w-1.5 h-1.5 rounded-full ${mode !== 'idle' ? 'animate-pulse' : ''}`}
              style={{
                background: cfg.accentHex,
                boxShadow: `0 0 6px ${cfg.accentHex}`,
              }}
            />
            {cfg.label}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`relative flex flex-col items-center justify-center w-full max-w-4xl mx-auto select-none ${className}`}
    >
      {/* Subtle HUD Corner Brackets */}
      <div className="monstah-hud-corner monstah-hud-tl" aria-hidden="true" />
      <div className="monstah-hud-corner monstah-hud-tr" aria-hidden="true" />
      <div className="monstah-hud-corner monstah-hud-bl" aria-hidden="true" />
      <div className="monstah-hud-corner monstah-hud-br" aria-hidden="true" />

      {/* Top HUD Diagnostic Label */}
      <div
        className="flex items-center gap-3 text-[10px] tracking-[0.28em] uppercase mb-2"
        style={{ fontFamily: 'var(--font-hud)', color: 'rgba(0, 255, 170, 0.72)' }}
      >
        <span className="inline-block w-6 h-px bg-[#00ffaa]/40" />
        <span>SYSTEM DIAGNOSTICS</span>
        <span
          className="px-2 py-0.5 rounded-full border text-[9px]"
          style={{
            borderColor: 'rgba(0, 255, 170, 0.35)',
            background: 'rgba(0, 255, 170, 0.08)',
            color: 'var(--color-accent)',
          }}
        >
          ● {cfg.label}
        </span>
        <span className="inline-block w-6 h-px bg-[#00ffaa]/40" />
      </div>

      {/* Main Stage: Telemetry chips + Holographic Sphere */}
      <div className="relative flex flex-col lg:flex-row items-center justify-center gap-6 w-full px-4">
        {/* Left Telemetry Panel (Mark 85 style) */}
        <div className="hidden lg:flex flex-col gap-2.5 w-48 shrink-0">
          <TelemetryCard
            label="AI MODEL"
            status={modelName ? 'Active' : 'Unset'}
            value={modelName ? truncateModel(modelName) : 'Select model'}
          />
          <TelemetryCard
            label="VOICE CORE"
            status={voiceReady ? 'Ready' : 'Standby'}
            value={voiceReady ? 'Online' : 'Idle'}
          />
          <TelemetryCard
            label="DATA LINKS"
            status="Connectors"
            value={
              connectedCount === null || connectedCount === undefined
                ? '—'
                : `${connectedCount} Linked`
            }
          />
          <MeterTelemetryCard
            label="CPU"
            status="Click to scan"
            percent={sysStats?.cpu_percent ?? null}
            value={sysStats ? `${sysStats.cpu_percent.toFixed(1)}%` : '—'}
            onClick={onCpuClick}
          />
        </div>

        {/* Center Holographic Sphere + MONSTAH!!! Wordmark */}
        <div className="relative flex items-center justify-center">
          <canvas ref={canvasRef} className="block" aria-hidden="true" />

          {/* Pedestal Hologram Reflection */}
          <div className="monstah-pedestal" aria-hidden="true" />

          {/* Centered Animated Wordmark Overlay */}
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <h1
              className="monstah-hero-title text-3xl sm:text-4xl font-black tracking-[0.12em]"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              MONSTAH!!!
            </h1>
            <div
              className="text-[11px] font-semibold tracking-[0.38em] uppercase mt-1"
              style={{
                fontFamily: 'var(--font-hud)',
                color: '#d9fff1',
                textShadow: '0 0 12px rgba(0, 255, 170, 0.75)',
              }}
            >
              AI CORE
            </div>
            <div
              className="mt-1.5 text-[9px] tracking-[0.26em] uppercase px-2.5 py-0.5 rounded-full"
              style={{
                fontFamily: 'var(--font-hud)',
                color: cfg.accentHex,
                background: 'rgba(2, 12, 10, 0.78)',
                border: `1px solid rgba(${cfg.accentRgb}, 0.5)`,
                boxShadow: `0 0 14px rgba(${cfg.accentRgb}, 0.28)`,
              }}
            >
              {cfg.sublabel}
            </div>
          </div>
        </div>

        {/* Right Telemetry Panel (real live stats) */}
        <div className="hidden lg:flex flex-col gap-2.5 w-48 shrink-0">
          <TelemetryCard
            label="LOCAL TIME"
            status="System clock"
            value={clock}
            highlight={mode !== 'idle'}
          />
          <TelemetryCard
            label="SAVED CHATS"
            status="Memory bank"
            value={`${chatCount} Stored`}
          />
          <TelemetryCard
            label="TOKENS"
            status="Local processed"
            value={formatTokens(tokensUsed)}
          />
          <MeterTelemetryCard
            label="MEMORY"
            status={
              freedLabel
                ? freedLabel
                : sysStats
                  ? `${sysStats.memory_used_gb.toFixed(1)} / ${sysStats.memory_total_gb.toFixed(0)} GB`
                  : 'RAM usage'
            }
            percent={sysStats?.memory_percent ?? null}
            value={sysStats ? `${sysStats.memory_percent.toFixed(1)}%` : '—'}
            onRefresh={() => void handleRefreshMemory()}
            refreshing={refreshingMem}
            statusHighlight={Boolean(freedLabel)}
          />
        </div>
      </div>
    </div>
  );
}

function TelemetryCard({
  label,
  status,
  value,
  highlight = false,
}: {
  label: string;
  status: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <div
      className="px-3 py-2 rounded-lg backdrop-blur-md transition-all"
      style={{
        background: highlight
          ? 'rgba(0, 255, 170, 0.1)'
          : 'rgba(5, 15, 12, 0.58)',
        border: `1px solid ${highlight ? 'rgba(0, 255, 170, 0.5)' : 'rgba(0, 255, 170, 0.16)'}`,
        boxShadow: highlight
          ? '0 0 20px rgba(0, 255, 170, 0.18)'
          : 'inset 0 1px 0 rgba(0, 255, 170, 0.08)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className="text-[10px] font-bold tracking-[0.14em] uppercase"
          style={{ fontFamily: 'var(--font-hud)', color: 'var(--color-accent)' }}
        >
          {label}
        </span>
        <span
          className="w-1.5 h-1.5 rounded-full"
          style={{
            background: 'var(--color-accent)',
            boxShadow: '0 0 8px var(--color-accent)',
            opacity: highlight ? 1 : 0.6,
          }}
        />
      </div>
      <div
        className="text-[9px] uppercase tracking-[0.12em]"
        style={{ color: 'var(--color-text-tertiary)' }}
      >
        {status}
      </div>
      <div
        className="text-xs font-medium mt-0.5 truncate"
        style={{ color: 'var(--color-text)' }}
      >
        {value}
      </div>
    </div>
  );
}

function MeterTelemetryCard({
  label,
  status,
  percent,
  value,
  onRefresh,
  onClick,
  refreshing = false,
  statusHighlight = false,
}: {
  label: string;
  status: string;
  percent: number | null;
  value: string;
  onRefresh?: () => void;
  onClick?: () => void;
  refreshing?: boolean;
  statusHighlight?: boolean;
}) {
  const pct = percent === null ? 0 : Math.max(0, Math.min(100, percent));
  const barColor = pct >= 90 ? '#ff2e4c' : pct >= 70 ? '#ffd60a' : '#00ffaa';

  return (
    <div
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={(e) => {
        if (onClick && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onClick();
        }
      }}
      title={onClick ? 'Click to scan running apps & get cleanup recommendations' : undefined}
      className={`px-3 py-2 rounded-lg backdrop-blur-md transition-all ${onClick ? 'cursor-pointer hover:scale-[1.02] active:scale-[0.98]' : ''}`}
      style={{
        background: 'rgba(5, 15, 12, 0.58)',
        border: `1px solid ${pct >= 70 ? `${barColor}55` : 'rgba(0, 255, 170, 0.16)'}`,
        boxShadow: 'inset 0 1px 0 rgba(0, 255, 170, 0.08)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className="text-[10px] font-bold tracking-[0.14em] uppercase"
          style={{ fontFamily: 'var(--font-hud)', color: barColor }}
        >
          {label}
        </span>
        {onRefresh ? (
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            title="Refresh & free unused memory"
            className="p-0.5 rounded cursor-pointer transition-colors disabled:opacity-60"
            style={{ color: barColor }}
          >
            <RefreshCw size={11} className={refreshing ? 'animate-spin' : ''} />
          </button>
        ) : (
          <span
            className="w-1.5 h-1.5 rounded-full"
            style={{
              background: barColor,
              boxShadow: `0 0 8px ${barColor}`,
              opacity: 0.85,
            }}
          />
        )}
      </div>
      <div className="flex items-center justify-between gap-2">
        <span
          className="text-[9px] uppercase tracking-[0.12em] truncate font-medium transition-colors"
          style={{ color: statusHighlight ? '#00ffaa' : 'var(--color-text-tertiary)' }}
        >
          {status}
        </span>
        <span className="text-xs font-semibold shrink-0" style={{ color: 'var(--color-text)' }}>
          {value}
        </span>
      </div>
      <div
        className="w-full h-1 rounded-full overflow-hidden mt-1.5"
        style={{ background: 'rgba(0, 255, 170, 0.12)' }}
      >
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{
            width: `${pct}%`,
            background: barColor,
            boxShadow: `0 0 8px ${barColor}`,
          }}
        />
      </div>
    </div>
  );
}

function truncateModel(name: string): string {
  const parts = name.split('/');
  const last = parts[parts.length - 1] || name;
  return last.length > 18 ? `${last.slice(0, 17)}…` : last;
}

function formatClock(d: Date): string {
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatTokens(n: number): string {
  if (!n || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}
