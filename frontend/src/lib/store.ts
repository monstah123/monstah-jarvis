import { create } from 'zustand';
import type {
  Conversation,
  ChatMessage,
  LiveEnergyMetrics,
  LogEntry,
  ModelInfo,
  MessageTelemetry,
  ResearchSearchTrace,
  ResearchSource,
  SavingsData,
  ServerInfo,
  StreamState,
  ToolCallInfo,
  TokenUsage,
} from '../types';
import type { ManagedAgent } from './api';
import { isCloudModelId, isEmbedOnlyModel } from './model-capabilities';
import { serializeToolCallArguments } from './tool-call';

export interface CachedConnector {
  connector_id: string;
  display_name: string;
  connected: boolean;
  chunks: number;
  auth_type: string;
}

export interface AgentEvent {
  type: string;
  timestamp: number;
  data: Record<string, unknown>;
}

// ── localStorage persistence ──────────────────────────────────────────

const CONVERSATIONS_KEY = 'openjarvis-conversations';
const SETTINGS_KEY = 'openjarvis-settings';
const OPTIN_KEY = 'openjarvis-optin';
const OPTIN_NAME_KEY = 'openjarvis-display-name';
const OPTIN_EMAIL_KEY = 'openjarvis-email';
const OPTIN_ANONID_KEY = 'openjarvis-anon-id';
const OPTIN_SEEN_KEY = 'openjarvis-optin-seen';

interface ConversationStore {
  version: 1;
  conversations: Record<string, Conversation>;
  activeId: string | null;
}

