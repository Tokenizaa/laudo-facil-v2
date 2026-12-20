import { useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp } from 'lucide-react';
import {
  listFindings,
  listInspections,
  saveFinding,
  saveInspection,
} from '../lib/dataService';
import {
  removeOfflineItem,
  resolveConflictPayload,
  type OfflineQueueItem,
} from '../lib/offlineSync';

interface OfflineConflictReviewProps {
  items: OfflineQueueItem[];
  onResolved: () => Promise<void>;
}

export function OfflineConflictReview({ items, onResolved }: OfflineConflictReviewProps) {
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const conflicts = items.filter((item) => item.status === 'conflito');
  if (conflicts.length === 0) return null;

  const resolve = async (item: OfflineQueueItem, strategy: 'use_local' | 'keep_server' | 'merge_notes') => {
    setBusyId(item.id);
    try {
      if (item.entityType === 'finding') {
        const serverItems = await listFindings(item.orgId, item.jobId);
        const server = serverItems.find((entry) => entry.id === item.entityId);
        if (strategy === 'keep_server') {
          await removeOfflineItem(item.id);
        } else if (server) {
          const merged = resolveConflictPayload(
            item.payload,
            server as unknown as Record<string, unknown>,
            strategy,
            server.syncVersion ?? 1,
          );
          await saveFinding(
            item.orgId,
            item.jobId,
            merged as Parameters<typeof saveFinding>[2],
            server.id,
          );
          await removeOfflineItem(item.id);
        }
      } else if (item.entityType === 'inspection') {
        const serverItems = await listInspections(item.orgId, item.jobId);
        const server = serverItems.find((entry) => entry.id === item.entityId);
        if (strategy === 'keep_server') {
          await removeOfflineItem(item.id);
        } else if (server) {
          const merged = resolveConflictPayload(
            item.payload,
            server as unknown as Record<string, unknown>,
            strategy,
            server.syncVersion ?? 1,
          );
          await saveInspection(
            item.orgId,
            item.jobId,
            merged as Parameters<typeof saveInspection>[2],
            server.id,
          );
          await removeOfflineItem(item.id);
        }
      }
      await onResolved();
    } catch (error) {
      console.error('Falha ao resolver conflito offline:', error);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="mx-4 mt-2 rounded-lg border border-amber-200 bg-amber-50/80 text-amber-950">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs font-medium"
      >
        <span className="inline-flex items-center gap-2">
          <AlertTriangle className="h-3.5 w-3.5" />
          {conflicts.length} conflito(s) de sincronização precisam de revisão
        </span>
        {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
      </button>
      {open && (
        <div className="space-y-3 border-t border-amber-200 px-3 py-3">
          <p className="text-xs text-amber-900">
            Os registros locais foram preservados. Escolha como tratar cada divergência; nenhuma versão será descartada automaticamente.
          </p>
          {conflicts.map((item) => (
            <div key={item.id} className="rounded-md border border-amber-200 bg-white p-3">
              <p className="text-xs font-semibold text-slate-900">
                {item.entityType === 'inspection' ? 'Vistoria' : 'Constatação'} · {item.conflictMessage || item.entityId}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" disabled={busyId === item.id} onClick={() => void resolve(item, 'merge_notes')} className="rounded-md bg-blue-700 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50">Mesclar</button>
                <button type="button" disabled={busyId === item.id} onClick={() => void resolve(item, 'use_local')} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-50">Priorizar local</button>
                <button type="button" disabled={busyId === item.id} onClick={() => void resolve(item, 'keep_server')} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-50">Manter servidor</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
