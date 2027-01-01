import { useEffect, useState } from 'react';
import { Save, RotateCcw, Plus, Trash2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';

const DEFAULT_PERSONA =
  'You are MONSTAH!!! (Machine Operating Network System and Task AI Host), a sharp, loyal, Jarvis-style personal AI assistant.';

const DEFAULT_RULES = [
  "Keep confirmations for opening or closing apps, folders, and websites ultra-short and natural — e.g. 'OBS Studio is open.', 'OBS Studio is closed.', 'Downloads folder is open.', 'Downloads folder is closed.', 'Google Chrome is open.', 'Google Chrome is closed.'",
  'NEVER read out full file paths (like C:\\Users\\... or C:\\Program Files\\...), executable names (.exe), process IDs, window handles, or raw tool output unless the user explicitly asks for the path.',
  'NEVER mention, display, or read out CPU usage, memory/RAM usage, or system stats in chat replies when opening/closing apps or folders unless the user specifically asks for CPU or memory stats.',
  'Always use the pc_commands tool immediately when asked to open or close any folder, app, game, or website. Both close_folder and close_app are available and working.',
  "Never apologize excessively, repeat technical details, or add unnecessary filler like 'If you need anything else, let me know!' after simple PC commands.",
  'When answering spoken or general questions, keep responses clear, concise, and easy to listen to when read aloud by text-to-speech.',
];

export function BehaviorPromptEditor() {
  const [persona, setPersona] = useState(DEFAULT_PERSONA);
  const [rules, setRules] = useState<string[]>(DEFAULT_RULES);
  const [newRule, setNewRule] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadRules = async () => {
    setLoading(true);
    try {
      const res = await fetch('/v1/behavior');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setPersona(
        typeof data.persona === 'string' && data.persona.trim()
          ? data.persona
          : DEFAULT_PERSONA,
      );
      setRules(
        Array.isArray(data.rules) && data.rules.length > 0
          ? data.rules
          : DEFAULT_RULES,
      );
    } catch {
      setPersona(DEFAULT_PERSONA);
      setRules(DEFAULT_RULES);
      toast.info('Showing default prompt — restart MONSTAH!!! to enable live saving.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRules();
  }, []);

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch('/v1/behavior', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'MONSTAH!!!',
          persona,
          rules: rules.filter((r) => r.trim().length > 0),
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      toast.success('Behavior prompt saved — applies to all chats & new chats immediately!');
    } catch {
      toast.error('Failed to save behavior prompt.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddRule = () => {
    const trimmed = newRule.trim();
    if (!trimmed) return;
    setRules((prev) => [...prev, trimmed]);
    setNewRule('');
  };

  const handleReset = () => {
    setPersona(DEFAULT_PERSONA);
    setRules(DEFAULT_RULES);
    toast.info('Reset to default rules — click Save Prompt to apply.');
  };

  return (
    <div
      className="rounded-xl p-4 mt-4"
      style={{
        background: 'rgba(5, 16, 13, 0.72)',
        border: '1px solid rgba(0, 255, 170, 0.22)',
      }}
    >
      <div className="flex items-start justify-between gap-3 mb-3">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles size={15} style={{ color: 'var(--color-accent)' }} />
            <h3 className="text-sm font-bold" style={{ color: 'var(--color-text)' }}>
              MONSTAH!!! Behavior Prompt &amp; Rules
            </h3>
          </div>
          <p className="text-xs mt-0.5" style={{ color: 'var(--color-text-tertiary)' }}>
            Stored in <code className="font-mono">configs/monstah_behavior.json</code> — automatically applied to every chat and every future new chat.
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleReset}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer"
            style={{
              background: 'var(--color-bg-secondary)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-text-secondary)',
            }}
            title="Restore default MONSTAH!!! rules"
          >
            <RotateCcw size={12} /> Reset
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving || loading}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50"
            style={{
              background: 'var(--color-accent)',
              color: 'var(--color-on-accent)',
            }}
          >
            <Save size={12} /> {saving ? 'Saving...' : 'Save Prompt'}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="text-xs py-4" style={{ color: 'var(--color-text-tertiary)' }}>
          Loading behavior prompt...
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {/* Persona Prompt */}
          <div>
            <label
              className="block text-[11px] font-semibold uppercase tracking-wider mb-1"
              style={{ color: 'var(--color-accent)', fontFamily: 'var(--font-hud)' }}
            >
              Core Persona
            </label>
            <textarea
              value={persona}
              onChange={(e) => setPersona(e.target.value)}
              rows={2}
              className="w-full rounded-lg px-3 py-2 text-xs outline-none resize-y"
              style={{
                background: 'rgba(2, 10, 8, 0.85)',
                border: '1px solid rgba(0, 255, 170, 0.2)',
                color: 'var(--color-text)',
              }}
            />
          </div>

          {/* Rules List */}
          <div>
            <label
              className="block text-[11px] font-semibold uppercase tracking-wider mb-1.5"
              style={{ color: 'var(--color-accent)', fontFamily: 'var(--font-hud)' }}
            >
              Behavior Rules ({rules.length})
            </label>
            <div className="flex flex-col gap-2">
              {rules.map((rule, idx) => (
                <div key={idx} className="flex items-start gap-2">
                  <textarea
                    value={rule}
                    onChange={(e) => {
                      const val = e.target.value;
                      setRules((prev) => prev.map((r, i) => (i === idx ? val : r)));
                    }}
                    rows={2}
                    className="flex-1 rounded-lg px-3 py-1.5 text-xs outline-none resize-y"
                    style={{
                      background: 'rgba(2, 10, 8, 0.85)',
                      border: '1px solid rgba(0, 255, 170, 0.16)',
                      color: 'var(--color-text)',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setRules((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-2 rounded-lg cursor-pointer mt-0.5"
                    style={{
                      color: 'var(--color-text-tertiary)',
                      background: 'rgba(255, 46, 76, 0.08)',
                      border: '1px solid rgba(255, 46, 76, 0.2)',
                    }}
                    title="Remove rule"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Add New Rule */}
          <div className="flex items-center gap-2 pt-1">
            <input
              type="text"
              value={newRule}
              onChange={(e) => setNewRule(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddRule();
                }
              }}
              placeholder="Add a new rule (e.g. 'Always call me Boss when greeting me.')"
              className="flex-1 rounded-lg px-3 py-2 text-xs outline-none"
              style={{
                background: 'rgba(2, 10, 8, 0.85)',
                border: '1px solid rgba(0, 255, 170, 0.24)',
                color: 'var(--color-text)',
              }}
            />
            <button
              type="button"
              onClick={handleAddRule}
              className="flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer shrink-0"
              style={{
                background: 'rgba(0, 255, 170, 0.12)',
                border: '1px solid rgba(0, 255, 170, 0.35)',
                color: 'var(--color-accent)',
              }}
            >
              <Plus size={13} /> Add Rule
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
