import { useMemo, useState } from 'react';
import {
  Search,
  FolderOpen,
  Monitor,
  Globe,
  Gamepad2,
  Code2,
  Sparkles,
  Copy,
  Check,
  Keyboard,
} from 'lucide-react';

interface CommandItem {
  name: string;
  say: string;
  note?: string;
}

interface CommandCategory {
  id: string;
  title: string;
  subtitle: string;
  icon: typeof FolderOpen;
  accent: string;
  items: CommandItem[];
}

const CATEGORIES: CommandCategory[] = [
  {
    id: 'folders',
    title: 'Folders (Open & Close)',
    subtitle: 'Say "Open [folder]" or "Close [folder]" to target any Windows folder',
    icon: FolderOpen,
    accent: '#00ffaa',
    items: [
      { name: 'Downloads', say: 'Open Downloads folder', note: 'Also: "Close Downloads folder"' },
      { name: 'Documents', say: 'Open Documents folder', note: 'Also: "Close Documents folder"' },
      { name: 'Desktop', say: 'Open Desktop folder', note: 'Also: "Close Desktop folder"' },
      { name: 'Pictures', say: 'Open Pictures folder', note: 'Also: "Close Pictures folder"' },
      { name: 'Music', say: 'Open Music folder', note: 'Also: "Close Music folder"' },
      { name: 'Videos', say: 'Open Videos folder', note: 'Also: "Close Videos folder"' },
      { name: 'OneDrive', say: 'Open OneDrive folder', note: 'Also: "Close OneDrive folder"' },
      { name: 'AppData', say: 'Open AppData folder' },
      { name: 'LocalAppData', say: 'Open LocalAppData folder' },
      { name: 'Programs', say: 'Open Programs folder' },
      { name: 'Startup', say: 'Open Startup folder' },
      { name: 'Recent', say: 'Open Recent folder' },
      { name: 'SendTo', say: 'Open SendTo folder' },
      { name: 'Fonts', say: 'Open Fonts folder' },
      { name: 'Control Panel', say: 'Open Control Panel' },
      { name: 'Printers', say: 'Open Printers folder' },
      { name: 'Network', say: 'Open Network folder' },
      { name: 'My Computer', say: 'Open My Computer' },
      { name: 'Recycle Bin', say: 'Open Recycle Bin' },
    ],
  },
  {
    id: 'system',
    title: 'System & Utility Apps',
    subtitle: 'Built-in Windows tools launched directly into the foreground',
    icon: Monitor,
    accent: '#ffd60a',
    items: [
      { name: 'Notepad', say: 'Open Notepad' },
      { name: 'Calculator', say: 'Open Calculator' },
      { name: 'Paint', say: 'Open Paint' },
      { name: 'WordPad', say: 'Open WordPad' },
      { name: 'File Explorer', say: 'Open File Explorer' },
      { name: 'Task Manager', say: 'Open Task Manager' },
      { name: 'Settings', say: 'Open Settings' },
      { name: 'Control Panel', say: 'Open Control Panel' },
      { name: 'Snipping Tool', say: 'Open Snipping Tool' },
      { name: 'Command Prompt', say: 'Open CMD' },
      { name: 'PowerShell', say: 'Open PowerShell' },
      { name: 'Windows Terminal', say: 'Open Terminal' },
      { name: 'Registry Editor', say: 'Open Regedit' },
      { name: 'Camera', say: 'Open Camera' },
      { name: 'Photos', say: 'Open Photos' },
      { name: 'Maps', say: 'Open Maps' },
      { name: 'Weather', say: 'Open Weather' },
      { name: 'News', say: 'Open News' },
      { name: 'Microsoft Store', say: 'Open Store' },
      { name: 'Media Player', say: 'Open Windows Media Player' },
    ],
  },
  {
    id: 'apps',
    title: 'Browsers, Dev & Productivity',
    subtitle: 'Desktop applications wired for instant launch',
    icon: Code2,
    accent: '#00ffaa',
    items: [
      { name: 'Google Chrome', say: 'Open Chrome' },
      { name: 'Microsoft Edge', say: 'Open Edge' },
      { name: 'Firefox', say: 'Open Firefox' },
      { name: 'Brave', say: 'Open Brave' },
      { name: 'VS Code', say: 'Open VS Code' },
      { name: 'Antigravity IDE', say: 'Open Antigravity IDE' },
      { name: 'Discord', say: 'Open Discord' },
      { name: 'Spotify', say: 'Open Spotify' },
      { name: 'Steam', say: 'Open Steam' },
      { name: 'OBS Studio', say: 'Open OBS' },
      { name: 'VLC Media Player', say: 'Open VLC' },
      { name: 'CapCut', say: 'Open CapCut' },
      { name: 'Microsoft Word', say: 'Open Word' },
      { name: 'Microsoft Excel', say: 'Open Excel' },
      { name: 'PowerPoint', say: 'Open PowerPoint' },
      { name: 'Outlook', say: 'Open Outlook' },
      { name: 'Microsoft Teams', say: 'Open Teams' },
      { name: 'Zoom', say: 'Open Zoom' },
      { name: 'WhatsApp', say: 'Open WhatsApp' },
      { name: 'Telegram', say: 'Open Telegram' },
      { name: 'OpenVPN Connect', say: 'Open OpenVPN' },
      { name: 'IB Gateway', say: 'Open IB Gateway' },
      { name: 'VirtualBox', say: 'Open VirtualBox' },
    ],
  },
  {
    id: 'custom',
    title: 'Games & Custom Local Apps',
    subtitle: 'Your custom scripts, bots, and games',
    icon: Gamepad2,
    accent: '#ff2e4c',
    items: [
      { name: 'MONSTAH Trading', say: 'Open MONSTAH Trading', note: 'Start-MultiChart.bat' },
      { name: 'Stop MONSTAH Trading', say: 'Stop MONSTAH Trading', note: 'Stop-MultiChart.bat' },
      { name: 'OpenMausBot (Local)', say: 'Open OpenMausBot local', note: 'Start-OpenMausBot.bat' },
      { name: 'Stop OpenMausBot', say: 'Stop OpenMausBot', note: 'Stop-OpenMausBot.bat' },
      { name: 'Roblox', say: 'Open Roblox' },
      { name: 'Roblox Studio', say: 'Open Roblox Studio' },
      { name: 'The Sims 4', say: 'Open The Sims 4' },
    ],
  },
  {
    id: 'web',
    title: 'Websites & Social Media',
    subtitle: 'Add "in Chrome", "in Edge", or "in Firefox" for YouTube, Facebook, Instagram & TikTok',
    icon: Globe,
    accent: '#ffd60a',
    items: [
      { name: 'YouTube', say: 'Open YouTube', note: 'Or: "Open YouTube in Chrome"' },
      { name: 'Big Pete Training', say: 'Open Big Pete Training', note: 'https://bigpetetraining.com (or in Chrome)' },
      { name: 'MONSTAH Gymwear', say: 'Open MONSTAH Gymwear', note: 'https://monstahgymwear.com (or in Chrome)' },
      { name: 'Facebook', say: 'Open Facebook', note: 'Or: "Open Facebook in Chrome"' },
      { name: 'Instagram', say: 'Open Instagram', note: 'Or: "Open Instagram in Edge"' },
      { name: 'TikTok', say: 'Open TikTok', note: 'Or: "Open TikTok in Chrome"' },
      { name: 'Twitter / X', say: 'Open X' },
      { name: 'GitHub', say: 'Open GitHub' },
      { name: 'Gmail', say: 'Open Gmail' },
      { name: 'Outlook Web', say: 'Open Outlook Web' },
      { name: 'LinkedIn', say: 'Open LinkedIn' },
      { name: 'Reddit', say: 'Open Reddit' },
      { name: 'Netflix', say: 'Open Netflix' },
      { name: 'Twitch', say: 'Open Twitch' },
      { name: 'Discord Web', say: 'Open Discord Web' },
      { name: 'Slack', say: 'Open Slack' },
      { name: 'Teams Web', say: 'Open Teams Web' },
      { name: 'Zoom Web', say: 'Open Zoom Web' },
    ],
  },
];