function readStored(key: string): string {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// Keep localStorage bounded so old conversations never pile up into megabytes
// of "site data" that has to be manually cleared from DevTools.
const MAX_CONVERSATIONS = 50;
const MAX_STORED_CHARS = 1_500_000;

/**
 * Trim a conversation store in place to sane limits. Returns true when
 * anything was changed so callers can persist the cleaned-up version.
 */
function pruneConversationStore(
  store: ConversationStore,
  maxChars: number = MAX_STORED_CHARS,
): boolean {
  let changed = false;
  if (!store.conversations || typeof store.conversations !== 'object') {
    store.conversations = {};
    changed = true;
  }
  if (store.version !== 1) {
    store.version = 1;
    changed = true;
  }
  const conversations = store.conversations;

  // Drop malformed entries but keep empty chats: a newly-created conversation
  // can be empty while a background stream owns it.
  for (const [id, conv] of Object.entries(conversations)) {
    if (!conv || typeof conv !== 'object') {
      delete conversations[id];
      changed = true;
      continue;
    }
    if (!Array.isArray(conv.messages)) {
      conv.messages = [];
      changed = true;
    }
  }

  // Cap conversation count, keeping the most recently active ones.
  const sorted = Object.values(conversations).sort(
    (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0),
  );
  for (const conv of sorted.slice(MAX_CONVERSATIONS)) {
    if (conv.id === store.activeId) continue;
    delete conversations[conv.id];
    changed = true;
  }

  let serialized = JSON.stringify(store);
  let guard = 0;
  while (serialized.length > maxChars && guard < 400) {
    guard += 1;
    const candidates = Object.values(conversations).sort(
      (a, b) => (a.updatedAt || 0) - (b.updatedAt || 0),
    );
    if (candidates.length === 0) break;
    const inactive = candidates.filter((c) => c.id !== store.activeId);
    const victim = inactive[0] ?? candidates[0];

    if (inactive.length > 0) {
      // Remove the oldest non-active conversation first.
      delete conversations[victim.id];
      changed = true;
    } else if (victim.messages.length > 2) {
      // Only the active conversation remains: trim its oldest messages.
      const dropCount = Math.max(1, Math.floor(victim.messages.length / 4));
      victim.messages.splice(0, dropCount);
      changed = true;
    } else {
      // Last resort: truncate very long message bodies.
      let trimmed = false;
      for (const message of victim.messages) {
        const content = typeof message.content === 'string' ? message.content : '';
        if (content.length > 4000) {
          message.content = `${content.slice(0, 4000)}… [truncated]`;
          trimmed = true;
        }
      }
      if (!trimmed) break;
      changed = true;
    }
    serialized = JSON.stringify(store);
  }

  if (store.activeId && !conversations[store.activeId]) {
    const newest = Object.values(conversations).sort(
      (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0),
    )[0];
    store.activeId = newest?.id ?? null;
    changed = true;
  }
  return changed;
}

// Streaming updates arrive several times a second. Coalesce their disk writes
// instead of re-serializing the whole conversation store on every token flush.
let pendingSave: ConversationStore | null = null;
let pendingSaveTimer: ReturnType<typeof setTimeout> | null = null;
const PENDING_SAVE_DELAY_MS = 350;

function flushPendingConversationSave(): void {
  if (pendingSaveTimer !== null) {
    clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
  const store = pendingSave;
  pendingSave = null;
  if (store) writeConversations(store);
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pagehide', flushPendingConversationSave);
}

function scheduleConversationSave(store: ConversationStore): void {
  pendingSave = store;
  if (pendingSaveTimer !== null) clearTimeout(pendingSaveTimer);
  pendingSaveTimer = setTimeout(() => {
    pendingSaveTimer = null;
    const pending = pendingSave;
    pendingSave = null;
    if (pending) writeConversations(pending);
  }, PENDING_SAVE_DELAY_MS);
}

function loadConversations(): ConversationStore {
  // Any pending streaming update must land before a fresh read, otherwise an
  // older snapshot from localStorage would overwrite newer in-memory content.
  if (pendingSave) flushPendingConversationSave();
  const empty = (): ConversationStore => ({
    version: 1,
    conversations: {},
    activeId: null,
  });
  try {
    const raw = localStorage.getItem(CONVERSATIONS_KEY);
    if (!raw) return empty();
    const parsed = JSON.parse(raw);
    if (parsed && parsed.version === 1) {
      let repaired = false;
      for (const conversation of Object.values(parsed.conversations ?? {}) as Conversation[]) {
        for (const message of conversation.messages ?? []) {
          for (const toolCall of message.toolCalls ?? []) {
            const argumentsText = serializeToolCallArguments(toolCall.arguments);
            if (argumentsText !== toolCall.arguments) {
              toolCall.arguments = argumentsText;
              repaired = true;
            }
          }
        }
      }
      const pruned = pruneConversationStore(parsed);
      if (repaired || pruned) {
        try {
          localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(parsed));
        } catch {
          // Keep the repaired conversations usable in memory when storage is
          // read-only or full. A failed best-effort writeback must not make
          // otherwise readable conversation history disappear from the UI.
        }
      }
      return parsed;
    }
    return empty();
  } catch {
    // Corrupt JSON would otherwise make every load re-parse the same junk.
    try {
      localStorage.removeItem(CONVERSATIONS_KEY);
    } catch {
      // Storage unavailable/read-only; keep the app usable in memory.
    }
    return empty();
  }
}

function writeConversations(store: ConversationStore): void {
  try {
    pruneConversationStore(store);
    localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(store));
    return;
  } catch {
    // Quota exceeded (or storage disabled): progressively trim and retry so
    // streaming never crashes and the user does not have to clear site data.
  }
  try {
    pruneConversationStore(store, 1_500_000);
    localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(store));
  } catch {
    try {
      pruneConversationStore(store, 400_000);
      localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(store));
    } catch {
      // Finally give up persisting this update; in-memory state still works.
    }
  }
}

function saveConversations(store: ConversationStore): void {
  if (pendingSaveTimer !== null) {
    clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
  pendingSave = null;
  writeConversations(store);
}

/** Remove persisted conversations and cancel any in-flight streaming save. */
export function clearConversationStorage(): void {
  if (pendingSaveTimer !== null) {
    clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
  pendingSave = null;
  try {
    localStorage.removeItem(CONVERSATIONS_KEY);
  } catch {
    // Storage unavailable; nothing persisted to clear.
  }
}

export type ThemeMode = 'light' | 'dark' | 'system';

interface Settings {
  theme: ThemeMode;
  apiUrl: string;
  // Local server API key (OPENJARVIS_API_KEY). Sent as a Bearer token on
  // /v1 + /api requests so a key-protected `jarvis serve` doesn't 401 the
  // frontend (#266). Empty = no auth header (keyless local default).
  apiKey: string;
  fontSize: 'small' | 'default' | 'large';
  defaultModel: string;
  defaultAgent: string;
  temperature: number;
  maxTokens: number;
  speechEnabled: boolean;
  // Auto-stop voice recording after a pause and submit the transcript.
  autoSubmitOnPause: boolean;
  // How long the silence must last before auto-submitting (ms).
  silencePauseMs: number;
  voiceOutputEnabled: boolean;
  voiceAutoplay: boolean;
  // Selected TTS voice ID (empty = server default)
  ttsVoiceId: string;
  // Selected microphone device ID from enumerateDevices()
  micDeviceId: string;
  // IANA time zone for dates in answers; '' = this device's zone.
  timeZone: string;
}

function loadSettings(): Settings {
  const defaults: Settings = {
    theme: 'system',
    apiUrl: '',
    apiKey: '',
    fontSize: 'default',
    defaultModel: 'my-combo',
    defaultAgent: '',
    temperature: 0.7,
    maxTokens: 4096,
    speechEnabled: false,
    autoSubmitOnPause: false,
    silencePauseMs: 2000,
    voiceOutputEnabled: false,
    voiceAutoplay: false,
    ttsVoiceId: '',
    micDeviceId: '',
    timeZone: '',
  };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    const merged = { ...defaults, ...JSON.parse(raw) };
    if (!merged.defaultModel) {
      merged.defaultModel = 'my-combo';
    }
    return merged;
  } catch {
    return defaults;
  }
}

function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Storage full or unavailable: keep the in-memory setting change.
  }
}

