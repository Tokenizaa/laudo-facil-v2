import {
  ArrowRight,
  Building2,
  ClipboardCheck,
  FileWarning,
  FolderOpen,
  Plus,
  Scale,
  Users,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  MODALITY_LABELS,
  STATUS_LABELS,
  type AuditLog,
  type JobModality,
  type Professional,
  type Property,
  type PropertyDocument,
  type PropertyEvidence,
  type TechnicalJob,
} from '../types/domain';
import { Button, Card, EmptyState, PageHeader, StatusBadge } from './ui/DesignSystem';

interface DashboardViewProps {
  properties: Property[];
  documents: PropertyDocument[];
  evidence: PropertyEvidence[];
  jobs: TechnicalJob[];
  professionals: Professional[];
  clientsCount?: number;
  auditLogs: AuditLog[];
  onQuickCreateJob: (modality: JobModality) => void;
  onGoToProperties: () => void;
  onOpenJob: (job: TechnicalJob) => void;
  onLoadDemo: () => Promise<void>;
  loadingDemo: boolean;
}

export function DashboardView({
  properties,
  documents,
  evidence,
  jobs,
  professionals,
  clientsCount = 0,
  auditLogs,
  onQuickCreateJob,
  onGoToProperties,
  onOpenJob,
  onLoadDemo,
  loadingDemo,
}: DashboardViewProps) {
  const totalJobs = jobs.length;
  const jobsInProgress = jobs.filter(
    (j) => !['emitido', 'retificado', 'aprovado'].includes(j.status),
  ).length;
  const pendingValuations = jobs.filter(
    (j) =>
      (j.modality === 'avaliacao_urbana' || j.modality === 'avaliacao_rural') &&
      !['emitido', 'retificado', 'aprovado'].includes(j.status),
  ).length;
  const inspectionsCount = jobs.filter((j) =>
    ['vistoria_constatacao', 'vistoria_conformidade', 'vistoria_causalidade'].includes(j.modality),
  ).length;
  const pendingDocs = documents.filter(
    (d) => d.conferenceStatus === 'pendente' || d.conferenceStatus === 'inconsistente',
  ).length;
  const emittedDocs = documents.filter(
    (d) => d.conferenceStatus === 'emitido' || d.conferenceStatus === 'retificado',
  ).length;
  const hasDemoRecords =
    properties.some((p) => p.isDemo) || jobs.some((j) => j.isDemo) || documents.some((d) => d.isDemo);

  const jobsByProfessional = professionals.map((p) => ({
    name: p.name.split(' ').slice(0, 2).join(' '),
    total: jobs.filter((j) => j.responsibleProfId === p.id).length,
  }));
  const unassigned = jobs.filter((j) => !j.responsibleProfId).length;
  if (unassigned > 0) {
    jobsByProfessional.push({ name: 'Sem resp.', total: unassigned });
  }

  const upcomingDeadlines = [...jobs]
    .filter((j) => j.dueDate && !['emitido', 'retificado'].includes(j.status))
    .sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''))
    .slice(0, 5);

  const primaryMetrics = [
    {
      label: 'Trabalhos em andamento',
      value: jobsInProgress,
      detail: `${totalJobs} no total`,
      tone: 'neutral' as const,
    },
    {
      label: 'Avaliações pendentes',
      value: pendingValuations,
      detail: 'Aguardando conclusão ou emissão',
      tone: pendingValuations > 0 ? ('info' as const) : ('neutral' as const),
    },
    {
      label: 'Imóveis cadastrados',
      value: properties.length,
      detail: `${evidence.length} evidência(s) preservada(s)`,
      tone: 'neutral' as const,
    },
    {
      label: 'Documentos pendentes',
      value: pendingDocs,
      detail: `${emittedDocs} emitido(s)`,
      tone: pendingDocs > 0 ? ('warning' as const) : ('success' as const),
    },
  ];

  return (
    <div className="space-y-8">
      <PageHeader
        title="Painel operacional"
        description={`Acompanhamento consolidado de imóveis, dossiês, avaliações, vistorias e pendências documentais.${
          hasDemoRecords ? ' Contém registros identificados como [DEMO].' : ''
        }`}
        meta={
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px]">
            <span className="inline-flex items-center gap-1.5">
              <Users className="h-4 w-4" aria-hidden="true" />
              <strong className="font-semibold text-[var(--text-primary)] tabular-nums">
                {clientsCount}
              </strong>{' '}
              cliente(s)
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
              <strong className="font-semibold text-[var(--text-primary)] tabular-nums">
                {inspectionsCount}
              </strong>{' '}
              vistoria(s)
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <FolderOpen className="h-4 w-4" aria-hidden="true" />
              <strong className="font-semibold text-[var(--text-primary)] tabular-nums">
                {documents.length}
              </strong>{' '}
              documento(s)
            </span>
          </span>
        }
        actions={
          <>
            <Button variant="primary" onClick={() => onQuickCreateJob('avaliacao_urbana')}>
              <Scale className="h-4 w-4" aria-hidden="true" />
              Nova avaliação
            </Button>
            <Button variant="secondary" onClick={() => onQuickCreateJob('vistoria_constatacao')}>
              <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
              Nova vistoria
            </Button>
            <Button variant="secondary" onClick={onGoToProperties}>
              <Building2 className="h-4 w-4" aria-hidden="true" />
              Ver imóveis
            </Button>
          </>
        }
      />

      {/* Primary KPI row — balanced 4-column editorial strip */}
      <section aria-label="Indicadores principais">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {primaryMetrics.map((m) => (
            <Card key={m.label} className="p-5 sm:p-6 flex flex-col justify-between gap-3">
              <div className="flex items-start justify-between gap-3">
                <p className="text-[15px] font-medium text-[var(--text-secondary)]">
                  {m.label}
                </p>
                {m.tone === 'warning' && m.value > 0 && (
                  <StatusBadge tone="warning" showIcon>
                    Atenção
                  </StatusBadge>
                )}
              </div>
              <div>
                <p className="bt-kpi-value">{m.value}</p>
                <p className="mt-1.5 text-[14px] text-[var(--text-muted)]">{m.detail}</p>
              </div>
            </Card>
          ))}
        </div>
      </section>

      {/* Empty state prompt with explicit opt-in demo loader */}
      {jobs.length === 0 && (
        <EmptyState
          icon={<Building2 className="h-6 w-6" aria-hidden="true" />}
          title="Sua organização está pronta para operar"
          description="Os 6 modelos nativos de documentos já estão ativos. Cadastre seu primeiro imóvel ou trabalho técnico, ou carregue um conjunto identificado como [DEMO] para explorar os fluxos de avaliação e perícia."
          action={
            <>
              <Button variant="primary" onClick={() => onQuickCreateJob('avaliacao_urbana')}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Criar primeiro trabalho
              </Button>
              <Button variant="secondary" disabled={loadingDemo} onClick={onLoadDemo}>
                {loadingDemo ? 'Carregando...' : 'Carregar dados [DEMO]'}
              </Button>
            </>
          }
        />
      )}

      {/* Middle balanced 2-column operational view */}
      <div className="grid lg:grid-cols-12 gap-6 items-stretch">
        <Card className="lg:col-span-7 p-6 flex flex-col">
          <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-[var(--border-subtle)]">
            <div>
              <h2 className="text-[20px] font-semibold text-[var(--text-primary)]">
                Distribuição por profissional
              </h2>
              <p className="text-[14px] text-[var(--text-muted)] mt-0.5">
                Carga técnica atual entre responsáveis cadastrados
              </p>
            </div>
            <span className="text-[14px] font-mono tabular-nums text-[var(--text-secondary)]">
              {totalJobs} registro(s)
            </span>
          </div>

          {jobsByProfessional.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-[15px] text-[var(--text-muted)] py-12">
              Nenhum profissional ou trabalho distribuído até o momento.
            </div>
          ) : (
            <div className="h-72 w-full pt-5">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={jobsByProfessional}
                  margin={{ top: 8, right: 16, left: -12, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 13, fill: 'var(--chart-axis)' }}
                    axisLine={{ stroke: 'var(--border-subtle)' }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 13, fill: 'var(--chart-axis)' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'var(--bg-surface-hover)', opacity: 0.6 }}
                    contentStyle={{
                      backgroundColor: 'var(--chart-tooltip-bg)',
                      borderColor: 'var(--chart-tooltip-border)',
                      borderRadius: 10,
                      fontSize: 14,
                      color: 'var(--text-primary)',
                    }}
                    labelStyle={{ color: 'var(--text-primary)', fontWeight: 600 }}
                    itemStyle={{ color: 'var(--text-secondary)' }}
                  />
                  <Bar
                    dataKey="total"
                    name="Trabalhos"
                    fill="var(--chart-bar)"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={56}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="lg:col-span-5 p-6 flex flex-col">
          <div className="flex items-baseline justify-between gap-2 pb-4 border-b border-[var(--border-subtle)]">
            <h2 className="text-[20px] font-semibold text-[var(--text-primary)]">
              Prazos e pendências
            </h2>
            {pendingDocs > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[var(--status-warning-fg)]">
                <FileWarning className="h-4 w-4" aria-hidden="true" />
                {pendingDocs} doc.
              </span>
            )}
          </div>

          {upcomingDeadlines.length === 0 ? (
            <p className="text-[15px] text-[var(--text-muted)] py-10">
              Sem prazos em aberto no momento.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] mt-1">
              {upcomingDeadlines.map((j) => (
                <button
                  key={j.id}
                  type="button"
                  onClick={() => onOpenJob(j)}
                  className="w-full py-4 text-left flex items-center justify-between gap-4 hover:bg-[var(--bg-surface-hover)] -mx-3 px-3 rounded-lg transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-[16px] font-semibold text-[var(--text-primary)] truncate">
                      {j.title}
                    </p>
                    <p className="text-[14px] text-[var(--text-muted)] mt-1">
                      {MODALITY_LABELS[j.modality]} · {STATUS_LABELS[j.status]}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-[14px] font-mono font-medium text-[var(--text-primary)] tabular-nums">
                      {j.dueDate}
                    </p>
                    <span className="inline-flex items-center gap-1 text-[14px] font-medium text-[var(--accent-primary-fg)] mt-1">
                      Abrir <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Recent audit activities */}
      <Card className="p-6">
        <div className="flex items-baseline justify-between gap-2 pb-4 border-b border-[var(--border-subtle)]">
          <h2 className="text-[20px] font-semibold text-[var(--text-primary)]">
            Atividades recentes
          </h2>
          <span className="text-[14px] text-[var(--text-muted)]">
            Registro cronológico de auditoria
          </span>
        </div>

        {auditLogs.length === 0 ? (
          <p className="text-[15px] text-[var(--text-muted)] py-6">
            As operações registradas na organização aparecerão aqui.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {auditLogs.slice(0, 6).map((log) => (
              <div
                key={log.id}
                className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
              >
                <p className="text-[15px] text-[var(--text-primary)]">{log.summary}</p>
                <p className="text-[14px] text-[var(--text-muted)] shrink-0">
                  {log.actorEmail || 'Sistema'} · {log.entityType}
                </p>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