export function HelpPage() {
  const [query, setQuery] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return CATEGORIES;
    return CATEGORIES.map((cat) => ({
      ...cat,
      items: cat.items.filter(
        (item) =>
          item.name.toLowerCase().includes(q) ||
          item.say.toLowerCase().includes(q) ||
          (item.note ?? '').toLowerCase().includes(q),
      ),
    })).filter((cat) => cat.items.length > 0);
  }, [query]);

  const handleCopy = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1400);
  };

  const totalMatches = filtered.reduce((acc, c) => acc + c.items.length, 0);

  return (
    <div className="h-full overflow-y-auto monstah-hud-backdrop">
      <div className="max-w-5xl mx-auto px-5 py-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
          <div>
            <div
              className="flex items-center gap-2 text-[10px] tracking-[0.26em] uppercase mb-1"
              style={{ fontFamily: 'var(--font-hud)', color: 'var(--color-accent)' }}
            >
              <Sparkles size={12} />
              <span>COMMAND DIRECTORY</span>
            </div>
            <h1
              className="text-2xl font-black tracking-[0.08em]"
              style={{ fontFamily: 'var(--font-display)', color: 'var(--color-text)' }}
            >
              MONSTAH!!! Help &amp; Commands
            </h1>
            <p className="text-xs mt-1" style={{ color: 'var(--color-text-secondary)' }}>
              Every folder, app, game, and website you can open (or close) by voice or chat. Click any command to copy it.
            </p>
          </div>

          {/* Search box */}
          <div className="relative w-full sm:w-72 shrink-0">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--color-accent)' }}
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${CATEGORIES.reduce((a, c) => a + c.items.length, 0)} commands...`}
              className="w-full pl-9 pr-3 py-2 rounded-lg text-xs outline-none transition-all"
              style={{
                background: 'rgba(5, 16, 13, 0.85)',
                border: '1px solid rgba(0, 255, 170, 0.28)',
                color: 'var(--color-text)',
              }}
            />
          </div>
        </div>

        {/* Shortcuts & Quick Tips Strip */}
        <div
          className="flex flex-wrap items-center gap-3 px-4 py-3 rounded-xl mb-6 text-xs"
          style={{
            background: 'rgba(0, 255, 170, 0.06)',
            border: '1px solid rgba(0, 255, 170, 0.22)',
            color: 'var(--color-text-secondary)',
          }}
        >
          <Keyboard size={14} style={{ color: 'var(--color-accent)' }} />
          <span><strong style={{ color: '#00ffaa' }}>Ctrl+K</strong> Command Palette</span>
          <span>&middot;</span>
          <span><strong style={{ color: '#00ffaa' }}>Ctrl+I</strong> Hide / Show HUD Rings</span>
          <span>&middot;</span>
          <span>Click <strong style={{ color: '#ffd60a' }}>LISTENING</strong> ring for Mic</span>
          <span>&middot;</span>
          <span>Click <strong style={{ color: '#ff2e4c' }}>SPEAKING</strong> ring to stop voice</span>
          {query && (
            <span className="ml-auto font-mono text-[10px]" style={{ color: 'var(--color-accent)' }}>
              {totalMatches} match{totalMatches === 1 ? '' : 'es'}
            </span>
          )}
        </div>

        {/* Categories */}
        <div className="flex flex-col gap-6 pb-8">
          {filtered.length === 0 ? (
            <div
              className="text-center py-12 rounded-xl text-sm"
              style={{
                background: 'rgba(5, 14, 11, 0.6)',
                border: '1px solid rgba(0, 255, 170, 0.14)',
                color: 'var(--color-text-tertiary)',
              }}
            >
              No commands match &ldquo;{query}&rdquo;.
            </div>
          ) : (
            filtered.map((cat) => {
              const Icon = cat.icon;
              return (
                <section
                  key={cat.id}
                  className="rounded-xl p-4"
                  style={{
                    background: 'rgba(5, 14, 12, 0.72)',
                    border: '1px solid rgba(0, 255, 170, 0.16)',
                  }}
                >
                  <div className="flex items-center gap-2.5 mb-1">
                    <div
                      className="w-7 h-7 rounded-lg flex items-center justify-center"
                      style={{
                        background: `${cat.accent}1a`,
                        border: `1px solid ${cat.accent}55`,
                        color: cat.accent,
                      }}
                    >
                      <Icon size={15} />
                    </div>
                    <div>
                      <h2
                        className="text-sm font-bold tracking-[0.06em]"
                        style={{ fontFamily: 'var(--font-display)', color: 'var(--color-text)' }}
                      >
                        {cat.title}
                      </h2>
                      <p className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
                        {cat.subtitle}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 mt-3">
                    {cat.items.map((item) => {
                      const key = `${cat.id}:${item.name}`;
                      const isCopied = copiedKey === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => handleCopy(key, item.say)}
                          className="group flex items-start justify-between gap-2 text-left px-3 py-2 rounded-lg transition-all cursor-pointer"
                          style={{
                            background: isCopied ? 'rgba(0, 255, 170, 0.14)' : 'rgba(10, 22, 18, 0.75)',
                            border: `1px solid ${isCopied ? 'rgba(0, 255, 170, 0.65)' : 'rgba(0, 255, 170, 0.14)'}`,
                          }}
                          title={`Click to copy: "${item.say}"`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold truncate" style={{ color: 'var(--color-text)' }}>
                              {item.name}
                            </div>
                            <div
                              className="text-[10.5px] font-mono truncate mt-0.5"
                              style={{ color: cat.accent }}
                            >
                              &ldquo;{item.say}&rdquo;
                            </div>
                            {item.note && (
                              <div className="text-[9.5px] mt-0.5 truncate" style={{ color: 'var(--color-text-tertiary)' }}>
                                {item.note}
                              </div>
                            )}
                          </div>
                          <span
                            className="shrink-0 mt-0.5 opacity-60 group-hover:opacity-100 transition-opacity"
                            style={{ color: isCopied ? '#00ffaa' : 'var(--color-text-tertiary)' }}
                          >
                            {isCopied ? <Check size={13} /> : <Copy size={13} />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
