import { AlertTriangle, ArrowLeft, Camera, CheckSquare, RefreshCw, Save } from 'lucide-react';
import { useState } from 'react';
import { listFindings, listInspections, listPhotos, saveFinding, saveInspection, savePhoto } from '../lib/dataService';
import {
  compressImageFile,
  detectSyncConflict,
  enqueueOfflineItem,
  removeOfflineItem,
  resolveConflictPayload,
  updateOfflineItem,
  type OfflineQueueItem,
} from '../lib/offlineSync';
import { MODALITY_LABELS, type Property, type TechnicalJob } from '../types/domain';
import { useOnlineStatus } from './PWAInstallButton';

interface FieldMobileModeProps {
  orgId: string;
  jobs: TechnicalJob[];
  properties: Property[];
  queue: OfflineQueueItem[];
  initialJobId?: string;
  onBack?: () => void;
  onRefreshQueue: () => Promise<void>;
  onRefreshJobs: () => Promise<void>;
}

export function FieldMobileMode({
  orgId,
  jobs,
  properties,
  queue,
  initialJobId,
  onBack,
  onRefreshQueue,
  onRefreshJobs,
}: FieldMobileModeProps) {
  const isOnline = useOnlineStatus();
  const [selectedJobId, setSelectedJobId] = useState(initialJobId || jobs[0]?.id || '');
  const [room, setRoom] = useState('');
  const [note, setNote] = useState('');
  const [measurement, setMeasurement] = useState('');
  const [checkedItems, setCheckedItems] = useState<string[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const selectedJob = jobs.find((j) => j.id === selectedJobId);
  const selectedProp = properties.find((p) => p.id === selectedJob?.propertyId);

  const quickChecklist = [
    'Acesso e segurança verificados',
    'Medições básicas conferidas',
    'Fachadas fotografadas',
    'Ambientes internos inspecionados',
    'Anomalias identificadas e numeradas',
  ];

  const makeLocalId = (prefix: string) => {
    const rand =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
        : Math.random().toString(36).slice(2, 14);
    return `${prefix}_${rand}`;
  };

  const handleQuickSaveNote = async () => {
    if (!selectedJobId || (!note.trim() && !measurement.trim() && checkedItems.length === 0)) return;
    const localEntityId = makeLocalId('fnd');
    const payload = {
      number: Date.now() % 1000,
      room: room.trim() || 'Registro de campo',
      element: 'Inspeção mobile',
      category: 'Constatação de campo',
      severity: 'media',
      statementType: 'constatacao',
      description: [
        note.trim(),
        checkedItems.length ? `Checklist: ${checkedItems.join('; ')}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      measurements: measurement.trim() || undefined,
      syncVersion: 1,
    };

    const persistOffline = async (prefixMsg: string) => {
      try {
        await enqueueOfflineItem({
          id: `field_${localEntityId}`,
          orgId,
          jobId: selectedJobId,
          entityType: 'finding',
          entityId: localEntityId,
          payload,
          baseSyncVersion: 0,
        });
        await onRefreshQueue();
        setFeedback(prefixMsg);
        setRoom('');
        setNote('');
        setMeasurement('');
        setCheckedItems([]);
      } catch (idbErr) {
        setFeedback(
          `FALHA CRÍTICA: não foi possível gravar localmente (${idbErr instanceof Error ? idbErr.message : 'erro de IndexedDB'}). Mantenha esta tela aberta e copie sua anotação.`,
        );
      }
    };

    if (!isOnline) {
      await persistOffline('Sem conexão: registro salvo na fila offline segura (IndexedDB).');
      return;
    }

    try {
      await saveFinding(
        orgId,
        selectedJobId,
        payload as Parameters<typeof saveFinding>[2],
        localEntityId,
        { idempotentCreate: true },
      );
      setFeedback('Registro salvo diretamente na nuvem.');
      setRoom('');
      setNote('');
      setMeasurement('');
      setCheckedItems([]);
      await onRefreshJobs();
    } catch {
      await persistOffline('Erro de rede: registro protegido na fila local (IndexedDB) para sincronização posterior.');
    }
  };

  const handleQuickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedJobId) return;
    const localPhotoId = makeLocalId('pho');
    try {
      const dataUrl = await compressImageFile(file);
      const payload = {
        number: Date.now() % 1000,
        room: room.trim() || 'Campo',
        caption: note.trim() || `Registro mobile — ${new Date().toLocaleTimeString('pt-BR')}`,
        takenDate: new Date().toISOString().slice(0, 10),
        dataUrl,
        mimeType: 'image/jpeg',
      };
      if (isOnline) {
        try {
          await savePhoto(orgId, selectedJobId, payload, localPhotoId);
          setFeedback('Foto capturada e enviada para o laudo.');
        } catch {
          await enqueueOfflineItem({
            id: `field_${localPhotoId}`,
            orgId,
            jobId: selectedJobId,
            entityType: 'photo',
            entityId: localPhotoId,
            payload,
            baseSyncVersion: 0,
          });
          await onRefreshQueue();
          setFeedback('Falha de rede: fotografia protegida na fila offline (IndexedDB).');
        }
      } else {
        await enqueueOfflineItem({
          id: `field_${localPhotoId}`,
          orgId,
          jobId: selectedJobId,
          entityType: 'photo',
          entityId: localPhotoId,
          payload,
          baseSyncVersion: 0,
        });
        await onRefreshQueue();
        setFeedback('Offline: fotografia salva localmente (IndexedDB).');
      }
      e.target.value = '';
    } catch (err) {
      setFeedback(
        `Falha ao salvar fotografia: ${err instanceof Error ? err.message : 'erro inesperado ou IndexedDB indisponível'}.`,
      );
    }
  };

  const handleSyncQueue = async () => {
    if (!isOnline || queue.length === 0) return;
    setSyncing(true);
    setFeedback(null);
    let synced = 0;
    let conflicts = 0;
    let errors = 0;

    for (const item of queue) {
      if (item.status === 'conflito') {
        conflicts++;
        continue;
      }
      try {
        if (item.entityType === 'inspection') {
          const serverList = await listInspections(item.orgId, item.jobId);
          const serverMatch = serverList.find((s) => s.id === item.entityId);
          if (serverMatch && detectSyncConflict(item.baseSyncVersion, serverMatch.syncVersion)) {
            await updateOfflineItem({
              ...item,
              status: 'conflito',
              conflictServerVersion: serverMatch.syncVersion,
              conflictMessage: 'Vistoria alterada por outro dispositivo antes da sincronização.',
            });
            conflicts++;
            continue;
          }
          await saveInspection(
            item.orgId,
            item.jobId,
            item.payload as Parameters<typeof saveInspection>[2],
            serverMatch ? item.entityId : undefined,
          );
        } else if (item.entityType === 'finding') {
          const serverList = await listFindings(item.orgId, item.jobId);
          const serverMatch = serverList.find((s) => s.id === item.entityId);
          const serverVer = serverMatch?.syncVersion ?? 1;
          if (serverMatch && detectSyncConflict(item.baseSyncVersion, serverVer)) {
            await updateOfflineItem({
              ...item,
              status: 'conflito',
              conflictServerVersion: serverVer,
              conflictMessage: `Achado ${item.entityId} já existe no servidor (v${serverVer}). Escolha manter servidor, sobrescrever ou mesclar.`,
            });
            conflicts++;
            continue;
          }
          await saveFinding(
            item.orgId,
            item.jobId,
            item.payload as Parameters<typeof saveFinding>[2],
            item.entityId,
            { idempotentCreate: !serverMatch },
          );
        } else if (item.entityType === 'photo') {
          const serverList = await listPhotos(item.orgId, item.jobId);
          const serverMatch = serverList.find((s) => s.id === item.entityId);
          if (serverMatch) {
            // Idempotent: foto já presente no servidor com o mesmo ID local
            await removeOfflineItem(item.id);
            synced++;
            continue;
          }
          await savePhoto(
            item.orgId,
            item.jobId,
            item.payload as Parameters<typeof savePhoto>[2],
            item.entityId,
          );
        }
        await removeOfflineItem(item.id);
        synced++;
      } catch (err) {
        errors++;
        console.error('Sync item error:', err);
      }
    }

    await onRefreshQueue();
    await onRefreshJobs();
    setSyncing(false);
    setFeedback(
      `${synced} item(ns) sincronizado(s)` +
        (conflicts ? ` · ${conflicts} conflito(s) aguardando decisão manual` : '') +
        (errors ? ` · ${errors} erro(s) mantido(s) na fila` : '') +
        '.',
    );
  };

  const handleResolveConflict = async (
    item: OfflineQueueItem,
    strategy: 'use_local' | 'keep_server' | 'merge_notes',
  ) => {
    try {
      if (item.entityType === 'finding') {
        const serverList = await listFindings(item.orgId, item.jobId);
        const serverMatch = serverList.find((s) => s.id === item.entityId);
        if (strategy === 'keep_server' || !serverMatch) {
          await removeOfflineItem(item.id);
        } else {
          const merged = resolveConflictPayload(
            item.payload,
            serverMatch as unknown as Record<string, unknown>,
            strategy,
            serverMatch.syncVersion ?? 1,
          );
          await saveFinding(
            item.orgId,
            item.jobId,
            merged as Parameters<typeof saveFinding>[2],
            serverMatch.id,
          );
          await removeOfflineItem(item.id);
        }
      } else {
        const serverList = await listInspections(item.orgId, item.jobId);
        const serverMatch = serverList.find((s) => s.id === item.entityId);
        if (strategy === 'keep_server' || !serverMatch) {
          await removeOfflineItem(item.id);
        } else {
          const merged = resolveConflictPayload(
            item.payload,
            serverMatch as unknown as Record<string, unknown>,
            strategy,
            serverMatch.syncVersion,
          );
          await saveInspection(
            item.orgId,
            item.jobId,
            merged as Parameters<typeof saveInspection>[2],
            serverMatch.id,
          );
          await removeOfflineItem(item.id);
        }
      }
      await onRefreshQueue();
      setFeedback('Conflito resolvido sem perda silenciosa de dados.');
    } catch (err) {
      setFeedback(`Falha ao resolver conflito: ${err instanceof Error ? err.message : 'erro inesperado'}.`);
    }
  };

  return (
    <div className="space-y-5 max-w-2xl mx-auto">
      <div className="border-b border-slate-200 pb-4 flex items-center justify-between gap-4">
        <div>
          {onBack && <button type="button" onClick={onBack} className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"><ArrowLeft className="h-3.5 w-3.5" />Voltar ao trabalho</button>}
          <h1 className="font-display text-2xl font-semibold text-slate-900">Captura de campo</h1>
          <p className="mt-1 text-sm text-slate-600">
            Registre fotos, medições e constatações no local. Sem conexão, os dados ficam na fila segura e sincronizam quando a rede voltar.
          </p>
        </div>
        <button
          type="button"
          disabled={!isOnline || syncing || queue.length === 0}
          onClick={handleSyncQueue}
          className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 min-h-[44px] text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer shrink-0"
        >
          <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
          Sincronizar ({queue.length})
        </button>
      </div>

      {feedback && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-medium text-blue-900">
          {feedback}
        </div>
      )}

      {/* Conflict Resolution Panel */}
      {queue.filter((i) => i.status === 'conflito').length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3">
          <p className="inline-flex items-center gap-2 text-sm font-semibold text-amber-900">
            <AlertTriangle className="h-4 w-4" />
            Conflitos detectados na sincronização
          </p>
          {queue
            .filter((i) => i.status === 'conflito')
            .map((item) => (
              <div key={item.id} className="rounded-lg bg-white border border-amber-200 p-3 space-y-2 text-xs">
                <p className="font-medium text-slate-900">{item.conflictMessage}</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => handleResolveConflict(item, 'merge_notes')} className="rounded-lg bg-blue-700 px-3 py-2 text-white font-medium min-h-[40px] cursor-pointer">
                    Mesclar anotações
                  </button>
                  <button type="button" onClick={() => handleResolveConflict(item, 'use_local')} className="rounded-lg border border-slate-300 px-3 py-2 text-slate-800 font-medium min-h-[40px] cursor-pointer">
                    Priorizar celular
                  </button>
                  <button type="button" onClick={() => handleResolveConflict(item, 'keep_server')} className="rounded-lg border border-slate-300 px-3 py-2 text-slate-800 font-medium min-h-[40px] cursor-pointer">
                    Manter servidor
                  </button>
                </div>
              </div>
            ))}
        </div>
      )}

      {/* Field Capture Card */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1.5">Trabalho ativo</label>
          <select
            value={selectedJobId}
            onChange={(e) => setSelectedJobId(e.target.value)}
            className="w-full min-h-[46px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900"
          >
            <option value="">Selecione um trabalho</option>
            {jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.code || 'TRB'} — {j.title}
              </option>
            ))}
          </select>
          {selectedJob && (
            <p className="mt-2 text-xs text-slate-500">
              {MODALITY_LABELS[selectedJob.modality]}
              {selectedProp ? ` · ${selectedProp.address || selectedProp.city}` : ''}
            </p>
          )}
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1.5">Ambiente / Setor</label>
          <input
            value={room}
            onChange={(e) => setRoom(e.target.value)}
            placeholder="Ex.: Sala, Fachada Sul, Cobertura..."
            className="w-full min-h-[46px] rounded-lg border border-slate-300 px-3 text-sm"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1.5">Anotação técnica / Constatação</label>
          <textarea
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Descreva objetivamente o que foi observado em campo..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1.5">Medições</label>
          <input
            value={measurement}
            onChange={(e) => setMeasurement(e.target.value)}
            placeholder="Ex.: Abertura 0,3 mm · Comprimento 1,2 m"
            className="w-full min-h-[46px] rounded-lg border border-slate-300 px-3 text-sm font-mono"
          />
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium text-slate-700 inline-flex items-center gap-1.5">
            <CheckSquare className="h-3.5 w-3.5" /> Checklist rápido
          </p>
          {quickChecklist.map((label) => {
            const active = checkedItems.includes(label);
            return (
              <label
                key={label}
                className={`flex items-center gap-3 rounded-lg border px-3.5 min-h-[46px] text-sm cursor-pointer ${
                  active ? 'border-blue-700 bg-blue-50/60 text-slate-900' : 'border-slate-200 text-slate-700'
                }`}
              >
                <input
                  type="checkbox"
                  checked={active}
                  onChange={() =>
                    setCheckedItems((prev) =>
                      prev.includes(label) ? prev.filter((i) => i !== label) : [...prev, label],
                    )
                  }
                  className="h-4 w-4 accent-blue-700"
                />
                {label}
              </label>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-3 pt-2">
          <label className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 min-h-[48px] text-sm font-medium text-slate-900 cursor-pointer hover:bg-slate-50">
            <Camera className="h-4 w-4" />
            Fotografar
            <input type="file" accept="image/*" capture="environment" onChange={handleQuickPhoto} className="hidden" />
          </label>
          <button
            type="button"
            disabled={!selectedJobId}
            onClick={handleQuickSaveNote}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 min-h-[48px] text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
          >
            <Save className="h-4 w-4" />
            {isOnline ? 'Salvar' : 'Salvar offline'}
          </button>
        </div>
      </div>

      {/* Local Queue */}
      {queue.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
          <p className="text-xs font-semibold text-slate-900">Fila offline pendente ({queue.length})</p>
          {queue.map((item) => (
            <div key={item.id} className="flex items-center justify-between text-xs py-2 border-t border-slate-100">
              <span>{item.entityType} · {item.status}</span>
              <span className="font-mono text-slate-500">{item.createdAtIso.slice(11, 19)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
