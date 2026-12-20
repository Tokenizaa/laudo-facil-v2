import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  BrainCircuit,
  Briefcase,
  Building2,
  ChevronDown,
  LayoutDashboard,
  LogOut,
  Settings,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { AuthGate } from './components/AuthGate';
import { ClientsView } from './components/ClientsView';
import { DashboardView } from './components/DashboardView';
import { DocumentCenterView } from './components/DocumentCenterView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { JobDetailView } from './components/JobDetailView';
import { IntelligenceCenterView } from './components/IntelligenceCenterView';
import { JobsListView } from './components/JobsListView';
import { OfflineBanner, PWAInstallButton } from './components/PWAInstallButton';
import { OfflineConflictReview } from './components/OfflineConflictReview';
import { PropertiesView } from './components/PropertiesView';
import { DOSSIER_TABS, PropertyDossierView, type DossierTab } from './components/PropertyDossierView';
import { SettingsView } from './components/SettingsView';
import { TeamAndAuditView } from './components/TeamAndAuditView';
import { triggerPropertyAutoResearch } from './lib/autoResearchClient';
import {
  fetchOrganization,
  getOrCreateUserProfile,
  listAllOrgDocuments,
  listAllOrgEvidence,
  listAuditLogs,
  listClients,
  listJobs,
  listMembers,
  listOrgTemplates,
  listProfessionals,
  listProperties,
  seedExplicitDemoData,
} from './lib/dataService';
import { auth, logOutUser, testFirestoreConnection } from './lib/firebase';
import { listOfflineItems, type OfflineQueueItem } from './lib/offlineSync';
import { syncPendingOfflineItems } from './lib/offlineSyncWorker';
import {
  ROLE_LABELS,
  type AuditLog,
  type Client,
  type JobModality,
  type MemberRole,
  type OrgMember,
  type Organization,
  type Professional,
  type Property,
  type PropertyDocument,
  type PropertyEvidence,
  type ReportTemplate,
  type TechnicalJob,
} from './types/domain';

type NavKey =
  | 'dashboard'
  | 'properties'
  | 'clients'
  | 'jobs'
  | 'intelligence'
  | 'documents'
  | 'team'
  | 'settings';

const SIDEBAR_NAV: Array<{ key: NavKey; label: string; icon: typeof LayoutDashboard }> = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { key: 'properties', label: 'Imóveis', icon: Building2 },
  { key: 'clients', label: 'Clientes', icon: Users },
  { key: 'jobs', label: 'Trabalhos técnicos', icon: Briefcase },
  { key: 'intelligence', label: 'Central de Inteligência', icon: BrainCircuit },
  { key: 'team', label: 'Equipe e auditoria', icon: ShieldCheck },
  { key: 'settings', label: 'Configurações', icon: Settings },
];

