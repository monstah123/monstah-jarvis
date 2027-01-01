import { useEffect, useRef, useState } from 'react';
import { Trash2, Pencil, Check, X } from 'lucide-react';
import { useNavigate } from 'react-router';
import { useAppStore } from '../../lib/store';

interface Props {
  searchQuery: string;
}

interface ContextMenuState {
  id: string;
  x: number;
  y: number;
}

function formatRelativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp;
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

export function ConversationList({ searchQuery }: Props) {
  const navigate = useNavigate();
  const conversations = useAppStore((s) => s.conversations);
  const activeId = useAppStore((s) => s.activeId);
  const streamingConversationId = useAppStore((s) =>
    s.streamState.isStreaming ? s.streamState.conversationId : null,
  );
  const selectConversation = useAppStore((s) => s.selectConversation);
  const deleteConversation = useAppStore((s) => s.deleteConversation);
  const renameConversation = useAppStore((s) => s.renameConversation);

  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editingId && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editingId]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('contextmenu', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('contextmenu', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const startRename = (id: string, currentTitle: string) => {
    setMenu(null);
    setEditingId(id);
    setDraftTitle(currentTitle);
  };

  const commitRename = () => {
    if (editingId) {
      renameConversation(editingId, draftTitle);
    }
    setEditingId(null);
    setDraftTitle('');
  };

  const cancelRename = () => {
    setEditingId(null);
    setDraftTitle('');
  };

  const filtered = searchQuery
    ? conversations.filter((c) =>
        c.title.toLowerCase().includes(searchQuery.toLowerCase()),
      )
    : conversations;

  if (filtered.length === 0) {
    return (
      <div className="px-3 py-8 text-center text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
        {searchQuery ? 'No matching chats' : 'No conversations yet'}
      </div>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-0.5 py-1">
        {filtered.map((conv) => {
          const isActive = conv.id === activeId;
          const isStreaming = conv.id === streamingConversationId;
          const isEditing = editingId === conv.id;

          return (
            <div
              key={conv.id}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setMenu({
                  id: conv.id,
                  x: Math.min(e.clientX, window.innerWidth - 160),
                  y: Math.min(e.clientY, window.innerHeight - 96),
                });
              }}
              className="group flex items-center rounded-lg cursor-pointer transition-colors"
              style={{
                background: isActive ? 'var(--color-bg-tertiary)' : 'transparent',
              }}
              onMouseEnter={(e) => {
                if (!isActive) e.currentTarget.style.background = 'var(--color-bg-secondary)';
              }}
              onMouseLeave={(e) => {
                if (!isActive) e.currentTarget.style.background = 'transparent';
              }}
            >
              {isEditing ? (
                <div className="flex items-center gap-1 flex-1 px-2 py-1.5 min-w-0">
                  <input
                    ref={inputRef}
                    type="text"
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitRename();
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        cancelRename();
                      }
                    }}
                    onBlur={commitRename}
                    maxLength={80}
                    className="flex-1 min-w-0 text-sm px-2 py-1 rounded outline-none"
                    style={{
                      background: 'rgba(5, 16, 13, 0.92)',
                      border: '1px solid var(--color-accent)',
                      color: 'var(--color-text)',
                    }}
                  />
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      commitRename();
                    }}
                    className="p-1 rounded cursor-pointer"
                    style={{ color: 'var(--color-accent)' }}
                    title="Save name"
                  >
                    <Check size={13} />
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      cancelRename();
                    }}
                    className="p-1 rounded cursor-pointer"
                    style={{ color: 'var(--color-text-tertiary)' }}
                    title="Cancel"
                  >
                    <X size={13} />
                  </button>
                </div>
              ) : (
                <>
                  <button
                    onClick={() => {
                      selectConversation(conv.id);
                      navigate('/');
                    }}
                    className="flex-1 text-left px-3 py-2 min-w-0 cursor-pointer"
                    title="Click to open · Right-click to rename"
                  >
                    <div
                      className="text-sm truncate"
                      style={{
                        color: isActive ? 'var(--color-text)' : 'var(--color-text-secondary)',
                        fontWeight: isActive ? 500 : 400,
                      }}
                    >
                      {conv.title}
                    </div>
                    <div className="text-[11px] mt-0.5" style={{ color: 'var(--color-text-tertiary)' }}>
                      {formatRelativeTime(conv.updatedAt)}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      startRename(conv.id, conv.title);
                    }}
                    className="p-1.5 rounded opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                    style={{ color: 'var(--color-text-tertiary)' }}
                    onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--color-accent)')}
                    onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--color-text-tertiary)')}
                    title="Rename conversation"
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteConversation(conv.id);
                    }}
                    disabled={isStreaming}
                    className="p-1.5 mr-1 rounded opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer disabled:cursor-not-allowed disabled:opacity-30"
                    style={{ color: 'var(--color-text-tertiary)' }}
                    onMouseEnter={(e) => {
                      if (!isStreaming) e.currentTarget.style.color = 'var(--color-error)';
                    }}
                    onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--color-text-tertiary)')}
                    title={
                      isStreaming
                        ? 'Stop generating before deleting this conversation'
                        : 'Delete conversation'
                    }
                  >
                    <Trash2 size={14} />
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* Right-click context menu */}
      {menu && (() => {
        const target = conversations.find((c) => c.id === menu.id);
        if (!target) return null;
        const isStreaming = target.id === streamingConversationId;
        return (
          <div
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
            className="fixed z-50 min-w-[148px] py-1 rounded-lg backdrop-blur-md shadow-xl"
            style={{
              left: menu.x,
              top: menu.y,
              background: 'rgba(6, 16, 13, 0.96)',
              border: '1px solid rgba(0, 255, 170, 0.3)',
              boxShadow: '0 8px 28px rgba(0, 0, 0, 0.55), 0 0 18px rgba(0, 255, 170, 0.14)',
            }}
          >
            <button
              type="button"
              onClick={() => startRename(target.id, target.title)}
              className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-left cursor-pointer transition-colors"
              style={{ color: 'var(--color-text)' }}
              onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(0, 255, 170, 0.12)')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
            >
              <Pencil size={13} style={{ color: 'var(--color-accent)' }} />
              Rename
            </button>
            <button
              type="button"
              disabled={isStreaming}
              onClick={() => {
                setMenu(null);
                deleteConversation(target.id);
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-left cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              style={{ color: 'var(--color-error)' }}
              onMouseEnter={(e) => {
                if (!isStreaming) e.currentTarget.style.background = 'rgba(255, 46, 76, 0.12)';
              }}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
            >
              <Trash2 size={13} />
              Delete
            </button>
          </div>
        );
      })()}
    </>
  );
}
