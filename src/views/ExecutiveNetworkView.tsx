import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import * as XLSX from 'xlsx';
import {
  Building2,
  Download,
  FileSpreadsheet,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { MONTHS_12 } from '../data/quotesSeedData';
import { REVENUE_ENTRY_SEEDS } from '../data/revenueSeedData';
import { notifyAction } from '../lib/actionToast';
import { confirmAction } from '../lib/confirmAction';
import { formatBRL, formatPct, normalizeIngredientKey } from '../lib/cmvMath';
import { exportRowsToExcel, exportTableToPdf } from '../lib/exportService';
import { getFirestoreErrorMessage } from '../lib/firebase';
import { getStarterMonthlySalesSeed } from '../lib/seedCatalogs';
import {
  commitBatchDocs,
  deleteDocRecord,
  upsertDocRecord,
  writeAuditLog,
} from '../lib/unifiedStore';
import { importRevenueSpreadsheet } from '../services/legacyMigration';
import type {
  AuditLogRecord,
  CmvCategoryRecord,
  IngredientRecord,
  MonthlySalesRecord,
  StoreType,
  StoreUnit,
  UserProfile,
} from '../types/unified';

export type ExecSubTab =
  | 'revenue'
  | 'unit_performance'
  | 'overview'
  | 'quotes'
  | 'cost_charts'
  | 'activity_logs';

interface ExecutiveNetworkViewProps {
  stores: StoreUnit[];
  selectedStoreId: string;
  activeUnitPerfStoreId?: string;
  onUnitPerfStoreChange?: (storeId: string) => void;
  monthlySales: MonthlySalesRecord[];
  ingredients: IngredientRecord[];
  cmvCategories: CmvCategoryRecord[];
  auditLogs?: AuditLogRecord[];
  currentUser: UserProfile;
  canEdit: boolean;
  canAdmin?: boolean;
  isFullAdmin?: boolean;
  activeSubTab?: ExecSubTab;
  onSubTabChange?: (tab: ExecSubTab) => void;
  onOpenStoreModal?: (store?: StoreUnit) => void;
}

type ChannelFilter = 'all' | 'loja' | 'ifood';
type RevSubTab = 'dynamic' | 'multi_store' | 'channels' | 'matrix' | 'base_edit';
type RevMetric = 'revenue' | 'orders' | 'ticket';

const MONTH_NAMES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const LINE_COLORS = ['#193920', '#2563EB', '#D97706', '#7C3AED', '#DC2626'];

function getBaseUnitCost(purchaseCost: number, unit: string): number {
  const normU = normalizeIngredientKey(unit);
  if (normU === 'kg' || normU === 'l' || normU === 'lt') {
    return Number((purchaseCost / 1000).toFixed(6));
  }
  return purchaseCost;
}

function parsePtBrMoney(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  let s = String(raw ?? '').trim().replace(/[R$\s%]/gi, '');
  if (!s) return 0;
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');
  if (hasComma && hasDot) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (hasComma) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (hasDot) {
    if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) {
      s = s.replace(/\./g, '');
    }
  }
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function parsePtBrInt(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0;
  let s = String(raw ?? '').trim().replace(/\s+/g, '');
  if (!s) return 0;
  if (/^-?\d{1,3}(\.\d{3})+$/.test(s) || /^-?\d{1,3}(,\d{3})+$/.test(s)) {
    s = s.replace(/[.,]/g, '');
  } else {
    s = s.replace(',', '.');
  }
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
}

export const ExecutiveNetworkView: React.FC<ExecutiveNetworkViewProps> = ({
  stores,
  selectedStoreId,
  activeUnitPerfStoreId = 'all',
  onUnitPerfStoreChange,
  monthlySales,
  ingredients,
  cmvCategories,
  auditLogs = [],
  currentUser,
  canEdit,
  isFullAdmin = false,
  activeSubTab,
  onOpenStoreModal,
}) => {
  const [subTab, setSubTab] = useState<ExecSubTab>(activeSubTab || 'revenue');
  useEffect(() => {
    if (activeSubTab && activeSubTab !== subTab) setSubTab(activeSubTab);
  }, [activeSubTab, subTab]);

  // Revenue Filters
  const [revSubTab, setRevSubTab] = useState<RevSubTab>('dynamic');
  const [revMetric, setRevMetric] = useState<RevMetric>('revenue');
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>('all');
  const [classFilter, setClassFilter] = useState<'all' | StoreType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [selectedYears, setSelectedYears] = useState<number[]>([]);
  const [selectedMonths, setSelectedMonths] = useState<number[]>([]);
  const [selectedPillStoreIds, setSelectedPillStoreIds] = useState<string[]>([]);
  const [matrixOrder, setMatrixOrder] = useState<'chronological' | 'yoy_month'>('chronological');
  const [showRevStoresModal, setShowRevStoresModal] = useState(false);
  const [confirmDeleteSalesId, setConfirmDeleteSalesId] = useState<string | null>(null);
  const [confirmDeleteStoreId, setConfirmDeleteStoreId] = useState<string | null>(null);
  const [inlineSalesDrafts, setInlineSalesDrafts] = useState<
    Record<string, { storeSales: string; ifoodSales: string; storeOrders: string; ifoodOrders: string }>
  >({});

  const [baseEditStoreFilter, setBaseEditStoreFilter] = useState<string>('all');

  const canonicalStoreIdMap = useMemo(() => {
    const map = new Map<string, string>();
    const normalizeStoreToken = (raw: string) =>
      raw
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '');

    for (const s of stores) {
      map.set(s.id.toLowerCase(), s.id);
      map.set(`rev_${s.id.toLowerCase()}`, s.id);
      map.set(s.id.replace(/^rev_/i, '').toLowerCase(), s.id);
      const nameTok = normalizeStoreToken(s.name);
      if (nameTok) map.set(nameTok, s.id);
      const shortNameTok = normalizeStoreToken(s.name.replace(/^loja\s+/i, ''));
      if (shortNameTok) map.set(shortNameTok, s.id);
      if (s.tag) {
        const tagTok = normalizeStoreToken(s.tag);
        if (tagTok) map.set(tagTok, s.id);
      }
    }
    return { map, normalizeStoreToken };
  }, [stores]);

  const resolveCanonicalStoreId = (rawStoreId: string): string => {
    const raw = (rawStoreId || '').trim();
    if (!raw) return raw;
    const direct = canonicalStoreIdMap.map.get(raw.toLowerCase());
    if (direct) return direct;
    const noPrefix = canonicalStoreIdMap.map.get(raw.replace(/^rev_/i, '').toLowerCase());
    if (noPrefix) return noPrefix;
    const tok = canonicalStoreIdMap.normalizeStoreToken(raw.replace(/^loja[\s_-]*/i, ''));
    return canonicalStoreIdMap.map.get(tok) || raw;
  };

  const normalizedMonthlySales = useMemo(() => {
    const byKey = new Map<string, MonthlySalesRecord>();
    for (const rec of monthlySales) {
      const storeId = resolveCanonicalStoreId(rec.storeId);
      const month = (rec.month || '').trim();
      if (!storeId || !month) continue;
      const storeSales = parsePtBrMoney(rec.storeSales);
      const ifoodSales = parsePtBrMoney(rec.ifoodSales);
      const storeOrders = parsePtBrInt(rec.storeOrders);
      const ifoodOrders = parsePtBrInt(rec.ifoodOrders);
      const normalized: MonthlySalesRecord = {
        ...rec,
        storeId,
        month,
        storeSales,
        ifoodSales,
        storeOrders,
        ifoodOrders,
      };
      const key = `${storeId}::${month}`;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, normalized);
        continue;
      }
      const curTotal = storeSales + ifoodSales;
      const prevTotal = (existing.storeSales || 0) + (existing.ifoodSales || 0);
      const curUpdated = normalized.updatedAt || '';
      const prevUpdated = existing.updatedAt || '';
      const shouldReplace =
        (curTotal > 0 && prevTotal === 0) ||
        (curUpdated > prevUpdated && (curTotal > 0 || prevTotal === 0));
      if (shouldReplace) {
        byKey.set(key, normalized);
      }
    }
    return Array.from(byKey.values());
  }, [monthlySales, canonicalStoreIdMap]);

  // Quick Inline Revenue Launch Bar
  const [quickStoreId, setQuickStoreId] = useState<string>(
    selectedStoreId === 'all' ? stores[0]?.id || 'urca' : selectedStoreId,
  );
  const [quickMonth, setQuickMonth] = useState<string>(new Date().toISOString().slice(0, 7));
  const [quickStoreSales, setQuickStoreSales] = useState<string>('');
  const [quickIfoodSales, setQuickIfoodSales] = useState<string>('');
  const [quickStoreOrders, setQuickStoreOrders] = useState<string>('');
  const [quickIfoodOrders, setQuickIfoodOrders] = useState<string>('');

  useEffect(() => {
    if (selectedStoreId !== 'all') {
      setQuickStoreId(selectedStoreId);
    } else if (!stores.some((s) => s.id === quickStoreId) && stores[0]) {
      setQuickStoreId(stores[0].id);
    }
  }, [selectedStoreId, stores, quickStoreId]);

  useEffect(() => {
    const existing = normalizedMonthlySales.find(
      (m) => m.storeId === quickStoreId && m.month === quickMonth,
    );
    setQuickStoreSales(existing ? String(existing.storeSales || 0).replace('.', ',') : '');
    setQuickIfoodSales(existing ? String(existing.ifoodSales || 0).replace('.', ',') : '');
    setQuickStoreOrders(existing ? String(existing.storeOrders || 0) : '');
    setQuickIfoodOrders(existing ? String(existing.ifoodOrders || 0) : '');
  }, [quickStoreId, quickMonth, normalizedMonthlySales]);

  // Sales Editor Modal
  const [showSalesModal, setShowSalesModal] = useState(false);
  const [formStoreId, setFormStoreId] = useState<string>(
    selectedStoreId === 'all' ? stores[0]?.id || 'urca' : selectedStoreId,
  );
  const [formMonth, setFormMonth] = useState<string>(new Date().toISOString().slice(0, 7));
  const [formStoreSales, setFormStoreSales] = useState<string>('');
  const [formIfoodSales, setFormIfoodSales] = useState<string>('');
  const [formStoreOrders, setFormStoreOrders] = useState<string>('');
  const [formIfoodOrders, setFormIfoodOrders] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const setFeedback = (msg: string | null) => {
    if (msg) notifyAction(msg);
  };
  const revFileRef = useRef<HTMLInputElement>(null);
  const quotesFileRef = useRef<HTMLInputElement>(null);

  // Quotes Matrix State
  const [quoteSearch, setQuoteSearch] = useState('');
  const [quoteCat, setQuoteCat] = useState('all');
  const [quoteModalIng, setQuoteModalIng] = useState<IngredientRecord | null>(null);
  const [quoteMonth, setQuoteMonth] = useState<string>(MONTHS_12[MONTHS_12.length - 1]);
  const [quoteVal, setQuoteVal] = useState<string>('');
  const [inlineCellKey, setInlineCellKey] = useState<string | null>(null);
  const [inlineCellVal, setInlineCellVal] = useState<string>('');
  const [inlineManualKey, setInlineManualKey] = useState<string | null>(null);
  const [inlineManualVal, setInlineManualVal] = useState<string>('');
  const [showNewIngModal, setShowNewIngModal] = useState(false);
  const [newIngName, setNewIngName] = useState('');
  const [newIngCat, setNewIngCat] = useState('Proteínas');
  const [newIngUnit, setNewIngUnit] = useState('kg');
  const [newIngCost, setNewIngCost] = useState('');
  const [sheetsUrl, setSheetsUrl] = useState('');
  const [showSheetsImport, setShowSheetsImport] = useState(false);

  // 5-Item Cost Comparator & Charts State
  const [comparedIds, setComparedIds] = useState<string[]>([]);
  const [costChartCat, setCostChartCat] = useState('all');
  const [costChartDropdownSearch, setCostChartDropdownSearch] = useState('');
  const [costChartNormBase, setCostChartNormBase] = useState<string>('real');

  // Logs
  const [logSearch, setLogSearch] = useState('');
  const [logActionFilter, setLogActionFilter] = useState('all');

  const effectiveStoreScopeId =
    subTab === 'unit_performance' ? activeUnitPerfStoreId || 'all' : selectedStoreId;

  const visibleStores = useMemo(() => {
    const isExplicitSingleStore =
      effectiveStoreScopeId !== 'all' &&
      stores.some((s) => s.id === effectiveStoreScopeId);
    return stores
      .filter((s) => effectiveStoreScopeId === 'all' || s.id === effectiveStoreScopeId)
      .filter((s) => isExplicitSingleStore || s.revenueIncluded !== false)
      .filter((s) => isExplicitSingleStore || classFilter === 'all' || s.type === classFilter)
      .filter((s) => {
        if (isExplicitSingleStore) return true;
        if (statusFilter === 'active') return s.active;
        if (statusFilter === 'inactive') return !s.active;
        return true;
      })
      .filter(
        (s) =>
          isExplicitSingleStore ||
          selectedPillStoreIds.length === 0 ||
          selectedPillStoreIds.includes(s.id),
      );
  }, [stores, effectiveStoreScopeId, classFilter, statusFilter, selectedPillStoreIds]);

  const visibleStoreIds = useMemo(
    () => new Set(visibleStores.map((s) => s.id)),
    [visibleStores],
  );

  const availableYears = useMemo(() => {
    const years = new Set<number>();
    normalizedMonthlySales.forEach((m) => {
      const y = Number(m.month.slice(0, 4));
      if (y > 2000) years.add(y);
    });
    return Array.from(years).sort((a, b) => a - b);
  }, [normalizedMonthlySales]);

  const filteredSales = useMemo(() => {
    return normalizedMonthlySales.filter((m) => {
      if (!visibleStoreIds.has(m.storeId)) return false;
      const y = Number(m.month.slice(0, 4));
      const mo = Number(m.month.slice(5, 7));
      if (selectedYears.length > 0 && !selectedYears.includes(y)) return false;
      if (selectedMonths.length > 0 && !selectedMonths.includes(mo)) return false;
      return true;
    });
  }, [normalizedMonthlySales, visibleStoreIds, selectedYears, selectedMonths]);

  const revKpis = useMemo(() => {
    let storeRev = 0;
    let ifoodRev = 0;
    let storeOrders = 0;
    let ifoodOrders = 0;
    for (const s of filteredSales) {
      storeRev += s.storeSales || 0;
      ifoodRev += s.ifoodSales || 0;
      storeOrders += s.storeOrders || 0;
      ifoodOrders += s.ifoodOrders || 0;
    }
    const activeRev =
      channelFilter === 'loja'
        ? storeRev
        : channelFilter === 'ifood'
          ? ifoodRev
          : storeRev + ifoodRev;
    const activeOrders =
      channelFilter === 'loja'
        ? storeOrders
        : channelFilter === 'ifood'
          ? ifoodOrders
          : storeOrders + ifoodOrders;
    const totalRevAll = storeRev + ifoodRev;
    const totalOrdersAll = storeOrders + ifoodOrders;
    const avgTicket = activeOrders > 0 ? activeRev / activeOrders : 0;
    const ifoodShare = totalRevAll > 0 ? (ifoodRev / totalRevAll) * 100 : 0;

    return {
      storeRev,
      ifoodRev,
      totalRevAll,
      activeRev,
      storeOrders,
      ifoodOrders,
      totalOrdersAll,
      activeOrders,
      avgTicket,
      ifoodShare,
    };
  }, [filteredSales, channelFilter]);

  const monthlySeries = useMemo(() => {
    const byYm = new Map<
      string,
      {
        yearMonth: string;
        year: number;
        monthNum: number;
        loja: number;
        ifood: number;
        total: number;
        storeOrders: number;
        ifoodOrders: number;
      }
    >();
    for (const s of filteredSales) {
      const prev = byYm.get(s.month) || {
        yearMonth: s.month,
        year: Number(s.month.slice(0, 4)),
        monthNum: Number(s.month.slice(5, 7)),
        loja: 0,
        ifood: 0,
        total: 0,
        storeOrders: 0,
        ifoodOrders: 0,
      };
      prev.loja += s.storeSales || 0;
      prev.ifood += s.ifoodSales || 0;
      prev.total = prev.loja + prev.ifood;
      prev.storeOrders += s.storeOrders || 0;
      prev.ifoodOrders += s.ifoodOrders || 0;
      byYm.set(s.month, prev);
    }
    const list = Array.from(byYm.values());
    if (matrixOrder === 'yoy_month') {
      return list.sort((a, b) => a.monthNum - b.monthNum || a.year - b.year);
    }
    return list.sort((a, b) => a.yearMonth.localeCompare(b.yearMonth));
  }, [filteredSales, matrixOrder]);

  const bestMonthSummary = useMemo(() => {
    if (monthlySeries.length === 0) return null;
    return [...monthlySeries].sort((a, b) => b.total - a.total)[0];
  }, [monthlySeries]);

  // Year-over-Year comparison chart (Month 1..12 across years, respecting active filters)
  const yoyYearsToDisplay = useMemo(
    () =>
      selectedYears.length > 0
        ? availableYears.filter((y) => selectedYears.includes(y))
        : availableYears,
    [availableYears, selectedYears],
  );

  const yoyChartData = useMemo(() => {
    const monthNums =
      selectedMonths.length > 0
        ? [...selectedMonths].sort((a, b) => a - b)
        : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    return monthNums.map((mNum) => {
      const label = MONTH_NAMES[mNum - 1] || String(mNum);
      const obj: Record<string, string | number> = { label };
      for (const y of yoyYearsToDisplay) {
        const ym = `${y}-${String(mNum).padStart(2, '0')}`;
        const matching = normalizedMonthlySales.filter(
          (s) => s.month === ym && visibleStoreIds.has(s.storeId),
        );
        const rev = matching.reduce((acc, s) => {
          if (channelFilter === 'loja') return acc + (s.storeSales || 0);
          if (channelFilter === 'ifood') return acc + (s.ifoodSales || 0);
          return acc + (s.storeSales || 0) + (s.ifoodSales || 0);
        }, 0);
        const ord = matching.reduce((acc, s) => {
          if (channelFilter === 'loja') return acc + (s.storeOrders || 0);
          if (channelFilter === 'ifood') return acc + (s.ifoodOrders || 0);
          return acc + (s.storeOrders || 0) + (s.ifoodOrders || 0);
        }, 0);
        const val =
          revMetric === 'revenue'
            ? rev
            : revMetric === 'orders'
              ? ord
              : ord > 0
                ? rev / ord
                : 0;
        if (val > 0) obj[String(y)] = Number(val.toFixed(2));
      }
      return obj;
    });
  }, [
    normalizedMonthlySales,
    yoyYearsToDisplay,
    selectedMonths,
    visibleStoreIds,
    channelFilter,
    revMetric,
  ]);

  const storeBreakdown = useMemo(() => {
    const totalNetworkRev = revKpis.activeRev;
    const totalNetworkGeral = revKpis.totalRevAll;
    return visibleStores
      .map((store) => {
        const entries = filteredSales.filter((m) => m.storeId === store.id);
        const loja = entries.reduce((a, b) => a + (b.storeSales || 0), 0);
        const ifood = entries.reduce((a, b) => a + (b.ifoodSales || 0), 0);
        const ordersLoja = entries.reduce((a, b) => a + (b.storeOrders || 0), 0);
        const ordersIfood = entries.reduce((a, b) => a + (b.ifoodOrders || 0), 0);
        const activeSales =
          channelFilter === 'loja'
            ? loja
            : channelFilter === 'ifood'
              ? ifood
              : loja + ifood;
        const activeOrders =
          channelFilter === 'loja'
            ? ordersLoja
            : channelFilter === 'ifood'
              ? ordersIfood
              : ordersLoja + ordersIfood;
        const totalAll = loja + ifood;
        const totalOrders = ordersLoja + ordersIfood;
        const sharePct = totalNetworkRev > 0 ? (activeSales / totalNetworkRev) * 100 : 0;
        const shareTotalPct = totalNetworkGeral > 0 ? (totalAll / totalNetworkGeral) * 100 : 0;
        return {
          id: store.id,
          name: store.name,
          tag: store.tag,
          type: store.type,
          active: store.active,
          closedYear: store.closedYear,
          loja,
          ifood,
          ordersLoja,
          ordersIfood,
          tmLoja: ordersLoja > 0 ? loja / ordersLoja : 0,
          tmIfood: ordersIfood > 0 ? ifood / ordersIfood : 0,
          total: totalAll,
          totalOrders,
          tmGeral: totalOrders > 0 ? totalAll / totalOrders : 0,
          activeSales,
          activeOrders,
          avgTicket: activeOrders > 0 ? activeSales / activeOrders : 0,
          sharePct,
          shareTotalPct,
        };
      })
      .sort((a, b) => b.total - a.total);
  }, [visibleStores, filteredSales, channelFilter, revKpis.activeRev, revKpis.totalRevAll]);

  const channelPieData = useMemo(
    () => [
      { name: 'Loja / Balcão', value: revKpis.storeRev, color: '#193920' },
      { name: 'iFood Delivery', value: revKpis.ifoodRev, color: '#4D9E61' },
    ],
    [revKpis],
  );

  // ==================== INFLATION, QUOTES & INSIGHTS ANALYTICS ====================
  const availableQuoteMonths = useMemo(() => {
    const set = new Set<string>(MONTHS_12);
    const currentYm = new Date().toISOString().slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(currentYm)) set.add(currentYm);
    ingredients.forEach((ing) => {
      Object.keys(ing.prices || {}).forEach((ym) => {
        if (/^\d{4}-\d{2}$/.test(ym)) set.add(ym);
      });
    });
    return Array.from(set).sort();
  }, [ingredients]);

  const quoteMatrixRows = useMemo(() => {
    const thresholdMap = new Map(
      cmvCategories.map((c) => [c.name.toLowerCase(), c.alertThresholdPct || 5.5]),
    );

    return ingredients.map((ing) => {
      const prices = { ...(ing.prices || {}) };
      const quotedMonths = availableQuoteMonths.filter((m) => (prices[m] || 0) > 0);
      const latestYm = quotedMonths[quotedMonths.length - 1];
      const prevYm = quotedMonths[quotedMonths.length - 2];
      const firstYm = quotedMonths[0];

      const manualCost =
        ing.storeCostManual != null && ing.storeCostManual > 0 ? ing.storeCostManual : null;
      const latestQuoted = latestYm ? prices[latestYm] : 0;
      const currentPrice =
        manualCost ?? (latestQuoted > 0 ? latestQuoted : ing.costPerKg > 0 ? ing.costPerKg : null);
      const previousPrice = prevYm ? prices[prevYm] : 0;
      const basePrice = firstYm ? prices[firstYm] : 0;

      const momPct =
        currentPrice && previousPrice > 0
          ? Number((((currentPrice - previousPrice) / previousPrice) * 100).toFixed(2))
          : 0;
      const trailing12mPct =
        currentPrice && basePrice > 0
          ? Number((((currentPrice - basePrice) / basePrice) * 100).toFixed(2))
          : 0;

      const threshold =
        ing.alertThresholdPct ||
        thresholdMap.get(ing.category.toLowerCase()) ||
        5.5;

      let status: 'critico' | 'atencao' | 'estavel' | 'queda' | 'sem_cotacao' = 'sem_cotacao';
      if (currentPrice && currentPrice > 0) {
        if (momPct >= threshold * 1.4 || trailing12mPct >= 20) status = 'critico';
        else if (momPct >= threshold) status = 'atencao';
        else if (momPct < 0) status = 'queda';
        else status = 'estavel';
      }

      return {
        ...ing,
        prices,
        currentPrice,
        previousPrice,
        basePrice,
        momPct,
        trailing12mPct,
        threshold,
        status,
      };
    });
  }, [ingredients, availableQuoteMonths, cmvCategories]);

  const inflationDashboard = useMemo(() => {
    const quoted = quoteMatrixRows.filter((r) => (r.currentPrice || 0) > 0);
    const avgMom =
      quoted.length > 0
        ? Number((quoted.reduce((s, r) => s + r.momPct, 0) / quoted.length).toFixed(2))
        : 0;
    const avg12m =
      quoted.length > 0
        ? Number((quoted.reduce((s, r) => s + r.trailing12mPct, 0) / quoted.length).toFixed(2))
        : 0;
    const unpricedCount = quoteMatrixRows.filter((r) => r.status === 'sem_cotacao').length;
    const outliers = quoted
      .filter((r) => r.status === 'critico' || r.status === 'atencao')
      .sort((a, b) => b.momPct - a.momPct);

    const topRisers12m = [...quoted]
      .sort((a, b) => b.trailing12mPct - a.trailing12mPct)
      .slice(0, 10);
    const topDrops = [...quoted]
      .filter((r) => r.momPct < 0 || r.trailing12mPct < 0)
      .sort((a, b) => a.momPct - b.momPct)
      .slice(0, 8);

    // Monthly Inflation Index series across availableQuoteMonths
    const baseMonth = availableQuoteMonths[0];
    const baseQuoted = quoteMatrixRows.filter((r) => (r.prices[baseMonth] || 0) > 0);
    const monthlyIndexSeries = availableQuoteMonths.map((ym) => {
      let idxVal = 100;
      if (baseQuoted.length > 0) {
        const sumRel = baseQuoted.reduce((acc, r) => {
          const b = r.prices[baseMonth];
          const p = r.prices[ym] || r.currentPrice || b;
          return acc + p / b;
        }, 0);
        idxVal = Number(((sumRel / baseQuoted.length) * 100).toFixed(2));
      }
      return {
        month: ym,
        label: ym.slice(2),
        index: idxVal,
        accumPct: Number((idxVal - 100).toFixed(2)),
      };
    });

    // Category inflation breakdown
    const catMap = new Map<string, typeof quoteMatrixRows>();
    quoteMatrixRows.forEach((r) => {
      const list = catMap.get(r.category) || [];
      list.push(r);
      catMap.set(r.category, list);
    });
    const byCategory = Array.from(catMap.entries()).map(([name, list]) => {
      const qList = list.filter((r) => (r.currentPrice || 0) > 0);
      const cMom = qList.length
        ? Number((qList.reduce((s, r) => s + r.momPct, 0) / qList.length).toFixed(2))
        : 0;
      const c12m = qList.length
        ? Number((qList.reduce((s, r) => s + r.trailing12mPct, 0) / qList.length).toFixed(2))
        : 0;
      return {
        name,
        count: list.length,
        avgMom: cMom,
        avg12m: c12m,
        outliersCount: list.filter((r) => r.status === 'critico' || r.status === 'atencao').length,
      };
    });

    return {
      avgMom,
      avg12m,
      unpricedCount,
      outliers,
      topRisers12m,
      topDrops,
      monthlyIndexSeries,
      byCategory,
    };
  }, [quoteMatrixRows, availableQuoteMonths]);

  const effectiveComparedIds = useMemo(() => {
    if (comparedIds.length > 0) return comparedIds;
    return inflationDashboard.topRisers12m.slice(0, 3).map((r) => r.id);
  }, [comparedIds, inflationDashboard.topRisers12m]);

  const comparatorChartData = useMemo(() => {
    const selectedRows = quoteMatrixRows.filter((r) => effectiveComparedIds.includes(r.id));
    const latestMonth = availableQuoteMonths[availableQuoteMonths.length - 1];
    return availableQuoteMonths.map((ym) => {
      const row: Record<string, string | number> = { month: ym.slice(2), ym };
      selectedRows.forEach((ing) => {
        const hasAnyMonthly = Object.values(ing.prices || {}).some((v) => Number(v) > 0);
        const raw =
          ing.prices[ym] ||
          (!hasAnyMonthly && ym === latestMonth ? ing.currentPrice || 0 : 0);
        if (raw <= 0) return;
        if (costChartNormBase !== 'real') {
          const baseVal = ing.prices[costChartNormBase] || ing.basePrice || raw;
          row[ing.name] = baseVal > 0 ? Number(((raw / baseVal) * 100).toFixed(1)) : 100;
        } else {
          row[ing.name] = raw;
        }
      });
      return row;
    });
  }, [quoteMatrixRows, effectiveComparedIds, availableQuoteMonths, costChartNormBase]);

  // Multi-store monthly chart series for Tab 1 (Gráficos Multi-Lojas)
  const multiStoreChartData = useMemo(() => {
    const months = Array.from(new Set(filteredSales.map((s) => s.month))).sort();
    return months.map((ym) => {
      const row: Record<string, string | number> = { month: ym.slice(2) };
      visibleStores.forEach((st) => {
        const rec = filteredSales.find((s) => s.storeId === st.id && s.month === ym);
        if (!rec) return;
        const rev =
          channelFilter === 'loja'
            ? rec.storeSales || 0
            : channelFilter === 'ifood'
              ? rec.ifoodSales || 0
              : (rec.storeSales || 0) + (rec.ifoodSales || 0);
        const ord =
          channelFilter === 'loja'
            ? rec.storeOrders || 0
            : channelFilter === 'ifood'
              ? rec.ifoodOrders || 0
              : (rec.storeOrders || 0) + (rec.ifoodOrders || 0);
        const val =
          revMetric === 'revenue'
            ? rev
            : revMetric === 'orders'
              ? ord
              : ord > 0
                ? Number((rev / ord).toFixed(2))
                : 0;
        row[st.id] = Number(val.toFixed(2));
      });
      return row;
    });
  }, [filteredSales, visibleStores, channelFilter, revMetric]);

  const channelsTicketSeries = useMemo(() => {
    return monthlySeries.map((m) => ({
      yearMonth: m.yearMonth,
      tmLoja: m.storeOrders > 0 ? Number((m.loja / m.storeOrders).toFixed(2)) : 0,
      tmIfood: m.ifoodOrders > 0 ? Number((m.ifood / m.ifoodOrders).toFixed(2)) : 0,
      tmGeral:
        m.storeOrders + m.ifoodOrders > 0
          ? Number((m.total / (m.storeOrders + m.ifoodOrders)).toFixed(2))
          : 0,
      shareIfood: m.total > 0 ? Number(((m.ifood / m.total) * 100).toFixed(1)) : 0,
    }));
  }, [monthlySeries]);

  const quoteCategories = useMemo(
    () => Array.from(new Set(ingredients.map((i) => i.category))).sort(),
    [ingredients],
  );

  const filteredQuoteRows = useMemo(() => {
    const q = normalizeIngredientKey(quoteSearch);
    return quoteMatrixRows
      .filter((r) => quoteCat === 'all' || r.category === quoteCat)
      .filter(
        (r) =>
          !q ||
          normalizeIngredientKey(r.name).includes(q) ||
          normalizeIngredientKey(r.category).includes(q),
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [quoteMatrixRows, quoteCat, quoteSearch]);

  const costChartPool = useMemo(() => {
    const q = normalizeIngredientKey(costChartDropdownSearch);
    return quoteMatrixRows
      .filter((r) => (r.currentPrice || 0) > 0)
      .filter((r) => costChartCat === 'all' || r.category === costChartCat)
      .filter(
        (r) =>
          !q ||
          normalizeIngredientKey(r.name).includes(q) ||
          normalizeIngredientKey(r.category).includes(q),
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [quoteMatrixRows, costChartCat, costChartDropdownSearch]);

  // ==================== HANDLERS ====================
  const ensureSavedRecordVisible = async (targetStoreId: string, ym: string) => {
    const y = Number(ym.slice(0, 4));
    const mo = Number(ym.slice(5, 7));
    if (y > 2000 && selectedYears.length > 0 && !selectedYears.includes(y)) {
      setSelectedYears((prev) => [...prev, y]);
    }
    if (mo >= 1 && mo <= 12 && selectedMonths.length > 0 && !selectedMonths.includes(mo)) {
      setSelectedMonths((prev) => [...prev, mo]);
    }
    if (selectedPillStoreIds.length > 0 && !selectedPillStoreIds.includes(targetStoreId)) {
      setSelectedPillStoreIds((prev) => [...prev, targetStoreId]);
    }
    const targetStore = stores.find((s) => s.id === targetStoreId);
    if (targetStore) {
      if (classFilter !== 'all' && targetStore.type !== classFilter) {
        setClassFilter('all');
      }
      if (
        (statusFilter === 'active' && !targetStore.active) ||
        (statusFilter === 'inactive' && targetStore.active)
      ) {
        setStatusFilter('all');
      }
      if (targetStore.revenueIncluded === false) {
        await upsertDocRecord(
          'stores',
          {
            ...targetStore,
            revenueIncluded: true,
            updatedAt: new Date().toISOString(),
          },
          {
            actorEmail: currentUser.email,
            actorName: currentUser.name,
            module: 'executive',
            action: 'LOJA_CONFIG_FATURAMENTO',
            entityType: 'Loja',
            entityName: targetStore.name,
            details: 'Habilitada automaticamente no faturamento após lançamento mensal',
            storeId: targetStore.id,
          },
        );
      }
    }
  };

  const openEditor = (storeId?: string, month?: string) => {
    const rawSid =
      storeId || (selectedStoreId === 'all' ? stores[0]?.id || 'urca' : selectedStoreId);
    const sid = resolveCanonicalStoreId(rawSid);
    const mo = month || new Date().toISOString().slice(0, 7);
    const existing = normalizedMonthlySales.find((m) => m.storeId === sid && m.month === mo);
    setFormStoreId(sid);
    setFormMonth(mo);
    setFormStoreSales(existing ? String(existing.storeSales).replace('.', ',') : '');
    setFormIfoodSales(existing ? String(existing.ifoodSales).replace('.', ',') : '');
    setFormStoreOrders(existing ? String(existing.storeOrders || 0) : '');
    setFormIfoodOrders(existing ? String(existing.ifoodOrders || 0) : '');
    setShowSalesModal(true);
  };

  const cleanupDuplicateMonthDocs = async (canonicalStoreId: string, ym: string, canonicalDocId: string) => {
    const staleDocs = monthlySales.filter(
      (m) =>
        m.id !== canonicalDocId &&
        m.month === ym &&
        resolveCanonicalStoreId(m.storeId) === canonicalStoreId,
    );
    for (const stale of staleDocs) {
      await deleteDocRecord('monthly_sales', stale.id).catch(() => {});
    }
  };

  const handleQuickSaveSales = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickStoreId || !quickMonth) return;
    const canonicalStoreId = resolveCanonicalStoreId(quickStoreId);
    const storeName = stores.find((s) => s.id === canonicalStoreId)?.name || canonicalStoreId;
    const lojaVal = parsePtBrMoney(quickStoreSales);
    const ifoodVal = parsePtBrMoney(quickIfoodSales);
    const lojaOrd = parsePtBrInt(quickStoreOrders);
    const ifoodOrd = parsePtBrInt(quickIfoodOrders);

    const confirmed = await confirmAction({
      title: 'Salvar faturamento mensal',
      message: `Você deseja mesmo alterar / salvar o faturamento de ${storeName} (${quickMonth})?`,
      detail: `Loja: ${formatBRL(lojaVal)} (${lojaOrd} ped.) · iFood: ${formatBRL(ifoodVal)} (${ifoodOrd} ped.)`,
    });
    if (!confirmed) return;

    setSaving(true);
    try {
      const id = `${canonicalStoreId}_${quickMonth}`;
      await upsertDocRecord(
        'monthly_sales',
        {
          id,
          storeId: canonicalStoreId,
          month: quickMonth,
          storeSales: lojaVal,
          ifoodSales: ifoodVal,
          storeOrders: lojaOrd,
          ifoodOrders: ifoodOrd,
          updatedAt: new Date().toISOString(),
        },
        {
          actorEmail: currentUser.email,
          actorName: currentUser.name,
          module: 'executive',
          action: 'FATURAMENTO_ATUALIZADO',
          entityType: 'Faturamento Mensal',
          entityName: `${storeName} · ${quickMonth}`,
          details: `Loja: ${formatBRL(lojaVal)} (${lojaOrd} ped.) | iFood: ${formatBRL(ifoodVal)} (${ifoodOrd} ped.)`,
          storeId: canonicalStoreId,
        },
      );
      await cleanupDuplicateMonthDocs(canonicalStoreId, quickMonth, id);
      await ensureSavedRecordVisible(canonicalStoreId, quickMonth);
      setFeedback(`Faturamento de ${storeName} (${quickMonth}) salvo: ${formatBRL(lojaVal + ifoodVal)}.`);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSales = async (e: React.FormEvent) => {
    e.preventDefault();
    const canonicalStoreId = resolveCanonicalStoreId(formStoreId);
    const storeName = stores.find((s) => s.id === canonicalStoreId)?.name || canonicalStoreId;
    const lojaVal = parsePtBrMoney(formStoreSales);
    const ifoodVal = parsePtBrMoney(formIfoodSales);
    const lojaOrd = parsePtBrInt(formStoreOrders);
    const ifoodOrd = parsePtBrInt(formIfoodOrders);

    const confirmed = await confirmAction({
      title: 'Salvar faturamento mensal',
      message: `Você deseja mesmo alterar / salvar o faturamento de ${storeName} (${formMonth})?`,
      detail: `Loja: ${formatBRL(lojaVal)} (${lojaOrd} ped.) · iFood: ${formatBRL(ifoodVal)} (${ifoodOrd} ped.)`,
    });
    if (!confirmed) return;

    setSaving(true);
    try {
      const id = `${canonicalStoreId}_${formMonth}`;
      await upsertDocRecord(
        'monthly_sales',
        {
          id,
          storeId: canonicalStoreId,
          month: formMonth,
          storeSales: lojaVal,
          ifoodSales: ifoodVal,
          storeOrders: lojaOrd,
          ifoodOrders: ifoodOrd,
          updatedAt: new Date().toISOString(),
        },
        {
          actorEmail: currentUser.email,
          actorName: currentUser.name,
          module: 'executive',
          action: 'FATURAMENTO_ATUALIZADO',
          entityType: 'Faturamento Mensal',
          entityName: `${storeName} · ${formMonth}`,
          details: `Loja: ${formatBRL(lojaVal)} | iFood: ${formatBRL(ifoodVal)}`,
          storeId: canonicalStoreId,
        },
      );
      await cleanupDuplicateMonthDocs(canonicalStoreId, formMonth, id);
      await ensureSavedRecordVisible(canonicalStoreId, formMonth);
      setFeedback(`Faturamento de ${storeName} (${formMonth}) atualizado com sucesso.`);
      setShowSalesModal(false);
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreOfficialMonth = async (storeId: string, ym: string) => {
    const canonicalStoreId = resolveCanonicalStoreId(storeId);
    const seed = REVENUE_ENTRY_SEEDS.find(
      (e) => e.yearMonth === ym && resolveCanonicalStoreId(e.storeId) === canonicalStoreId,
    );
    if (!seed) return;
    const storeName = stores.find((s) => s.id === canonicalStoreId)?.name || canonicalStoreId;
    const confirmed = await confirmAction({
      title: 'Restaurar faturamento oficial',
      message: `Você deseja restaurar os dados oficiais de ${storeName} (${ym})?`,
      detail: `Loja: ${formatBRL(seed.storeRevenue)} (${seed.storeOrders} ped.) · iFood: ${formatBRL(seed.ifoodRevenue)} (${seed.ifoodOrders} ped.)`,
      confirmLabel: 'Sim, restaurar dados',
    });
    if (!confirmed) return;

    setSaving(true);
    try {
      const id = `${canonicalStoreId}_${ym}`;
      await upsertDocRecord(
        'monthly_sales',
        {
          id,
          storeId: canonicalStoreId,
          month: ym,
          storeSales: seed.storeRevenue,
          ifoodSales: seed.ifoodRevenue,
          storeOrders: seed.storeOrders,
          ifoodOrders: seed.ifoodOrders,
          updatedAt: new Date().toISOString(),
        },
        {
          actorEmail: currentUser.email,
          actorName: currentUser.name,
          module: 'executive',
          action: 'FATURAMENTO_RESTAURADO',
          entityType: 'Faturamento Mensal',
          entityName: `${storeName} · ${ym}`,
          details: `Restaurado da base oficial: Loja ${formatBRL(seed.storeRevenue)} | iFood ${formatBRL(seed.ifoodRevenue)}`,
          storeId: canonicalStoreId,
        },
      );
      await cleanupDuplicateMonthDocs(canonicalStoreId, ym, id);
      await ensureSavedRecordVisible(canonicalStoreId, ym);
      setFeedback(`Dados oficiais de ${storeName} (${ym}) restaurados com sucesso!`);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveInlineSalesBatch = async () => {
    const entries = Object.entries(inlineSalesDrafts);
    if (entries.length === 0) return;
    const confirmed = await confirmAction({
      title: 'Salvar alterações na base',
      message: `Você deseja mesmo alterar / salvar as alterações em ${entries.length} lançamento(s)?`,
    });
    if (!confirmed) return;

    setSaving(true);
    try {
      const now = new Date().toISOString();
      const payload = entries.map(([id, d]) => {
        const base = monthlySales.find((m) => m.id === id)!;
        return {
          ...base,
          storeId: resolveCanonicalStoreId(base.storeId),
          storeSales: parsePtBrMoney(d.storeSales),
          ifoodSales: parsePtBrMoney(d.ifoodSales),
          storeOrders: parsePtBrInt(d.storeOrders),
          ifoodOrders: parsePtBrInt(d.ifoodOrders),
          updatedAt: now,
        };
      });
      await commitBatchDocs(
        'monthly_sales',
        payload as unknown as Array<{ id: string } & Record<string, unknown>>,
      );
      await writeAuditLog({
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'executive',
        action: 'BASE_FATURAMENTO_LOTE',
        entityType: 'Faturamento',
        entityName: 'Edição inline em planilha',
        details: `${payload.length} registros mensais atualizados.`,
      });
      setInlineSalesDrafts({});
      setFeedback(`${payload.length} linhas de faturamento salvas com sucesso.`);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStoreRevenueConfig = async (
    store: StoreUnit,
    patch: Partial<StoreUnit>,
  ) => {
    const confirmed = await confirmAction({
      title: 'Alterar configuração da loja',
      message: `Você deseja mesmo alterar a configuração de "${store.name}" no painel de faturamento?`,
    });
    if (!confirmed) return;
    await upsertDocRecord(
      'stores',
      {
        ...store,
        ...patch,
        updatedAt: new Date().toISOString(),
      },
      {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'executive',
        action: 'LOJA_CONFIG_FATURAMENTO',
        entityType: 'Loja',
        entityName: store.name,
        details: JSON.stringify(patch),
        storeId: store.id,
      },
    );
    setFeedback(`Configuração de "${store.name}" atualizada.`);
  };

  const handleDeleteMonthlySales = async (rec: MonthlySalesRecord) => {
    const storeName = stores.find((s) => s.id === rec.storeId)?.name || rec.storeId;
    const confirmed = await confirmAction({
      variant: 'danger',
      title: 'Excluir lançamento mensal',
      message: `Você deseja mesmo excluir o faturamento de ${storeName} (${rec.month})?`,
    });
    if (!confirmed) return;
    setSaving(true);
    try {
      await deleteDocRecord('monthly_sales', rec.id, {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'executive',
        action: 'FATURAMENTO_REMOVIDO',
        entityType: 'Faturamento Mensal',
        entityName: `${storeName} · ${rec.month}`,
        details: `Registro ${rec.id} removido`,
        storeId: rec.storeId,
      });
      setConfirmDeleteSalesId(null);
      setFeedback(`Lançamento de ${storeName} (${rec.month}) excluído.`);
    } catch (err) {
      setFeedback(getFirestoreErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteStoreFromRevModal = async (store: StoreUnit) => {
    const confirmed = await confirmAction({
      variant: 'danger',
      title: 'Excluir loja',
      message: `Você deseja mesmo excluir a loja "${store.name}"?`,
    });
    if (!confirmed) return;
    setSaving(true);
    try {
      await deleteDocRecord('stores', store.id, {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'executive',
        action: 'LOJA_REMOVIDA',
        entityType: 'Loja',
        entityName: store.name,
        details: `Loja ${store.id} removida pela configuração de faturamento`,
        storeId: store.id,
      });
      setConfirmDeleteStoreId(null);
      setFeedback(`Loja "${store.name}" excluída.`);
    } catch (err) {
      setFeedback(getFirestoreErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleLoadHistoricalRevenue = async () => {
    const entries = getStarterMonthlySalesSeed();
    const confirmed = await confirmAction({
      title: 'Carregar histórico 2025-2026',
      message: `Você deseja mesmo carregar/sincronizar ${entries.length} lançamentos históricos de 2025-2026?`,
    });
    if (!confirmed) return;
    const count = await commitBatchDocs(
      'monthly_sales',
      entries as unknown as Array<{ id: string } & Record<string, unknown>>,
    );
    await writeAuditLog({
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'executive',
      action: 'CARGA_FATURAMENTO_HISTORICO',
      entityType: 'Faturamento',
      entityName: 'Série Histórica 2025-2026',
      details: `${count} registros mensais sincronizados.`,
    });
    setFeedback(`${count} lançamentos históricos de 2025-2026 carregados com sucesso.`);
  };

  const handleImportRevenueExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const confirmed = await confirmAction({
      title: 'Importar planilha de faturamento',
      message: `Você deseja mesmo importar os lançamentos do arquivo "${file.name}"?`,
    });
    if (!confirmed) return;
    const count = await importRevenueSpreadsheet(
      file,
      stores,
      currentUser.email,
      currentUser.name,
    );
    setFeedback(`${count} registros de faturamento importados de "${file.name}".`);
  };

  const handleSaveInlineCellQuote = async (
    ing: IngredientRecord,
    ym: string,
    rawValue: string,
  ) => {
    const val = Number(rawValue.replace(',', '.'));
    setInlineCellKey(null);
    if (!Number.isFinite(val) || val < 0) return;
    const confirmed = await confirmAction({
      title: 'Salvar cotação',
      message: `Você deseja mesmo alterar / salvar a cotação de "${ing.name}" (${ym}) para ${formatBRL(val)}?`,
    });
    if (!confirmed) return;

    const nextPrices = { ...(ing.prices || {}) };
    if (val === 0) {
      delete nextPrices[ym];
    } else {
      nextPrices[ym] = val;
    }
    const latestYm = Object.keys(nextPrices).sort().pop();
    const latestPrice = latestYm ? nextPrices[latestYm] : ing.costPerKg;
    const effectivePricingPrice =
      ing.storeCostManual != null && ing.storeCostManual > 0
        ? ing.storeCostManual
        : latestPrice;
    const baseCost = getBaseUnitCost(effectivePricingPrice, ing.unit);

    await upsertDocRecord(
      'ingredients',
      {
        ...ing,
        prices: nextPrices,
        costPerKg: effectivePricingPrice,
        cost: baseCost,
        updatedAt: new Date().toISOString(),
      },
      {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'executive',
        action: 'COTACAO_INLINE_ATUALIZADA',
        entityType: 'Cotação',
        entityName: `${ing.name} (${ym})`,
        details: `Valor editado na planilha: ${formatBRL(val)}`,
      },
    );
    setFeedback(`Cotação de "${ing.name}" (${ym}) salva: ${formatBRL(val)}.`);
  };

  const handleSaveInlineManualCost = async (
    ing: IngredientRecord,
    rawValue: string | null,
  ) => {
    setInlineManualKey(null);
    const val = rawValue === null ? null : Number(rawValue.replace(',', '.'));
    const nextManual = val !== null && Number.isFinite(val) && val > 0 ? val : null;
    const confirmed = await confirmAction({
      title: nextManual ? 'Salvar custo manual' : 'Limpar custo manual',
      message: nextManual
        ? `Você deseja mesmo alterar o custo manual de "${ing.name}" para ${formatBRL(nextManual)}?`
        : `Você deseja mesmo limpar o custo manual de "${ing.name}"?`,
    });
    if (!confirmed) return;

    const quotedKeys = Object.keys(ing.prices || {}).sort();
    const lastQuoted = quotedKeys.length > 0 ? ing.prices![quotedKeys[quotedKeys.length - 1]] : ing.costPerKg;
    const effectivePrice = nextManual ?? lastQuoted;
    const baseCost = getBaseUnitCost(effectivePrice, ing.unit);

    await upsertDocRecord(
      'ingredients',
      {
        ...ing,
        storeCostManual: nextManual,
        costPerKg: effectivePrice,
        cost: baseCost,
        updatedAt: new Date().toISOString(),
      },
      {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'executive',
        action: nextManual ? 'CUSTO_MANUAL_DEFINIDO' : 'CUSTO_MANUAL_LIMPO',
        entityType: 'Insumo',
        entityName: ing.name,
        details: nextManual
          ? `Custo manual ativo: ${formatBRL(nextManual)}`
          : `Retornou para última cotação (${formatBRL(lastQuoted)})`,
      },
    );
    setFeedback(
      nextManual
        ? `Custo manual de "${ing.name}" salvo (${formatBRL(nextManual)}).`
        : `Custo manual de "${ing.name}" limpo (voltou para ${formatBRL(lastQuoted)}).`,
    );
  };

  const handleCreateQuickIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newIngName.trim()) return;
    const costKg = Number(newIngCost.replace(',', '.')) || 0;
    const createdName = newIngName.trim();
    const confirmed = await confirmAction({
      title: 'Adicionar insumo',
      message: `Você deseja mesmo salvar o insumo "${createdName}" na planilha de custos?`,
      detail: `${newIngCat} · ${formatBRL(costKg)}/${newIngUnit}`,
    });
    if (!confirmed) return;

    const now = new Date().toISOString();
    const ym = availableQuoteMonths[availableQuoteMonths.length - 1] || now.slice(0, 7);
    const baseCost = getBaseUnitCost(costKg, newIngUnit);
    const id = `ing_${Date.now()}`;
    await upsertDocRecord(
      'ingredients',
      {
        id,
        name: createdName,
        category: newIngCat,
        unit: newIngUnit,
        costPerKg: costKg,
        cost: baseCost,
        prices: costKg > 0 ? { [ym]: costKg } : {},
        updatedAt: now,
      },
      {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'executive',
        action: 'INSUMO_CRIADO',
        entityType: 'Insumo',
        entityName: createdName,
        details: `${newIngCat} · ${formatBRL(costKg)}/${newIngUnit}`,
      },
    );
    setShowNewIngModal(false);
    setNewIngName('');
    setNewIngCost('');
    setFeedback(`Insumo "${createdName}" adicionado à planilha de custos.`);
  };

  const handleImportQuotesSpreadsheet = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const confirmed = await confirmAction({
      title: 'Importar planilha de cotações',
      message: `Você deseja mesmo atualizar os custos de insumos com "${file.name}"?`,
    });
    if (!confirmed) return;

    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.SheetNames[0];
      if (!firstSheet) throw new Error('Planilha sem abas legíveis.');
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
        wb.Sheets[firstSheet],
        { defval: '' },
      );
      if (rows.length === 0) throw new Error('Planilha vazia.');

      const now = new Date().toISOString();
      const currentYm = availableQuoteMonths[availableQuoteMonths.length - 1] || now.slice(0, 7);
      const updates: Array<{ id: string } & Record<string, unknown>> = [];

      for (const r of rows) {
        const keys = Object.keys(r);
        const nameKey =
          keys.find((k) => /^(insumo|nome|item|produto)$/i.test(k.trim())) || keys[0];
        const rawName = String(r[nameKey] || '').trim().toLowerCase();
        if (!rawName) continue;
        const existing = ingredients.find((ing) => ing.name.toLowerCase() === rawName);
        if (!existing) continue;

        const nextPrices = { ...(existing.prices || {}) };
        let changed = false;
        for (const k of keys) {
          const trimmedKey = k.trim();
          const num = Number(String(r[k] ?? '').replace(/[^\d.,-]/g, '').replace(',', '.'));
          if (!Number.isFinite(num) || num <= 0) continue;
          if (/^\d{4}-\d{2}$/.test(trimmedKey)) {
            nextPrices[trimmedKey] = num;
            changed = true;
          } else if (/^(atual|pre[cç]o|cotacao|cotação|valor|atual \(r\$\))$/i.test(trimmedKey)) {
            nextPrices[currentYm] = num;
            changed = true;
          }
        }
        if (!changed) continue;
        const latestYm = Object.keys(nextPrices).sort().pop();
        const latestPrice = latestYm ? nextPrices[latestYm] : existing.costPerKg;
        const effective =
          existing.storeCostManual != null && existing.storeCostManual > 0
            ? existing.storeCostManual
            : latestPrice;
        updates.push({
          ...existing,
          prices: nextPrices,
          costPerKg: effective,
          cost: getBaseUnitCost(effective, existing.unit),
          updatedAt: now,
        });
      }

      if (updates.length === 0) {
        setFeedback(`Nenhum insumo compatível encontrado em "${file.name}". Use coluna "Insumo" e colunas "YYYY-MM" ou "Atual".`);
        return;
      }

      const written = await commitBatchDocs('ingredients', updates);
      await writeAuditLog({
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'executive',
        action: 'PLANILHA_CUSTOS_IMPORTADA',
        entityType: 'Planilha de Custos',
        entityName: file.name,
        details: `${written} insumos atualizados via upload de arquivo.`,
      });
      setFeedback(`${written} insumos atualizados a partir de "${file.name}".`);
    } catch (err) {
      setFeedback(
        err instanceof Error
          ? err.message
          : `Não foi possível processar o arquivo "${file.name}".`,
      );
    }
  };

  const handleSaveQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quoteModalIng) return;
    const val = Number(quoteVal.replace(',', '.')) || 0;
    const confirmed = await confirmAction({
      title: 'Salvar cotação mensal',
      message: `Você deseja mesmo alterar / salvar a cotação de "${quoteModalIng.name}" (${quoteMonth})?`,
      detail: `Novo valor: ${formatBRL(val)}/${quoteModalIng.unit}`,
    });
    if (!confirmed) return;

    const nextPrices = { ...(quoteModalIng.prices || {}), [quoteMonth]: val };
    const latestYm = Object.keys(nextPrices).sort().pop();
    const latestPrice = latestYm ? nextPrices[latestYm] : val;
    const baseCost = getBaseUnitCost(latestPrice, quoteModalIng.unit);

    await upsertDocRecord(
      'ingredients',
      {
        ...quoteModalIng,
        prices: nextPrices,
        costPerKg: latestPrice,
        cost: baseCost,
        storeCostManual: null,
        updatedAt: new Date().toISOString(),
      },
      {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'executive',
        action: 'COTACAO_INSUMO_ATUALIZADA',
        entityType: 'Cotação',
        entityName: `${quoteModalIng.name} (${quoteMonth})`,
        details: `Novo preço: ${formatBRL(val)}/${quoteModalIng.unit}`,
      },
    );
    const savedName = quoteModalIng.name;
    setQuoteModalIng(null);
    setFeedback(`Cotação de "${savedName}" (${quoteMonth}) salva: ${formatBRL(val)}.`);
  };

  const handleImportGoogleSheetsCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sheetsUrl.trim()) return;
    const confirmed = await confirmAction({
      title: 'Sincronizar Google Sheets',
      message: 'Você deseja mesmo importar e atualizar as cotações a partir deste Google Sheets?',
    });
    if (!confirmed) return;
    try {
      let url = sheetsUrl.trim();
      const match = url.match(/\/d\/([a-zA-Z0-9-_]+)/);
      if (match && !url.includes('/export')) {
        const gidMatch = url.match(/gid=(\d+)/);
        const gid = gidMatch ? gidMatch[1] : '0';
        url = `https://docs.google.com/spreadsheets/d/${match[1]}/export?format=csv&gid=${gid}`;
      }
      const res = await fetch(url);
      if (!res.ok) throw new Error('Planilha não acessível publicamente como CSV.');
      const text = await res.text();
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length < 2) throw new Error('Planilha vazia.');
      const headers = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
      const monthCols = headers.filter((h) => /^\d{4}-\d{2}$/.test(h));
      const now = new Date().toISOString();
      const updates: Array<{ id: string } & Record<string, unknown>> = [];

      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
        const nameCol = cols[0]?.toLowerCase();
        const existing = ingredients.find((ing) => ing.name.toLowerCase() === nameCol);
        if (!existing) continue;
        const prices = { ...(existing.prices || {}) };
        monthCols.forEach((ym) => {
          const idx = headers.indexOf(ym);
          const num = Number((cols[idx] || '').replace(',', '.'));
          if (Number.isFinite(num) && num > 0) prices[ym] = num;
        });
        const latestYm = Object.keys(prices).sort().pop();
        const latestPrice = latestYm ? prices[latestYm] : existing.costPerKg;
        updates.push({
          ...existing,
          prices,
          costPerKg: latestPrice,
          cost: getBaseUnitCost(latestPrice, existing.unit),
          updatedAt: now,
        });
      }
      const written = await commitBatchDocs('ingredients', updates);
      setFeedback(`${written} insumos sincronizados a partir da planilha Google Sheets.`);
      setShowSheetsImport(false);
    } catch (err) {
      setFeedback(
        err instanceof Error
          ? err.message
          : 'Não foi possível ler o link CSV. Verifique se a planilha está compartilhada para leitura pública.',
      );
    }
  };

  return (
    <div className="space-y-6">
      {/* Clean Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
            Gestão Crepelocks
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Faturamento multicanal, desempenho por unidade, planilha de custos e auditoria
          </p>
        </div>
      </div>

      {/* ===================== TAB 1: REVENUE & CHANNELS ===================== */}
      {subTab === 'revenue' && (
        <div className="space-y-5">
          {/* 5 Internal Sub-Tabs of Revenue */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E7E2] bg-white p-3 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['dynamic', 'Dashboard Dinâmico'],
                  ['multi_store', 'Gráficos Multi-Lojas'],
                  ['channels', 'Canais & Ticket Médio'],
                  ['matrix', 'Matriz Geral'],
                  ['base_edit', 'Base de Faturamento'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setRevSubTab(id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition ${
                    revSubTab === id
                      ? 'bg-[#193920] text-white'
                      : 'bg-[#F6F8F6] text-slate-700 hover:bg-slate-200 dark:bg-[#0B120D] dark:text-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canEdit && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowRevStoresModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-white px-3 py-1.5 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <Building2 className="h-3.5 w-3.5" />
                    Lojas no Faturamento
                  </button>
                  <button
                    type="button"
                    onClick={handleLoadHistoricalRevenue}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#193920]/30 bg-[#EBF3EC] px-3 py-1.5 text-xs font-semibold text-[#193920] whitespace-nowrap dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Histórico 2025-2026
                  </button>
                  <input
                    ref={revFileRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleImportRevenueExcel}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => revFileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-white px-3 py-1.5 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Upload Planilha (.xlsx)
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    'Faturamento Mês a Mês',
                    'crepelocks-360-faturamento-mensal',
                    monthlySeries.map((m) => {
                      const totalPed = m.storeOrders + m.ifoodOrders;
                      return {
                        'Mês/Ano': m.yearMonth,
                        'Fat. iFood (R$)': m.ifood,
                        'Ped. iFood': m.ifoodOrders,
                        'TM iFood (R$)': m.ifoodOrders > 0 ? Number((m.ifood / m.ifoodOrders).toFixed(2)) : 0,
                        'Fat. Loja (R$)': m.loja,
                        'Ped. Loja': m.storeOrders,
                        'TM Loja (R$)': m.storeOrders > 0 ? Number((m.loja / m.storeOrders).toFixed(2)) : 0,
                        'Fat. Total (R$)': m.total,
                        Pedidos: totalPed,
                        'TM Geral (R$)': totalPed > 0 ? Number((m.total / totalPed).toFixed(2)) : 0,
                        'Share iFood (%)': m.total > 0 ? Number(((m.ifood / m.total) * 100).toFixed(1)) : 0,
                      };
                    }),
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-white px-3 py-1.5 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Excel
              </button>
              <button
                type="button"
                onClick={() =>
                  exportTableToPdf(
                    'Detalhamento Mês a Mês — Faturamento',
                    `Total: ${formatBRL(revKpis.totalRevAll)} | Pedidos: ${revKpis.totalOrdersAll.toLocaleString('pt-BR')}`,
                    ['Mês', 'Fat. iFood', 'Ped. iFood', 'Fat. Loja', 'Ped. Loja', 'Total', 'TM Geral', 'iFood %'],
                    monthlySeries.map((m) => {
                      const ped = m.storeOrders + m.ifoodOrders;
                      return [
                        m.yearMonth,
                        formatBRL(m.ifood),
                        m.ifoodOrders,
                        formatBRL(m.loja),
                        m.storeOrders,
                        formatBRL(m.total),
                        ped > 0 ? formatBRL(m.total / ped) : '—',
                        m.total > 0 ? formatPct((m.ifood / m.total) * 100) : '0,0%',
                      ];
                    }),
                    'crepelocks-360-faturamento-mensal',
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-white px-3 py-1.5 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
              >
                <Download className="h-3.5 w-3.5" />
                PDF
              </button>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => openEditor()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#122B18] whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Lançar Mês
                </button>
              )}
            </div>
          </div>

          {/* Quick Inline Revenue Launch Bar */}
          {canEdit && (
            <form
              onSubmit={handleQuickSaveSales}
              className="rounded-xl border border-[#193920]/25 bg-white p-4 shadow-sm dark:border-emerald-900/50 dark:bg-[#121C14]"
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-[#193920] dark:text-emerald-400">
                    Lançamento Rápido de Faturamento Mensal
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Selecione a loja e o mês para lançar ou atualizar vendas e pedidos de Balcão/Loja e iFood imediatamente
                  </p>
                </div>
                <div className="font-mono text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Prévia: {formatBRL(parsePtBrMoney(quickStoreSales) + parsePtBrMoney(quickIfoodSales))} ·{' '}
                  {(parsePtBrInt(quickStoreOrders) + parsePtBrInt(quickIfoodOrders)).toLocaleString('pt-BR')} ped.
                </div>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-7">
                <div>
                  <label className="text-[11px] font-medium text-slate-500">Loja</label>
                  <select
                    value={quickStoreId}
                    onChange={(e) => setQuickStoreId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-2.5 py-2 text-xs font-semibold dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                        {s.revenueIncluded === false ? ' (Oculta no faturamento)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-500">Mês / Ano</label>
                  <input
                    type="month"
                    required
                    value={quickMonth}
                    onChange={(e) => setQuickMonth(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-2.5 py-2 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-500">Fat. Loja (R$)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="0,00"
                    value={quickStoreSales}
                    onChange={(e) => setQuickStoreSales(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-2 font-mono text-xs tabular-nums dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-500">Ped. Loja</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="0"
                    value={quickStoreOrders}
                    onChange={(e) => setQuickStoreOrders(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-2 font-mono text-xs tabular-nums dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-500">Fat. iFood (R$)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="0,00"
                    value={quickIfoodSales}
                    onChange={(e) => setQuickIfoodSales(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-2 font-mono text-xs tabular-nums dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-500">Ped. iFood</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="0"
                    value={quickIfoodOrders}
                    onChange={(e) => setQuickIfoodOrders(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-2 font-mono text-xs tabular-nums dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#193920] px-3 py-2 text-xs font-semibold text-white hover:bg-[#122B18] disabled:opacity-50 whitespace-nowrap"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {saving ? 'Salvando...' : 'Salvar Mês'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* 9 Quick Shortcuts + Indicador + Filters */}
          <div className="space-y-3 rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold uppercase text-slate-400 mr-1">
                  Atalhos Rápidos:
                </span>
                {(
                  [
                    ['Geral', 'revenue', 'all'],
                    ['Fat. iFood', 'revenue', 'ifood'],
                    ['Fat. Loja', 'revenue', 'loja'],
                    ['Pedidos Geral', 'orders', 'all'],
                    ['Pedidos iFood', 'orders', 'ifood'],
                    ['Pedidos Loja', 'orders', 'loja'],
                    ['TM Geral', 'ticket', 'all'],
                    ['TM iFood', 'ticket', 'ifood'],
                    ['TM Loja', 'ticket', 'loja'],
                  ] as const
                ).map(([label, metricVal, chanVal]) => {
                  const active = revMetric === metricVal && channelFilter === chanVal;
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() => {
                        setRevMetric(metricVal);
                        setChannelFilter(chanVal);
                      }}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition ${
                        active
                          ? 'bg-[#193920] text-white'
                          : 'bg-[#F6F8F6] text-slate-600 hover:text-slate-900 dark:bg-[#0B120D] dark:text-slate-300'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={revMetric}
                  onChange={(e) => setRevMetric(e.target.value as RevMetric)}
                  className="rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-2.5 py-1 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  <option value="revenue">Indicador: Faturamento (R$)</option>
                  <option value="orders">Indicador: Pedidos (un)</option>
                  <option value="ticket">Indicador: Ticket Médio (R$)</option>
                </select>
                <select
                  value={classFilter}
                  onChange={(e) => setClassFilter(e.target.value as 'all' | StoreType)}
                  className="rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-2.5 py-1 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  <option value="all">Classificação: Todas</option>
                  <option value="matriz">Matriz</option>
                  <option value="filial">Filial Própria</option>
                  <option value="franquia">Franquia</option>
                </select>
                <select
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')
                  }
                  className="rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-2.5 py-1 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  <option value="all">Status: Todas</option>
                  <option value="active">Somente Ativas</option>
                  <option value="inactive">Encerradas</option>
                </select>
              </div>
            </div>

            {/* Interactive Store Pills + Years & Months */}
            <div className="flex flex-wrap items-center gap-1.5 border-t border-[#E2E7E2] pt-2.5 text-xs dark:border-[#223125]">
              <span className="font-medium text-slate-500 mr-1">Lojas:</span>
              <button
                type="button"
                onClick={() => setSelectedPillStoreIds([])}
                className={`rounded px-2 py-1 font-medium ${
                  selectedPillStoreIds.length === 0
                    ? 'bg-[#193920] text-white'
                    : 'bg-[#F6F8F6] text-slate-600 dark:bg-[#0B120D] dark:text-slate-300'
                }`}
              >
                Todas
              </button>
              <button
                type="button"
                onClick={() =>
                  setSelectedPillStoreIds(
                    stores.filter((s) => s.active).map((s) => s.id),
                  )
                }
                className="rounded bg-[#F6F8F6] px-2 py-1 font-medium text-slate-600 hover:bg-slate-200 dark:bg-[#0B120D] dark:text-slate-300"
              >
                Somente Ativas
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedPillStoreIds([]);
                  setSelectedYears([]);
                  setSelectedMonths([]);
                  setClassFilter('all');
                  setStatusFilter('all');
                }}
                className="rounded bg-[#F6F8F6] px-2 py-1 font-medium text-slate-500 hover:text-slate-800 dark:bg-[#0B120D]"
              >
                Limpar
              </button>
              {stores
                .filter((s) => s.revenueIncluded !== false)
                .map((s) => {
                  const active = selectedPillStoreIds.includes(s.id);
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() =>
                        setSelectedPillStoreIds((prev) =>
                          active ? prev.filter((x) => x !== s.id) : [...prev, s.id],
                        )
                      }
                      className={`rounded px-2.5 py-1 font-medium whitespace-nowrap transition ${
                        active
                          ? 'bg-[#193920] text-white'
                          : 'bg-[#F6F8F6] text-slate-700 hover:bg-slate-200 dark:bg-[#0B120D] dark:text-slate-300'
                      }`}
                    >
                      {s.name}
                      {!s.active && s.closedYear ? ` · Enc. ${s.closedYear}` : ''}
                    </button>
                  );
                })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E7E2] pt-2.5 text-xs dark:border-[#223125]">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex flex-wrap items-center gap-1">
                  <span className="font-medium text-slate-500 mr-1">Anos:</span>
                  <button
                    type="button"
                    onClick={() => setSelectedYears([])}
                    className={`rounded px-2 py-1 font-medium ${
                      selectedYears.length === 0
                        ? 'bg-[#193920] text-white'
                        : 'bg-[#F6F8F6] text-slate-600 dark:bg-[#0B120D] dark:text-slate-300'
                    }`}
                  >
                    Todos
                  </button>
                  {availableYears.map((y) => {
                    const active = selectedYears.includes(y);
                    return (
                      <button
                        key={y}
                        type="button"
                        onClick={() =>
                          setSelectedYears((prev) =>
                            active ? prev.filter((x) => x !== y) : [...prev, y],
                          )
                        }
                        className={`rounded px-2 py-1 font-mono font-medium ${
                          active
                            ? 'bg-[#193920] text-white'
                            : 'bg-[#F6F8F6] text-slate-600 dark:bg-[#0B120D] dark:text-slate-300'
                        }`}
                      >
                        {y}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-1">
                  <span className="font-medium text-slate-500 mr-1">Meses:</span>
                  <button
                    type="button"
                    onClick={() => setSelectedMonths([])}
                    className={`rounded px-2 py-1 font-medium ${
                      selectedMonths.length === 0
                        ? 'bg-[#193920] text-white'
                        : 'bg-[#F6F8F6] text-slate-600 dark:bg-[#0B120D] dark:text-slate-300'
                    }`}
                  >
                    Todos
                  </button>
                  {MONTH_NAMES.map((label, idx) => {
                    const m = idx + 1;
                    const active = selectedMonths.includes(m);
                    return (
                      <button
                        key={label}
                        type="button"
                        onClick={() =>
                          setSelectedMonths((prev) =>
                            active ? prev.filter((x) => x !== m) : [...prev, m],
                          )
                        }
                        className={`rounded px-2 py-1 font-medium ${
                          active
                            ? 'bg-[#193920] text-white'
                            : 'bg-[#F6F8F6] text-slate-600 dark:bg-[#0B120D] dark:text-slate-300'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <span className="text-[11px] font-medium text-slate-500">
                Recorte ativo: <strong>{visibleStores.length}</strong> loja(s) ·{' '}
                <strong>{selectedYears.length === 0 ? 'Todos anos' : selectedYears.join(', ')}</strong> ·{' '}
                <strong>{channelFilter === 'all' ? 'Geral' : channelFilter.toUpperCase()}</strong>
              </span>
            </div>
          </div>

          {/* 4 KPI Strip */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Faturamento Filtrado
              </p>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {formatBRL(revKpis.activeRev)}
              </p>
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                Loja {formatBRL(revKpis.storeRev)} · iFood {formatBRL(revKpis.ifoodRev)}
              </p>
            </div>

            <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Pedidos &amp; Ticket Médio
              </p>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {formatBRL(revKpis.avgTicket)}
              </p>
              <p className="mt-2 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                {revKpis.activeOrders.toLocaleString('pt-BR')} pedidos ({revKpis.storeOrders.toLocaleString('pt-BR')} Loja · {revKpis.ifoodOrders.toLocaleString('pt-BR')} iFood)
              </p>
            </div>

            <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Participação iFood vs Loja
              </p>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#193920] dark:text-emerald-400">
                {formatPct(revKpis.ifoodShare)}
              </p>
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                Loja Física: {formatPct(100 - revKpis.ifoodShare)}
              </p>
            </div>

            <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Melhor Mês &amp; Unidades
              </p>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#193920] dark:text-emerald-400">
                {bestMonthSummary ? formatBRL(bestMonthSummary.total) : '—'}
              </p>
              <p className="mt-2 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                {bestMonthSummary ? `Pico: ${bestMonthSummary.yearMonth}` : 'Sem meses'} · {visibleStores.length} unidade(s)
              </p>
            </div>
          </div>

          {revSubTab === 'dynamic' && (
            <>
              <div className="grid gap-6 lg:grid-cols-12">
                <div className="rounded-xl border border-[#E2E7E2] bg-white p-6 lg:col-span-8 dark:border-[#223125] dark:bg-[#121C14]">
                  <h3 className="font-display text-base font-semibold">
                    Comparativo Ano a Ano (YoY) — Jan a Dez
                  </h3>
                  <p className="text-xs text-slate-500">
                    Curva mensal comparando todos os anos cadastrados na rede
                  </p>
                  <div className="mt-4 h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={yoyChartData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E7E2" />
                        <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                        <YAxis tick={{ fontSize: 12 }} />
                        <Tooltip
                          formatter={(v: unknown) =>
                            revMetric === 'orders'
                              ? `${Number(v || 0).toLocaleString('pt-BR')} pedidos`
                              : formatBRL(Number(v || 0))
                          }
                        />
                        <Legend />
                        {yoyYearsToDisplay.map((y, idx) => (
                          <Line
                            key={y}
                            type="monotone"
                            dataKey={String(y)}
                            name={`Ano ${y}`}
                            stroke={LINE_COLORS[idx % LINE_COLORS.length]}
                            strokeWidth={2.5}
                            dot={{ r: 3 }}
                            connectNulls
                          />
                        ))}
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="rounded-xl border border-[#E2E7E2] bg-white p-6 lg:col-span-4 dark:border-[#223125] dark:bg-[#121C14]">
                  <h3 className="font-display text-base font-semibold">Mix de Canais</h3>
                  <p className="text-xs text-slate-500">Participação na receita filtrada</p>
                  <div className="mt-4 h-52 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={channelPieData}
                          dataKey="value"
                          nameKey="name"
                          innerRadius={52}
                          outerRadius={80}
                          paddingAngle={3}
                        >
                          {channelPieData.map((entry) => (
                            <Cell key={entry.name} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip formatter={(value: unknown) => formatBRL(Number(value || 0))} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="mt-2 space-y-2 border-t border-[#E2E7E2] pt-3 text-xs dark:border-[#223125]">
                    {channelPieData.map((item) => {
                      const share =
                        revKpis.totalRevAll > 0 ? (item.value / revKpis.totalRevAll) * 100 : 0;
                      return (
                        <div key={item.name} className="flex items-center justify-between">
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            {item.name}
                          </span>
                          <span className="font-mono tabular-nums">
                            {formatBRL(item.value)} ({formatPct(share)})
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="grid gap-6 lg:grid-cols-2">
                <div className="rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
                  <h3 className="font-display text-base font-semibold">
                    Faturamento Mensal por Canal
                  </h3>
                  <div className="mt-4 h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={monthlySeries}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E7E2" />
                        <XAxis dataKey="yearMonth" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip formatter={(v: unknown) => formatBRL(Number(v || 0))} />
                        <Legend />
                        {channelFilter !== 'ifood' && (
                          <Bar
                            dataKey="loja"
                            stackId="rev"
                            name="Loja Física"
                            fill="#193920"
                            maxBarSize={52}
                          />
                        )}
                        {channelFilter !== 'loja' && (
                          <Bar
                            dataKey="ifood"
                            stackId="rev"
                            name="iFood"
                            fill="#4D9E61"
                            maxBarSize={52}
                          />
                        )}
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
                  <h3 className="font-display text-base font-semibold">
                    Volume Mensal de Pedidos (Loja vs iFood)
                  </h3>
                  <div className="mt-4 h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={monthlySeries}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E7E2" />
                        <XAxis dataKey="yearMonth" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Legend />
                        {channelFilter !== 'ifood' && (
                          <Bar
                            dataKey="storeOrders"
                            name="Pedidos Loja"
                            fill="#2563EB"
                            maxBarSize={42}
                          />
                        )}
                        {channelFilter !== 'loja' && (
                          <Bar
                            dataKey="ifoodOrders"
                            name="Pedidos iFood"
                            fill="#D97706"
                            maxBarSize={42}
                          />
                        )}
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>
            </>
          )}

          {revSubTab === 'multi_store' && (
            <div className="rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
              <h3 className="font-display text-base font-semibold">
                Comparativo Multi-Lojas ({revMetric === 'revenue' ? 'Faturamento R$' : revMetric === 'orders' ? 'Pedidos' : 'Ticket Médio R$'})
              </h3>
              <p className="text-xs text-slate-500">
                Desempenho mês a mês de cada unidade selecionada no filtro
              </p>
              <div className="mt-4 h-80 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={multiStoreChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E7E2" />
                    <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip
                      formatter={(v: unknown) =>
                        revMetric === 'orders'
                          ? `${Number(v || 0)} pedidos`
                          : formatBRL(Number(v || 0))
                      }
                    />
                    <Legend />
                    {visibleStores.map((st, idx) => (
                      <Line
                        key={st.id}
                        type="monotone"
                        dataKey={st.id}
                        name={st.name}
                        stroke={LINE_COLORS[idx % LINE_COLORS.length]}
                        strokeWidth={2.5}
                        dot={{ r: 4 }}
                        activeDot={{ r: 6 }}
                        connectNulls
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {revSubTab === 'channels' && (
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
                <h3 className="font-display text-base font-semibold">
                  Evolução de Ticket Médio (Loja vs iFood vs Geral)
                </h3>
                <div className="mt-4 h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={channelsTicketSeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E7E2" />
                      <XAxis dataKey="yearMonth" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(v: unknown) => formatBRL(Number(v || 0))} />
                      <Legend />
                      <Line type="monotone" dataKey="tmLoja" name="Ticket Loja" stroke="#193920" strokeWidth={2} />
                      <Line type="monotone" dataKey="tmIfood" name="Ticket iFood" stroke="#D97706" strokeWidth={2} />
                      <Line type="monotone" dataKey="tmGeral" name="Ticket Geral" stroke="#2563EB" strokeWidth={2} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
              <div className="rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
                <h3 className="font-display text-base font-semibold">
                  Participação iFood (%) por Mês
                </h3>
                <div className="mt-4 h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={channelsTicketSeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E7E2" />
                      <XAxis dataKey="yearMonth" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${v}%`} />
                      <Tooltip formatter={(v: unknown) => `${v}%`} />
                      <Bar dataKey="shareIfood" name="% iFood" fill="#4D9E61" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

          {revSubTab === 'base_edit' && (
            <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
                <div>
                  <h3 className="font-display text-base font-semibold">
                    Base de Faturamento Mensal (Edição Direta)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Edite valores de Loja, iFood e Pedidos diretamente na tabela e clique em Salvar
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={baseEditStoreFilter}
                    onChange={(e) => setBaseEditStoreFilter(e.target.value)}
                    className="rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-2.5 py-1.5 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <option value="all">Todas as Lojas ({filteredSales.length})</option>
                    {visibleStores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  {Object.keys(inlineSalesDrafts).length > 0 && canEdit && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleSaveInlineSalesBatch}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      <Save className="h-3.5 w-3.5" />
                      Salvar Alterações ({Object.keys(inlineSalesDrafts).length})
                    </button>
                  )}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F6F8F6] text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Loja</th>
                      <th className="px-3 py-3">Mês</th>
                      <th className="px-3 py-3 text-right">Vendas Loja (R$)</th>
                      <th className="px-3 py-3 text-right">Vendas iFood (R$)</th>
                      <th className="px-3 py-3 text-right">Pedidos Loja</th>
                      <th className="px-3 py-3 text-right">Pedidos iFood</th>
                      <th className="px-4 py-3 text-right">Total R$</th>
                      {isFullAdmin && <th className="px-3 py-3 text-right">Ações</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                    {[...filteredSales]
                      .filter(
                        (r) =>
                          baseEditStoreFilter === 'all' || r.storeId === baseEditStoreFilter,
                      )
                      .sort(
                        (a, b) =>
                          b.month.localeCompare(a.month) ||
                          a.storeId.localeCompare(b.storeId),
                      )
                      .slice(0, 500)
                      .map((rec) => {
                        const d = inlineSalesDrafts[rec.id];
                        const stName = stores.find((s) => s.id === rec.storeId)?.name || rec.storeId;
                        const sVal = d ? d.storeSales : String(rec.storeSales);
                        const iVal = d ? d.ifoodSales : String(rec.ifoodSales);
                        const soVal = d ? d.storeOrders : String(rec.storeOrders || 0);
                        const ioVal = d ? d.ifoodOrders : String(rec.ifoodOrders || 0);
                        const totalVal = parsePtBrMoney(sVal) + parsePtBrMoney(iVal);
                        const setF = (
                          k: 'storeSales' | 'ifoodSales' | 'storeOrders' | 'ifoodOrders',
                          v: string,
                        ) =>
                          setInlineSalesDrafts((prev) => ({
                            ...prev,
                            [rec.id]: {
                              storeSales: prev[rec.id]?.storeSales ?? String(rec.storeSales).replace('.', ','),
                              ifoodSales: prev[rec.id]?.ifoodSales ?? String(rec.ifoodSales).replace('.', ','),
                              storeOrders: prev[rec.id]?.storeOrders ?? String(rec.storeOrders || 0),
                              ifoodOrders: prev[rec.id]?.ifoodOrders ?? String(rec.ifoodOrders || 0),
                              [k]: v,
                            },
                          }));
                        return (
                          <tr key={rec.id}>
                            <td className="px-4 py-2 font-medium">{stName}</td>
                            <td className="px-3 py-2 font-mono">{rec.month}</td>
                            <td className="px-3 py-2 text-right">
                              <input
                                type="text"
                                inputMode="decimal"
                                disabled={!canEdit}
                                value={sVal}
                                onChange={(e) => setF('storeSales', e.target.value)}
                                className="w-24 rounded border border-[#E2E7E2] bg-white px-2 py-1 text-right font-mono tabular-nums dark:border-[#223125] dark:bg-[#0B120D]"
                              />
                            </td>
                            <td className="px-3 py-2 text-right">
                              <input
                                type="text"
                                inputMode="decimal"
                                disabled={!canEdit}
                                value={iVal}
                                onChange={(e) => setF('ifoodSales', e.target.value)}
                                className="w-24 rounded border border-[#E2E7E2] bg-white px-2 py-1 text-right font-mono tabular-nums dark:border-[#223125] dark:bg-[#0B120D]"
                              />
                            </td>
                            <td className="px-3 py-2 text-right">
                              <input
                                type="text"
                                inputMode="numeric"
                                disabled={!canEdit}
                                value={soVal}
                                onChange={(e) => setF('storeOrders', e.target.value)}
                                className="w-20 rounded border border-[#E2E7E2] bg-white px-2 py-1 text-right font-mono tabular-nums dark:border-[#223125] dark:bg-[#0B120D]"
                              />
                            </td>
                            <td className="px-3 py-2 text-right">
                              <input
                                type="text"
                                inputMode="numeric"
                                disabled={!canEdit}
                                value={ioVal}
                                onChange={(e) => setF('ifoodOrders', e.target.value)}
                                className="w-20 rounded border border-[#E2E7E2] bg-white px-2 py-1 text-right font-mono tabular-nums dark:border-[#223125] dark:bg-[#0B120D]"
                              />
                            </td>
                            <td className="px-4 py-2 text-right font-mono font-bold tabular-nums text-[#193920] dark:text-emerald-400">
                              {formatBRL(totalVal)}
                            </td>
                            {isFullAdmin && (
                              <td className="px-3 py-2 text-right">
                                {confirmDeleteSalesId === rec.id ? (
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={saving}
                                      onClick={() => handleDeleteMonthlySales(rec)}
                                      className="rounded bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-700"
                                    >
                                      Confirmar
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteSalesId(null)}
                                      className="text-[11px] text-slate-500 hover:underline"
                                    >
                                      Não
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteSalesId(rec.id)}
                                    title="Excluir lançamento"
                                    className="inline-flex items-center gap-1 text-[11px] font-medium text-red-600 hover:underline"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    Excluir
                                  </button>
                                )}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Month-by-Month Detailed Table (Always visible in Dynamic & Matrix) */}
          {(revSubTab === 'dynamic' || revSubTab === 'matrix') && (() => {
            const sumIfood = monthlySeries.reduce((s, m) => s + m.ifood, 0);
            const sumPedIfood = monthlySeries.reduce((s, m) => s + m.ifoodOrders, 0);
            const sumLoja = monthlySeries.reduce((s, m) => s + m.loja, 0);
            const sumPedLoja = monthlySeries.reduce((s, m) => s + m.storeOrders, 0);
            const sumTotal = sumIfood + sumLoja;
            const sumPedTotal = sumPedIfood + sumPedLoja;
            return (
              <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
                  <div>
                    <h3 className="font-display text-base font-semibold">
                      Detalhamento Mês a Mês
                    </h3>
                    <p className="text-xs text-slate-500">
                      Faturamento, pedidos, ticket médio por canal e participação iFood mês a mês
                    </p>
                  </div>
                  <select
                    value={matrixOrder}
                    onChange={(e) =>
                      setMatrixOrder(e.target.value as 'chronological' | 'yoy_month')
                    }
                    className="rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-2.5 py-1 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <option value="chronological">Ordem Cronológica</option>
                    <option value="yoy_month">Comparativo YoY (Mês a Mês)</option>
                  </select>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F6F8F6] text-[11px] font-medium text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                      <tr>
                        <th className="px-4 py-3">Mês / Ano</th>
                        <th className="px-3 py-3 text-right">Fat. iFood</th>
                        <th className="px-3 py-3 text-right">Ped. iFood</th>
                        <th className="px-3 py-3 text-right">TM iFood</th>
                        <th className="px-3 py-3 text-right">Fat. Loja</th>
                        <th className="px-3 py-3 text-right">Ped. Loja</th>
                        <th className="px-3 py-3 text-right">TM Loja</th>
                        <th className="px-3 py-3 text-right">Fat. Total</th>
                        <th className="px-3 py-3 text-right">Pedidos</th>
                        <th className="px-3 py-3 text-right">TM Geral</th>
                        <th className="px-4 py-3 text-right">Share iFood</th>
                        {canEdit && <th className="px-4 py-3 text-right">Ações</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                      {monthlySeries.map((m) => {
                        const mLabel = MONTH_NAMES[(m.monthNum || 1) - 1] || m.yearMonth.slice(5, 7);
                        const tmIfood = m.ifoodOrders > 0 ? m.ifood / m.ifoodOrders : 0;
                        const tmLoja = m.storeOrders > 0 ? m.loja / m.storeOrders : 0;
                        const totalPed = m.storeOrders + m.ifoodOrders;
                        const tmGeral = totalPed > 0 ? m.total / totalPed : 0;
                        const shareIfood = m.total > 0 ? (m.ifood / m.total) * 100 : 0;
                        return (
                          <tr
                            key={m.yearMonth}
                            className="hover:bg-[#F6F8F6]/60 dark:hover:bg-[#18261B]/40"
                          >
                            <td className="px-4 py-3 font-medium whitespace-nowrap">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                {mLabel}
                              </span>{' '}
                              <span className="ml-1 rounded bg-[#F6F8F6] px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-[#0B120D] dark:text-slate-300">
                                {m.year}
                              </span>
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums">
                              {formatBRL(m.ifood)}
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums">
                              {m.ifoodOrders.toLocaleString('pt-BR')}
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-500">
                              {m.ifoodOrders > 0 ? formatBRL(tmIfood) : '—'}
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums">
                              {formatBRL(m.loja)}
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums">
                              {m.storeOrders.toLocaleString('pt-BR')}
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-500">
                              {m.storeOrders > 0 ? formatBRL(tmLoja) : '—'}
                            </td>
                            <td className="px-3 py-3 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                              {formatBRL(m.total)}
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums">
                              {totalPed.toLocaleString('pt-BR')}
                            </td>
                            <td className="px-3 py-3 text-right font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                              {totalPed > 0 ? formatBRL(tmGeral) : '—'}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {formatPct(shareIfood)}
                            </td>
                            {canEdit && (
                              <td className="px-4 py-3 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => openEditor(visibleStores[0]?.id, m.yearMonth)}
                                  className="text-xs font-semibold text-[#193920] hover:underline dark:text-emerald-400"
                                >
                                  Editar
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                      {monthlySeries.length === 0 && (
                        <tr>
                          <td colSpan={canEdit ? 12 : 11} className="px-6 py-8 text-center text-slate-500">
                            Nenhum lançamento mensal encontrado para o filtro selecionado.
                          </td>
                        </tr>
                      )}
                    </tbody>
                    {monthlySeries.length > 0 && (
                      <tfoot className="border-t-2 border-[#E2E7E2] bg-[#F6F8F6] font-bold text-slate-900 dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-100">
                        <tr>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            TOTAL DO PERÍODO ({monthlySeries.length}m)
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                            {formatBRL(sumIfood)}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                            {sumPedIfood.toLocaleString('pt-BR')}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                            {sumPedIfood > 0 ? formatBRL(sumIfood / sumPedIfood) : '—'}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                            {formatBRL(sumLoja)}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                            {sumPedLoja.toLocaleString('pt-BR')}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                            {sumPedLoja > 0 ? formatBRL(sumLoja / sumPedLoja) : '—'}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums text-[#193920] dark:text-emerald-400">
                            {formatBRL(sumTotal)}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                            {sumPedTotal.toLocaleString('pt-BR')}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                            {sumPedTotal > 0 ? formatBRL(sumTotal / sumPedTotal) : '—'}
                          </td>
                          <td className="px-4 py-3.5 text-right font-mono tabular-nums">
                            {sumTotal > 0 ? formatPct((sumIfood / sumTotal) * 100) : '0,0%'}
                          </td>
                          {canEdit && <td />}
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* ===================== TAB: DESEMPENHO CONSOLIDADO / POR UNIDADE ===================== */}
      {subTab === 'unit_performance' && (() => {
        const isSingleUnit = activeUnitPerfStoreId !== 'all';
        const focusedStoreMeta = isSingleUnit
          ? stores.find((s) => s.id === activeUnitPerfStoreId)
          : undefined;
        const focusedRow = isSingleUnit
          ? storeBreakdown.find((r) => r.id === activeUnitPerfStoreId)
          : undefined;

        const sumIfood = storeBreakdown.reduce((s, r) => s + r.ifood, 0);
        const sumPedIfood = storeBreakdown.reduce((s, r) => s + r.ordersIfood, 0);
        const sumLoja = storeBreakdown.reduce((s, r) => s + r.loja, 0);
        const sumPedLoja = storeBreakdown.reduce((s, r) => s + r.ordersLoja, 0);
        const sumTotal = sumIfood + sumLoja;
        const sumPedTotal = sumPedIfood + sumPedLoja;

        // Network total for single-unit share calculation
        const includedNetworkIds = new Set(
          stores.filter((s) => s.revenueIncluded !== false).map((s) => s.id),
        );
        const networkPeriodTotal = normalizedMonthlySales
          .filter((m) => {
            if (!includedNetworkIds.has(m.storeId)) return false;
            const y = Number(m.month.slice(0, 4));
            const mo = Number(m.month.slice(5, 7));
            if (selectedYears.length > 0 && !selectedYears.includes(y)) return false;
            if (selectedMonths.length > 0 && !selectedMonths.includes(mo)) return false;
            return true;
          })
          .reduce((acc, m) => acc + (m.storeSales || 0) + (m.ifoodSales || 0), 0);

        const singleUnitMonths = isSingleUnit
          ? [...monthlySeries].sort((a, b) => a.yearMonth.localeCompare(b.yearMonth))
          : [];

        return (
          <div className="space-y-5">
            {/* Filters & Export Bar */}
            <div className="space-y-3 rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {isSingleUnit && focusedStoreMeta ? (
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                      {focusedStoreMeta.name}
                    </h3>
                    <span className="text-xs font-medium text-slate-500">
                      {focusedStoreMeta.type === 'matriz'
                        ? 'Matriz'
                        : focusedStoreMeta.type === 'filial'
                          ? 'Filial Própria'
                          : 'Franquia'}
                    </span>
                    <span
                      className={`text-xs font-semibold ${
                        focusedStoreMeta.active
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      · {focusedStoreMeta.active ? 'Ativa' : 'Encerrada'}
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={classFilter}
                      onChange={(e) => setClassFilter(e.target.value as 'all' | StoreType)}
                      className="rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-2.5 py-1.5 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                    >
                      <option value="all">Classificação: Todas</option>
                      <option value="matriz">Matriz</option>
                      <option value="filial">Filial Própria</option>
                      <option value="franquia">Franquia</option>
                    </select>
                    <select
                      value={statusFilter}
                      onChange={(e) =>
                        setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')
                      }
                      className="rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-2.5 py-1.5 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                    >
                      <option value="all">Status: Todas</option>
                      <option value="active">Somente Ativas</option>
                      <option value="inactive">Encerradas</option>
                    </select>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {!isSingleUnit && canEdit && (
                    <button
                      type="button"
                      onClick={() => setShowRevStoresModal(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-white px-3 py-1.5 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                    >
                      <Building2 className="h-3.5 w-3.5" />
                      Lojas no Faturamento
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      isSingleUnit && focusedStoreMeta
                        ? exportRowsToExcel(
                            `Desempenho ${focusedStoreMeta.name}`,
                            `crepelocks-360-${focusedStoreMeta.id}`,
                            singleUnitMonths.map((m) => ({
                              MesAno: m.yearMonth,
                              'Fat. iFood (R$)': m.ifood,
                              'Ped. iFood': m.ifoodOrders,
                              'TM iFood (R$)':
                                m.ifoodOrders > 0 ? Number((m.ifood / m.ifoodOrders).toFixed(2)) : 0,
                              'Fat. Loja (R$)': m.loja,
                              'Ped. Loja': m.storeOrders,
                              'TM Loja (R$)':
                                m.storeOrders > 0 ? Number((m.loja / m.storeOrders).toFixed(2)) : 0,
                              'Fat. Total (R$)': m.total,
                              Pedidos: m.ifoodOrders + m.storeOrders,
                            })),
                          )
                        : exportRowsToExcel(
                            'Desempenho por Unidade',
                            'crepelocks-360-desempenho-unidades',
                            storeBreakdown.map((r) => ({
                              Loja: r.name,
                              Classificacao:
                                r.type === 'matriz'
                                  ? 'Matriz'
                                  : r.type === 'filial'
                                    ? 'Filial Própria'
                                    : 'Franquia',
                              Status: r.active
                                ? 'Ativa'
                                : `Encerrada${r.closedYear ? ` (${r.closedYear})` : ''}`,
                              'Fat. iFood (R$)': r.ifood,
                              'Ped. iFood': r.ordersIfood,
                              'TM iFood (R$)': Number(r.tmIfood.toFixed(2)),
                              'Fat. Loja (R$)': r.loja,
                              'Ped. Loja': r.ordersLoja,
                              'TM Loja (R$)': Number(r.tmLoja.toFixed(2)),
                              'Fat. Geral (R$)': r.total,
                              Pedidos: r.totalOrders,
                              'TM Geral (R$)': Number(r.tmGeral.toFixed(2)),
                              '% Rede': Number(r.shareTotalPct.toFixed(1)),
                            })),
                          )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-white px-3 py-1.5 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Excel
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      isSingleUnit && focusedStoreMeta
                        ? exportTableToPdf(
                            `Desempenho Mensal — ${focusedStoreMeta.name}`,
                            `Total: ${formatBRL(sumTotal)} | Pedidos: ${sumPedTotal.toLocaleString('pt-BR')}`,
                            ['Mês/Ano', 'Fat. iFood', 'Fat. Loja', 'Fat. Total', 'Pedidos', 'TM Geral'],
                            singleUnitMonths.map((m) => {
                              const totPed = m.ifoodOrders + m.storeOrders;
                              return [
                                m.yearMonth,
                                formatBRL(m.ifood),
                                formatBRL(m.loja),
                                formatBRL(m.total),
                                totPed.toLocaleString('pt-BR'),
                                totPed > 0 ? formatBRL(m.total / totPed) : '—',
                              ];
                            }),
                            `crepelocks-360-${focusedStoreMeta.id}`,
                          )
                        : exportTableToPdf(
                            'Desempenho Comparativo por Loja',
                            `Rede: ${formatBRL(sumTotal)} | Pedidos: ${sumPedTotal.toLocaleString('pt-BR')}`,
                            ['Loja', 'Tipo', 'Status', 'Fat. iFood', 'Fat. Loja', 'Fat. Geral', 'Pedidos', 'TM', '% Rede'],
                            storeBreakdown.map((r) => [
                              r.name,
                              r.type === 'matriz' ? 'Matriz' : r.type === 'filial' ? 'Filial Própria' : 'Franquia',
                              r.active ? 'Ativa' : `Encerrada${r.closedYear ? ` (${r.closedYear})` : ''}`,
                              formatBRL(r.ifood),
                              formatBRL(r.loja),
                              formatBRL(r.total),
                              r.totalOrders.toLocaleString('pt-BR'),
                              r.totalOrders > 0 ? formatBRL(r.tmGeral) : '—',
                              formatPct(r.shareTotalPct),
                            ]),
                            'crepelocks-360-desempenho-unidades',
                          )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-white px-3 py-1.5 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    PDF
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => openEditor(isSingleUnit ? activeUnitPerfStoreId : undefined)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#122B18] whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Lançar Mês
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E7E2] pt-2.5 text-xs dark:border-[#223125]">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="mr-1 font-medium text-slate-500">Anos:</span>
                    <button
                      type="button"
                      onClick={() => setSelectedYears([])}
                      className={`rounded px-2 py-1 font-medium ${
                        selectedYears.length === 0
                          ? 'bg-[#193920] text-white'
                          : 'bg-[#F6F8F6] text-slate-600 dark:bg-[#0B120D] dark:text-slate-300'
                      }`}
                    >
                      Todos
                    </button>
                    {availableYears.map((y) => {
                      const active = selectedYears.includes(y);
                      return (
                        <button
                          key={y}
                          type="button"
                          onClick={() =>
                            setSelectedYears((prev) =>
                              active ? prev.filter((x) => x !== y) : [...prev, y],
                            )
                          }
                          className={`rounded px-2 py-1 font-mono font-medium ${
                            active
                              ? 'bg-[#193920] text-white'
                              : 'bg-[#F6F8F6] text-slate-600 dark:bg-[#0B120D] dark:text-slate-300'
                          }`}
                        >
                          {y}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="mr-1 font-medium text-slate-500">Meses:</span>
                    <button
                      type="button"
                      onClick={() => setSelectedMonths([])}
                      className={`rounded px-2 py-1 font-medium ${
                        selectedMonths.length === 0
                          ? 'bg-[#193920] text-white'
                          : 'bg-[#F6F8F6] text-slate-600 dark:bg-[#0B120D] dark:text-slate-300'
                      }`}
                    >
                      Todos
                    </button>
                    {MONTH_NAMES.map((label, idx) => {
                      const m = idx + 1;
                      const active = selectedMonths.includes(m);
                      return (
                        <button
                          key={label}
                          type="button"
                          onClick={() =>
                            setSelectedMonths((prev) =>
                              active ? prev.filter((x) => x !== m) : [...prev, m],
                            )
                          }
                          className={`rounded px-2 py-1 font-medium ${
                            active
                              ? 'bg-[#193920] text-white'
                              : 'bg-[#F6F8F6] text-slate-600 dark:bg-[#0B120D] dark:text-slate-300'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {isSingleUnit && focusedStoreMeta ? (
              <>
                {/* 4 Focused KPI Cards for Single Store */}
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
                    <p className="text-xs font-medium text-slate-500">Faturamento da Unidade</p>
                    <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#193920] dark:text-emerald-400">
                      {formatBRL(focusedRow?.total || 0)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {(focusedRow?.totalOrders || 0).toLocaleString('pt-BR')} pedidos
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
                    <p className="text-xs font-medium text-slate-500">Loja Física / Balcão</p>
                    <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatBRL(focusedRow?.loja || 0)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {(focusedRow?.ordersLoja || 0).toLocaleString('pt-BR')} ped. (
                      {focusedRow && focusedRow.total > 0
                        ? formatPct((focusedRow.loja / focusedRow.total) * 100)
                        : '0,0%'}
                      )
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
                    <p className="text-xs font-medium text-slate-500">iFood Delivery</p>
                    <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatBRL(focusedRow?.ifood || 0)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {(focusedRow?.ordersIfood || 0).toLocaleString('pt-BR')} ped. (
                      {focusedRow && focusedRow.total > 0
                        ? formatPct((focusedRow.ifood / focusedRow.total) * 100)
                        : '0,0%'}
                      )
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
                    <p className="text-xs font-medium text-slate-500">Ticket Médio &amp; % Rede</p>
                    <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {focusedRow && focusedRow.totalOrders > 0
                        ? formatBRL(focusedRow.tmGeral)
                        : '—'}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Participação na rede:{' '}
                      <strong className="font-mono">
                        {networkPeriodTotal > 0 && focusedRow
                          ? formatPct((focusedRow.total / networkPeriodTotal) * 100)
                          : '0,0%'}
                      </strong>
                    </p>
                  </div>
                </div>

                {focusedStoreMeta.revenueIncluded === false && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    <span>
                      Esta unidade está marcada como <strong>oculta</strong> na consolidação geral de faturamento da rede.
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() =>
                          handleToggleStoreRevenueConfig(focusedStoreMeta, {
                            revenueIncluded: true,
                          })
                        }
                        className="rounded-lg bg-[#193920] px-3 py-1.5 font-semibold text-white hover:bg-[#122B18]"
                      >
                        Incluir no Faturamento da Rede
                      </button>
                    )}
                  </div>
                )}

                {/* Single-Store Monthly Evolution Chart */}
                {singleUnitMonths.length > 0 && (() => {
                  const avgUnitTotal =
                    singleUnitMonths.reduce((acc, m) => acc + m.total, 0) /
                    Math.max(1, singleUnitMonths.length);
                  const blankMonths = singleUnitMonths.filter(
                    (m) => m.total <= 0 || (avgUnitTotal > 10000 && m.total < 500),
                  );
                  return (
                    <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                          Evolução Mensal — {focusedStoreMeta.name}
                        </h3>
                      </div>
                      {blankMonths.length > 0 && (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                          <span>
                            {blankMonths.length === 1
                              ? `O mês ${blankMonths[0].yearMonth} está com faturamento ${formatBRL(blankMonths[0].total)}, por isso não aparece barra no gráfico.`
                              : `${blankMonths.length} meses (${blankMonths.map((b) => b.yearMonth).join(', ')}) estão zerados ou muito baixos, sem barra visível no gráfico.`}
                          </span>
                          {canEdit && (
                            <div className="flex flex-wrap items-center gap-2">
                              {blankMonths.map((b) => {
                                const hasOfficial = REVENUE_ENTRY_SEEDS.some(
                                  (e) =>
                                    e.yearMonth === b.yearMonth &&
                                    resolveCanonicalStoreId(e.storeId) === focusedStoreMeta.id,
                                );
                                return (
                                  <React.Fragment key={b.yearMonth}>
                                    {hasOfficial && (
                                      <button
                                        type="button"
                                        disabled={saving}
                                        onClick={() =>
                                          handleRestoreOfficialMonth(focusedStoreMeta.id, b.yearMonth)
                                        }
                                        className="rounded-md bg-[#193920] px-2.5 py-1 font-semibold text-white hover:bg-[#122B18] disabled:opacity-50"
                                      >
                                        Restaurar {b.yearMonth}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => openEditor(focusedStoreMeta.id, b.yearMonth)}
                                      className="rounded-md border border-amber-400 bg-white px-2.5 py-1 font-semibold text-amber-950 hover:bg-amber-100 dark:border-amber-700 dark:bg-[#0B120D] dark:text-amber-200"
                                    >
                                      Editar {b.yearMonth}
                                    </button>
                                  </React.Fragment>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                      <div className="mt-4 h-64 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={singleUnitMonths}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E7E2" />
                            <XAxis dataKey="yearMonth" tick={{ fontSize: 11 }} />
                            <YAxis tick={{ fontSize: 11 }} />
                            <Tooltip formatter={(v: unknown) => formatBRL(Number(v || 0))} />
                            <Legend />
                            <Bar
                              dataKey="loja"
                              name="Loja Física"
                              stackId="a"
                              fill="#193920"
                              maxBarSize={56}
                            />
                            <Bar
                              dataKey="ifood"
                              name="iFood Delivery"
                              stackId="a"
                              fill="#4D9E61"
                              maxBarSize={56}
                            />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  );
                })()}

                {/* Single-Store Month-by-Month Breakdown Table */}
                <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
                  <div className="border-b border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
                    <h3 className="font-display text-base font-bold">
                      Histórico Mensal — {focusedStoreMeta.name}
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Faturamento, pedidos, ticket médio e share iFood mês a mês
                    </p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#F6F8F6] text-[11px] font-medium text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                        <tr>
                          <th className="px-4 py-3">Mês / Ano</th>
                          <th className="px-3 py-3 text-right">Fat. iFood</th>
                          <th className="px-3 py-3 text-right">Ped. iFood</th>
                          <th className="px-3 py-3 text-right">TM iFood</th>
                          <th className="px-3 py-3 text-right">Fat. Loja</th>
                          <th className="px-3 py-3 text-right">Ped. Loja</th>
                          <th className="px-3 py-3 text-right">TM Loja</th>
                          <th className="px-3 py-3 text-right">Fat. Total</th>
                          <th className="px-3 py-3 text-right">Pedidos</th>
                          <th className="px-3 py-3 text-right">TM Geral</th>
                          <th className="px-4 py-3 text-right">Share iFood</th>
                          {canEdit && <th className="px-4 py-3 text-right">Ações</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                        {singleUnitMonths.length === 0 ? (
                          <tr>
                            <td colSpan={12} className="px-6 py-8 text-center text-slate-500">
                              Nenhum lançamento de faturamento para esta unidade no período filtrado.
                            </td>
                          </tr>
                        ) : (
                          singleUnitMonths.map((m) => {
                            const totPed = m.ifoodOrders + m.storeOrders;
                            const tmIfood = m.ifoodOrders > 0 ? m.ifood / m.ifoodOrders : 0;
                            const tmLoja = m.storeOrders > 0 ? m.loja / m.storeOrders : 0;
                            const tmGeral = totPed > 0 ? m.total / totPed : 0;
                            const shareIfood = m.total > 0 ? (m.ifood / m.total) * 100 : 0;
                            return (
                              <tr
                                key={m.yearMonth}
                                className="hover:bg-[#F6F8F6]/60 dark:hover:bg-[#18261B]/40"
                              >
                                <td className="px-4 py-3 font-mono font-semibold">
                                  {MONTH_NAMES[m.monthNum - 1]} {m.year}
                                </td>
                                <td className="px-3 py-3 text-right font-mono tabular-nums">
                                  {formatBRL(m.ifood)}
                                </td>
                                <td className="px-3 py-3 text-right font-mono tabular-nums">
                                  {m.ifoodOrders.toLocaleString('pt-BR')}
                                </td>
                                <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-500">
                                  {m.ifoodOrders > 0 ? formatBRL(tmIfood) : '—'}
                                </td>
                                <td className="px-3 py-3 text-right font-mono tabular-nums">
                                  {formatBRL(m.loja)}
                                </td>
                                <td className="px-3 py-3 text-right font-mono tabular-nums">
                                  {m.storeOrders.toLocaleString('pt-BR')}
                                </td>
                                <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-500">
                                  {m.storeOrders > 0 ? formatBRL(tmLoja) : '—'}
                                </td>
                                <td className="px-3 py-3 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                                  {formatBRL(m.total)}
                                </td>
                                <td className="px-3 py-3 text-right font-mono tabular-nums">
                                  {totPed.toLocaleString('pt-BR')}
                                </td>
                                <td className="px-3 py-3 text-right font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                                  {totPed > 0 ? formatBRL(tmGeral) : '—'}
                                </td>
                                <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                  {formatPct(shareIfood)}
                                </td>
                                {canEdit && (
                                  <td className="px-4 py-3 text-right whitespace-nowrap">
                                    <button
                                      type="button"
                                      onClick={() => openEditor(activeUnitPerfStoreId, m.yearMonth)}
                                      className="font-semibold text-[#193920] hover:underline dark:text-emerald-400"
                                    >
                                      Editar
                                    </button>
                                  </td>
                                )}
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            ) : (
              <>
                {/* 3 KPI Summary Cards (Visão Geral Todas as Lojas) */}
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
                    <p className="text-xs font-medium text-slate-500">Faturamento Geral da Rede</p>
                    <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#193920] dark:text-emerald-400">
                      {formatBRL(sumTotal)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {sumPedTotal.toLocaleString('pt-BR')} pedidos · Ticket Médio {sumPedTotal > 0 ? formatBRL(sumTotal / sumPedTotal) : '—'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
                    <p className="text-xs font-medium text-slate-500">Consolidado Loja Física</p>
                    <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatBRL(sumLoja)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {sumPedLoja.toLocaleString('pt-BR')} pedidos ({sumTotal > 0 ? formatPct((sumLoja / sumTotal) * 100) : '0,0%'})
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
                    <p className="text-xs font-medium text-slate-500">Consolidado iFood Delivery</p>
                    <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatBRL(sumIfood)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {sumPedIfood.toLocaleString('pt-BR')} pedidos ({sumTotal > 0 ? formatPct((sumIfood / sumTotal) * 100) : '0,0%'})
                    </p>
                  </div>
                </div>

                {/* Comparative Bar Chart Across Stores */}
                {storeBreakdown.length > 0 && (
                  <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                          Comparativo de Faturamento por Unidade
                        </h3>
                        <p className="text-xs text-slate-500">
                          Loja Física e iFood Delivery no período filtrado — clique no nome da loja abaixo para ver mês a mês
                        </p>
                      </div>
                    </div>
                    <div className="mt-4 h-72 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={storeBreakdown.map((r) => ({
                            ...r,
                            shortLabel: r.name.replace(/^Loja\s+/i, ''),
                          }))}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#E2E7E2" />
                          <XAxis dataKey="shortLabel" tick={{ fontSize: 11 }} />
                          <YAxis tick={{ fontSize: 11 }} />
                          <Tooltip formatter={(v: unknown) => formatBRL(Number(v || 0))} />
                          <Legend />
                          <Bar
                            dataKey="loja"
                            stackId="unit"
                            name="Loja Física"
                            fill="#193920"
                            maxBarSize={56}
                          />
                          <Bar
                            dataKey="ifood"
                            stackId="unit"
                            name="iFood Delivery"
                            fill="#4D9E61"
                            maxBarSize={56}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                )}

                {/* Desempenho Comparativo por Loja Table */}
                <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
                  <div className="border-b border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
                    <h3 className="font-display text-base font-bold">
                      Desempenho Comparativo por Loja
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Ranking com classificação (Matriz, Filial Própria ou Franquia), pedidos, ticket médio e participação na rede
                    </p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#F6F8F6] text-[11px] font-medium text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                        <tr>
                          <th className="px-4 py-3">Loja</th>
                          <th className="px-3 py-3">Classificação</th>
                          <th className="px-3 py-3">Status</th>
                          <th className="px-3 py-3 text-right">Fat. iFood</th>
                          <th className="px-3 py-3 text-right">Ped. iFood</th>
                          <th className="px-3 py-3 text-right">TM iFood</th>
                          <th className="px-3 py-3 text-right">Fat. Loja</th>
                          <th className="px-3 py-3 text-right">Ped. Loja</th>
                          <th className="px-3 py-3 text-right">TM Loja</th>
                          <th className="px-3 py-3 text-right">Fat. (Geral (Loja + iFood))</th>
                          <th className="px-3 py-3 text-right">Pedidos</th>
                          <th className="px-3 py-3 text-right">TM</th>
                          <th className="px-4 py-3 text-right">% Rede</th>
                          {canEdit && <th className="px-4 py-3 text-right">Ações</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                        {storeBreakdown.map((row) => (
                          <tr
                            key={row.id}
                            className="hover:bg-[#F6F8F6]/60 dark:hover:bg-[#18261B]/40"
                          >
                            <td className="px-4 py-3.5 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => onUnitPerfStoreChange?.(row.id)}
                                className="text-left hover:text-[#193920] hover:underline dark:hover:text-emerald-400"
                              >
                                {row.name}
                              </button>
                            </td>
                            <td className="px-3 py-3.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {row.type === 'matriz'
                                ? 'Matriz'
                                : row.type === 'filial'
                                  ? 'Filial Própria'
                                  : 'Franquia'}
                            </td>
                            <td className="px-3 py-3.5 whitespace-nowrap">
                              {row.active ? (
                                <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                  Ativa
                                </span>
                              ) : (
                                <span className="font-semibold text-amber-700 dark:text-amber-400">
                                  Encerrada{row.closedYear ? ` (${row.closedYear})` : ''}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                              {formatBRL(row.ifood)}
                            </td>
                            <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                              {row.ordersIfood.toLocaleString('pt-BR')}
                            </td>
                            <td className="px-3 py-3.5 text-right font-mono tabular-nums text-slate-500">
                              {row.ordersIfood > 0 ? formatBRL(row.tmIfood) : '—'}
                            </td>
                            <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                              {formatBRL(row.loja)}
                            </td>
                            <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                              {row.ordersLoja.toLocaleString('pt-BR')}
                            </td>
                            <td className="px-3 py-3.5 text-right font-mono tabular-nums text-slate-500">
                              {row.ordersLoja > 0 ? formatBRL(row.tmLoja) : '—'}
                            </td>
                            <td className="px-3 py-3.5 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                              {formatBRL(row.total)}
                            </td>
                            <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                              {row.totalOrders.toLocaleString('pt-BR')}
                            </td>
                            <td className="px-3 py-3.5 text-right font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                              {row.totalOrders > 0 ? formatBRL(row.tmGeral) : '—'}
                            </td>
                            <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {formatPct(row.shareTotalPct)}
                            </td>
                            {canEdit && (
                              <td className="px-4 py-3.5 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => openEditor(row.id)}
                                  className="font-semibold text-[#193920] hover:underline dark:text-emerald-400"
                                >
                                  + Lançar
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="border-t-2 border-[#E2E7E2] bg-[#F6F8F6] font-bold text-slate-900 dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-100">
                        <tr>
                          <td colSpan={3} className="px-4 py-3.5 whitespace-nowrap">
                            TOTAL DA REDE ({storeBreakdown.length} lojas)
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                            {formatBRL(sumIfood)}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                            {sumPedIfood.toLocaleString('pt-BR')}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                            {sumPedIfood > 0 ? formatBRL(sumIfood / sumPedIfood) : '—'}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                            {formatBRL(sumLoja)}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                            {sumPedLoja.toLocaleString('pt-BR')}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                            {sumPedLoja > 0 ? formatBRL(sumLoja / sumPedLoja) : '—'}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums text-[#193920] dark:text-emerald-400">
                            {formatBRL(sumTotal)}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                            {sumPedTotal.toLocaleString('pt-BR')}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                            {sumPedTotal > 0 ? formatBRL(sumTotal / sumPedTotal) : '—'}
                          </td>
                          <td className="px-4 py-3.5 text-right font-mono tabular-nums">100,0%</td>
                          {canEdit && <td />}
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        );
      })()}

      {/* ===================== TAB 2: OVERVIEW / INFLATION & REVENUE ===================== */}
      {subTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
              <p className="text-xs font-medium text-slate-500">Inflação Acumulada (12M)</p>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
                +{formatPct(inflationDashboard.avg12m)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Variação último mês: {inflationDashboard.avgMom >= 0 ? '+' : ''}
                {formatPct(inflationDashboard.avgMom)}
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
              <p className="text-xs font-medium text-slate-500">Faturamento Consolidado</p>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#193920] dark:text-emerald-400">
                {formatBRL(revKpis.totalRevAll)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {visibleStores.length} lojas · {revKpis.totalOrdersAll.toLocaleString('pt-BR')} pedidos
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
              <p className="text-xs font-medium text-slate-500">Insumos em Alerta de Alta</p>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-red-600 dark:text-red-400">
                {inflationDashboard.outliers.length}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Acima da tolerância da categoria
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
              <p className="text-xs font-medium text-slate-500">Insumos Sem Cotação</p>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {inflationDashboard.unpricedCount}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                De {quoteMatrixRows.length} insumos rastreados
              </p>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
              <h3 className="font-display text-base font-semibold">
                Índice de Inflação de Insumos (Base 100)
              </h3>
              <div className="mt-4 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={inflationDashboard.monthlyIndexSeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E7E2" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                    <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Line
                      type="monotone"
                      dataKey="index"
                      name="Índice Base 100"
                      stroke="#193920"
                      strokeWidth={2.5}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
              <h3 className="font-display text-base font-semibold">
                Inflação por Categoria (Mês vs 12M)
              </h3>
              <div className="mt-4 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={inflationDashboard.byCategory}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E7E2" />
                    <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="avgMom" name="Mês (%)" fill="#4D9E61" />
                    <Bar dataKey="avg12m" name="Acum. 12M (%)" fill="#193920" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Top Risers 12M & Top Revenue Units */}
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
              <div className="border-b border-[#E2E7E2] px-5 py-3.5 dark:border-[#223125]">
                <h3 className="font-display text-sm font-semibold">
                  Ranking Maiores Altas em 12 Meses
                </h3>
              </div>
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F6F8F6] text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5">Insumo</th>
                    <th className="px-4 py-2.5 text-right">Preço Atual</th>
                    <th className="px-4 py-2.5 text-right">Mês %</th>
                    <th className="px-4 py-2.5 text-right">12M %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                  {inflationDashboard.topRisers12m.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-xs text-slate-500">
                        Nenhum insumo com cotação cadastrada para calcular ranking de variação.
                      </td>
                    </tr>
                  ) : (
                    inflationDashboard.topRisers12m.map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-2.5 font-medium">
                          {r.name}
                          <span className="block text-[11px] text-slate-500">{r.category}</span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatBRL(r.currentPrice || 0)}/{r.unit}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                          +{formatPct(r.momPct)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-red-600 dark:text-red-400">
                          +{formatPct(r.trailing12mPct)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
              <div className="border-b border-[#E2E7E2] px-5 py-3.5 dark:border-[#223125]">
                <h3 className="font-display text-sm font-semibold">
                  Top Unidades por Faturamento
                </h3>
              </div>
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F6F8F6] text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5">Loja</th>
                    <th className="px-4 py-2.5 text-right">Loja Física</th>
                    <th className="px-4 py-2.5 text-right">iFood</th>
                    <th className="px-4 py-2.5 text-right">Total (% Rede)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                  {storeBreakdown.slice(0, 8).map((row) => (
                    <tr key={row.id}>
                      <td className="px-4 py-2.5 font-medium">
                        {row.name}
                        <span className="block text-[11px] text-slate-500">
                          {row.totalOrders.toLocaleString('pt-BR')} pedidos · TM {row.totalOrders > 0 ? formatBRL(row.tmGeral) : '—'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatBRL(row.loja)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatBRL(row.ifood)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-[#193920] dark:text-emerald-400">
                        {formatBRL(row.total)} ({formatPct(row.shareTotalPct)})
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================== TAB 3: MONTHLY QUOTE MATRIX (INLINE CELLS + MANUAL OVERRIDE + NEW ING) ===================== */}
      {subTab === 'quotes' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-1 flex-wrap items-center gap-3">
              <div className="relative min-w-[220px] flex-1">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  placeholder="Buscar insumo na matriz de cotações..."
                  value={quoteSearch}
                  onChange={(e) => setQuoteSearch(e.target.value)}
                  className="w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] py-2 pr-3 pl-9 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              <select
                value={quoteCat}
                onChange={(e) => setQuoteCat(e.target.value)}
                className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
              >
                <option value="all">Todas Categorias</option>
                {quoteCategories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canEdit && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowNewIngModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-3 py-2 text-xs font-semibold text-white hover:bg-[#122B18]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Novo Insumo
                  </button>
                  <input
                    ref={quotesFileRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleImportQuotesSpreadsheet}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => quotesFileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#193920]/30 bg-[#EBF3EC] px-3 py-2 text-xs font-semibold text-[#193920] dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Upload Planilha (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSheetsImport(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs font-medium text-slate-700 dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-200"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Google Sheets (CSV)
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    'Matriz Cotações',
                    'crepelocks-360-cotacoes',
                    filteredQuoteRows.map((r) => {
                      const row: Record<string, string | number> = {
                        Insumo: r.name,
                        Categoria: r.category,
                        Unidade: r.unit,
                        'Atual (R$)': r.currentPrice || 0,
                        'Manual (R$)': r.storeCostManual || 0,
                        'MoM (%)': r.momPct,
                        '12M (%)': r.trailing12mPct,
                        Status: r.status,
                      };
                      availableQuoteMonths.slice(-6).forEach((m) => {
                        row[m] = r.prices[m] || 0;
                      });
                      return row;
                    }),
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Excel
              </button>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
            <div className="border-b border-[#E2E7E2] px-4 py-2 text-[11px] text-slate-500 dark:border-[#223125]">
              Clique em qualquer célula de mês ou no Custo Manual para editar diretamente na planilha.
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F6F8F6] font-medium text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Insumo</th>
                    <th className="px-3 py-3 text-right">Preço Atual</th>
                    {availableQuoteMonths.slice(-6).map((m) => (
                      <th key={m} className="px-3 py-3 text-right font-mono">
                        {m}
                      </th>
                    ))}
                    <th className="px-3 py-3 text-right">Custo Manual</th>
                    <th className="px-3 py-3 text-right">MoM %</th>
                    <th className="px-3 py-3 text-right">12M %</th>
                    <th className="px-3 py-3">Status</th>
                    {canEdit && <th className="px-4 py-3 text-right">Modal</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                  {filteredQuoteRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={11 + (canEdit ? 1 : 0)}
                        className="px-6 py-10 text-center text-xs text-slate-500"
                      >
                        <p className="font-semibold text-slate-700 dark:text-slate-300">
                          {ingredients.length === 0
                            ? 'Nenhum insumo cadastrado na Base de Custos ainda.'
                            : 'Nenhum insumo encontrado para os filtros aplicados.'}
                        </p>
                        <div className="mt-3 flex flex-wrap justify-center gap-2">
                          {ingredients.length === 0 ? (
                            canEdit && (
                              <button
                                type="button"
                                onClick={() => setShowNewIngModal(true)}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#122B18]"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                Cadastrar Novo Insumo
                              </button>
                            )
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setQuoteSearch('');
                                setQuoteCat('all');
                              }}
                              className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-[#F6F8F6] dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-200"
                            >
                              Limpar filtros
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ) : (
                  filteredQuoteRows.map((row) => {
                    const manualKey = `man_${row.id}`;
                    const editingManual = inlineManualKey === manualKey;
                    return (
                      <tr key={row.id} className="hover:bg-[#F6F8F6]/60 dark:hover:bg-[#18261B]/40">
                        <td className="px-4 py-2.5">
                          <p className="font-medium text-slate-900 dark:text-slate-100">
                            {row.name}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {row.category} · {row.unit}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-[#193920] dark:text-emerald-400">
                          {row.currentPrice && row.currentPrice > 0
                            ? `${formatBRL(row.currentPrice)}/${row.unit}`
                            : '—'}
                        </td>
                        {availableQuoteMonths.slice(-6).map((m) => {
                          const cellKey = `${row.id}_${m}`;
                          const isEditing = inlineCellKey === cellKey;
                          return (
                            <td key={m} className="px-3 py-2.5 text-right font-mono tabular-nums">
                              {isEditing ? (
                                <input
                                  type="number"
                                  step="0.01"
                                  autoFocus
                                  value={inlineCellVal}
                                  onChange={(e) => setInlineCellVal(e.target.value)}
                                  onBlur={() => handleSaveInlineCellQuote(row, m, inlineCellVal)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleSaveInlineCellQuote(row, m, inlineCellVal);
                                    if (e.key === 'Escape') setInlineCellKey(null);
                                  }}
                                  className="w-20 rounded border border-[#193920] bg-white px-1.5 py-0.5 text-right font-mono text-xs dark:bg-[#0B120D]"
                                />
                              ) : (
                                <button
                                  type="button"
                                  disabled={!canEdit}
                                  onClick={() => {
                                    setInlineCellKey(cellKey);
                                    setInlineCellVal(String(row.prices[m] || ''));
                                  }}
                                  className="rounded px-1 py-0.5 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                                >
                                  {row.prices[m] ? formatBRL(row.prices[m]) : '—'}
                                </button>
                              )}
                            </td>
                          );
                        })}
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          {editingManual ? (
                            <input
                              type="number"
                              step="0.01"
                              autoFocus
                              value={inlineManualVal}
                              onChange={(e) => setInlineManualVal(e.target.value)}
                              onBlur={() => handleSaveInlineManualCost(row, inlineManualVal)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleSaveInlineManualCost(row, inlineManualVal);
                                if (e.key === 'Escape') setInlineManualKey(null);
                              }}
                              className="w-20 rounded border border-[#193920] bg-white px-1.5 py-0.5 text-right font-mono text-xs dark:bg-[#0B120D]"
                            />
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={!canEdit}
                                onClick={() => {
                                  setInlineManualKey(manualKey);
                                  setInlineManualVal(String(row.storeCostManual || row.costPerKg || ''));
                                }}
                                className={`rounded px-1.5 py-0.5 text-xs ${
                                  row.storeCostManual
                                    ? 'font-bold text-amber-700 dark:text-amber-400'
                                    : 'text-slate-400 hover:text-slate-700'
                                }`}
                              >
                                {row.storeCostManual ? formatBRL(row.storeCostManual) : 'Auto'}
                              </button>
                              {row.storeCostManual && canEdit && (
                                <button
                                  type="button"
                                  title="Limpar custo manual"
                                  onClick={() => handleSaveInlineManualCost(row, null)}
                                  className="text-slate-400 hover:text-red-600"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-mono tabular-nums ${
                            row.momPct > 0
                              ? 'text-amber-700 dark:text-amber-400'
                              : row.momPct < 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-500'
                          }`}
                        >
                          {row.momPct > 0 ? '+' : ''}
                          {formatPct(row.momPct)}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-mono font-semibold tabular-nums ${
                            row.trailing12mPct > 12
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {row.trailing12mPct > 0 ? '+' : ''}
                          {formatPct(row.trailing12mPct)}
                        </td>
                        <td className="px-3 py-2.5 font-semibold">
                          {row.status === 'critico' ? (
                            <span className="text-red-600 dark:text-red-400">Crítico</span>
                          ) : row.status === 'atencao' ? (
                            <span className="text-amber-700 dark:text-amber-400">Atenção</span>
                          ) : row.status === 'queda' ? (
                            <span className="text-emerald-700 dark:text-emerald-400">Queda</span>
                          ) : row.status === 'estavel' ? (
                            <span className="text-slate-600 dark:text-slate-300">Estável</span>
                          ) : (
                            <span className="text-slate-400">Sem Cotação</span>
                          )}
                        </td>
                        {canEdit && (
                          <td className="px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setQuoteModalIng(row);
                                setQuoteMonth(availableQuoteMonths[availableQuoteMonths.length - 1]);
                                setQuoteVal(String(row.currentPrice || ''));
                              }}
                              className="font-semibold text-[#193920] hover:underline dark:text-emerald-400"
                            >
                              Lançar
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}



      {/* ===================== TAB 4: GRÁFICOS DE CUSTOS (PESQUISA + NORMALIZAÇÃO BASE 100 + 4 KPIs) ===================== */}
      {subTab === 'cost_charts' && (() => {
        const selectedRows = quoteMatrixRows.filter((r) => effectiveComparedIds.includes(r.id));
        const primary = selectedRows[0];
        const avgMomSel = selectedRows.length
          ? selectedRows.reduce((s, r) => s + r.momPct, 0) / selectedRows.length
          : 0;
        const avg12mSel = selectedRows.length
          ? selectedRows.reduce((s, r) => s + r.trailing12mPct, 0) / selectedRows.length
          : 0;
        const topRiserSel = [...selectedRows].sort((a, b) => b.trailing12mPct - a.trailing12mPct)[0];
        return (
          <div className="space-y-6">
            {/* 4 KPI Summary Cards */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
                <p className="text-xs text-slate-500">Última Cotação ({primary?.name || '—'})</p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  {primary?.currentPrice ? `${formatBRL(primary.currentPrice)}/${primary.unit}` : '—'}
                </p>
              </div>
              <div className="rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
                <p className="text-xs text-slate-500">Variação MoM (Seleção)</p>
                <p
                  className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                    avgMomSel > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {avgMomSel > 0 ? '+' : ''}{formatPct(avgMomSel)}
                </p>
              </div>
              <div className="rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
                <p className="text-xs text-slate-500">Acumulado 12M (Seleção)</p>
                <p
                  className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                    avg12mSel > 12 ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-slate-100'
                  }`}
                >
                  {avg12mSel > 0 ? '+' : ''}{formatPct(avg12mSel)}
                </p>
              </div>
              <div className="rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
                <p className="text-xs text-slate-500">Maior Alta na Seleção</p>
                <p className="mt-1 truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                  {topRiserSel ? `${topRiserSel.name} (+${formatPct(topRiserSel.trailing12mPct)})` : '—'}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-semibold">
                    Evolução Histórica de Custos por Insumo
                  </h3>
                  <p className="text-xs text-slate-500">
                    Busque, filtre por categoria e normalize em R$ ou Base 100 para comparar tendências
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      placeholder="Buscar insumo..."
                      value={costChartDropdownSearch}
                      onChange={(e) => setCostChartDropdownSearch(e.target.value)}
                      className="w-44 rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] py-1.5 pr-2 pl-8 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                    />
                  </div>
                  <select
                    value={costChartCat}
                    onChange={(e) => setCostChartCat(e.target.value)}
                    className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-1.5 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <option value="all">Todas Categorias</option>
                    {quoteCategories.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                  <select
                    value={costChartNormBase}
                    onChange={(e) => setCostChartNormBase(e.target.value)}
                    className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-1.5 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <option value="real">Valor Real (R$)</option>
                    {availableQuoteMonths.map((ym) => (
                      <option key={ym} value={ym}>
                        Base 100 em {ym}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="mt-4 flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                {costChartPool.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    {ingredients.length === 0
                      ? 'Nenhum insumo cadastrado ainda.'
                      : 'Nenhum insumo com cotação encontrado para esse filtro.'}
                  </p>
                ) : (
                  costChartPool.slice(0, 60).map((ing) => {
                    const selected = effectiveComparedIds.includes(ing.id);
                    return (
                      <button
                        key={ing.id}
                        type="button"
                        onClick={() =>
                          setComparedIds((prev) => {
                            const base = prev.length ? prev : effectiveComparedIds;
                            if (base.includes(ing.id)) {
                              return base.length > 1 ? base.filter((x) => x !== ing.id) : base;
                            }
                            if (base.length >= 5) return [...base.slice(1), ing.id];
                            return [...base, ing.id];
                          })
                        }
                        className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                          selected
                            ? 'border-[#193920] bg-[#193920] text-white'
                            : 'border-[#E2E7E2] bg-[#F6F8F6] text-slate-600 dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-300'
                        }`}
                      >
                        {ing.name}
                      </button>
                    );
                  })
                )}
              </div>

              <div className="mt-5 h-72 w-full">
                {selectedRows.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center rounded-lg border border-dashed border-[#E2E7E2] bg-[#F6F8F6]/50 p-6 text-center text-xs text-slate-500 dark:border-[#223125] dark:bg-[#0B120D]/40">
                    <p className="font-semibold text-slate-700 dark:text-slate-300">
                      {ingredients.length === 0
                        ? 'Nenhum insumo cadastrado na Base de Custos ainda.'
                        : 'Nenhum insumo com histórico de cotação disponível para o gráfico.'}
                    </p>
                    {ingredients.length === 0 && canEdit ? (
                      <button
                        type="button"
                        onClick={() => setShowNewIngModal(true)}
                        className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#122B18]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Cadastrar Novo Insumo
                      </button>
                    ) : (
                      (costChartDropdownSearch || costChartCat !== 'all') && (
                        <button
                          type="button"
                          onClick={() => {
                            setCostChartDropdownSearch('');
                            setCostChartCat('all');
                          }}
                          className="mt-3 rounded-lg border border-[#E2E7E2] bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-[#F6F8F6] dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-200"
                        >
                          Limpar filtros
                        </button>
                      )
                    )}
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={comparatorChartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E7E2" />
                      <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip
                        formatter={(v: unknown) =>
                          costChartNormBase === 'real'
                            ? formatBRL(Number(v || 0))
                            : `${Number(v || 0).toFixed(1)} pts`
                        }
                      />
                      <Legend />
                      {selectedRows.map((ing, idx) => (
                        <Line
                          key={ing.id}
                          type="monotone"
                          dataKey={ing.name}
                          stroke={LINE_COLORS[idx % LINE_COLORS.length]}
                          strokeWidth={2.5}
                        />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
              <h3 className="font-display text-base font-semibold">
                Variação Média de Custos por Categoria (Mês vs 12M)
              </h3>
              <div className="mt-4 h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={inflationDashboard.byCategory}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E7E2" />
                    <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${v}%`} />
                    <Tooltip formatter={(v: unknown) => `${v}%`} />
                    <Legend />
                    <Bar dataKey="avgMom" name="Mês (%)" fill="#4D9E61" />
                    <Bar dataKey="avg12m" name="Acum. 12M (%)" fill="#193920" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        );
      })()}



      {/* ===================== TAB 10: LOGS DE ATIVIDADE ===================== */}
      {subTab === 'activity_logs' && (() => {
        const actions = Array.from(new Set(auditLogs.map((l) => l.action))).sort();
        const q = logSearch.trim().toLowerCase();
        const filteredLogs = auditLogs
          .filter((l) => logActionFilter === 'all' || l.action === logActionFilter)
          .filter(
            (l) =>
              !q ||
              l.entityName.toLowerCase().includes(q) ||
              l.actorName.toLowerCase().includes(q) ||
              l.details.toLowerCase().includes(q),
          );
        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
              <div className="flex flex-1 flex-wrap items-center gap-2">
                <div className="relative min-w-[200px] flex-1">
                  <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Buscar por usuário, entidade ou detalhe..."
                    value={logSearch}
                    onChange={(e) => setLogSearch(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] py-2 pr-3 pl-9 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <select
                  value={logActionFilter}
                  onChange={(e) => setLogActionFilter(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  <option value="all">Todas as Ações ({auditLogs.length})</option>
                  {actions.map((a) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    'Logs Atividade',
                    'crepelocks-360-logs',
                    filteredLogs.map((l) => ({
                      Data: l.timestamp,
                      Usuario: l.actorName,
                      Acao: l.action,
                      Modulo: l.module,
                      Entidade: l.entityName,
                      Detalhes: l.details,
                    })),
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] px-3 py-2 text-xs font-medium dark:border-[#223125]"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Excel Logs
              </button>
            </div>

            <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F6F8F6] font-medium text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Data/Hora</th>
                      <th className="px-3 py-3">Responsável</th>
                      <th className="px-3 py-3">Ação</th>
                      <th className="px-3 py-3">Entidade</th>
                      <th className="px-4 py-3">Detalhes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                    {filteredLogs.slice(0, 120).map((l) => (
                      <tr key={l.id} className="hover:bg-[#F6F8F6]/60 dark:hover:bg-[#18261B]/40">
                        <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                          {new Date(l.timestamp).toLocaleString('pt-BR')}
                        </td>
                        <td className="px-3 py-2.5 font-medium">{l.actorName}</td>
                        <td className="px-3 py-2.5 font-mono text-[11px] font-semibold text-[#193920] dark:text-emerald-400">
                          {l.action}
                        </td>
                        <td className="px-3 py-2.5">{l.entityName}</td>
                        <td className="px-4 py-2.5 text-slate-500">{l.details}</td>
                      </tr>
                    ))}
                    {filteredLogs.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                          Nenhum registro de auditoria encontrado.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Sales Modal */}
      {showSalesModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleSaveSales}
            className="w-full max-w-md rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]"
          >
            <h3 className="font-display text-lg font-bold">Lançar Faturamento Mensal</h3>
            <p className="mt-1 text-xs text-slate-500">
              Atualiza o painel de Faturamento &amp; Canais e o Desempenho Consolidado por Unidade.
            </p>
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={formStoreId}
                  onChange={(e) => setFormStoreId(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {s.revenueIncluded === false ? ' (Oculta)' : ''}
                    </option>
                  ))}
                </select>
                <input
                  type="month"
                  value={formMonth}
                  onChange={(e) => setFormMonth(e.target.value)}
                  required
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm font-mono dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-500">Vendas Loja (R$)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={formStoreSales}
                    onChange={(e) => setFormStoreSales(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm font-mono dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-500">Vendas iFood (R$)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={formIfoodSales}
                    onChange={(e) => setFormIfoodSales(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm font-mono dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-500">Pedidos Loja</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formStoreOrders}
                    onChange={(e) => setFormStoreOrders(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm font-mono dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-500">Pedidos iFood</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formIfoodOrders}
                    onChange={(e) => setFormIfoodOrders(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm font-mono dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
              </div>
              <div className="rounded-lg bg-[#F6F8F6] px-3 py-2 font-mono text-xs text-slate-700 dark:bg-[#0B120D] dark:text-slate-200">
                Total calculado:{' '}
                <strong>
                  {formatBRL(parsePtBrMoney(formStoreSales) + parsePtBrMoney(formIfoodSales))}
                </strong>{' '}
                ·{' '}
                {(parsePtBrInt(formStoreOrders) + parsePtBrInt(formIfoodOrders)).toLocaleString('pt-BR')}{' '}
                pedidos
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSalesModal(false)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white"
              >
                <Save className="h-4 w-4" />
                {saving ? 'Salvando...' : 'Salvar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quote Editor Modal */}
      {quoteModalIng && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleSaveQuote}
            className="w-full max-w-sm rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]"
          >
            <h3 className="font-display text-base font-bold">
              Lançar Cotação: {quoteModalIng.name}
            </h3>
            <div className="mt-4 space-y-3">
              <div>
                <label className="text-xs text-slate-500">Mês da Cotação</label>
                <input
                  type="month"
                  value={quoteMonth}
                  onChange={(e) => setQuoteMonth(e.target.value)}
                  required
                  className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm font-mono dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              <div>
                <label className="text-xs text-slate-500">
                  Preço ({quoteModalIng.unit}) em R$
                </label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={quoteVal}
                  onChange={(e) => setQuoteVal(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm font-mono dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setQuoteModalIng(null)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white"
              >
                Atualizar Cotação
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Google Sheets CSV Sync Modal */}
      {showSheetsImport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleImportGoogleSheetsCsv}
            className="w-full max-w-md rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]"
          >
            <h3 className="font-display text-base font-bold">
              Sincronizar Cotações do Google Sheets
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Cole o link da planilha Google Sheets (coluna A = Insumo, colunas seguintes = YYYY-MM).
            </p>
            <input
              type="url"
              required
              value={sheetsUrl}
              onChange={(e) => setSheetsUrl(e.target.value)}
              placeholder="https://docs.google.com/spreadsheets/d/..."
              className="mt-4 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs font-mono dark:border-[#223125] dark:bg-[#0B120D]"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSheetsImport(false)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white"
              >
                Importar Agora
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Gerenciar Lojas de Faturamento */}
      {showRevStoresModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                Gerenciar Lojas de Faturamento
              </h3>
              <button type="button" onClick={() => setShowRevStoresModal(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Ative ou oculte lojas no dashboard de faturamento e ajuste o ano de encerramento quando aplicável.
            </p>
            <div className="mt-4 max-h-80 space-y-2 overflow-y-auto">
              {stores.map((s) => (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E2E7E2] px-3 py-2.5 text-xs dark:border-[#223125]"
                >
                  <div>
                    <p className="font-semibold">{s.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {s.type} · {s.active ? 'Ativa' : 'Encerrada'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {!s.active && (
                      <input
                        type="number"
                        placeholder="Ano enc."
                        defaultValue={s.closedYear || ''}
                        onBlur={(e) => {
                          const yr = Number(e.target.value);
                          if (yr > 2000) handleToggleStoreRevenueConfig(s, { closedYear: yr });
                        }}
                        className="w-20 rounded border border-[#E2E7E2] px-2 py-1 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        handleToggleStoreRevenueConfig(s, { active: !s.active })
                      }
                      className={`rounded px-2 py-1 text-[11px] font-medium ${
                        s.active
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {s.active ? 'Ativa' : 'Encerrada'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleToggleStoreRevenueConfig(s, {
                          revenueIncluded: s.revenueIncluded === false,
                        })
                      }
                      className={`rounded px-2 py-1 text-[11px] font-semibold ${
                        s.revenueIncluded !== false
                          ? 'bg-[#193920] text-white'
                          : 'border border-[#E2E7E2] text-slate-500'
                      }`}
                    >
                      {s.revenueIncluded !== false ? 'Incluída' : 'Oculta'}
                    </button>
                    {isFullAdmin && onOpenStoreModal && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowRevStoresModal(false);
                          onOpenStoreModal(s);
                        }}
                        className="rounded border border-[#E2E7E2] px-2 py-1 text-[11px] font-semibold text-[#193920] hover:bg-[#F6F8F6] dark:border-[#223125] dark:text-emerald-400"
                      >
                        Editar
                      </button>
                    )}
                    {isFullAdmin &&
                      (confirmDeleteStoreId === s.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleDeleteStoreFromRevModal(s)}
                            className="rounded bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-700"
                          >
                            Confirmar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteStoreId(null)}
                            className="text-[11px] text-slate-500 hover:underline"
                          >
                            Não
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteStoreId(s.id)}
                          title="Excluir loja"
                          className="rounded p-1 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Novo Insumo Rápido */}
      {showNewIngModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleCreateQuickIngredient}
            className="w-full max-w-sm rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]"
          >
            <h3 className="font-display text-base font-bold">Novo Insumo na Planilha</h3>
            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="text-slate-500">Nome do Insumo</label>
                <input
                  type="text"
                  required
                  value={newIngName}
                  onChange={(e) => setNewIngName(e.target.value)}
                  placeholder="Ex: Queijo Gruyère"
                  className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-slate-500">Categoria</label>
                  <input
                    type="text"
                    required
                    value={newIngCat}
                    onChange={(e) => setNewIngCat(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="text-slate-500">Unidade</label>
                  <select
                    value={newIngUnit}
                    onChange={(e) => setNewIngUnit(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <option value="kg">kg</option>
                    <option value="L">L</option>
                    <option value="un">un</option>
                    <option value="g">g</option>
                    <option value="ml">ml</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="text-slate-500">Cotação Atual (R$ / {newIngUnit})</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={newIngCost}
                  onChange={(e) => setNewIngCost(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm font-mono dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewIngModal(false)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white"
              >
                Cadastrar Insumo
              </button>
            </div>
          </form>
        </div>
      )}

    </div>
  );
};