const MOBILE_NAV: Array<{ key: NavKey; shortLabel: string; icon: typeof LayoutDashboard }> = [
  { key: 'dashboard', shortLabel: 'Painel', icon: LayoutDashboard },
  { key: 'properties', shortLabel: 'Imóveis', icon: Building2 },
  { key: 'clients', shortLabel: 'Clientes', icon: Users },
  { key: 'jobs', shortLabel: 'Trabalhos', icon: Briefcase },
];

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [availableOrgs, setAvailableOrgs] = useState<Organization[]>([]);
  const [activeOrg, setActiveOrg] = useState<Organization | null>(null);
  const [role, setRole] = useState<MemberRole>('admin');

  const [nav, setNav] = useState<NavKey>('dashboard');
  const [selectedJob, setSelectedJob] = useState<TechnicalJob | null>(null);
  const [selectedProperty, setSelectedProperty] = useState<Property | null>(null);
  const [initialCreateModality, setInitialCreateModality] = useState<JobModality | null>(null);
  const [initialJobPropertyId, setInitialJobPropertyId] = useState<string | null>(null);
  const [dossierTab, setDossierTab] = useState<DossierTab>('visao_geral');
  const [propertiesMenuOpen, setPropertiesMenuOpen] = useState(true);
  const [intelligenceOpen, setIntelligenceOpen] = useState(false);

  const [clients, setClients] = useState<Client[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [jobs, setJobs] = useState<TechnicalJob[]>([]);
  const [professionals, setProfessionals] = useState<Professional[]>([]);
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [templates, setTemplates] = useState<ReportTemplate[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [allDocuments, setAllDocuments] = useState<PropertyDocument[]>([]);
  const [allEvidence, setAllEvidence] = useState<PropertyEvidence[]>([]);
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueueItem[]>([]);
  const [loadingOrgData, setLoadingOrgData] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);

  useEffect(() => {
    testFirestoreConnection();
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      if (u) {
        try {
          const profile = await getOrCreateUserProfile();
          const orgIds = Array.from(
            new Set([...(profile?.orgIds ?? []), ...(profile?.defaultOrgId ? [profile.defaultOrgId] : [])]),
          );
          const loadedOrgs: Organization[] = [];
          for (const oid of orgIds) {
            try {
              const o = await fetchOrganization(oid);
              if (o) loadedOrgs.push(o);
            } catch {
              // ignore inaccessible org id
            }
          }
          setAvailableOrgs(loadedOrgs);
          if (loadedOrgs.length > 0) {
            const preferred = loadedOrgs.find((o) => o.id === profile?.defaultOrgId) ?? loadedOrgs[0];
            setActiveOrg(preferred);
          }
        } catch (err) {
          console.error('Erro ao carregar perfil:', err);
        }
      } else {
        setActiveOrg(null);
        setAvailableOrgs([]);
      }
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const refreshQueue = useCallback(async () => {
    if (!activeOrg) return;
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      await syncPendingOfflineItems(activeOrg.id);
    }
    const q = await listOfflineItems(activeOrg.id);
    setOfflineQueue(q);
  }, [activeOrg]);

  useEffect(() => {
    if (!activeOrg) return;
    const refreshAndSync = () => {
      void refreshQueue().catch((error) => console.warn('Fila offline permanece preservada:', error));
    };
    window.addEventListener('online', refreshAndSync);
    window.addEventListener('basetecnica:offline-queue-updated', refreshAndSync);
    refreshAndSync();
    return () => {
      window.removeEventListener('online', refreshAndSync);
      window.removeEventListener('basetecnica:offline-queue-updated', refreshAndSync);
    };
  }, [activeOrg?.id, refreshQueue]);

  const refreshOrgData = useCallback(async () => {
    if (!activeOrg || !user) return;
    setLoadingOrgData(true);
    try {
      const [cli, prop, jbs, profs, mems, tpls] = await Promise.all([
        listClients(activeOrg.id),
        listProperties(activeOrg.id),
        listJobs(activeOrg.id),
        listProfessionals(activeOrg.id),
        listMembers(activeOrg.id),
        listOrgTemplates(activeOrg.id),
      ]);
      setClients(cli);
      setProperties(prop);
      setJobs(jbs);
      setProfessionals(profs);
      setMembers(mems);
      setTemplates(tpls);

      const [docs, evs] = await Promise.all([
        listAllOrgDocuments(activeOrg.id, prop),
        listAllOrgEvidence(activeOrg.id, prop),
      ]);
      setAllDocuments(docs);
      setAllEvidence(evs);

      const me = mems.find((m) => m.uid === user.uid);
      const myRole = me?.role ?? 'colaborador';
      setRole(myRole);

      if (myRole === 'admin' || myRole === 'revisor') {
        try {
          const logs = await listAuditLogs(activeOrg.id);
          setAuditLogs(logs);
        } catch {
          setAuditLogs([]);
        }
      } else {
        setAuditLogs([]);
      }

      if (selectedJob) {
        const updatedJob = jbs.find((j) => j.id === selectedJob.id);
        if (updatedJob) setSelectedJob(updatedJob);
      }
      if (selectedProperty) {
        const updatedProp = prop.find((p) => p.id === selectedProperty.id);
        if (updatedProp) setSelectedProperty(updatedProp);
      }

      await refreshQueue();
    } catch (err) {
      console.error('Erro ao sincronizar dados da organização:', err);
    } finally {
      setLoadingOrgData(false);
    }
  }, [activeOrg, user, selectedJob?.id, selectedProperty?.id, refreshQueue]);

  useEffect(() => {
    if (activeOrg) {
      refreshOrgData();
    }
  }, [activeOrg?.id]);

  const handleLoadDemo = async () => {
    if (!activeOrg) return;
    setLoadingDemo(true);
    try {
      await seedExplicitDemoData(activeOrg.id);
      await refreshOrgData();
    } catch (err) {
      console.error('Erro ao carregar dados demo:', err);
    } finally {
      setLoadingDemo(false);
    }
  };

  const openPropertyDossier = (property: Property) => {
    setSelectedJob(null);
    setSelectedProperty(property);
    setDossierTab('visao_geral');
    setPropertiesMenuOpen(true);
    setNav('properties');
  };

  const openJobDetail = (job: TechnicalJob) => {
    setSelectedProperty(null);
    setSelectedJob(job);
  };

  const navigateTo = (key: NavKey) => {
    setSelectedJob(null);
    setSelectedProperty(null);
    setNav(key);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-600">
        Carregando plataforma...
      </div>
    );
  }

  if (!user) {
    return (
      <ErrorBoundary>
        <AuthGate mode="login" onOrgReady={(org) => setActiveOrg(org)} />
      </ErrorBoundary>
    );
  }

  if (!activeOrg) {
    return (
      <ErrorBoundary>
        <AuthGate
          mode="onboarding"
          availableOrgs={availableOrgs}
          onSelectOrg={(org) => setActiveOrg(org)}
          onOrgReady={(org) => {
            setAvailableOrgs((prev) => [...prev, org]);
            setActiveOrg(org);
          }}
        />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:fixed lg:inset-y-0 bg-slate-900 text-slate-200 border-r border-slate-800">
          <div className="px-5 h-16 flex items-center border-b border-slate-800">
            <span className="font-display text-lg font-semibold text-white tracking-tight">
              BaseTécnica
            </span>
          </div>

          <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Navegação principal">
            {SIDEBAR_NAV.map((item) => {
              const Icon = item.icon;
              const isActive =
                (nav === item.key && !selectedJob && !selectedProperty) ||
                (item.key === 'properties' && Boolean(selectedProperty));
              if (item.key === 'properties') {
                return (
                  <div key={item.key} className="space-y-1">
                    <button
                      type="button"
                      aria-expanded={propertiesMenuOpen}
                      onClick={() => {
                        setPropertiesMenuOpen((open) => !open);
                        if (!selectedProperty) navigateTo('properties');
                      }}
                      className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                        isActive ? 'bg-blue-700 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="flex-1 text-left">Imóveis</span>
                      <ChevronDown className={`h-4 w-4 transition-transform ${propertiesMenuOpen ? 'rotate-180' : ''}`} />
                    </button>
                    {propertiesMenuOpen && (
                      <div className="ml-4 border-l border-slate-700 pl-3 space-y-1">
                        <button
                          type="button"
                          onClick={() => navigateTo('properties')}
                          className={`w-full rounded-md px-3 py-2 text-left text-xs font-medium ${
                            !selectedProperty && nav === 'properties' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                          }`}
                        >
                          Todos os imóveis
                        </button>
                        {selectedProperty && (
                          <>
                            <p className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Dossiê atual</p>
                            <p className="px-3 pb-1 text-xs font-medium text-slate-200 truncate" title={selectedProperty.title}>{selectedProperty.title}</p>
                            {DOSSIER_TABS.map((section) => (
                              <button
                                key={section.key}
                                type="button"
                                onClick={() => {
                                  setNav('properties');
                                  setDossierTab(section.key);
                                }}
                                className={`w-full rounded-md px-3 py-2 text-left text-xs transition-colors ${
                                  nav !== 'documents' && dossierTab === section.key
                                    ? 'bg-blue-700/20 text-blue-300'
                                    : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                                }`}
                              >
                                {section.label}
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => setNav('documents')}
                              className={`w-full rounded-md px-3 py-2 text-left text-xs transition-colors ${
                                nav === 'documents' ? 'bg-blue-700/20 text-blue-300' : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                              }`}
                            >
                              Gestão documental
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              }
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => navigateTo(item.key)}
                  className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                    isActive ? 'bg-blue-700 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="p-4 border-t border-slate-800 space-y-3">
            <div className="text-xs">
              <p className="font-medium text-white truncate">{activeOrg.name}</p>
              <p className="text-slate-400 truncate mt-0.5">{ROLE_LABELS[role]} · {user.email}</p>
            </div>
            <div className="flex items-center justify-between gap-2">
              <PWAInstallButton />
              <button
                type="button"
                onClick={() => logOutUser()}
                className="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sair
              </button>
            </div>
          </div>
        </aside>

        {/* Main Column */}
        <div className="flex-1 lg:pl-60 flex flex-col min-h-screen">
          {/* Mobile utility strip. Primary mobile navigation stays in the bottom bar. */}
          <header className="lg:hidden h-12 bg-white border-b border-slate-200 px-4 flex items-center justify-between gap-3">
            <span className="font-display font-semibold text-slate-900">BaseTécnica</span>
            <div className="flex items-center gap-2">
              <PWAInstallButton />
              <button
                type="button"
                onClick={() => logOutUser()}
                aria-label="Sair da conta"
                className="p-2 text-slate-500 hover:text-slate-900"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </header>

          <OfflineBanner pendingCount={offlineQueue.filter((item) => item.status === 'pendente').length} conflictCount={offlineQueue.filter((item) => item.status === 'conflito').length} />
          <OfflineConflictReview items={offlineQueue} onResolved={async () => { await refreshQueue(); await refreshOrgData(); }} />

          {/* Main Viewport */}
          <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-24 lg:pb-10 max-w-7xl w-full mx-auto">
            {loadingOrgData && jobs.length === 0 && clients.length === 0 && properties.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                Sincronizando registros da organização...
              </div>
            ) : selectedJob ? (
              <JobDetailView
                org={activeOrg}
                role={role}
                job={selectedJob}
                clients={clients}
                properties={properties}
                professionals={professionals}
                templates={templates}
                onBack={() => setSelectedJob(null)}
                onOpenPropertyDossier={openPropertyDossier}
                onJobUpdated={refreshOrgData}
                onQueueChanged={refreshQueue}
              />
            ) : selectedProperty && nav === 'documents' ? (
              <DocumentCenterView
                org={activeOrg}
                properties={[selectedProperty]}
                jobs={jobs.filter((job) => job.propertyId === selectedProperty.id)}
                documents={allDocuments.filter((doc) => doc.propertyId === selectedProperty.id)}
                evidence={allEvidence.filter((item) => item.propertyId === selectedProperty.id)}
                initialPropertyFilter={selectedProperty.id}
                onOpenPropertyDossier={() => setNav('properties')}
                onRefresh={refreshOrgData}
              />
            ) : selectedProperty ? (
              <PropertyDossierView
                org={activeOrg}
                role={role}
                property={selectedProperty}
                clients={clients}
                jobs={jobs}
                onBack={() => setSelectedProperty(null)}
                onPropertyUpdated={refreshOrgData}
                onOpenJob={openJobDetail}
                onCreateJobForProperty={(propId, mod) => {
                  setSelectedProperty(null);
                  setInitialJobPropertyId(propId);
                  setInitialCreateModality(mod);
                  setNav('jobs');
                }}
                activeTab={dossierTab}
                onTabChange={setDossierTab}
                onOpenDocumentCenter={() => setNav('documents')}
              />
            ) : nav === 'dashboard' ? (
              <DashboardView
                properties={properties}
                documents={allDocuments}
                evidence={allEvidence}
                jobs={jobs}
                professionals={professionals}
                auditLogs={auditLogs}
                loadingDemo={loadingDemo}
                onLoadDemo={handleLoadDemo}
                onGoToProperties={() => navigateTo('properties')}
                onQuickCreateJob={(mod) => {
                  setInitialCreateModality(mod);
                  setNav('jobs');
                }}
                onOpenJob={openJobDetail}
              />
            ) : nav === 'properties' ? (
              <PropertiesView
                orgId={activeOrg.id}
                role={role}
                properties={properties}
                clients={clients}
                jobs={jobs}
                documents={allDocuments}
                evidence={allEvidence}
                onOpenDossier={openPropertyDossier}
                onPropertyCreated={async (created, options) => {
                  // Open dossier immediately — do not wait for market research
                  openPropertyDossier(created);
                  if (options.startAutoResearch) {
                    void triggerPropertyAutoResearch({
                      orgId: activeOrg.id,
                      property: created,
                      triggerReason: 'cadastro_inicial',
                    }).then(() => refreshOrgData()).catch(() => {});
                  }
                  await refreshOrgData();
                }}
                onRefresh={refreshOrgData}
              />
            ) : nav === 'clients' ? (
              <ClientsView
                orgId={activeOrg.id}
                role={role}
                clients={clients}
                jobs={jobs}
                onRefresh={refreshOrgData}
              />
            ) : nav === 'jobs' ? (
              <JobsListView
                orgId={activeOrg.id}
                role={role}
                jobs={jobs}
                clients={clients}
                properties={properties}
                professionals={professionals}
                initialCreateModality={initialCreateModality}
                initialPropertyId={initialJobPropertyId}
                onClearInitialCreate={() => {
                  setInitialCreateModality(null);
                  setInitialJobPropertyId(null);
                }}
                onOpenJob={openJobDetail}
                onOpenPropertyDossier={openPropertyDossier}
                onRefresh={refreshOrgData}
              />
            ) : nav === 'intelligence' ? (
              <IntelligenceCenterView
                org={activeOrg}
                role={role}
                currentUserName={user.displayName || user.email || 'Usuário'}
                properties={properties}
                jobs={jobs}
                initialPropertyId={selectedProperty?.id || selectedJob?.propertyId || null}
                onOpenPropertyDossier={openPropertyDossier}
              />
            ) : nav === 'team' ? (
              <TeamAndAuditView
                org={activeOrg}
                role={role}
                currentUserUid={user.uid}
                members={members}
                professionals={professionals}
                auditLogs={auditLogs}
                onRefresh={refreshOrgData}
              />
            ) : (
              <SettingsView
                org={activeOrg}
                role={role}
                templates={templates}
                onRefresh={refreshOrgData}
              />
            )}
          </main>
        </div>

        {/* Atalho global: abre diretamente o chat do Chief of Staff sem perder a tela/contexto atual. */}
        {!intelligenceOpen && (
          <button
            type="button"
            onClick={() => setIntelligenceOpen(true)}
            aria-label="Abrir chat da inteligência"
            title="Conversar com a inteligência"
            className="fixed z-50 bottom-20 right-4 lg:bottom-6 lg:right-6 inline-flex items-center gap-2 rounded-full bg-blue-700 px-4 py-3 text-sm font-semibold text-white shadow-xl shadow-blue-950/25 hover:bg-blue-800 focus:outline-none focus:ring-4 focus:ring-blue-300"
          >
            <BrainCircuit className="h-5 w-5" />
            <span className="hidden sm:inline">Inteligência</span>
          </button>
        )}

        {intelligenceOpen && (
          <div className="fixed inset-0 z-[60] bg-slate-950/45 lg:p-4" role="dialog" aria-modal="true" aria-label="Chat da Central de Inteligência">
            <section className="ml-auto flex h-full w-full flex-col overflow-hidden bg-slate-50 shadow-2xl lg:max-w-4xl lg:rounded-2xl lg:border lg:border-slate-200">
              <div className="flex h-14 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <BrainCircuit className="h-5 w-5 text-blue-700" />
                  Chief of Staff
                  <span className="hidden sm:inline text-xs font-normal text-slate-500">· Assistente da organização</span>
                </div>
                <button type="button" onClick={() => setIntelligenceOpen(false)} aria-label="Fechar chat da inteligência" className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900">
                  Fechar
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-5">
                <IntelligenceCenterView
                  org={activeOrg}
                  role={role}
                  currentUserName={user.displayName || user.email || 'Usuário'}
                  properties={properties}
                  jobs={jobs}
                  initialPropertyId={selectedProperty?.id || selectedJob?.propertyId || null}
                  onOpenPropertyDossier={openPropertyDossier}
                  compact
                />
              </div>
            </section>
          </div>
        )}

        {/* Mobile Bottom Tab Bar (5 primary destinations) */}
        <nav className="lg:hidden fixed bottom-0 inset-x-0 z-40 h-16 pb-safe bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-5">
          {MOBILE_NAV.map((item) => {
            const Icon = item.icon;
            const active =
              (nav === item.key && !selectedJob && !selectedProperty) ||
              (item.key === 'properties' && Boolean(selectedProperty));
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => navigateTo(item.key)}
                className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
                  active ? 'text-blue-700' : 'text-slate-500'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span>{item.shortLabel}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </ErrorBoundary>
  );
}
