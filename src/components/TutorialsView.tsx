import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Circle,
  Clock,
  Download,
  ExternalLink,
  FileText,
  GraduationCap,
  Layers,
  PlayCircle,
  Search,
  Share2,
  Video,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  computeCourseProgress,
  filterTutorials,
  FULL_COURSE_META,
  getCategoryMeta,
  getTotalCourseMinutes,
  getTutorialById,
  TUTORIAL_CATEGORIES,
  TUTORIALS_CATALOG,
  type TutorialCategoryId,
  type TutorialItem,
} from '../data/tutorialsCatalog';
import {
  downloadTutorialPdf,
  generateTutorialPdfBlob,
  type GeneratedTutorialPdf,
} from '../lib/tutorialPdfGenerator';
import {
  applyToggleCompleted,
  EMPTY_TUTORIAL_PROGRESS,
  loadTutorialProgress,
  saveTutorialProgress,
  type TutorialProgressRecord,
} from '../lib/tutorialProgressService';
import type { Organization } from '../types/domain';
import { TutorialStepDiagram } from './tutorials/TutorialStepDiagram';
import { AlertBanner, Button, Card, Input } from './ui/DesignSystem';

type TutorialDetailTab = 'guia_visual' | 'video_roteiro' | 'pdf';

const GUEST_TUTORIAL_PROGRESS_KEY = 'laudo_facil_guest_tutorials_v1';

function loadGuestTutorialProgress(): TutorialProgressRecord {
  if (typeof localStorage === 'undefined') return EMPTY_TUTORIAL_PROGRESS;
  try {
    const raw = localStorage.getItem(GUEST_TUTORIAL_PROGRESS_KEY);
    if (!raw) return EMPTY_TUTORIAL_PROGRESS;
    const parsed = JSON.parse(raw) as Partial<TutorialProgressRecord>;
    return {
      completedIds: Array.isArray(parsed.completedIds) ? parsed.completedIds : [],
      lastTutorialId: typeof parsed.lastTutorialId === 'string' ? parsed.lastTutorialId : undefined,
      updatedAtIso: typeof parsed.updatedAtIso === 'string' ? parsed.updatedAtIso : new Date().toISOString(),
    };
  } catch {
    return EMPTY_TUTORIAL_PROGRESS;
  }
}

function saveGuestTutorialProgress(record: TutorialProgressRecord): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(GUEST_TUTORIAL_PROGRESS_KEY, JSON.stringify(record));
  } catch {
    // ignore storage errors
  }
}

interface TutorialsViewProps {
  mode?: 'authenticated' | 'public';
  org?: Organization;
  userId?: string;
  initialTutorialId?: string | null;
  onSelectTutorialRoute?: (tutorialId: string | null) => void;
  onNavigateToSection?: (
    navKey: NonNullable<TutorialItem['targetNavKey']>,
  ) => void;
  onBackToDocs?: () => void;
}

