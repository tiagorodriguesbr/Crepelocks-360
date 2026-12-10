import React, { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  AlertCircle,
  BarChart3,
  BookOpen,
  Building2,
  Calculator,
  CheckSquare,
  ChefHat,
  ClipboardList,
  CreditCard,
  Database,
  FileSpreadsheet,
  FolderCog,
  History,
  Layers,
  LayoutDashboard,
  LineChart,
  LogOut,
  Menu,
  Moon,
  Package,
  Percent,
  Plus,
  Scale,
  Shield,
  Store,
  Sun,
  Table2,
  Truck,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginScreen } from './components/LoginScreen';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { QuickStoreModal } from './components/QuickStoreModal';
import { auth, signOutSession } from './lib/firebase';
import {
  canAdminModule,
  canEditModule,
  canViewModule,
  getAccessibleStores,
  isEffectiveFullAdmin,
} from './lib/rbac';
import { DEFAULT_CMV_SETTINGS, DEFAULT_STORES_SEED } from './lib/seedCatalogs';
import {
  subscribeCollectionList,
  subscribeUserDoc,
  syncOrBootstrapUserProfile,
} from './lib/unifiedStore';
import {
  ROLE_LABELS,
  type AuditLogRecord,
  type ChecklistTask,
  type CmvCategoryRecord,
  type CmvSettingsRecord,
  type IngredientRecord,
  type InventoryItemRecord,
  type InventoryPeriodRecord,
  type InvoiceRecord,
  type ModuleId,
  type MonthlySalesRecord,
  type ProductRecipeRecord,
  type StockValuationItemRecord,
  type StorePayment,
  type StoreUnit,
  type SubRecipeRecord,
  type UserInvite,
  type UserProfile,
} from './types/unified';
import { CmvEngineeringView, type CmvTab } from './views/CmvEngineeringView';
import { ExecutiveNetworkView, type ExecSubTab } from './views/ExecutiveNetworkView';
import { GovernanceAdminView, type AdminTab } from './views/GovernanceAdminView';
import { InvoicesView } from './views/InvoicesView';
import { StoreOperationsView, type OpsSubTab } from './views/StoreOperationsView';