// ── Store ─────────────────────────────────────────────────────────────

const INITIAL_STREAM: StreamState = {
  conversationId: null,
  isStreaming: false,
  phase: '',
  elapsedMs: 0,
  activeToolCalls: [],
  content: '',
};

interface AppState {
  // Conversations
  conversations: Conversation[];
  activeId: string | null;
  messages: ChatMessage[];
  streamState: StreamState;

  // Models & server
  models: ModelInfo[];
  modelsLoading: boolean;
  selectedModel: string;
  serverInfo: ServerInfo | null;
  savings: SavingsData | null;

  // Settings
  settings: Settings;

  // Command palette
  commandPaletteOpen: boolean;

  // Sidebar
  sidebarOpen: boolean;

  // System panel
  systemPanelOpen: boolean;

  // Opt-in sharing
  optInEnabled: boolean;
  optInDisplayName: string;
  optInEmail: string;
  optInAnonId: string;
  optInModalSeen: boolean;
  optInModalOpen: boolean;

  // Actions: conversations
  loadConversations: () => void;
  importOverlayConversation: () => Promise<void>;
  createConversation: (model?: string) => string;
  selectConversation: (id: string) => void;
  deleteConversation: (id: string) => void;
  renameConversation: (id: string, title: string) => void;
  loadMessages: (conversationId: string | null) => void;
  addMessage: (conversationId: string, message: ChatMessage) => void;
  updateLastAssistant: (
    conversationId: string,
    content: string,
    toolCalls?: ToolCallInfo[],
    usage?: TokenUsage,
    telemetry?: MessageTelemetry,
    audio?: { url: string },
    researchTraces?: ResearchSearchTrace[],
    researchSources?: ResearchSource[],
  ) => void;
  setStreamState: (state: Partial<StreamState>) => void;
  resetStream: () => void;

  // Deep Research toggle
  deepResearch: boolean;
  setDeepResearch: (on: boolean) => void;

  // Actions: models & server
  setModels: (models: ModelInfo[]) => void;
  setModelsLoading: (loading: boolean) => void;
  setSelectedModel: (model: string) => void;
  setServerInfo: (info: ServerInfo | null) => void;
  setSavings: (data: SavingsData | null) => void;
  incrementSavings: (usage: TokenUsage) => void;

  // Live GPU metrics — streamed from /api/research system_metrics events.
  // When non-null, the System panel renders this instead of polled values
  // so Power (W) and Energy (kJ) update in real time during a research run.
  liveEnergy: LiveEnergyMetrics | null;
  setLiveEnergy: (data: LiveEnergyMetrics | null) => void;

  // Actions: settings
  updateSettings: (partial: Partial<Settings>) => void;

  // Actions: UI
  setCommandPaletteOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
  toggleSystemPanel: () => void;
  setSystemPanelOpen: (open: boolean) => void;

  // Data sources (cached between visits to avoid empty-state flicker)
  cachedConnectors: CachedConnector[] | null;
  setCachedConnectors: (list: CachedConnector[] | null) => void;

  // Agents
  managedAgents: ManagedAgent[];
  managedAgentsLoading: boolean;
  selectedAgentId: string | null;

