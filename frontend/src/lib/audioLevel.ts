/**
 * Lightweight live microphone energy bridge (0..1).
 * Uses a plain module variable instead of React state so 60fps canvas loops
 * (MonstahVoiceBar & MonstahStatusRail) react to real voice volume with zero
 * component re-render overhead.
 */

let liveMicLevel = 0;

export function setLiveMicLevel(level: number): void {
  liveMicLevel = Math.max(0, Math.min(1, level));
}

export function getLiveMicLevel(): number {
  return liveMicLevel;
}