interface NavSubTabItem {
  id: string;
  label: string;
  subtitle?: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface NavSystemItem {
  id: ModuleId;
  label: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  subTabs: NavSubTabItem[];
}

const SYSTEM_NAV: NavSystemItem[] = [
  {
    id: 'executive',
    label: 'Gestão Crepelocks',
    subtitle: 'Faturamento, Unidades & Custos',
    icon: LayoutDashboard,
    subTabs: [
      { id: 'revenue', label: 'Faturamento & Canais', icon: BarChart3 },
      { id: 'unit_performance', label: 'Desempenho por Unidade', icon: Building2 },
      { id: 'overview', label: 'Visão Geral', icon: LayoutDashboard },
      { id: 'quotes', label: 'Planilha de Custos', icon: Table2 },
      { id: 'cost_charts', label: 'Gráficos de Custos', icon: LineChart },
      { id: 'activity_logs', label: 'Logs de Atividade', icon: Activity },
    ],
  },
  {
    id: 'invoices',
    label: 'Contas a Pagar',
    subtitle: 'Planilha Fiscal por Loja',
    icon: FileSpreadsheet,
    subTabs: [],
  },
  {
    id: 'store_ops',
    label: 'Gestão Urca',
    subtitle: 'Operação Diária & Inventário',
    icon: Store,
    subTabs: [
      { id: 'overview', label: 'Visão Geral', icon: LayoutDashboard },
      { id: 'checklist', label: 'Checklist', icon: CheckSquare },
      { id: 'payments', label: 'Pagamentos', icon: CreditCard },
      { id: 'inventory', label: 'Inventário', icon: Package },
      { id: 'valuation', label: 'Compra de Estoque', icon: Calculator },
      { id: 'reports', label: 'Relatórios', icon: BarChart3 },
      { id: 'store_audit', label: 'Auditoria', icon: History },
      { id: 'store_team', label: 'Equipe', icon: Users },
    ],
  },
  {
    id: 'cmv',
    label: 'Crepelocks Precificação',
    subtitle: 'Delivery, Loja, Express & Fichas',
    icon: ChefHat,
    subTabs: [
      { id: 'pricing_delivery', label: 'Precificação Delivery', subtitle: 'iFood & Taxas', icon: Truck },
      { id: 'pricing_store', label: 'Precificação Loja', subtitle: 'Salão & Balcão', icon: Store },
      { id: 'pricing_express', label: 'Precificação Express', subtitle: 'Totem & Rápido', icon: Zap },
      { id: 'markup', label: 'Markup', subtitle: '4 Cards de Uso', icon: Percent },
      { id: 'products', label: 'Fichas Técnicas', subtitle: 'Loja, Delivery & Express', icon: BookOpen },
      { id: 'subrecipes', label: 'Cálculo de Receitas', subtitle: 'Bases, Recheios & Molhos', icon: Scale },
      { id: 'ingredients', label: 'Base de Custos', subtitle: 'Preço por Kg / Unidade', icon: ClipboardList },
      { id: 'categories_rep', label: 'Categorias & Replicação', subtitle: 'Gestão Multi-Loja', icon: FolderCog },
    ],
  },
  {
    id: 'governance',
    label: 'Administração',
    subtitle: 'Rede, Usuários & Importador',
    icon: Shield,
    subTabs: [
      { id: 'users', label: 'Usuários & Permissões', icon: Users },
      { id: 'stores', label: 'Lojas da Rede', icon: Building2 },
      { id: 'migration', label: 'Importador JSON & Excel', icon: Database },
      { id: 'audit', label: 'Auditoria Unificada', icon: History },
    ],
  },
];

function CrepelocksApp() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [activeModule, setActiveModule] = useState<ModuleId>('executive');
  const [activeSubTabs, setActiveSubTabs] = useState<Record<ModuleId, string>>({
    executive: 'revenue',
    invoices: DEFAULT_STORES_SEED[0]?.id || 'all',
    store_ops: 'overview',
    cmv: 'pricing_delivery',
    governance: 'users',
  });
  const [selectedStoreId, setSelectedStoreId] = useState<string>('all');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('crepelocks360_theme') === 'dark';
  });
  const [hasPersistedStores, setHasPersistedStores] = useState(false);
  const [storeModalState, setStoreModalState] = useState<{
    open: boolean;
    store: StoreUnit | null;
  }>({ open: false, store: null });

  const openStoreModal = (store?: StoreUnit) =>
    setStoreModalState({ open: true, store: store || null });

  const navigateToSubTab = (mod: ModuleId, subId: string, closeDrawer = false) => {
    setActiveModule(mod);
    setActiveSubTabs((prev) => ({ ...prev, [mod]: subId }));
    if (closeDrawer) setMobileMenuOpen(false);
  };

  // Domain Collections
  const [stores, setStores] = useState<StoreUnit[]>(DEFAULT_STORES_SEED);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [monthlySales, setMonthlySales] = useState<MonthlySalesRecord[]>([]);
  const [ingredients, setIngredients] = useState<IngredientRecord[]>([]);
  const [subRecipes, setSubRecipes] = useState<SubRecipeRecord[]>([]);
  const [products, setProducts] = useState<ProductRecipeRecord[]>([]);
  const [cmvSettingsList, setCmvSettingsList] = useState<CmvSettingsRecord[]>([]);
  const [cmvCategories, setCmvCategories] = useState<CmvCategoryRecord[]>([]);
  const [tasks, setTasks] = useState<ChecklistTask[]>([]);
  const [payments, setPayments] = useState<StorePayment[]>([]);
  const [inventoryPeriods, setInventoryPeriods] = useState<InventoryPeriodRecord[]>([]);
  const [inventoryItems, setInventoryItems] = useState<InventoryItemRecord[]>([]);
  const [stockValuations, setStockValuations] = useState<StockValuationItemRecord[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [invites, setInvites] = useState<UserInvite[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem('crepelocks360_theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('crepelocks360_theme', 'light');
    }
  }, [darkMode]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser);
      if (fbUser) {
        try {
          const profile = await syncOrBootstrapUserProfile(fbUser);
          setCurrentUser(profile);
        } catch (err) {
          console.error(err);
        }
      } else {
        setCurrentUser(null);
      }
      setAuthReady(true);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!firebaseUser) return;
    return subscribeUserDoc(firebaseUser.uid, (profile) => {
      if (profile) setCurrentUser(profile);
    });
  }, [firebaseUser]);

  const isActiveSession = Boolean(currentUser && currentUser.active);
  const isFullAdmin = isEffectiveFullAdmin(currentUser);

  useEffect(() => {
    if (!authReady || !firebaseUser || !isActiveSession || !currentUser) return;

    const needsStoreScope = !isFullAdmin && !currentUser.allStores;
    const scopedIds = currentUser.allowedStoreIds || [];
    const idScope = needsStoreScope ? { field: 'id' as const, ids: scopedIds } : undefined;
    const storeIdScope = needsStoreScope
      ? { field: 'storeId' as const, ids: scopedIds }
      : undefined;

    const unsubs: Array<() => void> = [
      subscribeCollectionList<StoreUnit>(
        'stores',
        (rows) => {
          if (rows.length > 0) {
            setStores(rows);
            setHasPersistedStores(true);
          }
        },
        100,
        undefined,
        idScope,
      ),
    ];

    if (canViewModule(currentUser, 'invoices') || canViewModule(currentUser, 'executive')) {
      unsubs.push(
        subscribeCollectionList<InvoiceRecord>(
          'invoices',
          setInvoices,
          500,
          undefined,
          storeIdScope,
        ),
        subscribeCollectionList<MonthlySalesRecord>(
          'monthly_sales',
          setMonthlySales,
          400,
          undefined,
          storeIdScope,
        ),
      );
    }

    if (canViewModule(currentUser, 'cmv') || canViewModule(currentUser, 'executive')) {
      unsubs.push(
        subscribeCollectionList<IngredientRecord>('ingredients', setIngredients, 500),
        subscribeCollectionList<SubRecipeRecord>('subrecipes', setSubRecipes, 200),
        subscribeCollectionList<ProductRecipeRecord>('products', setProducts, 500),
        subscribeCollectionList<CmvSettingsRecord>('cmv_settings', setCmvSettingsList, 10),
        subscribeCollectionList<CmvCategoryRecord>('cmv_categories', setCmvCategories, 100),
      );
    }

    if (canViewModule(currentUser, 'store_ops')) {
      unsubs.push(
        subscribeCollectionList<ChecklistTask>(
          'tasks',
          setTasks,
          400,
          undefined,
          storeIdScope,
        ),
        subscribeCollectionList<StorePayment>(
          'payments',
          setPayments,
          400,
          undefined,
          storeIdScope,
        ),
        subscribeCollectionList<InventoryPeriodRecord>(
          'inventory_periods',
          setInventoryPeriods,
          200,
          undefined,
          storeIdScope,
        ),
        subscribeCollectionList<InventoryItemRecord>(
          'inventory_items',
          setInventoryItems,
          500,
          undefined,
          storeIdScope,
        ),
        subscribeCollectionList<StockValuationItemRecord>(
          'stock_valuations',
          setStockValuations,
          500,
          undefined,
          storeIdScope,
        ),
      );
    }

    if (isFullAdmin || canViewModule(currentUser, 'governance')) {
      unsubs.push(
        subscribeCollectionList<UserProfile>('users', setUsers, 200),
        subscribeCollectionList<UserInvite>('user_invites', setInvites, 200),
        subscribeCollectionList<AuditLogRecord>(
          'audit_logs',
          setAuditLogs,
          200,
          'timestamp',
        ),
      );
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, firebaseUser, isActiveSession, isFullAdmin, currentUser]);

  const accessibleModules = useMemo(
    () => SYSTEM_NAV.filter((item) => canViewModule(currentUser, item.id)),
    [currentUser],
  );

  const accessibleStores = useMemo(
    () => getAccessibleStores(currentUser, stores),
    [currentUser, stores],
  );

  const invoiceDynamicSubTabs: NavSubTabItem[] = useMemo(() => {
    const perStore = accessibleStores.map((s) => ({
      id: s.id,
      label: s.name,
      subtitle: s.active ? s.tag : `${s.tag} · Encerrada`,
      icon: Store,
    }));
    return [
      ...perStore,
      {
        id: 'all',
        label: 'Todas as Lojas',
        subtitle: `${invoices.length} boletos/NFs`,
        icon: Layers,
      },
    ];
  }, [accessibleStores, invoices.length]);

  useEffect(() => {
    if (
      invoiceDynamicSubTabs.length > 0 &&
      !invoiceDynamicSubTabs.some((t) => t.id === activeSubTabs.invoices)
    ) {
      setActiveSubTabs((prev) => ({
        ...prev,
        invoices: invoiceDynamicSubTabs[0].id,
      }));
    }
  }, [invoiceDynamicSubTabs, activeSubTabs.invoices]);

  useEffect(() => {
    if (
      accessibleModules.length > 0 &&
      !accessibleModules.some((m) => m.id === activeModule)
    ) {
      setActiveModule(accessibleModules[0].id);
    }
  }, [accessibleModules, activeModule]);

  useEffect(() => {
    if (
      !isFullAdmin &&
      currentUser &&
      !currentUser.allStores &&
      accessibleStores.length > 0 &&
      selectedStoreId === 'all'
    ) {
      setSelectedStoreId(accessibleStores[0].id);
    }
  }, [isFullAdmin, currentUser, accessibleStores, selectedStoreId]);

  const pendingChecklistCount = useMemo(() => {
    const scopeId =
      selectedStoreId === 'all'
        ? accessibleStores.find((s) => s.id === 'urca')?.id || accessibleStores[0]?.id
        : selectedStoreId;
    return tasks.filter(
      (t) => (!scopeId || t.storeId === scopeId) && t.status !== 'concluida',
    ).length;
  }, [tasks, selectedStoreId, accessibleStores]);

  const cmvSettings = cmvSettingsList[0] || DEFAULT_CMV_SETTINGS;

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6F8F6] dark:bg-[#0B120D]">
        <div className="text-sm font-medium text-slate-600 dark:text-slate-300">
          Carregando Crepelocks 360...
        </div>
      </div>
    );
  }

  if (!firebaseUser || !currentUser) {
    return <LoginScreen />;
  }

  if (!currentUser.active) {
    return (
      <LoginScreen
        disabledAccountMessage={`A conta ${currentUser.email} está temporariamente desabilitada ou aguardando aprovação de um Sócio/Diretor.`}
        onSignOutDisabled={signOutSession}
      />
    );
  }

  const activeNavMeta =
    SYSTEM_NAV.find((i) => i.id === activeModule) || SYSTEM_NAV[0];
  const displayedSubTabs =
    activeModule === 'invoices' ? invoiceDynamicSubTabs : activeNavMeta.subTabs;
  const currentSubTabMeta =
    displayedSubTabs.find((s) => s.id === activeSubTabs[activeModule]) ||
    displayedSubTabs[0] || { id: 'all', label: activeNavMeta.label, icon: Store };

  const renderSidebarNav = (isMobile: boolean) => (
    <nav className="flex-1 space-y-1 overflow-y-auto p-3">
      <div className="px-2.5 pb-2 pt-1">
        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
          {activeModule === 'invoices' ? 'Contas por Loja' : `Módulos — ${activeNavMeta.label}`}
        </p>
        <p className="mt-0.5 truncate text-[11px] text-slate-500">
          {activeNavMeta.subtitle}
        </p>
      </div>

      {displayedSubTabs.map((sub) => {
        const SubIcon = sub.icon;
        const subActive = activeSubTabs[activeModule] === sub.id;
        const showChecklistBadge =
          activeModule === 'store_ops' &&
          sub.id === 'checklist' &&
          pendingChecklistCount > 0;
        const invoiceBadgeCount =
          activeModule === 'invoices' && sub.id !== 'all'
            ? invoices.filter((i) => i.storeId === sub.id).length
            : 0;

        return (
          <button
            key={sub.id}
            type="button"
            onClick={() => navigateToSubTab(activeModule, sub.id, isMobile)}
            className={`flex w-full items-center justify-between gap-2.5 rounded-lg px-3 py-2.5 text-left transition ${
              subActive
                ? 'bg-[#193920] text-white shadow-sm'
                : 'text-slate-700 hover:bg-[#F6F8F6] hover:text-slate-900 dark:text-slate-200 dark:hover:bg-[#18261B]'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <SubIcon
                className={`h-4 w-4 shrink-0 ${
                  subActive ? 'text-white' : 'text-slate-400 dark:text-slate-400'
                }`}
              />
              <div className="min-w-0">
                <span className="block truncate text-xs font-semibold">
                  {sub.label}
                </span>
                {sub.subtitle && (
                  <span
                    className={`block truncate text-[10px] ${
                      subActive ? 'text-emerald-100/85' : 'text-slate-400'
                    }`}
                  >
                    {sub.subtitle}
                  </span>
                )}
              </div>
            </div>
            {showChecklistBadge && (
              <span
                className={`font-mono text-[11px] font-bold tabular-nums ${
                  subActive
                    ? 'text-emerald-200'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {pendingChecklistCount}
              </span>
            )}
            {invoiceBadgeCount > 0 && (
              <span
                className={`font-mono text-[11px] font-bold tabular-nums ${
                  subActive
                    ? 'text-emerald-200'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {invoiceBadgeCount}
              </span>
            )}
          </button>
        );
      })}

      {isFullAdmin && (
        <div className="mt-3 border-t border-[#E2E7E2] pt-3 dark:border-[#223125]">
          <button
            type="button"
            onClick={() => {
              const contextStore =
                activeModule === 'invoices' && activeSubTabs.invoices !== 'all'
                  ? stores.find((s) => s.id === activeSubTabs.invoices)
                  : selectedStoreId !== 'all'
                    ? stores.find((s) => s.id === selectedStoreId)
                    : undefined;
              openStoreModal(contextStore);
              if (isMobile) setMobileMenuOpen(false);
            }}
            className="flex w-full items-center gap-2 rounded-lg border border-dashed border-[#193920]/40 bg-[#F6F8F6] px-3 py-2 text-left text-xs font-semibold text-[#193920] hover:bg-[#EBF3EC] dark:border-emerald-800 dark:bg-[#0B120D] dark:text-emerald-300"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Criar ou Editar Loja</span>
          </button>
        </div>
      )}
    </nav>
  );

  return (
    <div className="flex min-h-screen bg-[#F6F8F6] text-slate-900 dark:bg-[#0B120D] dark:text-slate-100">
      {/* Clean Contextual Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-[#E2E7E2] bg-white lg:flex dark:border-[#223125] dark:bg-[#121C14]">
        <div className="flex items-center gap-3 border-b border-[#E2E7E2] px-5 py-4 dark:border-[#223125]">
          <img
            src="/assets/aistudio/LOGO__3feb9f85.png"
            alt="Logo Crepelocks"
            referrerPolicy="no-referrer"
            className="h-10 w-10 shrink-0 rounded-full object-cover"
          />
          <div className="min-w-0">
            <span className="block truncate font-display text-base font-bold text-slate-900 dark:text-slate-100">
              Crepelocks 360
            </span>
            <span className="block truncate text-[11px] text-slate-500">
              {activeNavMeta.label}
            </span>
          </div>
        </div>

        {renderSidebarNav(false)}

        <div className="border-t border-[#E2E7E2] p-4 dark:border-[#223125]">
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
              {currentUser.name}
            </p>
            <p className="truncate text-[11px] text-slate-500">
              {ROLE_LABELS[currentUser.role]}
              {isFullAdmin &&
              currentUser.role !== 'socio' &&
              currentUser.role !== 'diretor'
                ? ' · Acesso Total'
                : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={signOutSession}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-[#E2E7E2] py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-[#223125] dark:text-slate-300 dark:hover:bg-[#18261B]"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sair
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex w-72 flex-col bg-white p-3 dark:bg-[#121C14]">
            <div className="flex items-center justify-between border-b border-[#E2E7E2] px-2 pb-3 dark:border-[#223125]">
              <div className="flex items-center gap-2.5">
                <img
                  src="/assets/aistudio/LOGO__3feb9f85.png"
                  alt="Logo Crepelocks"
                  referrerPolicy="no-referrer"
                  className="h-8 w-8 rounded-full object-cover"
                />
                <div>
                  <span className="block font-display text-sm font-bold">
                    Crepelocks 360
                  </span>
                  <span className="block text-[10px] text-slate-500">
                    {activeNavMeta.label}
                  </span>
                </div>
              </div>
              <button type="button" onClick={() => setMobileMenuOpen(false)}>
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Mobile System Switcher */}
            <div className="mt-3 grid grid-cols-1 gap-1 border-b border-[#E2E7E2] pb-3 dark:border-[#223125]">
              {accessibleModules.map((mod) => {
                const MIcon = mod.icon;
                const active = mod.id === activeModule;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => setActiveModule(mod.id)}
                    className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold whitespace-nowrap ${
                      active
                        ? 'bg-[#193920] text-white'
                        : 'bg-[#F6F8F6] text-slate-700 dark:bg-[#0B120D] dark:text-slate-300'
                    }`}
                  >
                    <MIcon className="h-3.5 w-3.5 shrink-0" />
                    {mod.label}
                  </button>
                );
              })}
            </div>

            {renderSidebarNav(true)}

            <div className="border-t border-[#E2E7E2] p-3 dark:border-[#223125]">
              <button
                type="button"
                onClick={signOutSession}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#E2E7E2] py-2 text-xs font-medium dark:border-[#223125]"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sair
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-[#E2E7E2] bg-white/95 backdrop-blur dark:border-[#223125] dark:bg-[#121C14]/95">
          {/* Top Bar: 5 Systems Switcher + Global Store Selector + Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-2.5">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Abrir menu"
                className="rounded-lg border border-[#E2E7E2] p-2 lg:hidden dark:border-[#223125]"
              >
                <Menu className="h-4 w-4" />
              </button>

              {/* Horizontal 5-System Switcher */}
              <div className="flex items-center gap-1.5 overflow-x-auto py-0.5">
                {accessibleModules.map((mod) => {
                  const Icon = mod.icon;
                  const active = mod.id === activeModule;
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      onClick={() => setActiveModule(mod.id)}
                      className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition ${
                        active
                          ? 'bg-[#193920] text-white shadow-sm'
                          : 'border border-[#E2E7E2] bg-[#F6F8F6] text-slate-700 hover:bg-slate-100 dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-300 dark:hover:bg-[#18261B]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span>{mod.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <div className="flex items-center gap-2 rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-2.5 py-1.5 dark:border-[#223125] dark:bg-[#0B120D]">
                <Building2 className="h-3.5 w-3.5 text-[#193920] dark:text-emerald-400" />
                <select
                  value={selectedStoreId}
                  onChange={(e) => setSelectedStoreId(e.target.value)}
                  className="bg-transparent text-xs font-medium text-slate-800 outline-none dark:text-slate-200"
                >
                  {(isFullAdmin || currentUser.allStores) && (
                    <option value="all">Todas as Lojas</option>
                  )}
                  {accessibleStores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <PWAInstallButton />

              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                aria-label="Alternar tema claro/escuro"
                className="rounded-lg border border-[#E2E7E2] bg-white p-2 text-slate-600 hover:text-slate-900 dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-300"
              >
                {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {/* Slim Breadcrumb Strip */}
          <div className="flex items-center justify-between border-t border-[#E2E7E2]/70 bg-[#F6F8F6]/70 px-6 py-1.5 text-xs dark:border-[#223125] dark:bg-[#0B120D]/60">
            <div className="flex items-center gap-2 text-slate-500 min-w-0">
              <span className="font-semibold text-[#193920] dark:text-emerald-400">
                {activeNavMeta.label}
              </span>
              <span aria-hidden="true">/</span>
              <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                {currentSubTabMeta.label}
              </span>
            </div>
            <span className="hidden sm:inline text-[11px] text-slate-400">
              {selectedStoreId === 'all'
                ? `${accessibleStores.length} lojas no escopo`
                : stores.find((s) => s.id === selectedStoreId)?.name || selectedStoreId}
            </span>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1480px] flex-1 p-5 sm:p-6">
          {accessibleModules.length === 0 ? (
            <div className="rounded-xl border border-[#E2E7E2] bg-white p-10 text-center dark:border-[#223125] dark:bg-[#121C14]">
              <AlertCircle className="mx-auto h-8 w-8 text-amber-600" />
              <p className="mt-3 font-display text-base font-semibold">
                Nenhum módulo liberado para este usuário
              </p>
              <p className="mt-2 text-sm text-slate-500">
                Solicite a um Sócio ou Diretor a liberação de módulos na aba Administração.
              </p>
            </div>
          ) : (
            <>
              {activeModule === 'executive' && (
                <ExecutiveNetworkView
                  stores={accessibleStores}
                  selectedStoreId={selectedStoreId}
                  monthlySales={monthlySales}
                  ingredients={ingredients}
                  cmvCategories={cmvCategories}
                  auditLogs={auditLogs}
                  currentUser={currentUser}
                  canEdit={canEditModule(currentUser, 'executive')}
                  canAdmin={canAdminModule(currentUser, 'executive')}
                  isFullAdmin={isFullAdmin}
                  activeSubTab={activeSubTabs.executive as ExecSubTab}
                  onSubTabChange={(sub) =>
                    setActiveSubTabs((prev) => ({ ...prev, executive: sub }))
                  }
                  onOpenStoreModal={openStoreModal}
                />
              )}

              {activeModule === 'invoices' && (
                <InvoicesView
                  stores={accessibleStores}
                  selectedStoreId={selectedStoreId}
                  invoices={invoices}
                  currentUser={currentUser}
                  canEdit={canEditModule(currentUser, 'invoices')}
                  canAdmin={canAdminModule(currentUser, 'invoices')}
                  isFullAdmin={isFullAdmin}
                  activeStoreTab={activeSubTabs.invoices}
                  onStoreTabChange={(storeTabId) =>
                    setActiveSubTabs((prev) => ({ ...prev, invoices: storeTabId }))
                  }
                  onOpenStoreModal={openStoreModal}
                />
              )}

              {activeModule === 'store_ops' && (
                <StoreOperationsView
                  stores={accessibleStores}
                  selectedStoreId={selectedStoreId}
                  tasks={tasks}
                  payments={payments}
                  inventoryPeriods={inventoryPeriods}
                  inventoryItems={inventoryItems}
                  stockValuations={stockValuations}
                  cmvCategories={cmvCategories}
                  users={users}
                  auditLogs={auditLogs}
                  currentUser={currentUser}
                  canEdit={canEditModule(currentUser, 'store_ops')}
                  canAdmin={canAdminModule(currentUser, 'store_ops')}
                  isFullAdmin={isFullAdmin}
                  activeSubTab={activeSubTabs.store_ops as OpsSubTab}
                  onSubTabChange={(sub) =>
                    setActiveSubTabs((prev) => ({ ...prev, store_ops: sub }))
                  }
                  onOpenStoreModal={openStoreModal}
                />
              )}

              {activeModule === 'cmv' && (
                <CmvEngineeringView
                  stores={accessibleStores}
                  selectedStoreId={selectedStoreId}
                  ingredients={ingredients}
                  subRecipes={subRecipes}
                  products={products}
                  cmvSettings={cmvSettings}
                  cmvCategories={cmvCategories}
                  currentUser={currentUser}
                  canEdit={canEditModule(currentUser, 'cmv')}
                  canAdmin={canAdminModule(currentUser, 'cmv')}
                  isFullAdmin={isFullAdmin}
                  activeSubTab={activeSubTabs.cmv as CmvTab}
                  onSubTabChange={(sub) =>
                    setActiveSubTabs((prev) => ({ ...prev, cmv: sub }))
                  }
                  onOpenStoreModal={openStoreModal}
                />
              )}

              {activeModule === 'governance' && (
                <GovernanceAdminView
                  stores={stores}
                  users={users}
                  invites={invites}
                  auditLogs={auditLogs}
                  currentUser={currentUser}
                  activeSubTab={activeSubTabs.governance as AdminTab}
                  onSubTabChange={(sub) =>
                    setActiveSubTabs((prev) => ({ ...prev, governance: sub }))
                  }
                  onOpenStoreModal={openStoreModal}
                  snapshot={{
                    stores,
                    invoices,
                    monthlySales,
                    ingredients,
                    subRecipes,
                    products,
                    cmvSettings,
                    cmvCategories,
                    tasks,
                    payments,
                    inventoryPeriods,
                    inventoryItems,
                    stockValuations,
                    users,
                    invites,
                    auditLogs,
                  }}
                />
              )}
            </>
          )}
        </main>
      </div>

      <QuickStoreModal
        open={storeModalState.open}
        onClose={() => setStoreModalState({ open: false, store: null })}
        stores={stores}
        initialStore={storeModalState.store}
        hasPersistedStores={hasPersistedStores}
        onStoresPersisted={() => setHasPersistedStores(true)}
        currentUser={currentUser}
        sourceModule={activeModule}
        onStoreSaved={(saved) => {
          if (activeModule === 'invoices') {
            setActiveSubTabs((prev) => ({ ...prev, invoices: saved.id }));
          }
        }}
      />

      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <CrepelocksApp />
    </ErrorBoundary>
  );
}