  // Actions: agents
  setManagedAgents: (agents: ManagedAgent[]) => void;
  setManagedAgentsLoading: (loading: boolean) => void;
  setSelectedAgentId: (id: string | null) => void;

  // Agent events (live stream)
  agentEvents: AgentEvent[];
  addAgentEvent: (event: AgentEvent) => void;
  clearAgentEvents: () => void;

  // Actions: opt-in sharing
  setOptIn: (enabled: boolean, displayName: string, email: string) => void;
  setOptInModalOpen: (open: boolean) => void;
  markOptInModalSeen: () => void;

  // Logs
  logEntries: LogEntry[];
  addLogEntry: (entry: LogEntry) => void;
  clearLogs: () => void;

  // Model loading
  modelLoading: boolean;
  setModelLoading: (loading: boolean) => void;
}

export const useAppStore = create<AppState>((set, get) => {
  const initial = loadConversations();
  const convList = Object.values(initial.conversations).sort(
    (a, b) => b.updatedAt - a.updatedAt,
  );

  return {
    conversations: convList,
    // Always launch onto the full MONSTAH!!! hero welcome screen.
    // All saved conversations remain available in the sidebar.
    activeId: null,
    messages: [],
    streamState: INITIAL_STREAM,

    models: [],
    modelsLoading: true,
    selectedModel: loadSettings().defaultModel || 'my-combo',
    serverInfo: null,
    savings: null,

    settings: loadSettings(),

    commandPaletteOpen: false,
    sidebarOpen: true,
    systemPanelOpen: true,

    optInEnabled: readStored(OPTIN_KEY) === 'true',
    optInDisplayName: readStored(OPTIN_NAME_KEY),
    optInEmail: readStored(OPTIN_EMAIL_KEY),
    optInAnonId: readStored(OPTIN_ANONID_KEY) || crypto.randomUUID(),
    optInModalSeen: readStored(OPTIN_SEEN_KEY) === 'true',
    optInModalOpen: false,

    // ── Conversations ───────────────────────────────────────────────

    loadConversations: () => {
      const store = loadConversations();
      set({
        conversations: Object.values(store.conversations).sort(
          (a, b) => b.updatedAt - a.updatedAt,
        ),
        activeId: store.activeId,
      });
    },

    importOverlayConversation: async () => {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const raw = await invoke<string>('get_overlay_conversation');
        if (!raw || raw === '[]') return;
        const overlay = JSON.parse(raw);
        if (!overlay.id || !overlay.messages?.length) return;
        const store = loadConversations();
        const existing = store.conversations[overlay.id];
        // Only update if the overlay has newer/more messages
        if (existing && existing.messages.length >= overlay.messages.length) return;
        // Track first use of overlay for this conversation
        if (!existing) {
          import('../lib/analytics').then(({ track }) => {
            track('feature_used', { feature_name: 'overlay' });
          });
        }
        store.conversations[overlay.id] = {
          id: overlay.id,
          title: overlay.title || 'Overlay chat',
          createdAt: overlay.createdAt || Date.now(),
          updatedAt: overlay.updatedAt || Date.now(),
          model: overlay.model || 'default',
          messages: overlay.messages,
        };
        saveConversations(store);
        set({
          conversations: Object.values(store.conversations).sort(
            (a, b) => b.updatedAt - a.updatedAt,
          ),
        });
      } catch {
        // Overlay command unavailable (non-Tauri or no overlay data)
      }
    },

    createConversation: (model?: string) => {
      const store = loadConversations();
      const conv: Conversation = {
        id: generateId(),
        title: 'New chat',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        model: model || get().selectedModel || 'default',
        messages: [],
      };
      store.conversations[conv.id] = conv;
      store.activeId = conv.id;
      saveConversations(store);
      set({
        conversations: Object.values(store.conversations).sort(
          (a, b) => b.updatedAt - a.updatedAt,
        ),
        activeId: conv.id,
        messages: [],
      });
      return conv.id;
    },

    selectConversation: (id: string) => {
      const store = loadConversations();
      store.activeId = id;
      saveConversations(store);
      const conv = store.conversations[id];
      set({
        activeId: id,
        messages: conv ? conv.messages : [],
      });
    },

    deleteConversation: (id: string) => {
      const streamState = get().streamState;
      if (streamState.isStreaming && streamState.conversationId === id) return;

      const store = loadConversations();
      delete store.conversations[id];
      if (store.activeId === id) {
        const remaining = Object.keys(store.conversations);
        store.activeId = remaining.length > 0 ? remaining[0] : null;
      }
      saveConversations(store);
      const convList = Object.values(store.conversations).sort(
        (a, b) => b.updatedAt - a.updatedAt,
      );
      const activeConv = store.activeId
        ? store.conversations[store.activeId]
        : null;
      set({
        conversations: convList,
        activeId: store.activeId,
        messages: activeConv ? activeConv.messages : [],
      });
    },

    renameConversation: (id: string, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      const store = loadConversations();
      const target = store.conversations[id];
      if (!target) return;
      target.title = trimmed;
      saveConversations(store);
      const convList = Object.values(store.conversations).sort(
        (a, b) => b.updatedAt - a.updatedAt,
      );
      set({ conversations: convList });
    },

    loadMessages: (conversationId: string | null) => {
      if (!conversationId) {
        set({ messages: [] });
        return;
      }
      const store = loadConversations();
      const conv = store.conversations[conversationId];
      set({ messages: conv ? conv.messages : [] });
    },

    addMessage: (conversationId: string, message: ChatMessage) => {
      const store = loadConversations();
      const conv = store.conversations[conversationId];
      if (!conv) return;
      conv.messages.push(message);
      conv.updatedAt = Date.now();
      if (message.role === 'user' && conv.title === 'New chat') {
        conv.title =
          message.content.slice(0, 50) +
          (message.content.length > 50 ? '...' : '');
      }
      saveConversations(store);
      const conversations = Object.values(store.conversations).sort(
        (a, b) => b.updatedAt - a.updatedAt,
      );
      if (get().activeId === conversationId) {
        set({ messages: [...conv.messages], conversations });
      } else {
        set({ conversations });
      }
    },

    updateLastAssistant: (
      conversationId: string,
      content: string,
      toolCalls?: ToolCallInfo[],
      usage?: TokenUsage,
      telemetry?: MessageTelemetry,
      audio?: { url: string },
      researchTraces?: ResearchSearchTrace[],
      researchSources?: ResearchSource[],
    ) => {
      const store = pendingSave ?? loadConversations();
      const conv = store.conversations[conversationId];
      if (!conv) return;
      const lastMsg = conv.messages[conv.messages.length - 1];
      if (lastMsg && lastMsg.role === 'assistant') {
        lastMsg.content = content;
        if (toolCalls) lastMsg.toolCalls = toolCalls;
        if (usage) lastMsg.usage = usage;
        if (telemetry) lastMsg.telemetry = telemetry;
        if (audio) lastMsg.audio = audio;
        if (researchTraces) lastMsg.researchTraces = researchTraces;
        if (researchSources) lastMsg.researchSources = researchSources;
        conv.updatedAt = Date.now();
        scheduleConversationSave(store);
        if (get().activeId === conversationId) {
          set({ messages: [...conv.messages] });
        }
      }
    },

    setStreamState: (partial: Partial<StreamState>) => {
      set((s) => ({ streamState: { ...s.streamState, ...partial } }));
    },

    resetStream: () => {
      set({ streamState: INITIAL_STREAM });
    },

    // ── Deep Research ─────────────────────────────────────────────
    deepResearch: false,
    setDeepResearch: (on: boolean) => set({ deepResearch: on }),

    // ── Models & server ────────────────────────────────────────────

    setModels: (models: ModelInfo[]) =>
      set((state) => {
        // Ollama returns embed-only models (e.g. nomic-embed-text) in the
        // same list as chat models. Auto-picking models[0] selected the
        // embedder and every chat failed with HTTP 400 "does not support
        // chat". Prefer a real chat model for selection / fallback.
        const chatModels = models.filter((m) => !isEmbedOnlyModel(m.id));
        const preferred =
          (state.settings.defaultModel &&
            (chatModels.some((m) => m.id === state.settings.defaultModel) ||
              isCloudModelId(state.settings.defaultModel)) &&
            state.settings.defaultModel) ||
          'my-combo';

        const currentIsBad =
          !!state.selectedModel && isEmbedOnlyModel(state.selectedModel);
        // Direct-cloud models (my-combo, oc/*, 9router/*, ...) are routed
        // via cloud_router and never appear in the installed-model list, so
        // don't treat them as deleted local models when that list refreshes.
        const currentMissing =
          !!state.selectedModel &&
          !models.some((m) => m.id === state.selectedModel) &&
          !isCloudModelId(state.selectedModel);

        if (!state.selectedModel || currentIsBad || currentMissing) {
          // Prefer a real chat model. If none exist, clear a bad/missing
          // selection rather than keeping an embed-only id that 400s on chat.
          return {
            models,
            selectedModel: preferred,
          };
        }
        return { models };
      }),
    setModelsLoading: (loading: boolean) => set({ modelsLoading: loading }),
    setSelectedModel: (model: string) => {
      // Remember the choice so a reload restores it instead of falling back
      // to the first installed model. setModels() accepts any cloud model ID
      // as a valid default even though it is absent from /v1/models.
      const updated = { ...get().settings, defaultModel: model };
      saveSettings(updated);
      set({ selectedModel: model, settings: updated });
    },
    setServerInfo: (info: ServerInfo | null) => set({ serverInfo: info }),
    setSavings: (data: SavingsData | null) => set({ savings: data }),
    incrementSavings: (usage: TokenUsage) => {
      const cur = get().savings;
      const prompt = usage.prompt_tokens ?? 0;
      const completion = usage.completion_tokens ?? 0;
      const total = usage.total_tokens ?? prompt + completion;
      set({
        savings: {
          total_calls: (cur?.total_calls ?? 0) + 1,
          total_prompt_tokens: (cur?.total_prompt_tokens ?? 0) + prompt,
          total_completion_tokens: (cur?.total_completion_tokens ?? 0) + completion,
          total_tokens: (cur?.total_tokens ?? 0) + total,
          local_cost: cur?.local_cost ?? 0,
          per_provider: cur?.per_provider ?? [],
          token_counting_version: cur?.token_counting_version,
        },
      });
    },

    liveEnergy: null,
    setLiveEnergy: (data: LiveEnergyMetrics | null) => set({ liveEnergy: data }),

    cachedConnectors: null,
    setCachedConnectors: (list) => set({ cachedConnectors: list }),

    // ── Settings ───────────────────────────────────────────────────

    updateSettings: (partial: Partial<Settings>) => {
      const updated = { ...get().settings, ...partial };
      saveSettings(updated);
      set({ settings: updated });
    },

    // ── UI ──────────────────────────────────────────────────────────

    setCommandPaletteOpen: (open: boolean) => set({ commandPaletteOpen: open }),
    toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
    setSidebarOpen: (open: boolean) => set({ sidebarOpen: open }),
    toggleSystemPanel: () => set((s) => ({ systemPanelOpen: !s.systemPanelOpen })),
    setSystemPanelOpen: (open: boolean) => set({ systemPanelOpen: open }),

    // ── Agents ─────────────────────────────────────────────────────

    managedAgents: [],
    managedAgentsLoading: false,
    selectedAgentId: null,

    setManagedAgents: (agents) => set({ managedAgents: agents }),
    setManagedAgentsLoading: (loading) => set({ managedAgentsLoading: loading }),
    setSelectedAgentId: (id) => set({ selectedAgentId: id }),

    agentEvents: [],
    addAgentEvent: (event) => set((s) => ({
      agentEvents: [...s.agentEvents.slice(-99), event],
    })),
    clearAgentEvents: () => set({ agentEvents: [] }),

    // ── Logs ────────────────────────────────────────────────────────
    logEntries: [],
    addLogEntry: (entry) => set((s) => ({
      logEntries: [...s.logEntries.slice(-499), entry],
    })),
    clearLogs: () => set({ logEntries: [] }),

    // ── Model loading ───────────────────────────────────────────────
    modelLoading: false,
    setModelLoading: (loading) => set({ modelLoading: loading }),

    // ── Opt-in sharing ──────────────────────────────────────────────

    setOptIn: (enabled: boolean, displayName: string, email: string) => {
      const anonId = get().optInAnonId;
      localStorage.setItem(OPTIN_KEY, String(enabled));
      localStorage.setItem(OPTIN_NAME_KEY, displayName);
      localStorage.setItem(OPTIN_EMAIL_KEY, email);
      localStorage.setItem(OPTIN_ANONID_KEY, anonId);
      set({ optInEnabled: enabled, optInDisplayName: displayName, optInEmail: email });
    },
    setOptInModalOpen: (open: boolean) => set({ optInModalOpen: open }),
    markOptInModalSeen: () => {
      localStorage.setItem(OPTIN_SEEN_KEY, 'true');
      set({ optInModalSeen: true });
    },
  };
});

export { generateId };