export function TutorialsView({
  mode = 'authenticated',
  org,
  userId,
  initialTutorialId = null,
  onSelectTutorialRoute,
  onNavigateToSection,
  onBackToDocs,
}: TutorialsViewProps) {
  const isPublic = mode === 'public' || !org || !userId;
  const [progress, setProgress] = useState<TutorialProgressRecord>(EMPTY_TUTORIAL_PROGRESS);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<TutorialCategoryId | 'todos'>('todos');
  const [activeTutorialId, setActiveTutorialId] = useState<string | null>(initialTutorialId);
  const [detailTab, setDetailTab] = useState<TutorialDetailTab>('guia_visual');
  const [pdfPreview, setPdfPreview] = useState<GeneratedTutorialPdf | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    setActiveTutorialId(initialTutorialId ?? null);
  }, [initialTutorialId]);

  useEffect(() => {
    if (isPublic) {
      setProgress(loadGuestTutorialProgress());
      return;
    }
    let active = true;
    void loadTutorialProgress(userId!, org!.id).then((loaded) => {
      if (active) setProgress(loaded);
    });
    return () => {
      active = false;
    };
  }, [isPublic, userId, org?.id]);

  // Revoke previous PDF object URL to avoid memory leaks
  useEffect(() => {
    return () => {
      if (pdfPreview?.url) {
        URL.revokeObjectURL(pdfPreview.url);
      }
    };
  }, [pdfPreview]);

  const activeTutorial = useMemo(
    () => (activeTutorialId ? getTutorialById(activeTutorialId) ?? null : null),
    [activeTutorialId],
  );

  // Generate real PDF preview when opening the PDF tab
  useEffect(() => {
    if (!activeTutorial || detailTab !== 'pdf') return;
    setGeneratingPdf(true);
    setPdfError(null);
    try {
      const generated = generateTutorialPdfBlob(activeTutorial);
      setPdfPreview((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return generated;
      });
    } catch (err) {
      console.error('Erro ao gerar PDF do tutorial:', err);
      setPdfError('Não foi possível gerar a prévia do PDF neste navegador. Tente o download direto.');
    } finally {
      setGeneratingPdf(false);
    }
  }, [activeTutorial, detailTab]);

  const courseProgress = useMemo(
    () => computeCourseProgress(progress.completedIds),
    [progress.completedIds],
  );

  const totalMinutes = useMemo(() => getTotalCourseMinutes(), []);

  const filteredTutorials = useMemo(
    () => filterTutorials(searchQuery, selectedCategory),
    [searchQuery, selectedCategory],
  );

  const categoryCounts = useMemo(() => {
    const completedSet = new Set(progress.completedIds);
    const map: Record<string, { total: number; done: number }> = {};
    for (const cat of TUTORIAL_CATEGORIES) {
      const items = TUTORIALS_CATALOG.filter((t) => t.category === cat.id);
      map[cat.id] = {
        total: items.length,
        done: items.filter((t) => completedSet.has(t.id)).length,
      };
    }
    return map;
  }, [progress.completedIds]);

  const persistProgress = (nextProgress: TutorialProgressRecord) => {
    setProgress(nextProgress);
    if (isPublic) {
      saveGuestTutorialProgress(nextProgress);
    } else {
      void saveTutorialProgress(userId!, org!.id, nextProgress);
    }
  };

  const openTutorial = (tutorialId: string, initialTab: TutorialDetailTab = 'guia_visual') => {
    setActiveTutorialId(tutorialId);
    setDetailTab(initialTab);
    setPdfError(null);
    onSelectTutorialRoute?.(tutorialId);
    const nextProgress: TutorialProgressRecord = {
      ...progress,
      lastTutorialId: tutorialId,
      updatedAtIso: new Date().toISOString(),
    };
    persistProgress(nextProgress);
  };

  const handleCloseTutorial = () => {
    setActiveTutorialId(null);
    onSelectTutorialRoute?.(null);
  };

  const handleCopyShareLink = async (tutorialId: string) => {
    if (typeof window === 'undefined' || !navigator.clipboard) return;
    const shareUrl = `${window.location.origin}/documentacao/tutoriais/${encodeURIComponent(tutorialId)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleToggleCompleted = (tutorialId: string) => {
    const updated = applyToggleCompleted(progress, tutorialId);
    persistProgress(updated);
  };

  const handleDownloadPdf = (tutorial: TutorialItem) => {
    setPdfError(null);
    try {
      downloadTutorialPdf(tutorial);
    } catch (err) {
      console.error('Erro ao baixar PDF do tutorial:', err);
      setPdfError('Não foi possível baixar o arquivo PDF. Tente novamente.');
    }
  };

  const resumeTutorialId =
    progress.lastTutorialId && getTutorialById(progress.lastTutorialId)
      ? progress.lastTutorialId
      : courseProgress.nextTutorialId;

  // --- Detail View ---
  if (activeTutorial) {
    const currentIndex = TUTORIALS_CATALOG.findIndex((t) => t.id === activeTutorial.id);
    const prevTutorial = currentIndex > 0 ? TUTORIALS_CATALOG[currentIndex - 1] : null;
    const nextTutorial =
      currentIndex >= 0 && currentIndex < TUTORIALS_CATALOG.length - 1
        ? TUTORIALS_CATALOG[currentIndex + 1]
        : null;
    const isCompleted = progress.completedIds.includes(activeTutorial.id);
    const categoryMeta = getCategoryMeta(activeTutorial.category);
    const relatedItems = activeTutorial.relatedIds
      .map((id) => getTutorialById(id))
      .filter((x): x is TutorialItem => Boolean(x));

    return (
      <div className="space-y-6">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleCloseTutorial}
            className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Voltar à Central de Tutoriais
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleCopyShareLink(activeTutorial.id)}
            >
              <Share2 className="h-4 w-4" aria-hidden="true" />
              {copiedLink ? 'Link copiado' : 'Compartilhar link'}
            </Button>
            {!isPublic && activeTutorial.targetNavKey && onNavigateToSection && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onNavigateToSection(activeTutorial.targetNavKey!)}
              >
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
                Abrir módulo no app
              </Button>
            )}
            <Button
              variant={isCompleted ? 'secondary' : 'primary'}
              size="sm"
              onClick={() => handleToggleCompleted(activeTutorial.id)}
            >
              {isCompleted ? (
                <CheckCircle2 className="h-4 w-4 text-[var(--status-success-fg)]" aria-hidden="true" />
              ) : (
                <Circle className="h-4 w-4" aria-hidden="true" />
              )}
              {isCompleted ? 'Concluído' : 'Marcar como concluído'}
            </Button>
          </div>
        </div>

        {/* Tutorial header card */}
        <Card className="p-6 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <span className="font-semibold uppercase tracking-[0.06em] text-[var(--accent-primary-fg)]">
              Aula {String(activeTutorial.order).padStart(2, '0')} de {TUTORIALS_CATALOG.length}
            </span>
            <span className="text-[var(--text-muted)]">·</span>
            <span className="text-[var(--text-secondary)] font-medium">
              {categoryMeta?.label}
            </span>
            <span className="text-[var(--text-muted)]">·</span>
            <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              {activeTutorial.estimatedMinutes} min
            </span>
            <span className="text-[var(--text-muted)]">·</span>
            <span className="text-[var(--text-muted)]">
              v{activeTutorial.version} · {activeTutorial.lastUpdatedIso}
            </span>
            <span
              className={`ml-auto rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                activeTutorial.status === 'publicado'
                  ? 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)]'
                  : 'bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]'
              }`}
            >
              {activeTutorial.status === 'publicado' ? 'Atualizado' : 'Potencialmente desatualizado'}
            </span>
          </div>

          <div>
            <h1 className="font-display text-[24px] sm:text-[28px] font-bold text-[var(--text-primary)] tracking-tight">
              {activeTutorial.title}
            </h1>
            <p className="mt-2 text-[15px] text-[var(--text-secondary)] leading-relaxed max-w-3xl">
              {activeTutorial.objective}
            </p>
          </div>

          {/* 3-format tabs on the same page */}
          <div className="flex flex-wrap gap-2 border-t border-[var(--border-subtle)] pt-4" role="tablist">
            {[
              { key: 'guia_visual' as const, label: 'Guia visual ilustrado', icon: Layers },
              {
                key: 'video_roteiro' as const,
                label:
                  activeTutorial.videoStatus === 'disponivel'
                    ? 'Vídeo explicativo'
                    : 'Vídeo (em produção) / Roteiro',
                icon: Video,
              },
              { key: 'pdf' as const, label: 'PDF para leitura e download', icon: FileText },
            ].map((tab) => {
              const Icon = tab.icon;
              const selected = detailTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setDetailTab(tab.key)}
                  className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-[14px] font-medium transition-colors cursor-pointer ${
                    selected
                      ? 'bg-[var(--accent-primary)] text-white'
                      : 'border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </Card>

        {/* Format content */}
        {detailTab === 'guia_visual' && (
          <div className="space-y-5">
            {activeTutorial.prerequisites.length > 0 && (
              <Card className="p-5">
                <h2 className="text-[15px] font-semibold text-[var(--text-primary)] mb-2">
                  Pré-requisitos
                </h2>
                <ul className="list-disc list-inside space-y-1 text-[14px] text-[var(--text-secondary)]">
                  {activeTutorial.prerequisites.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </Card>
            )}

            <div className="space-y-4">
              {activeTutorial.visualGuideSteps.map((step) => (
                <Card key={step.stepNumber} className="p-5 sm:p-6">
                  <div className="grid lg:grid-cols-12 gap-5 items-start">
                    <div className="lg:col-span-7 space-y-3">
                      <div className="flex items-center gap-2.5">
                        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-primary)] text-white text-[13px] font-bold tabular-nums">
                          {step.stepNumber}
                        </span>
                        <h3 className="font-display text-[18px] font-semibold text-[var(--text-primary)]">
                          {step.title}
                        </h3>
                      </div>

                      <div className="text-[13px] text-[var(--text-muted)]">
                        <strong className="font-semibold text-[var(--text-secondary)]">
                          Elementos na tela:
                        </strong>{' '}
                        {step.uiElements.join(' · ')}
                      </div>

                      <p className="text-[15px] text-[var(--text-primary)] leading-relaxed">
                        <strong>Ação:</strong> {step.action}
                      </p>

                      <p className="text-[14px] text-[var(--status-success-fg)] leading-relaxed font-medium">
                        Resultado esperado: {step.expectedResult}
                      </p>

                      {step.callout && (
                        <AlertBanner tone="info">{step.callout}</AlertBanner>
                      )}
                    </div>

                    <div className="lg:col-span-5">
                      <TutorialStepDiagram
                        layout={step.layout}
                        stepNumber={step.stepNumber}
                        highlightLabels={step.uiElements}
                      />
                    </div>
                  </div>
                </Card>
              ))}
            </div>

            {/* Notes & Troubleshooting */}
            <div className="grid md:grid-cols-2 gap-4">
              <Card className="p-5 space-y-2.5">
                <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">
                  Observações importantes
                </h3>
                <ul className="space-y-2 text-[14px] text-[var(--text-secondary)] leading-relaxed">
                  {activeTutorial.notes.map((note) => (
                    <li key={note} className="flex items-start gap-2">
                      <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-[var(--accent-primary)] shrink-0" />
                      <span>{note}</span>
                    </li>
                  ))}
                </ul>
              </Card>

              <Card className="p-5 space-y-3">
                <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">
                  Problemas comuns e soluções
                </h3>
                <div className="space-y-3">
                  {activeTutorial.troubleshooting.map((item) => (
                    <div
                      key={item.problem}
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3 text-[13px] space-y-1"
                    >
                      <p className="font-semibold text-[var(--status-warning-fg)] flex items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        {item.problem}
                      </p>
                      <p className="text-[var(--text-secondary)] leading-relaxed">
                        {item.solution}
                      </p>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          </div>
        )}

        {detailTab === 'video_roteiro' && (
          <Card className="p-6 space-y-5">
            <AlertBanner tone="warning">
              <strong>Vídeo em produção:</strong> o arquivo de vídeo narrado ({activeTutorial.videoDurationEstimate}) ainda não foi renderizado neste ambiente. Enquanto isso, você pode acompanhar o roteiro completo de narração, legendas e destaques cena a cena abaixo, além do guia visual e do PDF real para download.
            </AlertBanner>

            <div className="space-y-2">
              <h2 className="font-display text-[18px] font-semibold text-[var(--text-primary)]">
                Introdução da narração
              </h2>
              <p className="text-[15px] text-[var(--text-secondary)] leading-relaxed">
                {activeTutorial.videoScript.intro}
              </p>
            </div>

            <div className="space-y-3">
              <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">
                Storyboard e roteiro cena a cena
              </h3>
              <div className="space-y-3">
                {activeTutorial.videoScript.scenes.map((scene) => (
                  <div
                    key={scene.sceneNumber}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                      <span className="font-semibold text-[var(--accent-primary-fg)]">
                        Cena {scene.sceneNumber} · {scene.timecode}
                      </span>
                      <span className="text-[var(--text-muted)]">
                        Destaque: {scene.highlightElement}
                      </span>
                    </div>
                    <p className="text-[13px] text-[var(--text-muted)]">
                      <strong>Visual:</strong> {scene.visualCue}
                    </p>
                    <p className="text-[15px] text-[var(--text-primary)] leading-relaxed">
                      <strong>Narração:</strong> {scene.narration}
                    </p>
                    <p className="rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2.5 py-1.5 text-[13px] text-[var(--text-secondary)]">
                      <strong>Legenda:</strong> “{scene.subtitle}”
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="border-t border-[var(--border-subtle)] pt-4 space-y-1.5">
              <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">Conclusão</h3>
              <p className="text-[14px] text-[var(--text-secondary)] leading-relaxed">
                {activeTutorial.videoScript.conclusion}
              </p>
            </div>
          </Card>
        )}

        {detailTab === 'pdf' && (
          <Card className="p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-[18px] font-semibold text-[var(--text-primary)]">
                  Manual em PDF — Aula {String(activeTutorial.order).padStart(2, '0')}
                </h2>
                <p className="text-[14px] text-[var(--text-secondary)] mt-0.5">
                  Documento A4 gerado localmente com objetivo, pré-requisitos, passos, observações e soluções.
                  {pdfPreview ? ` (${Math.max(1, Math.round(pdfPreview.sizeBytes / 1024))} KB)` : ''}
                </p>
              </div>
              <Button
                variant="primary"
                onClick={() => handleDownloadPdf(activeTutorial)}
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Baixar PDF
              </Button>
            </div>

            {pdfError && <AlertBanner tone="error">{pdfError}</AlertBanner>}

            {generatingPdf ? (
              <div className="h-[460px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] flex items-center justify-center text-[14px] text-[var(--text-muted)]">
                Gerando prévia do PDF...
              </div>
            ) : pdfPreview ? (
              <iframe
                title={`Prévia do PDF - ${activeTutorial.title}`}
                src={pdfPreview.url}
                className="w-full h-[540px] rounded-lg border border-[var(--border-subtle)] bg-white"
              />
            ) : null}
          </Card>
        )}

        {/* Related tutorials */}
        {relatedItems.length > 0 && (
          <Card className="p-5 space-y-3">
            <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">
              Tutoriais relacionados
            </h3>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {relatedItems.map((rel) => (
                <button
                  key={rel.id}
                  type="button"
                  onClick={() => openTutorial(rel.id)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3.5 text-left hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer space-y-1"
                >
                  <p className="text-[11px] font-semibold text-[var(--accent-primary-fg)] uppercase tracking-[0.06em]">
                    Aula {String(rel.order).padStart(2, '0')}
                  </p>
                  <p className="text-[14px] font-semibold text-[var(--text-primary)]">
                    {rel.title}
                  </p>
                </button>
              ))}
            </div>
          </Card>
        )}

        {/* Sequential Prev / Next navigation */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border-subtle)]">
          {prevTutorial ? (
            <Button variant="secondary" onClick={() => openTutorial(prevTutorial.id)}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Aula {String(prevTutorial.order).padStart(2, '0')}: {prevTutorial.title}
            </Button>
          ) : (
            <span />
          )}
          {nextTutorial ? (
            <Button variant="primary" onClick={() => openTutorial(nextTutorial.id)}>
              Próxima: {nextTutorial.title}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          ) : (
            <Button variant="primary" onClick={handleCloseTutorial}>
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Finalizar trilha
            </Button>
          )}
        </div>
      </div>
    );
  }

  // --- Library Home View ---
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          {onBackToDocs && (
            <button
              type="button"
              onClick={onBackToDocs}
              className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] mb-3 cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Central de Documentação
            </button>
          )}
          <div className="inline-flex items-center gap-2 text-[13px] font-semibold text-[var(--accent-primary-fg)] mb-1.5">
            <GraduationCap className="h-4 w-4" aria-hidden="true" />
            Central de Tutoriais e Aprendizagem{isPublic ? ' · Acesso público' : ''}
          </div>
          <h1 className="font-display text-[26px] sm:text-[30px] font-bold text-[var(--text-primary)] tracking-tight">
            Tutoriais do Laudo Fácil
          </h1>
          <p className="mt-1.5 text-[15px] text-[var(--text-secondary)] max-w-2xl leading-relaxed">
            Aprenda a operar cada módulo com o curso completo sequencial ou abra guias avulsos com esquema visual ilustrado, PDF para download e roteiro de vídeo.
          </p>
        </div>

        <div className="relative w-full md:w-80">
          <Search
            className="h-4 w-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar aula, módulo ou tema..."
            aria-label="Buscar tutoriais"
            className="pl-9"
          />
        </div>
      </div>

      {/* Featured Full Course Card */}
      <Card className="p-6 border-[var(--accent-primary)]/30 bg-[var(--bg-surface)]">
        <div className="grid lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-8 space-y-3">
            <div className="flex flex-wrap items-center gap-2.5 text-[12px]">
              <span className="font-semibold uppercase tracking-[0.06em] text-[var(--accent-primary-fg)]">
                Curso completo · {TUTORIALS_CATALOG.length} aulas sequenciais
              </span>
              <span className="text-[var(--text-muted)]">·</span>
              <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                ~{totalMinutes} min no total
              </span>
              <span className="text-[var(--text-muted)]">·</span>
              <span className="text-[var(--text-muted)]">v{FULL_COURSE_META.version}</span>
            </div>

            <h2 className="font-display text-[22px] sm:text-[24px] font-bold text-[var(--text-primary)] tracking-tight">
              {FULL_COURSE_META.title}
            </h2>
            <p className="text-[14px] text-[var(--text-secondary)] leading-relaxed max-w-2xl">
              {FULL_COURSE_META.description}
            </p>

            {/* Progress bar */}
            <div className="pt-1 space-y-1.5 max-w-xl">
              <div className="flex items-center justify-between text-[13px]">
                <span className="font-medium text-[var(--text-secondary)]">
                  Progresso da trilha
                </span>
                <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                  {courseProgress.completedCount} de {courseProgress.totalCount} ({courseProgress.percent}%)
                </span>
              </div>
              <div className="h-2 rounded-full bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] overflow-hidden">
                <div
                  className="h-full bg-[var(--accent-primary)] transition-all duration-300"
                  style={{ width: `${courseProgress.percent}%` }}
                />
              </div>
            </div>
          </div>

          <div className="lg:col-span-4 flex flex-col sm:flex-row lg:flex-col gap-2.5 lg:items-end">
            <Button
              variant="primary"
              size="lg"
              className="w-full sm:w-auto lg:w-full"
              onClick={() => openTutorial(resumeTutorialId ?? TUTORIALS_CATALOG[0].id)}
            >
              <PlayCircle className="h-5 w-5" aria-hidden="true" />
              {courseProgress.completedCount > 0 || progress.lastTutorialId
                ? 'Continuar de onde parou'
                : 'Começar curso completo'}
            </Button>
            <Button
              variant="secondary"
              size="md"
              className="w-full sm:w-auto lg:w-full"
              onClick={() => openTutorial(TUTORIALS_CATALOG[0].id, 'pdf')}
            >
              <BookOpen className="h-4 w-4" aria-hidden="true" />
              Abrir PDF da Aula 01
            </Button>
          </div>
        </div>
      </Card>

      {/* Category filters with progress counts */}
      <div className="flex flex-wrap gap-2" role="navigation" aria-label="Categorias de tutoriais">
        <button
          type="button"
          onClick={() => setSelectedCategory('todos')}
          className={`rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors cursor-pointer ${
            selectedCategory === 'todos'
              ? 'bg-[var(--accent-primary)] text-white'
              : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
          }`}
        >
          Todas ({courseProgress.completedCount}/{courseProgress.totalCount})
        </button>

        {TUTORIAL_CATEGORIES.map((cat) => {
          const stats = categoryCounts[cat.id] ?? { total: 0, done: 0 };
          const isSelected = selectedCategory === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategory(cat.id)}
              className={`rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-[var(--accent-primary)] text-white'
                  : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
              }`}
            >
              {cat.label} ({stats.done}/{stats.total})
            </button>
          );
        })}
      </div>

      {/* Tutorials Grid */}
      {filteredTutorials.length === 0 ? (
        <Card className="p-8 text-center space-y-2">
          <p className="text-[16px] font-semibold text-[var(--text-primary)]">
            Nenhum tutorial encontrado
          </p>
          <p className="text-[14px] text-[var(--text-secondary)]">
            Tente outro termo de busca ou selecione "Todas" nas categorias.
          </p>
        </Card>
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredTutorials.map((item) => {
            const done = progress.completedIds.includes(item.id);
            const category = getCategoryMeta(item.category);
            return (
              <Card
                key={item.id}
                className="p-5 flex flex-col justify-between gap-4 hover:border-[var(--border-strong)] transition-colors"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--accent-primary-fg)]">
                      Aula {String(item.order).padStart(2, '0')} · {category?.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleToggleCompleted(item.id)}
                      aria-label={done ? 'Desmarcar como concluído' : 'Marcar como concluído'}
                      title={done ? 'Concluído' : 'Marcar como concluído'}
                      className="text-[var(--text-muted)] hover:text-[var(--accent-primary-fg)] cursor-pointer shrink-0"
                    >
                      {done ? (
                        <CheckCircle2 className="h-5 w-5 text-[var(--status-success-fg)]" aria-hidden="true" />
                      ) : (
                        <Circle className="h-5 w-5" aria-hidden="true" />
                      )}
                    </button>
                  </div>

                  <h3 className="font-display text-[17px] font-semibold text-[var(--text-primary)] leading-snug">
                    {item.title}
                  </h3>
                  <p className="text-[14px] text-[var(--text-secondary)] leading-relaxed">
                    {item.shortDescription}
                  </p>
                </div>

                <div className="space-y-3 pt-2 border-t border-[var(--border-subtle)]">
                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-muted)]">
                    <span className="inline-flex items-center gap-1">
                      <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                      Guia visual
                    </span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1">
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      PDF
                    </span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1">
                      <Video className="h-3.5 w-3.5" aria-hidden="true" />
                      {item.videoStatus === 'disponivel' ? 'Vídeo' : 'Roteiro'}
                    </span>
                    <span className="ml-auto inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      {item.estimatedMinutes} min
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      className="flex-1"
                      onClick={() => openTutorial(item.id, 'guia_visual')}
                    >
                      Abrir aula
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={`Baixar PDF de ${item.title}`}
                      title="Baixar PDF"
                      onClick={() => handleDownloadPdf(item)}
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
