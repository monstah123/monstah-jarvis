import { useRef, useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router';
import { MessageBubble } from './MessageBubble';
import { InputArea } from './InputArea';
import { StreamingDots } from './StreamingDots';
import { MonstahCore, type MonstahCoreMode } from './MonstahCore';
import { MonstahVoiceBar } from './MonstahVoiceBar';
import { MonstahStatusRail } from './MonstahStatusRail';
import type { SpeechState } from '../../hooks/useSpeech';
import { useAppStore } from '../../lib/store';
import { shouldAutoplayFinishedReply, useTtsStore } from '../../lib/tts';
import { stripThinkTags } from '../../lib/message-text';
import { PanelRightOpen, PanelRightClose, Database, MessageSquare, X, Volume2, VolumeX } from 'lucide-react';
import {
  isHudSoundEnabled,
  setHudSoundEnabled,
  playListeningSound,
  playThinkingSound,
  playSpeakingSound,
  startListeningLoop,
  startThinkingLoop,
  stopAmbientLoop,
  playWelcomeSequence,
  registerAudioUnlock,
} from '../../lib/monstahSounds';
import { listConnectors } from '../../lib/connectors-api';

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function ChatArea() {
  const activeId = useAppStore((s) => s.activeId);
  const messages = useAppStore((s) => s.messages);
  const streamState = useAppStore((s) => s.streamState);
  const selectedModel = useAppStore((s) => s.selectedModel);
  const conversations = useAppStore((s) => s.conversations);
  const savings = useAppStore((s) => s.savings);
  const systemPanelOpen = useAppStore((s) => s.systemPanelOpen);
  const toggleSystemPanel = useAppStore((s) => s.toggleSystemPanel);
  const ttsState = useTtsStore((s) => s.state);
  const ttsAvailable = useTtsStore((s) => s.available);
  const [speechState, setSpeechState] = useState<SpeechState>('idle');
  const [connectedCount, setConnectedCount] = useState<number | null>(null);
  const [hudSoundsOn, setHudSoundsOn] = useState<boolean>(() => isHudSoundEnabled());
  const prevCoreModeRef = useRef<MonstahCoreMode>('idle');
  const lastIntroKeyRef = useRef<string | null>(null);
  const micToggleRef = useRef<(() => void) | null>(null);
  const focusInputRef = useRef<(() => void) | null>(null);
  const sendPromptRef = useRef<((text: string) => void) | null>(null);
  const navigate = useNavigate();

  const handleCpuScan = useCallback(async () => {
    let summary = 'Scan my current CPU and memory usage and recommend which apps or background processes are safe to close or clean up.';
    try {
      const res = await fetch('/v1/system/processes');
      if (res.ok) {
        const data = await res.json();
        const rows = Array.isArray(data.top_processes)
          ? data.top_processes
              .map(
                (p: { name: string; count: number; memory_mb: number; cpu_percent: number }) =>
                  `- ${p.name} (x${p.count}): ${p.memory_mb} MB RAM, ${p.cpu_percent}% CPU`,
              )
              .join('\n')
          : '';
        summary = [
          'System cleanup scan requested by user.',
          `Current CPU: ${data.cpu_percent}% | Memory: ${data.memory_percent}% (${data.memory_used_gb} / ${data.memory_total_gb} GB)`,
          'Top running apps/processes:',
          rows,
          'List what is using the most resources and clearly recommend what I can safely close or clean up (and what NOT to touch).',
        ].join('\n');
      }
    } catch {
      // Fallback to basic prompt if backend is still warming up
    }
    sendPromptRef.current?.(summary);
  }, []);
  const listRef = useRef<HTMLDivElement>(null);
  const shouldAutoScroll = useRef(true);
  const wasStreaming = useRef(false);
  const lastScrollTop = useRef(0);
  const isCurrentChatStreaming = streamState.isStreaming && streamState.conversationId === activeId;

  // Autoplay: speak a reply once it is finished, never while it streams -- a
  // partial sentence would be synthesized and then cut off by the next chunk.
  // autoSpokenId fences the message so re-renders cannot repeat it.
  const voiceOutputEnabled = useAppStore((s) => s.settings.voiceOutputEnabled);
  const voiceAutoplay = useAppStore((s) => s.settings.voiceAutoplay);
  // Probe the backend as soon as voice output is switched on. Without this the
  // first reply could never autoplay: `available` is only set by ensureHealth,
  // which until now ran solely from the per-message read-aloud button -- and
  // that button does not exist until a reply is already on screen.
  useEffect(() => {
    if (!voiceOutputEnabled) return;
    useTtsStore.getState().ensureHealth();
  }, [voiceOutputEnabled]);

  // Speak on the falling edge of a stream -- the moment a reply finishes -- and
  // never merely because a finished reply happens to be on screen. Opening the
  // app or switching conversations would otherwise read stale history aloud,
  // and browsers block that anyway: playback with no preceding user gesture is
  // rejected outright, so the failure would be silent in both senses.
  const streamingConversationRef = useRef<string | null>(null);
  useEffect(() => {
    const last = messages[messages.length - 1];
    const tts = useTtsStore.getState();
    const justFinished = shouldAutoplayFinishedReply(
      streamingConversationRef.current,
      activeId,
      streamState.isStreaming,
      last,
      tts.autoSpokenId,
    );
    streamingConversationRef.current = isCurrentChatStreaming ? activeId : null;

    if (!justFinished) return;
    if (!voiceOutputEnabled || !voiceAutoplay) return;

    if (!last || last.role !== 'assistant' || activeId === null) return;

    // Model/backend loading may still be in flight when a fast reply completes.
    // Wait for the probe, retrying transient failures briefly, then confirm
    // this is still the active finished reply before speaking it.
    const completedConversationId = activeId;
    const completedMessageId = last.id;
    void (async () => {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        await tts.ensureHealth();
        const app = useAppStore.getState();
        const currentTts = useTtsStore.getState();
        const currentLast = app.messages[app.messages.length - 1];
        if (app.activeId !== completedConversationId || app.streamState.isStreaming) return;
        if (!app.settings.voiceOutputEnabled || !app.settings.voiceAutoplay) return;
        if (currentLast?.id !== completedMessageId) return;
        if (currentTts.autoSpokenId === completedMessageId) return;
        if (currentTts.available === true) {
          const text = stripThinkTags(currentLast.content);
          if (!text) return;
          currentTts.markAutoSpoken(completedMessageId);
          void currentTts.speak(completedMessageId, text);
          return;
        }
        if (attempt < 3) {
          await new Promise((resolve) => window.setTimeout(resolve, 1200));
        }
      }
    })();
  }, [activeId, messages, streamState.isStreaming, isCurrentChatStreaming, voiceOutputEnabled, voiceAutoplay]);
  const currentStreamContent = isCurrentChatStreaming ? streamState.content : '';

  // Check if any data sources are connected
  const [hasConnectedSources, setHasConnectedSources] = useState<boolean | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState(false);

  useEffect(() => {
    listConnectors()
      .then((list) => {
        const count = list.filter((c) => c.connected).length;
        setConnectedCount(count);
        setHasConnectedSources(count > 0);
      })
      .catch(() => {
        setConnectedCount(null);
        setHasConnectedSources(null);
      });
  }, []);

  useEffect(() => {
    // Sending a message always pins the view to the bottom, even if the
    // user had scrolled up to read earlier messages.
    if (isCurrentChatStreaming && !wasStreaming.current) {
      shouldAutoScroll.current = true;
    }
    wasStreaming.current = isCurrentChatStreaming;
    if (shouldAutoScroll.current && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, currentStreamContent, isCurrentChatStreaming]);

  const handleScroll = () => {
    if (!listRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = listRef.current;
    const distance = scrollHeight - scrollTop - clientHeight;
    const scrolledUp = scrollTop < lastScrollTop.current;
    lastScrollTop.current = scrollTop;
    if (scrolledUp && distance >= 1) {
      // Any upward scroll away from the bottom stops autoscroll immediately,
      // so streaming content never fights the user (no jitter). Sub-1px
      // upward movement (elastic bounce settling at the bottom) is ignored.
      shouldAutoScroll.current = false;
    } else if (!scrolledUp) {
      // Re-engage when scrolled back to the bottom. < 2 rather than < 1:
      // at fractional zoom levels the at-bottom residual can reach 1px,
      // which would otherwise leave autoscroll permanently disengaged.
      shouldAutoScroll.current = distance < 2;
    }
  };

  const isEmpty = messages.length === 0 && !isCurrentChatStreaming;

  const coreMode: MonstahCoreMode =
    speechState === 'recording'
      ? 'listening'
      : speechState === 'transcribing' || isCurrentChatStreaming
        ? 'thinking'
        : ttsState === 'speaking' || ttsState === 'loading'
          ? 'speaking'
          : 'idle';

  // Play robotic boot chime + spoken MONSTAH!!! introduction on launch AND
  // every time a new empty chat is opened.
  useEffect(() => {
    if (!isEmpty) {
      lastIntroKeyRef.current = null;
      return;
    }
    const key = activeId ?? '__home__';
    if (lastIntroKeyRef.current === key) return;
    lastIntroKeyRef.current = key;

    const cleanup = registerAudioUnlock(() => {
      if (!isHudSoundEnabled()) return;
      const tts = useTtsStore.getState();
      void tts.ensureHealth().finally(() => {
        const latest = useTtsStore.getState();
        void playWelcomeSequence(latest.speak, latest.available, true);
      });
    });
    return cleanup;
  }, [isEmpty, activeId]);

  // Trigger distinct sci-fi sound cues + soft continuous loops for active modes
  useEffect(() => {
    const prev = prevCoreModeRef.current;
    prevCoreModeRef.current = coreMode;
    if (!hudSoundsOn) {
      stopAmbientLoop();
      return;
    }
    if (coreMode === 'listening') {
      if (prev !== 'listening') playListeningSound();
      startListeningLoop();
    } else if (coreMode === 'thinking') {
      if (prev !== 'thinking') playThinkingSound();
      startThinkingLoop();
    } else if (coreMode === 'speaking') {
      stopAmbientLoop();
      if (prev !== 'speaking') playSpeakingSound();
    } else {
      stopAmbientLoop();
    }
  }, [coreMode, hudSoundsOn]);

  useEffect(() => () => stopAmbientLoop(), []);

  const toggleHudSounds = useCallback(() => {
    setHudSoundsOn((prev) => {
      const next = !prev;
      setHudSoundEnabled(next);
      return next;
    });
  }, []);

  const PanelIcon = systemPanelOpen ? PanelRightClose : PanelRightOpen;

  return (
    <div className="flex h-full w-full min-w-0 relative monstah-hud-backdrop">
      <div className="flex flex-col flex-1 min-w-0 h-full">
        {/* Toggle bar */}
      <div className="flex items-center justify-between px-3 py-1.5 shrink-0">
        <div>
          {!isEmpty && <MonstahCore mode={coreMode} variant="compact" />}
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={toggleHudSounds}
            className="p-1.5 rounded-md transition-colors cursor-pointer"
            style={{ color: hudSoundsOn ? 'var(--color-accent)' : 'var(--color-text-tertiary)' }}
            title={hudSoundsOn ? 'Mute HUD sounds' : 'Enable HUD sounds'}
            aria-label={hudSoundsOn ? 'Mute HUD sounds' : 'Enable HUD sounds'}
          >
            {hudSoundsOn ? <Volume2 size={15} /> : <VolumeX size={15} />}
          </button>
          <button
            onClick={toggleSystemPanel}
            className="p-1.5 rounded-md transition-colors cursor-pointer"
            style={{ color: systemPanelOpen ? 'var(--color-accent)' : 'var(--color-text-tertiary)' }}
            title={`${systemPanelOpen ? 'Hide' : 'Show'} HUD status rail (${navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'}+I)`}
            aria-label={`${systemPanelOpen ? 'Hide' : 'Show'} HUD status rail`}
          >
            <PanelIcon size={16} />
          </button>
        </div>
      </div>

      {/* Data sources banner */}
      {hasConnectedSources === false && !bannerDismissed && (
        <div
          className="mx-4 mb-2 flex items-center gap-3 px-4 py-3 rounded-lg text-sm shrink-0"
          style={{
            background: 'var(--color-accent-subtle)',
            border: '1px solid var(--color-border)',
          }}
        >
          <Database size={16} style={{ color: 'var(--color-accent)', flexShrink: 0 }} />
          <span style={{ color: 'var(--color-text-secondary)', flex: 1 }}>
            Connect your data sources (Gmail, iMessage, Slack, etc.) to get personalized answers.
          </span>
          <button
            onClick={() => navigate('/data-sources')}
            className="px-3 py-1 rounded text-xs font-medium cursor-pointer"
            style={{ background: 'var(--color-accent)', color: 'var(--color-on-accent)', border: 'none' }}
          >
            Connect
          </button>
          <button
            onClick={() => setBannerDismissed(true)}
            className="p-1 rounded cursor-pointer"
            style={{ color: 'var(--color-text-tertiary)', background: 'transparent', border: 'none' }}
          >
            <X size={14} />
          </button>
        </div>
      )}
      <div
        ref={listRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto"
      >
        {isEmpty ? (
          <div className="flex flex-col items-center justify-center min-h-full px-4 py-4">
            <MonstahCore
              mode={coreMode}
              variant="hero"
              modelName={selectedModel}
              connectedCount={connectedCount}
              voiceReady={ttsAvailable}
              chatCount={conversations.length}
              tokensUsed={savings?.total_tokens ?? 0}
              onCpuClick={() => void handleCpuScan()}
            />

            <div className="text-center mt-2 mb-4">
              <h2
                className="text-base font-semibold tracking-[0.08em]"
                style={{ color: 'var(--color-text)', fontFamily: 'var(--font-display)' }}
              >
                {getGreeting()}
              </h2>
              <p className="text-xs text-center max-w-sm mt-1" style={{ color: 'var(--color-text-secondary)' }}>
                Ask anything. MONSTAH!!! runs locally — private, fast, and always online.
              </p>
            </div>

            {/* Quick action hints */}
            <div className="flex flex-wrap justify-center gap-3">
              <button
                onClick={() => navigate('/data-sources')}
                className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs cursor-pointer transition-all backdrop-blur-md"
                style={{
                  background: 'rgba(5, 16, 13, 0.72)',
                  border: '1px solid rgba(0, 255, 170, 0.22)',
                  color: 'var(--color-text-secondary)',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.borderColor = 'var(--color-accent)';
                  e.currentTarget.style.boxShadow = '0 0 16px rgba(0, 255, 170, 0.2)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.borderColor = 'rgba(0, 255, 170, 0.22)';
                  e.currentTarget.style.boxShadow = 'none';
                }}
              >
                <Database size={14} style={{ color: 'var(--color-accent)' }} />
                Connect Data Sources
              </button>
              <button
                onClick={() => { navigate('/data-sources'); setTimeout(() => window.dispatchEvent(new CustomEvent('switch-tab', { detail: 'messaging' })), 100); }}
                className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs cursor-pointer transition-all backdrop-blur-md"
                style={{
                  background: 'rgba(5, 16, 13, 0.72)',
                  border: '1px solid rgba(0, 255, 170, 0.22)',
                  color: 'var(--color-text-secondary)',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.borderColor = 'var(--color-accent)';
                  e.currentTarget.style.boxShadow = '0 0 16px rgba(0, 255, 170, 0.2)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.borderColor = 'rgba(0, 255, 170, 0.22)';
                  e.currentTarget.style.boxShadow = 'none';
                }}
              >
                <MessageSquare size={14} style={{ color: 'var(--color-accent)' }} />
                Set Up Messaging Channels
              </button>
            </div>
          </div>
        ) : (
          <div className="max-w-[var(--chat-max-width)] mx-auto px-4 py-6">
            {messages.map((msg, i) => {
              const isLastAssistant =
                i === messages.length - 1 && msg.role === 'assistant';
              return (
                <MessageBubble
                  key={msg.id}
                  message={msg}
                  isLive={isLastAssistant && isCurrentChatStreaming}
                />
              );
            })}
            {(() => {
              if (!isCurrentChatStreaming || streamState.content !== '') return null;
              // For research messages the ResearchTimeline handles its own
              // pre-content loading state — suppress the generic dots.
              const last = messages[messages.length - 1];
              if (last?.role === 'assistant' && last.isResearch) return null;
              return (
                <div className="flex justify-start mb-4">
                  <StreamingDots phase={streamState.phase} />
                </div>
              );
            })()}
          </div>
        )}
      </div>
        <MonstahVoiceBar mode={coreMode} />
        <InputArea
          onSpeechStateChange={setSpeechState}
          micToggleRef={micToggleRef}
          focusInputRef={focusInputRef}
          sendPromptRef={sendPromptRef}
        />
      </div>
      {systemPanelOpen && (
        <MonstahStatusRail
          mode={coreMode}
          onListeningClick={() => micToggleRef.current?.()}
          onThinkingClick={() => focusInputRef.current?.()}
          onSpeakingClick={() => useTtsStore.getState().stop()}
        />
      )}
    </div>
  );
}
