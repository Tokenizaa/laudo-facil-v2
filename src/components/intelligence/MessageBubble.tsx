import { AlertCircle, CheckCircle2, FileText, Paperclip, RotateCcw } from 'lucide-react';
import { getAgentIdentity } from '../../agents/identities';
import type { AgentConversationMessage } from '../../types/agents';
import { AgentAvatar, HumanAvatar } from './AgentAvatar';
import { MarkdownRenderer } from './MarkdownRenderer';

function formatMessageTime(ts: unknown): string {
  if (!ts) return '';
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isFinite(parsed)
      ? new Date(parsed).toLocaleString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })
      : '';
  }
  const secs = (ts as { seconds?: number })?.seconds;
  if (typeof secs === 'number') {
    return new Date(secs * 1000).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return '';
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface MessageBubbleProps {
  message: AgentConversationMessage;
  onRetry?: (message: AgentConversationMessage) => void;
  onOpenActivity?: (projectId: string) => void;
}

export function MessageBubble({ message, onRetry, onOpenActivity }: MessageBubbleProps) {
  const isHuman = message.senderType === 'human';
  const isSystem = message.senderType === 'system';
  const identity = message.senderType === 'agent' ? getAgentIdentity(message.senderId) : null;
  const displayName = identity ? identity.name : message.senderName;
  const displayRole = identity ? identity.roleTitle : message.senderRole;
  const timestamp = formatMessageTime(message.createdAt);

  if (isSystem) {
    return (
      <div className="flex justify-center py-1">
        <div className="inline-flex items-center gap-2 max-w-[90%] rounded-lg border border-line bg-surface-subtle px-3 py-1.5 text-xs text-ink-secondary">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
          <span>{message.content}</span>
          {timestamp && (
            <span className="text-[11px] text-ink-muted tabular-nums shrink-0">· {timestamp}</span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={`flex items-start gap-2.5 ${isHuman ? 'flex-row-reverse' : 'flex-row'}`}>
      {isHuman ? (
        <HumanAvatar name={displayName} size="sm" />
      ) : (
        <AgentAvatar agentId={message.senderId} size="sm" />
      )}

      <div
        className={`flex flex-col max-w-[88%] sm:max-w-[78%] lg:max-w-[720px] ${
          isHuman ? 'items-end' : 'items-start'
        }`}
      >
        <div className="flex items-baseline gap-2 mb-1 px-0.5">
          <span className="text-xs font-semibold text-ink">{displayName}</span>
          {displayRole && !isHuman && (
            <span className="text-[11px] text-ink-muted truncate max-w-[200px]">
              {displayRole}
            </span>
          )}
          {timestamp && (
            <span className="text-[11px] text-ink-muted tabular-nums shrink-0">{timestamp}</span>
          )}
        </div>

        <div
          className={`rounded-2xl px-4 py-2.5 border ${
            isHuman
              ? 'bg-brand text-white border-transparent rounded-tr-sm'
              : message.status === 'error'
                ? 'bg-[var(--status-error-bg)] text-[var(--status-error-fg)] border-[var(--status-error-border)] rounded-tl-sm'
                : 'bg-surface text-ink border-line rounded-tl-sm shadow-[var(--shadow-card)]'
          }`}
        >
          {message.status === 'processing' ? (
            <p className="text-sm text-ink-secondary italic">{message.content}</p>
          ) : (
            <MarkdownRenderer content={message.content} isOnBrand={isHuman} />
          )}

          {message.attachments && message.attachments.length > 0 && (
            <div className={`mt-2.5 pt-2 border-t space-y-1.5 ${isHuman ? 'border-white/25' : 'border-line'}`}>
              {message.attachments.map((att) => (
                <div
                  key={att.id}
                  className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs ${
                    isHuman
                      ? 'bg-white/15 text-white'
                      : 'bg-surface-subtle text-ink-secondary border border-line'
                  }`}
                >
                  {att.mimeType.startsWith('image/') ? (
                    <Paperclip className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <FileText className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="truncate font-medium">{att.name}</span>
                  <span className="shrink-0 opacity-75 tabular-nums">
                    {formatFileSize(att.sizeBytes)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {message.linkedProjectId && onOpenActivity && (
            <div className={`mt-2.5 pt-2 border-t ${isHuman ? 'border-white/25' : 'border-line'}`}>
              <button
                type="button"
                onClick={() => onOpenActivity(message.linkedProjectId!)}
                className={`text-xs font-medium underline underline-offset-2 cursor-pointer ${
                  isHuman ? 'text-white' : 'text-brand-ink'
                }`}
              >
                Acompanhar etapas deste trabalho
              </button>
            </div>
          )}

          {message.status === 'error' && (
            <div className="mt-2 flex items-center gap-2 text-xs">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{message.errorMessage || 'Não foi possível concluir o envio.'}</span>
              {onRetry && (
                <button
                  type="button"
                  onClick={() => onRetry(message)}
                  className="inline-flex items-center gap-1 font-semibold underline cursor-pointer ml-1"
                >
                  <RotateCcw className="h-3 w-3" />
                  Tentar novamente
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
