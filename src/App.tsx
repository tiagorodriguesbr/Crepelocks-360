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
  ChevronDown,
  ChevronRight,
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
import { ActionToastHost } from './components/ActionToastHost';
import { ConfirmActionDialog } from './components/ConfirmActionDialog';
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
    label: 'Gestão de Lojas',
    subtitle: 'Operação por Unidade & Estoque',
    icon: Store,
    subTabs: [
      { id: 'overview', label: 'Visão Geral', icon: LayoutDashboard },
      { id: 'checklist', label: 'Checklist', icon: CheckSquare },
      { id: 'payments', label: 'Pagamentos', icon: CreditCard },
      { id: 'inventory', label: 'Inventário', icon: Package },
      { id: 'valuation', label: 'Compra de Estoque', icon: Calculator },
      { id: 'reports', label: 'Relatórios', icon: BarChart3 },
      { id: 'store_audit', label: 'Auditoria', icon: History },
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
  const [authError, setAuthError] = useState<string | null>(null);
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
  const [activeOpsStoreId, setActiveOpsStoreId] = useState<string>('urca');
  const [expandedOpsStores, setExpandedOpsStores] = useState<Record<string, boolean>>({
    urca: true,
  });
  const [activeUnitPerfStoreId, setActiveUnitPerfStoreId] = useState<string>('all');
  const [expandedUnitPerf, setExpandedUnitPerf] = useState<boolean>(true);
  const [activeCmvStoreByTab, setActiveCmvStoreByTab] = useState<{
    pricing_delivery: string;
    pricing_store: string;
    pricing_express: string;
  }>({
    pricing_delivery: 'all',
    pricing_store: 'all',
    pricing_express: 'all',
  });
  const [expandedCmvTrees, setExpandedCmvTrees] = useState<{
    pricing_delivery: boolean;
    pricing_store: boolean;
    pricing_express: boolean;
  }>({
    pricing_delivery: true,
    pricing_store: true,
    pricing_express: true,
  });
  const [manualValuationStores, setManualValuationStores] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const saved = localStorage.getItem('crepelocks360_val_stores');
      return saved ? (JSON.parse(saved) as string[]) : [];
    } catch {
      return [];
    }
  });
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
        setAuthError(null);
        try {
          const profile = await syncOrBootstrapUserProfile(fbUser);
          setCurrentUser(profile);
        } catch (err) {
          console.error(err);
          setCurrentUser(null);
          setAuthError(
            err instanceof Error
              ? err.message
              : 'Não foi possível carregar seu perfil de acesso.',
          );
          await signOutSession().catch(() => {});
        }
      } else {
        setCurrentUser(null);
      }
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const firebaseUid = firebaseUser?.uid || '';

  useEffect(() => {
    if (!authReady || !firebaseUid || !currentUser) return;
    return subscribeUserDoc(firebaseUid, (profile) => {
      if (!profile) return;
      setCurrentUser((prev) => {
        if (prev && JSON.stringify(prev) === JSON.stringify(profile)) return prev;
        return profile;
      });
    });
  }, [authReady, firebaseUid, Boolean(currentUser)]);

  const isActiveSession = Boolean(currentUser && currentUser.active);
  const isFullAdmin = isEffectiveFullAdmin(currentUser);
  const userScopeKey = currentUser
    ? `${currentUser.uid}|${currentUser.active}|${currentUser.role}|${currentUser.allStores}|${currentUser.fullAccessEnabled}|${(currentUser.allowedStoreIds || []).join(',')}|${JSON.stringify(currentUser.modulePermissions || {})}`
    : '';

  useEffect(() => {
    if (!authReady || !firebaseUid || !isActiveSession || !currentUser) return;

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
        200,
        undefined,
        idScope,
      ),
    ];

    if (canViewModule(currentUser, 'invoices') || canViewModule(currentUser, 'executive')) {
      unsubs.push(
        subscribeCollectionList<InvoiceRecord>(
          'invoices',
          setInvoices,
          1000,
          undefined,
          storeIdScope,
        ),
        subscribeCollectionList<MonthlySalesRecord>(
          'monthly_sales',
          setMonthlySales,
          2000,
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
          1000,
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
  }, [authReady, firebaseUid, isActiveSession, isFullAdmin, userScopeKey]);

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
      accessibleStores.length > 0
    ) {
      const firstId = accessibleStores[0].id;
      if (selectedStoreId === 'all') setSelectedStoreId(firstId);
      if (activeUnitPerfStoreId === 'all') setActiveUnitPerfStoreId(firstId);
      if (
        activeCmvStoreByTab.pricing_delivery === 'all' ||
        activeCmvStoreByTab.pricing_store === 'all' ||
        activeCmvStoreByTab.pricing_express === 'all'
      ) {
        setActiveCmvStoreByTab((prev) => ({
          pricing_delivery:
            prev.pricing_delivery === 'all' ? firstId : prev.pricing_delivery,
          pricing_store: prev.pricing_store === 'all' ? firstId : prev.pricing_store,
          pricing_express: prev.pricing_express === 'all' ? firstId : prev.pricing_express,
        }));
      }
    }
  }, [
    isFullAdmin,
    currentUser,
    accessibleStores,
    selectedStoreId,
    activeUnitPerfStoreId,
    activeCmvStoreByTab,
  ]);

  useEffect(() => {
    if (accessibleStores.length === 0) return;
    if (selectedStoreId !== 'all' && accessibleStores.some((s) => s.id === selectedStoreId)) {
      setActiveOpsStoreId(selectedStoreId);
      setExpandedOpsStores((prev) => ({ ...prev, [selectedStoreId]: true }));
      return;
    }
    if (!accessibleStores.some((s) => s.id === activeOpsStoreId)) {
      const fallback = accessibleStores.find((s) => s.id === 'urca')?.id || accessibleStores[0].id;
      setActiveOpsStoreId(fallback);
      setExpandedOpsStores((prev) => ({ ...prev, [fallback]: true }));
    }
  }, [accessibleStores, selectedStoreId, activeOpsStoreId]);

  const isValuationEnabledForStore = (storeId: string): boolean =>
    storeId === 'urca' ||
    manualValuationStores.includes(storeId) ||
    stockValuations.some((v) => v.storeId === storeId);

  const enableValuationForStore = (storeId: string, closeDrawer = false) => {
    setManualValuationStores((prev) => {
      if (prev.includes(storeId)) return prev;
      const next = [...prev, storeId];
      try {
        localStorage.setItem('crepelocks360_val_stores', JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
    setActiveOpsStoreId(storeId);
    setExpandedOpsStores((prev) => ({ ...prev, [storeId]: true }));
    navigateToSubTab('store_ops', 'valuation', closeDrawer);
  };

  useEffect(() => {
    if (
      activeSubTabs.store_ops === 'valuation' &&
      !isValuationEnabledForStore(activeOpsStoreId)
    ) {
      setActiveSubTabs((prev) => ({ ...prev, store_ops: 'overview' }));
    }
  }, [activeOpsStoreId, activeSubTabs.store_ops, stockValuations, manualValuationStores]);

  const cmvSettings = cmvSettingsList[0] || DEFAULT_CMV_SETTINGS;
  const activeOpsStoreMeta = accessibleStores.find((s) => s.id === activeOpsStoreId);
  const hasSidebarStoreTree =
    activeModule === 'invoices' ||
    activeModule === 'store_ops' ||
    (activeModule === 'executive' && activeSubTabs.executive === 'unit_performance') ||
    (activeModule === 'cmv' &&
      (activeSubTabs.cmv === 'pricing_delivery' ||
        activeSubTabs.cmv === 'pricing_store' ||
        activeSubTabs.cmv === 'pricing_express'));

  const activeContextStoreLabel = useMemo(() => {
    if (activeModule === 'store_ops') {
      return activeOpsStoreMeta?.name || activeOpsStoreId;
    }
    if (activeModule === 'invoices') {
      if (activeSubTabs.invoices === 'all') return 'Todas as Lojas';
      return stores.find((s) => s.id === activeSubTabs.invoices)?.name || activeSubTabs.invoices;
    }
    if (activeModule === 'executive' && activeSubTabs.executive === 'unit_performance') {
      if (activeUnitPerfStoreId === 'all') return 'Visão Geral (Todas as Lojas)';
      return stores.find((s) => s.id === activeUnitPerfStoreId)?.name || activeUnitPerfStoreId;
    }
    if (
      activeModule === 'cmv' &&
      (activeSubTabs.cmv === 'pricing_delivery' ||
        activeSubTabs.cmv === 'pricing_store' ||
        activeSubTabs.cmv === 'pricing_express')
    ) {
      const key = activeSubTabs.cmv;
      const storeVal = activeCmvStoreByTab[key];
      if (storeVal === 'all') {
        if (key === 'pricing_delivery') return 'Tabela Base Delivery';
        return key === 'pricing_express' ? 'Tabela Base Express' : 'Tabela Base (Todas)';
      }
      return stores.find((s) => s.id === storeVal)?.name || storeVal;
    }
    return selectedStoreId === 'all'
      ? `${accessibleStores.length} lojas no escopo`
      : stores.find((s) => s.id === selectedStoreId)?.name || selectedStoreId;
  }, [
    activeModule,
    activeOpsStoreMeta,
    activeOpsStoreId,
    activeSubTabs,
    activeUnitPerfStoreId,
    activeCmvStoreByTab,
    selectedStoreId,
    accessibleStores.length,
    stores,
  ]);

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
    return (
      <LoginScreen
        authError={authError}
        onClearAuthError={() => setAuthError(null)}
      />
    );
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
          {activeModule === 'invoices'
            ? 'Contas por Loja'
            : activeModule === 'store_ops'
              ? 'Unidades da Rede'
              : `Módulos — ${activeNavMeta.label}`}
        </p>
        <p className="mt-0.5 truncate text-[11px] text-slate-500">
          {activeNavMeta.subtitle}
        </p>
      </div>

      {activeModule === 'store_ops' ? (
        <div className="space-y-1.5">
          {accessibleStores.map((store) => {
            const isSelectedStore = activeOpsStoreId === store.id;
            const isExpanded = Boolean(expandedOpsStores[store.id]);
            const storePendingTasks = tasks.filter(
              (t) => t.storeId === store.id && t.status !== 'concluida',
            ).length;
            const storeValEnabled = isValuationEnabledForStore(store.id);
            const storeSubItems = activeNavMeta.subTabs.filter(
              (sub) => sub.id !== 'valuation' || storeValEnabled,
            );

            return (
              <div key={store.id} className="rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    if (isSelectedStore) {
                      setExpandedOpsStores((prev) => ({
                        ...prev,
                        [store.id]: !prev[store.id],
                      }));
                    } else {
                      setActiveOpsStoreId(store.id);
                      setExpandedOpsStores((prev) => ({
                        ...prev,
                        [store.id]: true,
                      }));
                    }
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition ${
                    isSelectedStore
                      ? 'bg-[#193920] text-white shadow-sm'
                      : 'text-slate-700 hover:bg-[#F6F8F6] hover:text-slate-900 dark:text-slate-200 dark:hover:bg-[#18261B]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Store
                      className={`h-4 w-4 shrink-0 ${
                        isSelectedStore ? 'text-white' : 'text-slate-400'
                      }`}
                    />
                    <div className="min-w-0">
                      <span className="block truncate text-xs font-semibold">
                        {store.name}
                      </span>
                      <span
                        className={`block truncate text-[10px] ${
                          isSelectedStore ? 'text-emerald-100/85' : 'text-slate-400'
                        }`}
                      >
                        {store.active ? store.tag : `${store.tag} · Encerrada`}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {storePendingTasks > 0 && (
                      <span
                        className={`font-mono text-[10px] font-bold tabular-nums ${
                          isSelectedStore
                            ? 'text-emerald-200'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {storePendingTasks}
                      </span>
                    )}
                    {isExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5 opacity-80" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 opacity-70" />
                    )}
                  </div>
                </button>

                {isExpanded && (
                  <div className="ml-3.5 mt-1 space-y-0.5 border-l border-[#E2E7E2] pl-2.5 dark:border-[#223125]">
                    {storeSubItems.map((sub) => {
                      const SubIcon = sub.icon;
                      const isSubActive =
                        isSelectedStore && activeSubTabs.store_ops === sub.id;
                      const showChecklistCount =
                        sub.id === 'checklist' && storePendingTasks > 0;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => {
                            setActiveOpsStoreId(store.id);
                            setExpandedOpsStores((prev) => ({
                              ...prev,
                              [store.id]: true,
                            }));
                            navigateToSubTab('store_ops', sub.id, isMobile);
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition ${
                            isSubActive
                              ? 'bg-[#EBF3EC] font-semibold text-[#193920] dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'font-medium text-slate-600 hover:bg-[#F6F8F6] hover:text-slate-900 dark:text-slate-300 dark:hover:bg-[#18261B]'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <SubIcon className="h-3.5 w-3.5 shrink-0 opacity-80" />
                            <span className="truncate">{sub.label}</span>
                          </span>
                          {showChecklistCount && (
                            <span className="font-mono text-[10px] font-bold tabular-nums text-amber-700 dark:text-amber-400">
                              {storePendingTasks}
                            </span>
                          )}
                        </button>
                      );
                    })}

                    {!storeValEnabled && canEditModule(currentUser, 'store_ops') && (
                      <button
                        type="button"
                        onClick={() => enableValuationForStore(store.id, isMobile)}
                        className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[11px] font-medium text-[#193920]/80 hover:bg-[#EBF3EC] hover:text-[#193920] dark:text-emerald-400/80 dark:hover:bg-emerald-950/40"
                      >
                        <Plus className="h-3 w-3 shrink-0" />
                        <span className="truncate">Compra de Estoque</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        displayedSubTabs.map((sub) => {
          const SubIcon = sub.icon;
          const subActive = activeSubTabs[activeModule] === sub.id;
          const invoiceBadgeCount =
            activeModule === 'invoices' && sub.id !== 'all'
              ? invoices.filter((i) => i.storeId === sub.id).length
              : 0;

          const isUnitPerfTree =
            activeModule === 'executive' && sub.id === 'unit_performance';
          const isPricingDeliveryTree =
            activeModule === 'cmv' && sub.id === 'pricing_delivery';
          const isPricingStoreTree =
            activeModule === 'cmv' && sub.id === 'pricing_store';
          const isPricingExpressTree =
            activeModule === 'cmv' && sub.id === 'pricing_express';

          if (
            isUnitPerfTree ||
            isPricingDeliveryTree ||
            isPricingStoreTree ||
            isPricingExpressTree
          ) {
            const isExpanded = isUnitPerfTree
              ? expandedUnitPerf
              : isPricingDeliveryTree
                ? expandedCmvTrees.pricing_delivery
                : isPricingStoreTree
                  ? expandedCmvTrees.pricing_store
                  : expandedCmvTrees.pricing_express;

            const activeTreeStoreId = isUnitPerfTree
              ? activeUnitPerfStoreId
              : isPricingDeliveryTree
                ? activeCmvStoreByTab.pricing_delivery
                : isPricingStoreTree
                  ? activeCmvStoreByTab.pricing_store
                  : activeCmvStoreByTab.pricing_express;

            const allLabel = isUnitPerfTree
              ? 'Visão Geral (Todas)'
              : isPricingDeliveryTree
                ? 'Tabela Base Delivery'
                : isPricingExpressTree
                  ? 'Tabela Base Express'
                  : 'Tabela Base (Todas)';

            return (
              <div key={sub.id} className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    if (isUnitPerfTree) {
                      setExpandedUnitPerf((prev) => (subActive ? !prev : true));
                    } else if (isPricingDeliveryTree) {
                      setExpandedCmvTrees((prev) => ({
                        ...prev,
                        pricing_delivery: subActive ? !prev.pricing_delivery : true,
                      }));
                    } else if (isPricingStoreTree) {
                      setExpandedCmvTrees((prev) => ({
                        ...prev,
                        pricing_store: subActive ? !prev.pricing_store : true,
                      }));
                    } else {
                      setExpandedCmvTrees((prev) => ({
                        ...prev,
                        pricing_express: subActive ? !prev.pricing_express : true,
                      }));
                    }
                    navigateToSubTab(activeModule, sub.id, false);
                  }}
                  className={`flex w-full items-center justify-between gap-2.5 rounded-lg px-3 py-2.5 text-left transition ${
                    subActive
                      ? 'bg-[#193920] text-white shadow-sm'
                      : 'text-slate-700 hover:bg-[#F6F8F6] hover:text-slate-900 dark:text-slate-200 dark:hover:bg-[#18261B]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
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
                  {isExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-80" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
                  )}
                </button>

                {isExpanded && (
                  <div className="ml-3.5 space-y-0.5 border-l border-[#E2E7E2] pl-2.5 dark:border-[#223125]">
                    {(isFullAdmin || currentUser.allStores) && (
                      <button
                        type="button"
                        onClick={() => {
                          if (isUnitPerfTree) {
                            setActiveUnitPerfStoreId('all');
                          } else if (isPricingDeliveryTree) {
                            setActiveCmvStoreByTab((prev) => ({
                              ...prev,
                              pricing_delivery: 'all',
                            }));
                          } else if (isPricingStoreTree) {
                            setActiveCmvStoreByTab((prev) => ({
                              ...prev,
                              pricing_store: 'all',
                            }));
                          } else {
                            setActiveCmvStoreByTab((prev) => ({
                              ...prev,
                              pricing_express: 'all',
                            }));
                          }
                          navigateToSubTab(activeModule, sub.id, isMobile);
                        }}
                        className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition ${
                          subActive && activeTreeStoreId === 'all'
                            ? 'bg-[#EBF3EC] font-semibold text-[#193920] dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'font-medium text-slate-600 hover:bg-[#F6F8F6] hover:text-slate-900 dark:text-slate-300 dark:hover:bg-[#18261B]'
                        }`}
                      >
                        <Layers className="h-3.5 w-3.5 shrink-0 opacity-80" />
                        <span className="truncate">{allLabel}</span>
                      </button>
                    )}

                    {accessibleStores.map((st) => {
                      const isStoreActive = subActive && activeTreeStoreId === st.id;
                      return (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => {
                            if (isUnitPerfTree) {
                              setActiveUnitPerfStoreId(st.id);
                            } else if (isPricingDeliveryTree) {
                              setActiveCmvStoreByTab((prev) => ({
                                ...prev,
                                pricing_delivery: st.id,
                              }));
                            } else if (isPricingStoreTree) {
                              setActiveCmvStoreByTab((prev) => ({
                                ...prev,
                                pricing_store: st.id,
                              }));
                            } else {
                              setActiveCmvStoreByTab((prev) => ({
                                ...prev,
                                pricing_express: st.id,
                              }));
                            }
                            navigateToSubTab(activeModule, sub.id, isMobile);
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition ${
                            isStoreActive
                              ? 'bg-[#EBF3EC] font-semibold text-[#193920] dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'font-medium text-slate-600 hover:bg-[#F6F8F6] hover:text-slate-900 dark:text-slate-300 dark:hover:bg-[#18261B]'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <Store className="h-3.5 w-3.5 shrink-0 opacity-75" />
                            <span className="truncate">{st.name}</span>
                          </span>
                          {!st.active && (
                            <span className="text-[9px] font-medium text-slate-400">
                              Enc.
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          }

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
              <div className="flex min-w-0 items-center gap-2.5">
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
        })
      )}

      {isFullAdmin && (
        <div className="mt-3 border-t border-[#E2E7E2] pt-3 dark:border-[#223125]">
          <button
            type="button"
            onClick={() => {
              const contextStore =
                activeModule === 'invoices' && activeSubTabs.invoices !== 'all'
                  ? stores.find((s) => s.id === activeSubTabs.invoices)
                  : activeModule === 'store_ops'
                    ? stores.find((s) => s.id === activeOpsStoreId)
                    : activeModule === 'executive' &&
                        activeSubTabs.executive === 'unit_performance' &&
                        activeUnitPerfStoreId !== 'all'
                      ? stores.find((s) => s.id === activeUnitPerfStoreId)
                      : activeModule === 'cmv' &&
                          (activeSubTabs.cmv === 'pricing_delivery' ||
                            activeSubTabs.cmv === 'pricing_store' ||
                            activeSubTabs.cmv === 'pricing_express') &&
                          activeCmvStoreByTab[activeSubTabs.cmv] !== 'all'
                        ? stores.find(
                            (s) =>
                              s.id ===
                              activeCmvStoreByTab[
                                activeSubTabs.cmv as
                                  | 'pricing_delivery'
                                  | 'pricing_store'
                                  | 'pricing_express'
                              ],
                          )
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
              {!hasSidebarStoreTree && activeModule !== 'governance' && (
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
              )}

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
              {activeModule === 'store_ops' && activeOpsStoreMeta && (
                <>
                  <span aria-hidden="true">/</span>
                  <span className="truncate font-medium text-slate-700 dark:text-slate-300">
                    {activeOpsStoreMeta.name}
                  </span>
                </>
              )}
              <span aria-hidden="true">/</span>
              <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                {currentSubTabMeta.label}
              </span>
              {hasSidebarStoreTree && activeModule !== 'store_ops' && activeModule !== 'invoices' && (
                <>
                  <span aria-hidden="true">/</span>
                  <span className="truncate font-medium text-[#193920] dark:text-emerald-400">
                    {activeContextStoreLabel}
                  </span>
                </>
              )}
            </div>
            <span className="hidden sm:inline text-[11px] text-slate-400">
              {activeContextStoreLabel}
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
                  activeUnitPerfStoreId={activeUnitPerfStoreId}
                  onUnitPerfStoreChange={setActiveUnitPerfStoreId}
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
                  activeStoreId={activeOpsStoreId}
                  onStoreChange={(id) => {
                    setActiveOpsStoreId(id);
                    setExpandedOpsStores((prev) => ({ ...prev, [id]: true }));
                  }}
                  valuationEnabled={isValuationEnabledForStore(activeOpsStoreId)}
                  onEnableValuation={() => enableValuationForStore(activeOpsStoreId)}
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
                  activeStoreId={
                    activeSubTabs.cmv === 'pricing_delivery'
                      ? activeCmvStoreByTab.pricing_delivery
                      : activeSubTabs.cmv === 'pricing_store'
                        ? activeCmvStoreByTab.pricing_store
                        : activeSubTabs.cmv === 'pricing_express'
                          ? activeCmvStoreByTab.pricing_express
                          : undefined
                  }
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
                  onOpenMigrationTab={
                    canViewModule(currentUser, 'governance')
                      ? () => navigateToSubTab('governance', 'migration', false)
                      : undefined
                  }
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
          } else if (activeModule === 'store_ops') {
            setActiveOpsStoreId(saved.id);
            setExpandedOpsStores((prev) => ({ ...prev, [saved.id]: true }));
          } else if (activeModule === 'executive' && activeSubTabs.executive === 'unit_performance') {
            setActiveUnitPerfStoreId(saved.id);
            setExpandedUnitPerf(true);
          } else if (activeModule === 'cmv') {
            if (activeSubTabs.cmv === 'pricing_store') {
              setActiveCmvStoreByTab((prev) => ({ ...prev, pricing_store: saved.id }));
              setExpandedCmvTrees((prev) => ({ ...prev, pricing_store: true }));
            } else if (activeSubTabs.cmv === 'pricing_delivery') {
              setActiveCmvStoreByTab((prev) => ({ ...prev, pricing_delivery: saved.id }));
              setExpandedCmvTrees((prev) => ({ ...prev, pricing_delivery: true }));
            } else if (activeSubTabs.cmv === 'pricing_express') {
              setActiveCmvStoreByTab((prev) => ({ ...prev, pricing_express: saved.id }));
              setExpandedCmvTrees((prev) => ({ ...prev, pricing_express: true }));
            }
          }
        }}
      />

      <OfflineIndicator />
      <ActionToastHost />
      <ConfirmActionDialog />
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
