import { Archive, ArchiveRestore, Building2, MessageSquarePlus, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { AgentConversation } from '../../types/agents';
import { AgentAvatar } from './AgentAvatar';

function formatRelativeTime(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const date = new Date(ts);
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) {
    return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

interface ConversationSidebarProps {
  conversations: AgentConversation[];
  activeConversationId: string | null;
  activePropertyId?: string;
  creating: boolean;
  onSelect: (conversation: AgentConversation) => void;
  onCreateNew: () => void;
  onToggleArchive: (conversation: AgentConversation) => void;
}

export function ConversationSidebar({
  conversations,
  activeConversationId,
  activePropertyId,
  creating,
  onSelect,
  onCreateNew,
  onToggleArchive,
}: ConversationSidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations.filter((conv) => {
      if (conv.archived !== showArchived) return false;
      // Keep conversations scoped clearly when a property context is explicitly locked
      if (activePropertyId && conv.propertyId && conv.propertyId !== activePropertyId) {
        return false;
      }
      if (!q) return true;
      const hay = `${conv.title} ${conv.propertyTitle || ''} ${conv.lastMessagePreview || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [conversations, searchQuery, showArchived, activePropertyId]);

  const archivedCount = conversations.filter((c) => c.archived).length;

  return (
    <aside className="flex flex-col h-full bg-surface border-r border-line">
      {/* Header + New conversation button */}
      <div className="p-3 border-b border-line space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold text-ink">Conversas</h2>
          <button
            type="button"
            disabled={creating}
            onClick={onCreateNew}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-hover disabled:opacity-50 cursor-pointer transition-colors"
            title="Iniciar uma nova conversa independente"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            Nova
          </button>
        </div>

        {/* Search input */}
        <div className="relative">
          <Search className="h-4 w-4 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar conversas..."
            aria-label="Buscar conversas"
            className="w-full rounded-lg border border-line bg-surface-subtle pl-8 pr-3 py-1.5 text-[13px] text-ink placeholder:text-[var(--text-placeholder)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]"
          />
        </div>
      </div>

      {/* Conversation list */}
      <div className="flex-1 overflow-y-auto divide-y divide-line">
        {filtered.length === 0 ? (
          <div className="p-5 text-center space-y-2">
            <p className="text-sm font-medium text-ink-secondary">
              {showArchived
                ? 'Nenhuma conversa arquivada'
                : searchQuery
                  ? 'Nenhum resultado encontrado'
                  : 'Comece uma nova conversa'}
            </p>
            <p className="text-xs text-ink-muted leading-relaxed">
              {showArchived
                ? 'As conversas arquivadas aparecerão aqui.'
                : 'Cada conversa mantém seu próprio histórico e equipe de especialistas.'}
            </p>
          </div>
        ) : (
          filtered.map((conv) => {
            const isSelected = conv.conversationId === activeConversationId;
            const participantPreview = conv.participantAgentIds.slice(0, 3);
            return (
              <div
                key={conv.conversationId}
                className={`group relative flex items-start gap-2.5 p-3 transition-colors ${
                  isSelected
                    ? 'bg-brand-soft border-l-2 border-l-brand'
                    : 'hover:bg-surface-hover border-l-2 border-l-transparent'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelect(conv)}
                  className="flex-1 min-w-0 text-left cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[14px] font-medium text-ink truncate">
                      {conv.title}
                    </span>
                    <span className="text-[11px] text-ink-muted shrink-0 tabular-nums">
                      {formatRelativeTime(conv.lastMessageAtIso)}
                    </span>
                  </div>

                  {conv.contextType === 'property' && conv.propertyTitle && (
                    <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-brand-ink max-w-full">
                      <Building2 className="h-3 w-3 shrink-0" />
                      <span className="truncate">{conv.propertyTitle}</span>
                    </div>
                  )}

                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <p className="text-xs text-ink-muted truncate flex-1">
                      {conv.lastMessagePreview || 'Sem mensagens ainda'}
                    </p>
                    {typeof conv.unreadCount === 'number' && conv.unreadCount > 0 && !isSelected && (
                      <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-brand px-1 text-[10px] font-semibold text-white shrink-0">
                        {conv.unreadCount}
                      </span>
                    )}
                  </div>

                  <div className="mt-2 flex items-center -space-x-1.5">
                    {participantPreview.map((agId) => (
                      <AgentAvatar
                        key={agId}
                        agentId={agId}
                        size="xs"
                        className="ring-2 ring-surface"
                      />
                    ))}
                    {conv.participantAgentIds.length > 3 && (
                      <span className="h-6 w-6 rounded-full inline-flex items-center justify-center text-[10px] font-semibold bg-surface-subtle text-ink-secondary border border-line ring-2 ring-surface">
                        +{conv.participantAgentIds.length - 3}
                      </span>
                    )}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleArchive(conv)}
                  title={conv.archived ? 'Restaurar conversa' : 'Arquivar conversa'}
                  aria-label={conv.archived ? 'Restaurar conversa' : 'Arquivar conversa'}
                  className="p-1.5 rounded-md text-ink-muted hover:text-ink hover:bg-surface-subtle opacity-70 group-hover:opacity-100 transition-opacity cursor-pointer shrink-0"
                >
                  {conv.archived ? (
                    <ArchiveRestore className="h-3.5 w-3.5" />
                  ) : (
                    <Archive className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            );
          })
        )}
      </div>

      {/* Footer toggle for archived conversations */}
      <div className="p-2.5 border-t border-line bg-surface-subtle">
        <button
          type="button"
          onClick={() => setShowArchived((v) => !v)}
          className="w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium text-ink-secondary hover:bg-surface-hover transition-colors cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5">
            <Archive className="h-3.5 w-3.5" />
            {showArchived ? 'Voltar às ativas' : 'Arquivadas'}
          </span>
          <span className="tabular-nums text-ink-muted">{archivedCount}</span>
        </button>
      </div>
    </aside>
  );
}
