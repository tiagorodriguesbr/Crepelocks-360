import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDownToLine,
  Calculator,
  CalendarClock,
  Check,
  CheckCircle2,
  ClipboardList,
  Download,
  FileSpreadsheet,
  FolderPlus,
  Package,
  Pencil,
  Plus,
  Save,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { RESTAURANT_INVENTORY_SEED } from '../data/restaurantInventorySeed';
import { notifyAction } from '../lib/actionToast';
import { confirmAction } from '../lib/confirmAction';
import { formatBRL, formatPct } from '../lib/cmvMath';
import { exportRowsToExcel, exportTableToPdf } from '../lib/exportService';
import {
  getStarterStockValuationSeed,
  getUrcaStarterChecklist,
  getUrcaStarterInventory,
  getUrcaStarterInventoryPeriod,
} from '../lib/seedCatalogs';
import { deleteDocRecord, upsertBatchRecords, upsertDocRecord } from '../lib/unifiedStore';
import {
  type AuditLogRecord,
  type ChecklistTask,
  type CmvCategoryRecord,
  type InventoryItemRecord,
  type InventoryPeriodRecord,
  type InventoryPeriodStatus,
  type PaymentMethod,
  type PaymentStatus,
  type StockValuationItemRecord,
  type StorePayment,
  type StoreUnit,
  type TaskPriority,
  type TaskStatus,
  type UserProfile,
} from '../types/unified';

export type OpsSubTab =
  | 'overview'
  | 'checklist'
  | 'payments'
  | 'inventory'
  | 'valuation'
  | 'reports'
  | 'store_audit';

interface StoreOperationsViewProps {
  stores: StoreUnit[];
  selectedStoreId: string;
  activeStoreId?: string;
  onStoreChange?: (storeId: string) => void;
  valuationEnabled?: boolean;
  onEnableValuation?: () => void;
  tasks: ChecklistTask[];
  payments: StorePayment[];
  inventoryPeriods: InventoryPeriodRecord[];
  inventoryItems: InventoryItemRecord[];
  stockValuations: StockValuationItemRecord[];
  cmvCategories: CmvCategoryRecord[];
  users: UserProfile[];
  auditLogs?: AuditLogRecord[];
  currentUser: UserProfile;
  canEdit: boolean;
  canAdmin: boolean;
  isFullAdmin?: boolean;
  activeSubTab?: OpsSubTab;
  onSubTabChange?: (tab: OpsSubTab) => void;
  onOpenStoreModal?: (store?: StoreUnit) => void;
}

type TaskRecurrence = 'unica' | 'diaria' | 'semanal' | 'mensal';

const RECURRENCE_LABELS: Record<TaskRecurrence, string> = {
  unica: 'Única',
  diaria: 'Diária',
  semanal: 'Semanal',
  mensal: 'Mensal',
};

function parseTaskRecurrence(notes?: string): { recurrence: TaskRecurrence; cleanNotes: string } {
  if (!notes) return { recurrence: 'unica', cleanNotes: '' };
  const match = notes.match(/^\[Recorrência:\s*(Diária|Semanal|Mensal|Única)\]\s*(.*)$/i);
  if (!match) return { recurrence: 'unica', cleanNotes: notes };
  const label = match[1].toLowerCase();
  const recurrence: TaskRecurrence =
    label.startsWith('di')
      ? 'diaria'
      : label.startsWith('se')
        ? 'semanal'
        : label.startsWith('me')
          ? 'mensal'
          : 'unica';
  return { recurrence, cleanNotes: match[2] || '' };
}

function formatTaskNotesWithRecurrence(recurrence: TaskRecurrence, rawNotes: string): string | undefined {
  const trimmed = rawNotes.trim();
  if (recurrence === 'unica') return trimmed || undefined;
  return `[Recorrência: ${RECURRENCE_LABELS[recurrence]}]${trimmed ? ` ${trimmed}` : ''}`;
}

const TASK_CATEGORIES = [
  'Operacional',
  'Estoque & Inventário',
  'Sistemas & PDV',
  'Financeiro & Fiscal',
  'Marketing & Cardápio',
  'Legal & Documentação',
  'Equipe & Treinamento',
  'Manutenção & Limpeza',
];

const PAYMENT_METHODS: PaymentMethod[] = [
  'PIX',
  'Cartão Corporativo',
  'Transferência',
  'Boleto',
  'Dinheiro',
];

const DEFAULT_INV_CATEGORIES = [
  'Proteínas',
  'Queijos',
  'Estoque Seco',
  'Hortifruti',
  'Doces',
  'Embalagem',
  'Outros Congelados e Resfriados',
  'Molhos',
  'Basicos Delivery',
  'Polpas e Açaí',
];

const CHART_COLORS = ['#193920', '#2E7D32', '#D97706', '#0284C7', '#475569', '#059669'];

const PERIOD_STATUS_LABELS: Record<InventoryPeriodStatus, string> = {
  rascunho: 'Rascunho (Em Contagem)',
  aguardando_validacao: 'Aguardando Validação',
  aprovado: 'Aprovado e Fechado',
  recusado: 'Recusado para Revisão',
};

const getPrevMonth = (ym: string): string => {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  if (m === 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, '0')}`;
};

const isTaskUrgent = (task: ChecklistTask): boolean => {
  if (task.status === 'concluida') return false;
  if (task.priority === 'urgente') return true;
  if (!task.dueDate) return false;
  const due = new Date(`${task.dueDate}T23:59:59`).getTime();
  const diffHours = (due - Date.now()) / (1000 * 60 * 60);
  return diffHours <= 48;
};

export const StoreOperationsView: React.FC<StoreOperationsViewProps> = ({
  stores,
  selectedStoreId,
  activeStoreId,
  valuationEnabled = true,
  onEnableValuation,
  tasks,
  payments,
  inventoryPeriods,
  inventoryItems,
  stockValuations,
  cmvCategories,
  users,
  auditLogs = [],
  currentUser,
  canEdit,
  canAdmin,
  activeSubTab,
  onSubTabChange,
}) => {
  const [subTab, setSubTab] = useState<OpsSubTab>(activeSubTab || 'overview');
  useEffect(() => {
    if (activeSubTab && activeSubTab !== subTab) setSubTab(activeSubTab);
  }, [activeSubTab, subTab]);
  const selectSubTab = (next: OpsSubTab) => {
    setSubTab(next);
    onSubTabChange?.(next);
  };
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));

  const defaultStoreId = useMemo(
    () =>
      activeStoreId ||
      (selectedStoreId === 'all'
        ? stores.find((s) => s.id === 'urca')?.id || stores[0]?.id || 'urca'
        : selectedStoreId),
    [activeStoreId, selectedStoreId, stores],
  );

  const [internalStoreId, setInternalStoreId] = useState<string>(defaultStoreId);
  const opsStoreId = activeStoreId || internalStoreId;

  useEffect(() => {
    if (activeStoreId) {
      setInternalStoreId(activeStoreId);
    } else if (selectedStoreId !== 'all') {
      setInternalStoreId(selectedStoreId);
    } else if (!stores.some((s) => s.id === internalStoreId)) {
      setInternalStoreId(defaultStoreId);
    }
  }, [activeStoreId, selectedStoreId, defaultStoreId, stores, internalStoreId]);

  const storeNameMap = useMemo(
    () => new Map(stores.map((s) => [s.id, s.name])),
    [stores],
  );

  const filteredTasks = useMemo(
    () => tasks.filter((t) => t.storeId === opsStoreId),
    [tasks, opsStoreId],
  );
  const filteredPayments = useMemo(
    () => payments.filter((p) => p.storeId === opsStoreId),
    [payments, opsStoreId],
  );

  // ---------------- PARTNER SPLIT & OVERVIEW (DEDUPLICATED) ----------------
  const normalizePersonKey = (raw: string) =>
    raw
      .trim()
      .replace(/\s+/g, ' ')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

  const isCompanyPayer = (raw?: string) => {
    const k = normalizePersonKey(raw || '');
    return !k || k === 'conta da loja' || k === 'empresa creps urca';
  };

  const partnerDirectory = useMemo(() => {
    const scoreDisplay = (label: string, fromUser: boolean) =>
      (fromUser ? 100 : 0) +
      (/[À-ÿ]/.test(label) ? 10 : 0) +
      label.trim().length * 0.01;

    const entries = new Map<
      string,
      { label: string; score: number; aliases: Set<string> }
    >();

    const register = (rawName: string, fromUser: boolean) => {
      const clean = rawName.trim().replace(/\s+/g, ' ');
      if (!clean || isCompanyPayer(clean)) return;
      const key = normalizePersonKey(clean);
      const nextScore = scoreDisplay(clean, fromUser);
      const existing = entries.get(key);
      if (existing) {
        existing.aliases.add(key);
        if (nextScore > existing.score) {
          existing.label = clean;
          existing.score = nextScore;
        }
      } else {
        entries.set(key, {
          label: clean,
          score: nextScore,
          aliases: new Set([key]),
        });
      }
    };

    users
      .filter((u) => u.active && u.role === 'socio')
      .forEach((u) => register(u.name, true));
    if (currentUser.role === 'socio') {
      register(currentUser.name, true);
    }
    filteredPayments.forEach((p) => {
      if (p.payer && !isCompanyPayer(p.payer)) {
        register(p.payer, false);
      }
    });

    // Merge unique first-name aliases (e.g. "Letícia" vs "Leticia" vs unique "Letícia Silva")
    const keys = Array.from(entries.keys());
    const firstTokenGroups = new Map<string, string[]>();
    for (const k of keys) {
      const first = k.split(' ')[0];
      if (!first) continue;
      const arr = firstTokenGroups.get(first) || [];
      arr.push(k);
      firstTokenGroups.set(first, arr);
    }

    for (const [first, groupKeys] of firstTokenGroups.entries()) {
      const hasSingleToken = groupKeys.includes(first);
      const multiKeys = groupKeys.filter((k) => k !== first);
      if (hasSingleToken && multiKeys.length === 1) {
        const singleEntry = entries.get(first)!;
        const multiEntry = entries.get(multiKeys[0])!;
        if (multiEntry.score >= singleEntry.score) {
          multiEntry.aliases.add(first);
          singleEntry.aliases.forEach((a) => multiEntry.aliases.add(a));
          entries.delete(first);
        } else {
          singleEntry.aliases.add(multiKeys[0]);
          multiEntry.aliases.forEach((a) => singleEntry.aliases.add(a));
          entries.delete(multiKeys[0]);
        }
      }
    }

    const aliasToLabel = new Map<string, string>();
    const labels: string[] = [];
    for (const entry of entries.values()) {
      labels.push(entry.label);
      entry.aliases.forEach((a) => aliasToLabel.set(a, entry.label));
    }
    labels.sort((a, b) => a.localeCompare(b, 'pt-BR'));

    return { labels, aliasToLabel };
  }, [users, filteredPayments, currentUser]);

  const partnerNamesPool = partnerDirectory.labels;

  const resolvePayerLabel = (raw?: string): string => {
    if (isCompanyPayer(raw)) return 'Conta da Loja';
    const clean = (raw || '').trim().replace(/\s+/g, ' ');
    const key = normalizePersonKey(clean);
    return partnerDirectory.aliasToLabel.get(key) || clean;
  };

  const [selectedPartners, setSelectedPartners] = useState<string[]>([]);
  useEffect(() => {
    setSelectedPartners((prev) => {
      const valid = Array.from(
        new Set(prev.filter((p) => partnerNamesPool.includes(p))),
      );
      return valid.length > 0 ? valid : partnerNamesPool;
    });
  }, [partnerNamesPool]);

  const togglePartner = (name: string) => {
    setSelectedPartners((prev) => {
      if (prev.includes(name)) {
        if (prev.length === 1) return prev;
        return prev.filter((p) => p !== name);
      }
      return [...prev, name];
    });
  };

  const overviewStats = useMemo(() => {
    const totalSpent = filteredPayments.reduce((s, p) => s + (p.amount || 0), 0);
    const paidSpent = filteredPayments
      .filter((p) => p.status === 'pago')
      .reduce((s, p) => s + (p.amount || 0), 0);
    const overduePayCount = filteredPayments.filter(
      (p) =>
        p.status === 'atrasado' ||
        (p.status === 'a_vencer' && p.dueDate < new Date().toISOString().slice(0, 10)),
    ).length;

    const companySpent = filteredPayments
      .filter((p) => isCompanyPayer(p.payer))
      .reduce((s, p) => s + (p.amount || 0), 0);

    const partnerTotals = selectedPartners.map((name) => ({
      name,
      total: filteredPayments
        .filter((p) => !isCompanyPayer(p.payer) && resolvePayerLabel(p.payer) === name)
        .reduce((s, p) => s + (p.amount || 0), 0),
    }));

    const partnersSum = partnerTotals.reduce((a, b) => a + b.total, 0);
    const fairShare =
      partnerTotals.length > 0 ? partnersSum / partnerTotals.length : 0;
    const maxVal =
      partnerTotals.length > 0 ? Math.max(...partnerTotals.map((p) => p.total)) : 0;
    const minVal =
      partnerTotals.length > 0 ? Math.min(...partnerTotals.map((p) => p.total)) : 0;
    const spreadDiff = partnerTotals.length >= 2 ? maxVal - minVal : 0;

    const completedTasks = filteredTasks.filter((t) => t.status === 'concluida').length;
    const progressPct =
      filteredTasks.length > 0
        ? Math.round((completedTasks / filteredTasks.length) * 100)
        : 0;
    const urgentTasksCount = filteredTasks.filter(isTaskUrgent).length;

    const categoryMap = new Map<string, number>();
    filteredPayments.forEach((p) => {
      const cat = p.category || 'Operacional';
      categoryMap.set(cat, (categoryMap.get(cat) || 0) + (p.amount || 0));
    });
    const paymentsByCategory = Array.from(categoryMap.entries())
      .map(([name, total]) => ({ name, total }))
      .sort((a, b) => b.total - a.total);

    const splitPieData = [
      ...partnerTotals.map((p) => ({ name: p.name, valor: p.total })),
      ...(companySpent > 0
        ? [{ name: 'Empresa / Conta da Loja', valor: companySpent }]
        : []),
    ].filter((r) => r.valor > 0);

    return {
      totalSpent,
      paidSpent,
      overduePayCount,
      companySpent,
      partnerTotals,
      partnersSum,
      fairShare,
      spreadDiff,
      completedTasks,
      progressPct,
      urgentTasksCount,
      paymentsByCategory,
      splitPieData,
    };
  }, [filteredPayments, filteredTasks, selectedPartners]);

  // ---------------- CHECKLIST STATE & HANDLERS ----------------
  const [tSearch, setTSearch] = useState('');
  const [tStatusFilter, setTStatusFilter] = useState<'all' | TaskStatus | 'urgent'>('all');
  const [tCatFilter, setTCatFilter] = useState('all');
  const [tPriorityFilter, setTPriorityFilter] = useState<'all' | TaskPriority>('all');
  const [tRecurrenceFilter, setTRecurrenceFilter] = useState<'all' | TaskRecurrence>('all');

  const [showTaskModal, setShowTaskModal] = useState(false);
  const [editingTask, setEditingTask] = useState<ChecklistTask | null>(null);
  const [tStoreId, setTStoreId] = useState(defaultStoreId);
  const [tTitle, setTTitle] = useState('');
  const [tCategory, setTCategory] = useState('Operacional');
  const [tPriority, setTPriority] = useState<TaskPriority>('media');
  const [tRecurrence, setTRecurrence] = useState<TaskRecurrence>('unica');
  const [tStatus, setTStatus] = useState<TaskStatus>('pendente');
  const [tDueDate, setTDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [tAssignee, setTAssignee] = useState('');
  const [tNotes, setTNotes] = useState('');

  const visibleTasks = useMemo(() => {
    const q = tSearch.trim().toLowerCase();
    return filteredTasks
      .filter((t) => {
        if (tStatusFilter === 'urgent') return isTaskUrgent(t);
        if (tStatusFilter !== 'all' && t.status !== tStatusFilter) return false;
        return true;
      })
      .filter((t) => tCatFilter === 'all' || t.category === tCatFilter)
      .filter((t) => tPriorityFilter === 'all' || t.priority === tPriorityFilter)
      .filter((t) => {
        if (tRecurrenceFilter === 'all') return true;
        return parseTaskRecurrence(t.notes).recurrence === tRecurrenceFilter;
      })
      .filter(
        (t) =>
          !q ||
          t.title.toLowerCase().includes(q) ||
          (t.assignee || '').toLowerCase().includes(q) ||
          (t.notes || '').toLowerCase().includes(q),
      )
      .sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
  }, [filteredTasks, tSearch, tStatusFilter, tCatFilter, tPriorityFilter, tRecurrenceFilter]);

  const openTaskModal = (task?: ChecklistTask) => {
    const parsed = parseTaskRecurrence(task?.notes);
    setEditingTask(task || null);
    setTStoreId(task?.storeId || opsStoreId);
    setTTitle(task?.title || '');
    setTCategory(task?.category || 'Operacional');
    setTPriority(task?.priority || 'media');
    setTRecurrence(parsed.recurrence);
    setTStatus(task?.status || 'pendente');
    setTDueDate(task?.dueDate || new Date().toISOString().slice(0, 10));
    setTAssignee(task?.assignee || '');
    setTNotes(parsed.cleanNotes);
    setShowTaskModal(true);
  };

  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = tTitle.trim();
    const confirmed = await confirmAction({
      title: editingTask ? 'Salvar alterações da tarefa' : 'Criar tarefa',
      message: editingTask
        ? `Você deseja mesmo alterar / salvar as alterações em "${title}"?`
        : `Você deseja mesmo criar a tarefa "${title}"?`,
      detail: `Prioridade: ${tPriority} · Status: ${tStatus}`,
    });
    if (!confirmed) return;
    const now = new Date().toISOString();
    const id =
      editingTask?.id ||
      `task_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const payload: ChecklistTask = {
      id,
      storeId: tStoreId,
      title,
      category: tCategory,
      status: tStatus,
      priority: tPriority,
      dueDate: tDueDate,
      assignee: tAssignee.trim() || 'Equipe da Loja',
      notes: formatTaskNotesWithRecurrence(tRecurrence, tNotes),
      completedAt: tStatus === 'concluida' ? editingTask?.completedAt || now : undefined,
      createdAt: editingTask?.createdAt || now,
      updatedAt: now,
    };
    await upsertDocRecord('tasks', payload, {
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'store_ops',
      action: editingTask ? 'TAREFA_EDITADA' : 'TAREFA_CRIADA',
      entityType: 'Checklist',
      entityName: payload.title,
      details: `Prioridade: ${tPriority} · Recorrência: ${RECURRENCE_LABELS[tRecurrence]} · Status: ${tStatus}`,
      storeId: tStoreId,
    });
    setShowTaskModal(false);
    notifyAction(
      editingTask
        ? `Tarefa "${payload.title}" atualizada.`
        : `Tarefa "${payload.title}" criada.`,
    );
  };

  const handleToggleTaskStatus = async (task: ChecklistTask) => {
    if (!canEdit) return;
    const next: TaskStatus =
      task.status === 'pendente'
        ? 'em_andamento'
        : task.status === 'em_andamento'
          ? 'concluida'
          : 'pendente';
    const statusLabel =
      next === 'concluida'
        ? 'Concluída'
        : next === 'em_andamento'
          ? 'Em andamento'
          : 'Pendente';
    const confirmed = await confirmAction({
      title: 'Alterar status da tarefa',
      message: `Você deseja mesmo alterar "${task.title}" para "${statusLabel}"?`,
      confirmLabel: 'Sim, alterar status',
    });
    if (!confirmed) return;
    const now = new Date().toISOString();
    await upsertDocRecord(
      'tasks',
      {
        ...task,
        status: next,
        completedAt: next === 'concluida' ? now : undefined,
        updatedAt: now,
      },
      {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'store_ops',
        action: 'TAREFA_STATUS',
        entityType: 'Checklist',
        entityName: task.title,
        details: `Novo status: ${next}`,
        storeId: task.storeId,
      },
    );
    notifyAction(`Tarefa "${task.title}": ${statusLabel}.`);
  };

  const handleImportStarterChecklist = async () => {
    if (!canEdit) return;
    const starter = getUrcaStarterChecklist().map((t) => ({
      ...t,
      id: `${t.id}_${opsStoreId}`,
      storeId: opsStoreId,
    }));
    await upsertBatchRecords('tasks', starter, {
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'store_ops',
      action: 'CHECKLIST_INICIALIZADO',
      entityType: 'Checklist',
      entityName: storeNameMap.get(opsStoreId) || opsStoreId,
      details: `${starter.length} tarefas iniciais importadas`,
      storeId: opsStoreId,
    });
    notifyAction(`${starter.length} tarefas iniciais carregadas no checklist.`);
  };

  // ---------------- PAYMENTS STATE & HANDLERS ----------------
  const [pSearch, setPSearch] = useState('');
  const [pPayerFilter, setPPayerFilter] = useState('all');
  const [pCatFilter, setPCatFilter] = useState('all');
  const [pStatusFilter, setPStatusFilter] = useState<'all' | PaymentStatus>('all');
  const [pMonthFilter, setPMonthFilter] = useState('all');

  const [showPayModal, setShowPayModal] = useState(false);
  const [editingPayment, setEditingPayment] = useState<StorePayment | null>(null);
  const [pStoreId, setPStoreId] = useState(defaultStoreId);
  const [pDesc, setPDesc] = useState('');
  const [pSupplier, setPSupplier] = useState('');
  const [pCategory, setPCategory] = useState('Operacional');
  const [pPayer, setPPayer] = useState('Conta da Loja');
  const [pCustomPayer, setPCustomPayer] = useState('');
  const [pMethod, setPMethod] = useState<PaymentMethod>('PIX');
  const [pReceiptRef, setPReceiptRef] = useState('');
  const [pDueDate, setPDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [pAmount, setPAmount] = useState('');
  const [pStatus, setPStatus] = useState<PaymentStatus>('a_vencer');
  const [pPaidAt, setPPaidAt] = useState('');
  const [pNotes, setPNotes] = useState('');

  const payerOptions = useMemo(() => {
    const byKey = new Map<string, string>();
    byKey.set('conta da loja', 'Conta da Loja');
    partnerNamesPool.forEach((name) => {
      byKey.set(normalizePersonKey(name), name);
    });
    filteredPayments.forEach((p) => {
      const resolved = resolvePayerLabel(p.payer);
      const k = normalizePersonKey(resolved);
      if (!byKey.has(k)) byKey.set(k, resolved);
    });
    return Array.from(byKey.values());
  }, [partnerNamesPool, filteredPayments]);

  const paymentMonths = useMemo(() => {
    const set = new Set<string>();
    filteredPayments.forEach((p) => {
      if (p.dueDate?.length >= 7) set.add(p.dueDate.slice(0, 7));
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [filteredPayments]);

  const visiblePayments = useMemo(() => {
    const q = pSearch.trim().toLowerCase();
    return filteredPayments
      .filter((p) => pPayerFilter === 'all' || resolvePayerLabel(p.payer) === pPayerFilter)
      .filter((p) => pCatFilter === 'all' || p.category === pCatFilter)
      .filter((p) => pStatusFilter === 'all' || p.status === pStatusFilter)
      .filter((p) => pMonthFilter === 'all' || p.dueDate.startsWith(pMonthFilter))
      .filter(
        (p) =>
          !q ||
          p.description.toLowerCase().includes(q) ||
          (p.supplier || '').toLowerCase().includes(q) ||
          (p.payer || '').toLowerCase().includes(q) ||
          (p.receiptRef || '').toLowerCase().includes(q),
      )
      .sort((a, b) => (b.dueDate || '').localeCompare(a.dueDate || ''));
  }, [filteredPayments, pSearch, pPayerFilter, pCatFilter, pStatusFilter, pMonthFilter]);

  const openPayModal = (pay?: StorePayment) => {
    setEditingPayment(pay || null);
    setPStoreId(pay?.storeId || opsStoreId);
    setPDesc(pay?.description || '');
    setPSupplier(pay?.supplier || '');
    setPCategory(pay?.category || 'Operacional');
    const resolvedPayer = resolvePayerLabel(pay?.payer);
    if (payerOptions.includes(resolvedPayer)) {
      setPPayer(resolvedPayer);
      setPCustomPayer('');
    } else {
      setPPayer('__custom__');
      setPCustomPayer(resolvedPayer);
    }
    setPMethod(pay?.paymentMethod || 'PIX');
    setPReceiptRef(pay?.receiptRef || '');
    setPDueDate(pay?.dueDate || new Date().toISOString().slice(0, 10));
    setPAmount(pay ? String(pay.amount) : '');
    setPStatus(pay?.status || 'a_vencer');
    setPPaidAt(pay?.paidAt || '');
    setPNotes(pay?.notes || '');
    setShowPayModal(true);
  };

  const handleSavePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedPayer = resolvePayerLabel(
      pPayer === '__custom__' ? pCustomPayer.trim() || 'Conta da Loja' : pPayer,
    );
    const amountNum = Number(String(pAmount).replace(',', '.')) || 0;
    const confirmed = await confirmAction({
      title: editingPayment ? 'Salvar alterações do pagamento' : 'Lançar pagamento',
      message: editingPayment
        ? `Você deseja mesmo alterar / salvar as alterações em "${pDesc.trim()}"?`
        : `Você deseja mesmo lançar o pagamento "${pDesc.trim()}"?`,
      detail: `${formatBRL(amountNum)} · Pagador: ${resolvedPayer}`,
    });
    if (!confirmed) return;

    const now = new Date().toISOString();
    const id =
      editingPayment?.id ||
      `pay_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    const payload: StorePayment = {
      id,
      storeId: pStoreId,
      description: pDesc.trim(),
      supplier: pSupplier.trim() || 'Fornecedor',
      category: pCategory,
      payer: resolvedPayer,
      paymentMethod: pMethod,
      receiptRef: pReceiptRef.trim() || undefined,
      dueDate: pDueDate,
      amount: amountNum,
      status: pStatus,
      paidAt: pStatus === 'pago' ? pPaidAt || now.slice(0, 10) : undefined,
      notes: pNotes.trim() || undefined,
      createdAt: editingPayment?.createdAt || now,
      updatedAt: now,
    };
    await upsertDocRecord('payments', payload, {
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'store_ops',
      action: editingPayment ? 'PAGAMENTO_EDITADO' : 'PAGAMENTO_CRIADO',
      entityType: 'Pagamento',
      entityName: payload.description,
      details: `${formatBRL(payload.amount)} · Pagador: ${resolvedPayer}`,
      storeId: pStoreId,
    });
    setShowPayModal(false);
    notifyAction(
      editingPayment
        ? `Pagamento "${payload.description}" atualizado (${formatBRL(payload.amount)}).`
        : `Pagamento "${payload.description}" lançado (${formatBRL(payload.amount)}).`,
    );
  };

  const handleMarkPaymentPaid = async (pay: StorePayment) => {
    if (!canEdit) return;
    const confirmed = await confirmAction({
      title: 'Confirmar baixa de pagamento',
      message: `Você deseja mesmo marcar "${pay.description}" como pago?`,
      detail: `Valor: ${formatBRL(pay.amount)} · Pagador: ${resolvePayerLabel(pay.payer)}`,
      confirmLabel: 'Sim, baixar pagamento',
    });
    if (!confirmed) return;
    const now = new Date().toISOString();
    await upsertDocRecord(
      'payments',
      {
        ...pay,
        status: 'pago',
        paidAt: now.slice(0, 10),
        updatedAt: now,
      },
      {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'store_ops',
        action: 'PAGAMENTO_BAIXADO',
        entityType: 'Pagamento',
        entityName: pay.description,
        details: `Valor pago: ${formatBRL(pay.amount)}`,
        storeId: pay.storeId,
      },
    );
    notifyAction(`Pagamento "${pay.description}" baixado (${formatBRL(pay.amount)}).`);
  };

  // ---------------- INVENTORY WORKFLOW & BATCH EDITING ----------------
  const [invSearch, setInvSearch] = useState('');
  const [invCatFilter, setInvCatFilter] = useState('all');
  const [invStatusFilter, setInvStatusFilter] = useState<'all' | 'filled' | 'changed' | 'zero'>('all');
  const [invDrafts, setInvDrafts] = useState<
    Record<string, { systemStock: string; countedStock: string; unitCost: string; notes: string }>
  >({});
  const [savingBatchInv, setSavingBatchInv] = useState(false);

  // Period header local state
  const currentPeriod = useMemo(
    () =>
      inventoryPeriods.find(
        (p) => p.storeId === opsStoreId && p.month === month,
      ) || null,
    [inventoryPeriods, opsStoreId, month],
  );
  const [baseDateInput, setBaseDateInput] = useState(`${month}-01`);
  const [currentDateInput, setCurrentDateInput] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [baseValidatedInput, setBaseValidatedInput] = useState(false);
  const [currentValidatedInput, setCurrentValidatedInput] = useState(false);

  useEffect(() => {
    if (currentPeriod) {
      setBaseDateInput(currentPeriod.baseDate || `${month}-01`);
      setCurrentDateInput(
        currentPeriod.currentDate || new Date().toISOString().slice(0, 10),
      );
      setBaseValidatedInput(Boolean(currentPeriod.baseValidated));
      setCurrentValidatedInput(Boolean(currentPeriod.currentValidated));
    } else {
      setBaseDateInput(`${month}-01`);
      setCurrentDateInput(new Date().toISOString().slice(0, 10));
      setBaseValidatedInput(true);
      setCurrentValidatedInput(false);
    }
  }, [currentPeriod, month, opsStoreId]);

  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [showNewMonthModal, setShowNewMonthModal] = useState(false);
  const [newMonthValue, setNewMonthValue] = useState(new Date().toISOString().slice(0, 7));
  const [newMonthInheritBase, setNewMonthInheritBase] = useState(true);
  const [categoryExportModal, setCategoryExportModal] = useState<{
    target: 'inventory' | 'valuation';
    format: 'pdf' | 'excel';
    selectedCats: string[];
  } | null>(null);
  const [showInvModal, setShowInvModal] = useState(false);
  const [iName, setIName] = useState('');
  const [iCategory, setICategory] = useState('Proteínas');
  const [iUnit, setIUnit] = useState('kg');
  const [iSysStock, setISysStock] = useState('0');
  const [iCountedStock, setICountedStock] = useState('0');
  const [iUnitCost, setIUnitCost] = useState('0');
  const [iMinStock, setIMinStock] = useState('2');
  const [iNotes, setINotes] = useState('');

  // Custom Category Creator (cmv_categories type: 'inventory')
  const [showNewCatModal, setShowNewCatModal] = useState(false);
  const [newCatName, setNewCatName] = useState('');

  const availableInventoryMonths = useMemo(() => {
    const set = new Set<string>([new Date().toISOString().slice(0, 7), month]);
    inventoryPeriods
      .filter((p) => p.storeId === opsStoreId)
      .forEach((p) => set.add(p.month));
    inventoryItems
      .filter((i) => i.storeId === opsStoreId)
      .forEach((i) => set.add(i.month));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [inventoryPeriods, inventoryItems, opsStoreId, month]);

  const inventoryCategories = useMemo(() => {
    const set = new Set<string>(DEFAULT_INV_CATEGORIES);
    cmvCategories
      .filter((c) => c.type === 'inventory')
      .forEach((c) => set.add(c.name));
    inventoryItems.forEach((i) => {
      if (i.category) set.add(i.category);
    });
    return Array.from(set);
  }, [cmvCategories, inventoryItems]);

  const storeMonthInventory = useMemo(() => {
    return inventoryItems
      .filter((i) => i.storeId === opsStoreId && i.month === month)
      .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999) || a.name.localeCompare(b.name));
  }, [inventoryItems, opsStoreId, month]);

  const filteredInventory = useMemo(() => {
    const q = invSearch.trim().toLowerCase();
    return storeMonthInventory
      .filter((i) => invCatFilter === 'all' || i.category === invCatFilter)
      .filter((i) => {
        const d = invDrafts[i.id];
        const sys = d ? Number(d.systemStock.replace(',', '.')) || 0 : i.systemStock;
        const cnt = d ? Number(d.countedStock.replace(',', '.')) || 0 : i.countedStock;
        if (invStatusFilter === 'filled') return cnt > 0;
        if (invStatusFilter === 'changed') return Math.abs(cnt - sys) > 0.001;
        if (invStatusFilter === 'zero') return cnt === 0;
        return true;
      })
      .filter(
        (i) =>
          !q ||
          i.name.toLowerCase().includes(q) ||
          i.category.toLowerCase().includes(q),
      );
  }, [storeMonthInventory, invCatFilter, invStatusFilter, invSearch, invDrafts]);

  const stockValuationTotal = useMemo(
    () =>
      storeMonthInventory.reduce((acc, it) => {
        const d = invDrafts[it.id];
        const cnt = d ? Number(d.countedStock.replace(',', '.')) || 0 : it.countedStock;
        const cost = d ? Number(d.unitCost.replace(',', '.')) || 0 : it.unitCost;
        return acc + cnt * cost;
      }, 0),
    [storeMonthInventory, invDrafts],
  );

  const handleInitMonthInventory = async (targetMonth = month, inheritBase = true) => {
    if (!canEdit) return;
    const prevM = getPrevMonth(targetMonth);
    const prevItems = inheritBase
      ? inventoryItems.filter((i) => i.storeId === opsStoreId && i.month === prevM)
      : [];
    const prevByName = new Map(
      prevItems.map((p) => [p.name.trim().toLowerCase(), p]),
    );

    const period = getUrcaStarterInventoryPeriod(opsStoreId, targetMonth);
    const baseItems = getUrcaStarterInventory(targetMonth, opsStoreId).map((item) => {
      const prev = prevByName.get(item.name.trim().toLowerCase());
      return prev
        ? {
            ...item,
            systemStock: prev.countedStock,
            unitCost: prev.unitCost || item.unitCost,
          }
        : item;
    });

    await upsertDocRecord('inventory_periods', period);
    await upsertBatchRecords('inventory_items', baseItems, {
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'store_ops',
      action: 'INVENTARIO_MES_INICIADO',
      entityType: 'Inventário',
      entityName: `${storeNameMap.get(opsStoreId) || opsStoreId} · ${targetMonth}`,
      details: `${baseItems.length} itens carregados${prevItems.length > 0 ? ` (base herdada de ${prevM})` : ''}`,
      storeId: opsStoreId,
    });
    notifyAction(`Inventário de ${targetMonth} iniciado (${baseItems.length} itens).`);
  };

  const handleCreateNewInventoryMonth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMonthValue) return;
    setMonth(newMonthValue);
    const existing = inventoryItems.some(
      (i) => i.storeId === opsStoreId && i.month === newMonthValue,
    );
    if (!existing) {
      await handleInitMonthInventory(newMonthValue, newMonthInheritBase);
    }
    setShowNewMonthModal(false);
  };

  const handleSyncBaseFromPrevMonth = async () => {
    if (!canEdit || storeMonthInventory.length === 0) return;
    const prevM = getPrevMonth(month);
    const prevItems = inventoryItems.filter(
      (i) => i.storeId === opsStoreId && i.month === prevM,
    );
    if (prevItems.length === 0) return;
    const prevByName = new Map(
      prevItems.map((p) => [p.name.trim().toLowerCase(), p.countedStock]),
    );
    const now = new Date().toISOString();
    const updates = storeMonthInventory
      .filter((it) => prevByName.has(it.name.trim().toLowerCase()))
      .map((it) => ({
        ...it,
        systemStock: prevByName.get(it.name.trim().toLowerCase()) || 0,
        updatedAt: now,
      }));
    if (updates.length > 0) {
      await upsertBatchRecords('inventory_items', updates);
      notifyAction(`Saldo base sincronizado com ${prevM} (${updates.length} itens).`);
    }
  };

  const handleSaveBatchInventory = async () => {
    const ids = Object.keys(invDrafts);
    if (!canEdit || ids.length === 0) return;
    const confirmed = await confirmAction({
      title: 'Salvar alterações do inventário',
      message: `Você deseja mesmo alterar / salvar as alterações em ${ids.length} item(ns) do inventário (${month})?`,
    });
    if (!confirmed) return;
    setSavingBatchInv(true);
    try {
      const now = new Date().toISOString();
      const byId = new Map(storeMonthInventory.map((i) => [i.id, i]));
      const updates: InventoryItemRecord[] = [];
      for (const id of ids) {
        const existing = byId.get(id);
        const d = invDrafts[id];
        if (!existing || !d) continue;
        updates.push({
          ...existing,
          systemStock: Number(d.systemStock.replace(',', '.')) || 0,
          countedStock: Number(d.countedStock.replace(',', '.')) || 0,
          unitCost: Number(d.unitCost.replace(',', '.')) || 0,
          notes: d.notes.trim() || undefined,
          updatedAt: now,
        });
      }
      if (updates.length > 0) {
        await upsertBatchRecords('inventory_items', updates, {
          actorEmail: currentUser.email,
          actorName: currentUser.name,
          module: 'store_ops',
          action: 'INVENTARIO_LOTE_SALVO',
          entityType: 'Inventário',
          entityName: `${storeNameMap.get(opsStoreId) || opsStoreId} · ${month}`,
          details: `${updates.length} itens atualizados em lote`,
          storeId: opsStoreId,
        });
        notifyAction(`${updates.length} item(ns) do inventário salvos.`);
      }
      setInvDrafts({});
    } finally {
      setSavingBatchInv(false);
    }
  };

  const handleSavePeriodHeader = async () => {
    if (!canEdit) return;
    const confirmed = await confirmAction({
      title: 'Salvar período de inventário',
      message: `Você deseja mesmo salvar as datas e validações do período ${month}?`,
    });
    if (!confirmed) return;
    const now = new Date().toISOString();
    const period: InventoryPeriodRecord = {
      ...(currentPeriod || getUrcaStarterInventoryPeriod(opsStoreId, month)),
      baseDate: baseDateInput,
      currentDate: currentDateInput,
      baseValidated: baseValidatedInput,
      currentValidated: currentValidatedInput,
      baseValidatedAt: baseValidatedInput
        ? currentPeriod?.baseValidatedAt || now
        : undefined,
      currentValidatedAt: currentValidatedInput
        ? currentPeriod?.currentValidatedAt || now
        : undefined,
      updatedAt: now,
    };
    await upsertDocRecord('inventory_periods', period);
    notifyAction(`Datas e validação do período ${month} salvas.`);
  };

  const handleSubmitPeriodForValidation = async () => {
    if (!canEdit) return;
    const confirmed = await confirmAction({
      title: 'Enviar inventário para validação',
      message: `Você deseja mesmo enviar o inventário de ${month} para aprovação?`,
      confirmLabel: 'Sim, enviar para validação',
    });
    if (!confirmed) return;
    if (Object.keys(invDrafts).length > 0) {
      const nowDraft = new Date().toISOString();
      const byId = new Map(storeMonthInventory.map((i) => [i.id, i]));
      const draftUpdates: InventoryItemRecord[] = [];
      for (const id of Object.keys(invDrafts)) {
        const existing = byId.get(id);
        const d = invDrafts[id];
        if (!existing || !d) continue;
        draftUpdates.push({
          ...existing,
          systemStock: Number(d.systemStock.replace(',', '.')) || 0,
          countedStock: Number(d.countedStock.replace(',', '.')) || 0,
          unitCost: Number(d.unitCost.replace(',', '.')) || 0,
          notes: d.notes.trim() || undefined,
          updatedAt: nowDraft,
        });
      }
      if (draftUpdates.length > 0) {
        await upsertBatchRecords('inventory_items', draftUpdates);
      }
      setInvDrafts({});
    }
    const now = new Date().toISOString();
    const period: InventoryPeriodRecord = {
      ...(currentPeriod || getUrcaStarterInventoryPeriod(opsStoreId, month)),
      baseDate: baseDateInput,
      currentDate: currentDateInput,
      baseValidated: baseValidatedInput,
      currentValidated: true,
      status: 'aguardando_validacao',
      submittedAt: now,
      updatedAt: now,
    };
    await upsertDocRecord('inventory_periods', period);
    const updatedItems = storeMonthInventory.map((it) => ({
      ...it,
      status: 'enviado' as const,
      updatedAt: now,
    }));
    if (updatedItems.length > 0) {
      await upsertBatchRecords('inventory_items', updatedItems, {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'store_ops',
        action: 'INVENTARIO_ENVIADO_VALIDACAO',
        entityType: 'Inventário',
        entityName: `${storeNameMap.get(opsStoreId) || opsStoreId} · ${month}`,
        details: `${updatedItems.length} itens enviados para aprovação`,
        storeId: opsStoreId,
      });
    }
    notifyAction(`Inventário de ${month} enviado para validação.`);
  };

  const handleReviewPeriod = async (decision: 'aprovado' | 'recusado') => {
    if (!canAdmin) return;
    const confirmed = await confirmAction({
      variant: decision === 'recusado' ? 'danger' : 'primary',
      title: decision === 'aprovado' ? 'Aprovar inventário' : 'Devolver inventário',
      message:
        decision === 'aprovado'
          ? `Você deseja mesmo aprovar e fechar o inventário de ${month}?`
          : `Você deseja mesmo devolver o inventário de ${month} para revisão?`,
      confirmLabel: decision === 'aprovado' ? 'Sim, aprovar inventário' : 'Sim, devolver',
    });
    if (!confirmed) return;
    const now = new Date().toISOString();
    const period: InventoryPeriodRecord = {
      ...(currentPeriod || getUrcaStarterInventoryPeriod(opsStoreId, month)),
      baseDate: baseDateInput,
      currentDate: currentDateInput,
      baseValidated: true,
      currentValidated: decision === 'aprovado',
      status: decision,
      reviewedAt: now,
      reviewedBy: currentUser.name,
      rejectionReason: decision === 'recusado' ? rejectReason.trim() : undefined,
      updatedAt: now,
    };
    await upsertDocRecord('inventory_periods', period);
    const itemStatus = decision === 'aprovado' ? ('validado' as const) : ('aberto' as const);
    const updatedItems = storeMonthInventory.map((it) => ({
      ...it,
      status: itemStatus,
      updatedAt: now,
    }));
    if (updatedItems.length > 0) {
      await upsertBatchRecords('inventory_items', updatedItems, {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'store_ops',
        action: decision === 'aprovado' ? 'INVENTARIO_APROVADO' : 'INVENTARIO_RECUSADO',
        entityType: 'Inventário',
        entityName: `${storeNameMap.get(opsStoreId) || opsStoreId} · ${month}`,
        details:
          decision === 'aprovado'
            ? 'Inventário validado e fechado'
            : `Recusado: ${rejectReason.trim() || 'Revisar contagem'}`,
        storeId: opsStoreId,
      });
    }
    setShowRejectModal(false);
    setRejectReason('');
    notifyAction(
      decision === 'aprovado'
        ? `Inventário de ${month} aprovado e fechado.`
        : `Inventário de ${month} devolvido para revisão.`,
      decision === 'aprovado' ? 'success' : 'info',
    );
  };

  const handleCreateInventoryItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const createdName = iName.trim();
    const confirmed = await confirmAction({
      title: 'Adicionar item ao inventário',
      message: `Você deseja mesmo adicionar "${createdName}" ao inventário de ${month}?`,
    });
    if (!confirmed) return;
    const now = new Date().toISOString();
    const id = `inv_${opsStoreId}_${month}_${Date.now()}`;
    await upsertDocRecord(
      'inventory_items',
      {
        id,
        storeId: opsStoreId,
        periodId: `${opsStoreId}_${month}`,
        name: createdName,
        category: iCategory,
        unit: iUnit,
        systemStock: Number(iSysStock) || 0,
        countedStock: Number(iCountedStock) || 0,
        unitCost: Number(iUnitCost) || 0,
        minStock: Number(iMinStock) || 0,
        month,
        status: 'aberto',
        notes: iNotes.trim() || undefined,
        sortOrder: storeMonthInventory.length + 1,
        updatedAt: now,
      },
      {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'store_ops',
        action: 'ITEM_INVENTARIO_CRIADO',
        entityType: 'Inventário',
        entityName: createdName,
        details: `Mês: ${month}`,
        storeId: opsStoreId,
      },
    );
    setShowInvModal(false);
    setIName('');
    setINotes('');
    notifyAction(`Item "${createdName}" adicionado ao inventário.`);
  };

  const handleCreateInventoryCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCatName.trim();
    if (!clean) return;
    const confirmed = await confirmAction({
      title: 'Criar categoria de inventário',
      message: `Você deseja mesmo criar a categoria "${clean}"?`,
    });
    if (!confirmed) return;
    const id = `cat_inv_${clean.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now().toString(36)}`;
    await upsertDocRecord('cmv_categories', {
      id,
      name: clean,
      type: 'inventory',
      sortOrder: inventoryCategories.length + 1,
      updatedAt: new Date().toISOString(),
    });
    setNewCatName('');
    setShowNewCatModal(false);
    notifyAction(`Categoria "${clean}" criada.`);
  };

  // ---------------- STOCK VALUATION (Compra de Estoque) ----------------
  const [valSearch, setValSearch] = useState('');
  const [valCatFilter, setValCatFilter] = useState('all');
  const [valStatusFilter, setValStatusFilter] = useState<'all' | 'valued' | 'qty_no_price' | 'zero'>('all');
  const [valDrafts, setValDrafts] = useState<
    Record<string, { unit: 'kg' | 'gr' | 'un'; unitCost: string; stockQty: string }>
  >({});
  const [savingBatchVal, setSavingBatchVal] = useState(false);

  const [showValModal, setShowValModal] = useState(false);
  const [vName, setVName] = useState('');
  const [vCat, setVCat] = useState('Proteínas');
  const [vUnit, setVUnit] = useState<'kg' | 'gr' | 'un'>('kg');
  const [vCost, setVCost] = useState('0');
  const [vQty, setVQty] = useState('0');

  const storeValuations = useMemo(
    () =>
      stockValuations
        .filter((v) => v.storeId === opsStoreId)
        .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999) || a.name.localeCompare(b.name)),
    [stockValuations, opsStoreId],
  );

  const [valSheetTitle, setValSheetTitle] = useState('');
  const [valRefDate, setValRefDate] = useState(new Date().toISOString().slice(0, 10));
  useEffect(() => {
    const first = storeValuations[0];
    setValSheetTitle(first?.sheetTitle || `Compra de Estoque · ${storeNameMap.get(opsStoreId) || opsStoreId}`);
    setValRefDate(first?.referenceDate || new Date().toISOString().slice(0, 10));
  }, [opsStoreId, storeValuations.length]);

  const [auditSearch, setAuditSearch] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState('all');

  const handleSaveValuationHeader = async () => {
    if (!canEdit || storeValuations.length === 0) return;
    const confirmed = await confirmAction({
      title: 'Salvar cabeçalho',
      message: 'Você deseja mesmo alterar / salvar o cabeçalho da compra de estoque?',
    });
    if (!confirmed) return;
    const now = new Date().toISOString();
    const updates = storeValuations.map((v) => ({
      ...v,
      sheetTitle: valSheetTitle.trim() || 'Compra de Estoque',
      referenceDate: valRefDate || now.slice(0, 10),
      updatedAt: now,
    }));
    await upsertBatchRecords('stock_valuations', updates, {
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'store_ops',
      action: 'VALORACAO_CABECALHO_SALVO',
      entityType: 'Valoração',
      entityName: valSheetTitle.trim() || 'Compra de Estoque',
      details: `Data ref: ${valRefDate} · ${updates.length} itens`,
      storeId: opsStoreId,
    });
    notifyAction('Cabeçalho da compra de estoque salvo.');
  };

  const filteredValuations = useMemo(() => {
    const q = valSearch.trim().toLowerCase();
    return storeValuations
      .filter((v) => valCatFilter === 'all' || v.category === valCatFilter)
      .filter((v) => {
        const d = valDrafts[v.id];
        const cost = d ? Number(d.unitCost.replace(',', '.')) || 0 : v.unitCost;
        const qty = d ? Number(d.stockQty.replace(',', '.')) || 0 : v.stockQty;
        if (valStatusFilter === 'valued') return cost > 0 && qty > 0;
        if (valStatusFilter === 'qty_no_price') return qty > 0 && cost === 0;
        if (valStatusFilter === 'zero') return qty === 0;
        return true;
      })
      .filter(
        (v) =>
          !q ||
          v.name.toLowerCase().includes(q) ||
          v.category.toLowerCase().includes(q),
      );
  }, [storeValuations, valCatFilter, valStatusFilter, valSearch, valDrafts]);

  const valGrandTotal = useMemo(
    () =>
      storeValuations.reduce((acc, v) => {
        const d = valDrafts[v.id];
        const cost = d ? Number(d.unitCost.replace(',', '.')) || 0 : v.unitCost;
        const qty = d ? Number(d.stockQty.replace(',', '.')) || 0 : v.stockQty;
        return acc + cost * qty;
      }, 0),
    [storeValuations, valDrafts],
  );

  const handleSeedStockValuations = async () => {
    if (!canEdit) return;
    const starter = getStarterStockValuationSeed(opsStoreId).map((s) => ({
      ...s,
      sheetTitle: valSheetTitle.trim() || 'Compra de Estoque',
      referenceDate: valRefDate || s.referenceDate,
    }));
    const existingNames = new Set(storeValuations.map((v) => v.name.trim().toLowerCase()));
    const missing = starter.filter((s) => !existingNames.has(s.name.trim().toLowerCase()));
    if (missing.length === 0) return;
    const confirmed = await confirmAction({
      title: 'Carregar ingredientes do restaurante',
      message: `Você deseja mesmo carregar ${missing.length} ingrediente(s) na compra de estoque?`,
    });
    if (!confirmed) return;
    await upsertBatchRecords('stock_valuations', missing, {
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'store_ops',
      action: 'VALORACAO_CATALOGO_CARREGADO',
      entityType: 'Valoração',
      entityName: storeNameMap.get(opsStoreId) || opsStoreId,
      details: `${missing.length} itens carregados na planilha de compra`,
      storeId: opsStoreId,
    });
    notifyAction(`${missing.length} itens carregados na compra de estoque.`);
  };

  const handleSaveBatchValuation = async () => {
    const ids = Object.keys(valDrafts);
    if (!canEdit || ids.length === 0) return;
    const confirmed = await confirmAction({
      title: 'Salvar alterações da compra de estoque',
      message: `Você deseja mesmo alterar / salvar as alterações em ${ids.length} item(ns)?`,
    });
    if (!confirmed) return;
    setSavingBatchVal(true);
    try {
      const now = new Date().toISOString();
      const byId = new Map(storeValuations.map((v) => [v.id, v]));
      const updates: StockValuationItemRecord[] = [];
      for (const id of ids) {
        const existing = byId.get(id);
        const d = valDrafts[id];
        if (!existing || !d) continue;
        updates.push({
          ...existing,
          unit: d.unit,
          unitCost: Number(d.unitCost.replace(',', '.')) || 0,
          stockQty: Number(d.stockQty.replace(',', '.')) || 0,
          updatedAt: now,
        });
      }
      if (updates.length > 0) {
        await upsertBatchRecords('stock_valuations', updates, {
          actorEmail: currentUser.email,
          actorName: currentUser.name,
          module: 'store_ops',
          action: 'VALORACAO_SALVA',
          entityType: 'Valoração',
          entityName: storeNameMap.get(opsStoreId) || opsStoreId,
          details: `${updates.length} itens valorados · Total: ${formatBRL(valGrandTotal)}`,
          storeId: opsStoreId,
        });
        notifyAction(`${updates.length} item(ns) da compra de estoque salvos.`);
      }
      setValDrafts({});
    } finally {
      setSavingBatchVal(false);
    }
  };

  const handleCreateValuationItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const createdValName = vName.trim();
    const confirmed = await confirmAction({
      title: 'Adicionar item à compra de estoque',
      message: `Você deseja mesmo salvar "${createdValName}" na compra de estoque?`,
    });
    if (!confirmed) return;
    const now = new Date().toISOString();
    const id = `val_${opsStoreId}_${Date.now()}`;
    await upsertDocRecord(
      'stock_valuations',
      {
        id,
        storeId: opsStoreId,
        referenceDate: now.slice(0, 10),
        name: createdValName,
        category: vCat,
        unit: vUnit,
        unitCost: Number(vCost) || 0,
        stockQty: Number(vQty) || 0,
        sortOrder: storeValuations.length + 1,
        updatedAt: now,
      },
      {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'store_ops',
        action: 'ITEM_VALORACAO_CRIADO',
        entityType: 'Valoração',
        entityName: createdValName,
        details: `${formatBRL(Number(vCost) || 0)} x ${vQty} ${vUnit}`,
        storeId: opsStoreId,
      },
    );
    setShowValModal(false);
    setVName('');
    notifyAction(`Item "${createdValName}" adicionado à compra de estoque.`);
  };

  const isPeriodLocked = currentPeriod?.status === 'aprovado';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
            {storeNameMap.get(opsStoreId) || 'Operação de Loja'} · Gestão da Unidade
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Operação, checklist, pagamentos entre sócios, inventário e auditoria
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canEdit && !valuationEnabled && onEnableValuation && (
            <button
              type="button"
              onClick={onEnableValuation}
              className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-[#193920]/40 bg-white px-3 py-2 text-xs font-semibold text-[#193920] hover:bg-[#EBF3EC] dark:border-emerald-700 dark:bg-[#121C14] dark:text-emerald-300 whitespace-nowrap shrink-0"
            >
              <Calculator className="h-3.5 w-3.5" />
              + Ativar Compra de Estoque
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => openTaskModal()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#122B18] whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Nova Atividade
            </button>
          )}
        </div>
      </div>

      {/* ===================== 1. OVERVIEW & PARTNER SPLIT ===================== */}
      {subTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Total Gasto Operacional</span>
                <Wallet className="h-4 w-4 text-[#193920] dark:text-emerald-400" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums">
                {formatBRL(overviewStats.totalSpent)}
              </p>
              <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                {filteredPayments.length} lançamentos · {formatBRL(overviewStats.paidSpent)} quitados
              </p>
            </div>

            <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Aporte por Sócios</span>
                <Users className="h-4 w-4 text-[#193920] dark:text-emerald-400" />
              </div>
              {partnerNamesPool.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500">
                  Lance pagamentos com pagador Sócio ou cadastre sócios na aba Administração.
                </p>
              ) : (
                <>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {partnerNamesPool.map((name) => {
                      const active = selectedPartners.includes(name);
                      return (
                        <button
                          key={name}
                          type="button"
                          onClick={() => togglePartner(name)}
                          className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium ${
                            active
                              ? 'border-[#193920] bg-[#193920]/10 text-[#193920] dark:border-emerald-500 dark:text-emerald-300'
                              : 'border-[#E2E7E2] text-slate-500 dark:border-[#223125]'
                          }`}
                        >
                          {active && <Check className="h-3 w-3" />}
                          {name}
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-2.5 space-y-1">
                    {overviewStats.partnerTotals.map((p) => {
                      const delta = p.total - overviewStats.fairShare;
                      return (
                        <div key={p.name} className="flex items-center justify-between text-xs">
                          <span className="truncate text-slate-600 dark:text-slate-300">
                            {p.name}
                          </span>
                          <span className="font-mono font-semibold tabular-nums">
                            {formatBRL(p.total)}
                            {overviewStats.partnerTotals.length >= 2 && Math.abs(delta) > 0.01 && (
                              <span
                                className={`ml-1 text-[10px] ${
                                  delta >= 0
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-amber-700 dark:text-amber-400'
                                }`}
                              >
                                ({delta >= 0 ? '+' : ''}
                                {formatBRL(delta)})
                              </span>
                            )}
                          </span>
                        </div>
                      );
                    })}
                    <div className="flex items-center justify-between border-t border-dashed border-[#E2E7E2] pt-1 text-xs dark:border-[#223125]">
                      <span className="truncate text-slate-500">Conta da Loja / Empresa</span>
                      <span className="font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                        {formatBRL(overviewStats.companySpent)}
                      </span>
                    </div>
                  </div>
                  <p className="mt-2 border-t border-[#E2E7E2] pt-1.5 font-mono text-[11px] text-slate-500 dark:border-[#223125]">
                    {overviewStats.partnerTotals.length >= 2
                      ? `Diferença (Spread): ${formatBRL(overviewStats.spreadDiff)}`
                      : `Total selecionado: ${formatBRL(overviewStats.partnersSum)}`}
                  </p>
                </>
              )}
            </div>

            <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Progresso do Checklist</span>
                <ClipboardList className="h-4 w-4 text-[#193920] dark:text-emerald-400" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums">
                {overviewStats.progressPct}%
                <span className="ml-2 text-xs font-normal text-slate-500">
                  ({overviewStats.completedTasks}/{filteredTasks.length})
                </span>
              </p>
              <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-[#0B120D]">
                <div
                  className="h-full bg-[#193920] transition-all"
                  style={{ width: `${overviewStats.progressPct}%` }}
                />
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Prazos Urgentes (48h / Atraso)</span>
                <CalendarClock
                  className={`h-4 w-4 ${
                    overviewStats.urgentTasksCount + overviewStats.overduePayCount > 0
                      ? 'text-amber-600'
                      : 'text-emerald-600'
                  }`}
                />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums">
                {overviewStats.urgentTasksCount} tarefas · {overviewStats.overduePayCount} contas
              </p>
              <div className="mt-1 flex items-center justify-between text-xs">
                <span className="text-slate-500">
                  {overviewStats.urgentTasksCount > 0
                    ? 'Atividades exigem atenção'
                    : 'Operação dentro do prazo'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setTStatusFilter('urgent');
                    selectSubTab('checklist');
                  }}
                  className="font-semibold text-[#193920] hover:underline dark:text-emerald-400"
                >
                  Ver checklist →
                </button>
              </div>
            </div>
          </div>

          {/* Charts */}
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 lg:col-span-7 dark:border-[#223125] dark:bg-[#121C14]">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h3 className="font-display text-base font-bold">
                    Custos Operacionais por Categoria
                  </h3>
                  <p className="text-xs text-slate-500">
                    Distribuição dos lançamentos financeiros por centro de custo
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => selectSubTab('payments')}
                  className="text-xs font-semibold text-[#193920] hover:underline dark:text-emerald-400"
                >
                  Ver pagamentos
                </button>
              </div>
              {overviewStats.paymentsByCategory.length === 0 ? (
                <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-[#E2E7E2] text-xs text-slate-500 dark:border-[#223125]">
                  Nenhum pagamento cadastrado ainda.
                </div>
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={overviewStats.paymentsByCategory}>
                      <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis
                        tick={{ fontSize: 11 }}
                        tickFormatter={(v) => `R$ ${Math.round(Number(v) / 1000)}k`}
                      />
                      <Tooltip formatter={(v) => formatBRL(Number(v))} />
                      <Bar dataKey="total" name="Total" fill="#193920" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 lg:col-span-5 dark:border-[#223125] dark:bg-[#121C14]">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display text-base font-bold">
                    Divisão Financeira entre Sócios
                  </h3>
                  <p className="text-xs text-slate-500">
                    Participação dos sócios selecionados e conta da empresa
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => selectSubTab('reports')}
                  className="text-xs font-semibold text-[#193920] hover:underline dark:text-emerald-400"
                >
                  Relatórios
                </button>
              </div>
              {overviewStats.splitPieData.length === 0 ? (
                <div className="mt-4 flex h-64 items-center justify-center rounded-lg border border-dashed border-[#E2E7E2] text-xs text-slate-500 dark:border-[#223125]">
                  Sem lançamentos para compor divisão.
                </div>
              ) : (
                <div className="mt-4 grid items-center gap-4 sm:grid-cols-2">
                  <div className="h-52 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={overviewStats.splitPieData}
                          dataKey="valor"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={45}
                          outerRadius={76}
                        >
                          {overviewStats.splitPieData.map((_, idx) => (
                            <Cell
                              key={idx}
                              fill={CHART_COLORS[idx % CHART_COLORS.length]}
                            />
                          ))}
                        </Pie>
                        <Tooltip formatter={(v) => formatBRL(Number(v))} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="space-y-2.5 text-xs">
                    {overviewStats.splitPieData.map((item, idx) => {
                      const totalPie = overviewStats.splitPieData.reduce(
                        (a, b) => a + b.valor,
                        0,
                      );
                      const pct = totalPie > 0 ? (item.valor / totalPie) * 100 : 0;
                      return (
                        <div key={item.name} className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-2 truncate">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{
                                backgroundColor: CHART_COLORS[idx % CHART_COLORS.length],
                              }}
                            />
                            <span className="truncate font-medium">{item.name}</span>
                          </span>
                          <span className="text-right font-mono tabular-nums">
                            <strong className="block">{formatBRL(item.valor)}</strong>
                            <span className="text-[11px] text-slate-500">
                              {Math.round(pct)}%
                            </span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Export Reports Pack */}
          <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="font-display text-base font-bold">
                  Central de Relatórios Operacionais
                </h3>
                <p className="text-xs text-slate-500">
                  Exportação rápida para reunião de sócios, conferência contábil e auditoria de unidade
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    exportTableToPdf(
                      'Relatório Checklist Operacional',
                      `Total: ${filteredTasks.length} tarefas · Progresso: ${overviewStats.progressPct}%`,
                      ['Loja', 'Tarefa', 'Categoria', 'Prioridade', 'Prazo', 'Responsável', 'Status'],
                      filteredTasks.map((t) => [
                        storeNameMap.get(t.storeId) || t.storeId,
                        t.title,
                        t.category,
                        t.priority,
                        t.dueDate,
                        t.assignee,
                        t.status,
                      ]),
                      'crepelocks-360-checklist',
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] px-3 py-2 text-xs font-medium dark:border-[#223125]"
                >
                  <Download className="h-3.5 w-3.5" />
                  PDF Checklist
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToExcel(
                      'Pagamentos e Sócios',
                      'crepelocks-360-pagamentos-socios',
                      filteredPayments.map((p) => ({
                        Loja: storeNameMap.get(p.storeId) || p.storeId,
                        Descricao: p.description,
                        Fornecedor: p.supplier,
                        Categoria: p.category,
                        Pagador: p.payer || 'Conta da Loja',
                        Metodo: p.paymentMethod || 'PIX',
                        Vencimento: p.dueDate,
                        Valor: p.amount,
                        Status: p.status,
                        Comprovante: p.receiptRef || '',
                      })),
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] px-3 py-2 text-xs font-medium dark:border-[#223125]"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Excel Pagamentos &amp; Sócios
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================== 2. CHECKLIST TAB ===================== */}
      {subTab === 'checklist' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-1 flex-wrap items-center gap-2.5">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  placeholder="Buscar tarefa ou responsável..."
                  value={tSearch}
                  onChange={(e) => setTSearch(e.target.value)}
                  className="w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] py-2 pr-3 pl-9 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              <select
                value={tStatusFilter}
                onChange={(e) => setTStatusFilter(e.target.value as typeof tStatusFilter)}
                className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
              >
                <option value="all">Todos os status</option>
                <option value="urgent">Urgentes / 48h</option>
                <option value="pendente">Pendente</option>
                <option value="em_andamento">Em andamento</option>
                <option value="concluida">Concluída</option>
              </select>
              <select
                value={tCatFilter}
                onChange={(e) => setTCatFilter(e.target.value)}
                className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
              >
                <option value="all">Todas categorias</option>
                {TASK_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={tPriorityFilter}
                onChange={(e) => setTPriorityFilter(e.target.value as typeof tPriorityFilter)}
                className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
              >
                <option value="all">Todas prioridades</option>
                <option value="urgente">Urgente</option>
                <option value="alta">Alta</option>
                <option value="media">Média</option>
                <option value="baixa">Baixa</option>
              </select>
              <select
                value={tRecurrenceFilter}
                onChange={(e) => setTRecurrenceFilter(e.target.value as typeof tRecurrenceFilter)}
                className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
              >
                <option value="all">Todas recorrências</option>
                <option value="unica">Única</option>
                <option value="diaria">Diária</option>
                <option value="semanal">Semanal</option>
                <option value="mensal">Mensal</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              {canEdit && filteredTasks.length === 0 && (
                <button
                  type="button"
                  onClick={handleImportStarterChecklist}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#193920] px-3 py-2 text-xs font-semibold text-[#193920] dark:border-emerald-500 dark:text-emerald-400"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Carregar Checklist Base
                </button>
              )}
              {canEdit && (
                <button
                  type="button"
                  onClick={() => openTaskModal()}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white hover:bg-[#122B18]"
                >
                  <Plus className="h-4 w-4" />
                  Nova Tarefa
                </button>
              )}
            </div>
          </div>

          {/* Checklist Category Pills */}
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setTCatFilter('all')}
              className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                tCatFilter === 'all'
                  ? 'border-[#193920] bg-[#193920] text-white'
                  : 'border-[#E2E7E2] bg-white text-slate-600 dark:border-[#223125] dark:bg-[#121C14] dark:text-slate-300'
              }`}
            >
              Todas ({filteredTasks.length})
            </button>
            {TASK_CATEGORIES.map((c) => {
              const cnt = filteredTasks.filter((t) => t.category === c).length;
              if (cnt === 0) return null;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setTCatFilter(c)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                    tCatFilter === c
                      ? 'border-[#193920] bg-[#193920] text-white'
                      : 'border-[#E2E7E2] bg-white text-slate-600 dark:border-[#223125] dark:bg-[#121C14] dark:text-slate-300'
                  }`}
                >
                  {c} ({cnt})
                </button>
              );
            })}
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#F6F8F6] text-xs font-medium text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">Loja</th>
                  <th className="px-4 py-3">Tarefa / Categoria</th>
                  <th className="px-4 py-3">Responsável</th>
                  <th className="px-4 py-3">Prazo</th>
                  <th className="px-4 py-3">Status</th>
                  {canEdit && <th className="px-4 py-3 text-right">Ações</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                {visibleTasks.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-10 text-center text-slate-500">
                      Nenhuma tarefa encontrada para os filtros selecionados.
                    </td>
                  </tr>
                ) : (
                  visibleTasks.map((t) => {
                    const urgent = isTaskUrgent(t);
                    return (
                      <tr key={t.id} className="hover:bg-[#F6F8F6]/60 dark:hover:bg-[#18261B]/40">
                        <td className="px-4 py-3 text-xs font-medium">
                          {storeNameMap.get(t.storeId) || t.storeId}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            {urgent && <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />}
                            <p className="font-medium text-slate-900 dark:text-slate-100">
                              {t.title}
                            </p>
                          </div>
                          <p className="text-xs text-slate-500">
                            {t.category} · Prioridade{' '}
                            <span
                              className={
                                t.priority === 'urgente'
                                  ? 'font-semibold text-red-600 dark:text-red-400'
                                  : ''
                              }
                            >
                              {t.priority}
                            </span>
                            {t.notes ? ` · ${t.notes}` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                          {t.assignee}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">
                          {t.dueDate}
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            disabled={!canEdit}
                            onClick={() => handleToggleTaskStatus(t)}
                            className={`text-xs font-semibold ${
                              t.status === 'concluida'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : t.status === 'em_andamento'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-slate-700 dark:text-slate-300'
                            } ${canEdit ? 'hover:underline' : 'cursor-default'}`}
                          >
                            {t.status === 'concluida'
                              ? 'Concluída'
                              : t.status === 'em_andamento'
                                ? 'Em Andamento'
                                : 'Pendente'}
                          </button>
                        </td>
                        {canEdit && (
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openTaskModal(t)}
                                className="rounded p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                              {canAdmin && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const ok = await confirmAction({
                                      variant: 'danger',
                                      title: 'Excluir tarefa',
                                      message: `Você deseja mesmo excluir a tarefa "${t.title}"?`,
                                    });
                                    if (!ok) return;
                                    await deleteDocRecord('tasks', t.id);
                                    notifyAction(`Tarefa "${t.title}" excluída.`);
                                  }}
                                  className="rounded p-1.5 text-red-600 hover:bg-red-50 dark:text-red-400"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              )}
                            </div>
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
      )}

      {/* ===================== 3. PAYMENTS TAB ===================== */}
      {subTab === 'payments' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-1 flex-wrap items-center gap-2.5">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  placeholder="Buscar descrição, pagador ou comprovante..."
                  value={pSearch}
                  onChange={(e) => setPSearch(e.target.value)}
                  className="w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] py-2 pr-3 pl-9 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              <select
                value={pPayerFilter}
                onChange={(e) => setPPayerFilter(e.target.value)}
                className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
              >
                <option value="all">Todos os pagadores</option>
                {payerOptions.map((po) => (
                  <option key={po} value={po}>
                    {po}
                  </option>
                ))}
              </select>
              <select
                value={pStatusFilter}
                onChange={(e) => setPStatusFilter(e.target.value as typeof pStatusFilter)}
                className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
              >
                <option value="all">Todos status</option>
                <option value="pago">Pago</option>
                <option value="a_vencer">A Vencer</option>
                <option value="atrasado">Atrasado</option>
              </select>
              <select
                value={pMonthFilter}
                onChange={(e) => setPMonthFilter(e.target.value)}
                className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
              >
                <option value="all">Todos os meses</option>
                {paymentMonths.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    'Pagamentos',
                    'crepelocks-360-pagamentos',
                    visiblePayments.map((p) => ({
                      Loja: storeNameMap.get(p.storeId) || p.storeId,
                      Descricao: p.description,
                      Fornecedor: p.supplier,
                      Categoria: p.category,
                      Pagador: p.payer || 'Conta da Loja',
                      Metodo: p.paymentMethod || 'PIX',
                      Comprovante: p.receiptRef || '',
                      Vencimento: p.dueDate,
                      Valor: p.amount,
                      Status: p.status,
                    })),
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] px-3 py-2 text-xs font-medium dark:border-[#223125]"
              >
                <FileSpreadsheet className="h-4 w-4" />
                Excel
              </button>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => openPayModal()}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white hover:bg-[#122B18]"
                >
                  <Plus className="h-4 w-4" />
                  Novo Pagamento
                </button>
              )}
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#F6F8F6] text-xs font-medium text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">Loja</th>
                  <th className="px-4 py-3">Descrição / Fornecedor</th>
                  <th className="px-4 py-3">Pagador / Meio</th>
                  <th className="px-4 py-3">Vencimento</th>
                  <th className="px-4 py-3 text-right">Valor</th>
                  <th className="px-4 py-3">Status</th>
                  {canEdit && <th className="px-4 py-3 text-right">Ações</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                {visiblePayments.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-10 text-center text-slate-500">
                      Nenhum pagamento cadastrado para os filtros selecionados.
                    </td>
                  </tr>
                ) : (
                  visiblePayments.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-3 text-xs font-medium">
                        {storeNameMap.get(p.storeId) || p.storeId}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium">{p.description}</p>
                        <p className="text-xs text-slate-500">
                          {p.supplier} · {p.category}
                          {p.receiptRef ? ` · Doc: ${p.receiptRef}` : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <p className="font-medium text-slate-800 dark:text-slate-200">
                          {resolvePayerLabel(p.payer)}
                        </p>
                        <p className="text-slate-500">{p.paymentMethod || 'PIX'}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">
                        {p.dueDate}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                        {formatBRL(p.amount)}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold">
                        <span
                          className={
                            p.status === 'pago'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : p.status === 'atrasado'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-amber-700 dark:text-amber-400'
                          }
                        >
                          {p.status === 'pago'
                            ? 'Pago'
                            : p.status === 'atrasado'
                              ? 'Atrasado'
                              : 'A Vencer'}
                        </span>
                      </td>
                      {canEdit && (
                        <td className="px-4 py-3 text-right space-x-2">
                          {p.status !== 'pago' && (
                            <button
                              type="button"
                              onClick={() => handleMarkPaymentPaid(p)}
                              className="text-xs font-semibold text-[#193920] hover:underline dark:text-emerald-400"
                            >
                              Baixar
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openPayModal(p)}
                            className="text-xs font-medium text-slate-600 hover:underline dark:text-slate-300"
                          >
                            Editar
                          </button>
                          {canAdmin && (
                            <button
                              type="button"
                              onClick={async () => {
                                const ok = await confirmAction({
                                  variant: 'danger',
                                  title: 'Excluir pagamento',
                                  message: `Você deseja mesmo excluir o pagamento "${p.description}"?`,
                                });
                                if (!ok) return;
                                await deleteDocRecord('payments', p.id);
                                notifyAction(`Pagamento "${p.description}" excluído.`);
                              }}
                              className="text-xs text-red-600 hover:underline"
                            >
                              Excluir
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================== 4. INVENTORY TAB (MONTHLY TABS + TIMESTAMPS + CATEGORY PDF) ===================== */}
      {subTab === 'inventory' && (
        <div className="space-y-4">
          {/* Monthly Tabs Strip + Criar Novo Mês */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E7E2] bg-white px-4 py-2.5 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs font-semibold text-slate-500">Meses:</span>
              {availableInventoryMonths.map((ym) => (
                <button
                  key={ym}
                  type="button"
                  onClick={() => setMonth(ym)}
                  className={`rounded-lg border px-2.5 py-1 font-mono text-xs font-semibold transition ${
                    month === ym
                      ? 'border-[#193920] bg-[#193920] text-white'
                      : 'border-[#E2E7E2] bg-[#F6F8F6] text-slate-600 dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-300'
                  }`}
                >
                  {ym}
                </button>
              ))}
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  setNewMonthValue(month);
                  setShowNewMonthModal(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#193920]/30 bg-[#EBF3EC] px-3 py-1.5 text-xs font-semibold text-[#193920] dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
              >
                <Plus className="h-3.5 w-3.5" />
                Criar Novo Mês
              </button>
            )}
          </div>

          {/* Period Workflow Header */}
          <div className="rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="month"
                  value={month}
                  onChange={(e) => setMonth(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                />
                <div className="rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]">
                  Status:{' '}
                  <strong className="text-[#193920] dark:text-emerald-400">
                    {PERIOD_STATUS_LABELS[currentPeriod?.status || 'rascunho']}
                  </strong>
                </div>
                <div className="rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]">
                  Total Inventário:{' '}
                  <strong className="font-mono text-[#193920] dark:text-emerald-400">
                    {formatBRL(stockValuationTotal)}
                  </strong>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canEdit && storeMonthInventory.length === 0 && (
                  <button
                    type="button"
                    onClick={() => handleInitMonthInventory(month, true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#122B18]"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Iniciar Inventário ({RESTAURANT_INVENTORY_SEED.length} itens)
                  </button>
                )}
                {canEdit && storeMonthInventory.length > 0 && !isPeriodLocked && (
                  <button
                    type="button"
                    onClick={handleSyncBaseFromPrevMonth}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] px-3 py-2 text-xs font-medium dark:border-[#223125]"
                  >
                    <ArrowDownToLine className="h-3.5 w-3.5" />
                    Puxar Quantidades Base
                  </button>
                )}
                {canEdit && storeMonthInventory.length > 0 && currentPeriod?.status !== 'aprovado' && (
                  <button
                    type="button"
                    onClick={handleSubmitPeriodForValidation}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#193920] px-3 py-2 text-xs font-semibold text-[#193920] dark:border-emerald-500 dark:text-emerald-400"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Enviar p/ Validação
                  </button>
                )}
                {canAdmin && storeMonthInventory.length > 0 && currentPeriod?.status !== 'aprovado' && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleReviewPeriod('aprovado')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Aprovar
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowRejectModal(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 px-3 py-2 text-xs font-semibold text-red-600 dark:border-red-900 dark:text-red-400"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Recusar
                    </button>
                  </>
                )}
              </div>
            </div>

            {currentPeriod?.status === 'recusado' && currentPeriod.rejectionReason && (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
                <strong>Motivo da recusa ({currentPeriod.reviewedBy}):</strong>{' '}
                {currentPeriod.rejectionReason}
              </div>
            )}

            {/* Period Dates, Checkboxes & Timestamps */}
            <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-[#E2E7E2] pt-3 text-xs dark:border-[#223125]">
              <label className="flex items-center gap-2">
                <span className="text-slate-500">Data Base:</span>
                <input
                  type="date"
                  value={baseDateInput}
                  disabled={!canEdit || isPeriodLocked}
                  onChange={(e) => setBaseDateInput(e.target.value)}
                  className="rounded border border-[#E2E7E2] bg-white px-2 py-1 font-mono dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={baseValidatedInput}
                  disabled={!canEdit || isPeriodLocked}
                  onChange={(e) => setBaseValidatedInput(e.target.checked)}
                />
                <span>
                  Base conferida
                  {currentPeriod?.baseValidatedAt && (
                    <span className="ml-1 text-[10px] text-slate-400">
                      ({new Date(currentPeriod.baseValidatedAt).toLocaleDateString('pt-BR')})
                    </span>
                  )}
                </span>
              </label>
              <label className="flex items-center gap-2">
                <span className="text-slate-500">Data Contagem:</span>
                <input
                  type="date"
                  value={currentDateInput}
                  disabled={!canEdit || isPeriodLocked}
                  onChange={(e) => setCurrentDateInput(e.target.value)}
                  className="rounded border border-[#E2E7E2] bg-white px-2 py-1 font-mono dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={currentValidatedInput}
                  disabled={!canEdit || isPeriodLocked}
                  onChange={(e) => setCurrentValidatedInput(e.target.checked)}
                />
                <span>
                  Contagem finalizada
                  {currentPeriod?.currentValidatedAt && (
                    <span className="ml-1 text-[10px] text-slate-400">
                      ({new Date(currentPeriod.currentValidatedAt).toLocaleDateString('pt-BR')})
                    </span>
                  )}
                </span>
              </label>
              {canEdit && !isPeriodLocked && (
                <button
                  type="button"
                  onClick={handleSavePeriodHeader}
                  className="rounded border border-[#E2E7E2] px-2.5 py-1 font-medium hover:bg-slate-50 dark:border-[#223125]"
                >
                  Salvar Cabeçalho
                </button>
              )}
            </div>
          </div>

          {/* Inventory Filters & Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-1 flex-wrap items-center gap-2">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  placeholder="Filtrar insumo..."
                  value={invSearch}
                  onChange={(e) => setInvSearch(e.target.value)}
                  className="w-full rounded-lg border border-[#E2E7E2] bg-white py-2 pr-3 pl-9 text-xs dark:border-[#223125] dark:bg-[#121C14]"
                />
              </div>
              <select
                value={invCatFilter}
                onChange={(e) => setInvCatFilter(e.target.value)}
                className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#121C14]"
              >
                <option value="all">Todas categorias</option>
                {inventoryCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={invStatusFilter}
                onChange={(e) => setInvStatusFilter(e.target.value as typeof invStatusFilter)}
                className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#121C14]"
              >
                <option value="all">Todos ({storeMonthInventory.length})</option>
                <option value="filled">Contados (&gt; 0)</option>
                <option value="changed">Com Divergência</option>
                <option value="zero">Zerados (= 0)</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {Object.keys(invDrafts).length > 0 && (
                <button
                  type="button"
                  disabled={savingBatchInv}
                  onClick={handleSaveBatchInventory}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  <Save className="h-3.5 w-3.5" />
                  Salvar Lote ({Object.keys(invDrafts).length})
                </button>
              )}
              {canEdit && (
                <button
                  type="button"
                  onClick={() => setShowNewCatModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs font-medium dark:border-[#223125] dark:bg-[#121C14]"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  + Categoria
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    'Inventário',
                    `crepelocks-360-inventario-${opsStoreId}-${month}`,
                    filteredInventory.map((i) => ({
                      Loja: storeNameMap.get(i.storeId) || i.storeId,
                      Item: i.name,
                      Categoria: i.category,
                      Unidade: i.unit,
                      BaseAnterior: i.systemStock,
                      ContagemAtual: i.countedStock,
                      Divergencia: i.countedStock - i.systemStock,
                      CustoUnitario: i.unitCost,
                      ValorTotal: Number((i.countedStock * i.unitCost).toFixed(2)),
                      Obs: i.notes || '',
                    })),
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs font-medium dark:border-[#223125] dark:bg-[#121C14]"
              >
                <FileSpreadsheet className="h-4 w-4" />
                Excel
              </button>
              <button
                type="button"
                onClick={() =>
                  setCategoryExportModal({
                    target: 'inventory',
                    format: 'pdf',
                    selectedCats: inventoryCategories,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs font-medium dark:border-[#223125] dark:bg-[#121C14]"
              >
                <Download className="h-4 w-4" />
                PDF por Categorias
              </button>
              {canEdit && !isPeriodLocked && (
                <button
                  type="button"
                  onClick={() => setShowInvModal(true)}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white hover:bg-[#122B18]"
                >
                  <Plus className="h-4 w-4" />
                  Adicionar Item
                </button>
              )}
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#F6F8F6] text-xs font-medium text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Insumo / Categoria</th>
                    <th className="px-4 py-3 text-right">Base Anterior</th>
                    <th className="px-4 py-3 text-right">Contagem Atual</th>
                    <th className="px-4 py-3 text-right">Custo Un. (R$)</th>
                    <th className="px-4 py-3 text-right">Divergência</th>
                    <th className="px-4 py-3 text-right">Valoração</th>
                    <th className="px-4 py-3">Observações</th>
                    {canAdmin && !isPeriodLocked && <th className="px-4 py-3 text-right">Ação</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                  {filteredInventory.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-6 py-10 text-center text-slate-500">
                        Nenhum item de inventário para esta unidade e mês. Clique em &quot;Iniciar Inventário ({RESTAURANT_INVENTORY_SEED.length} itens)&quot; acima.
                      </td>
                    </tr>
                  ) : (
                    filteredInventory.map((item) => {
                      const d = invDrafts[item.id];
                      const sysVal = d ? d.systemStock : String(item.systemStock);
                      const cntVal = d ? d.countedStock : String(item.countedStock);
                      const costVal = d ? d.unitCost : String(item.unitCost);
                      const notesVal = d ? d.notes : item.notes || '';

                      const sysNum = Number(sysVal.replace(',', '.')) || 0;
                      const cntNum = Number(cntVal.replace(',', '.')) || 0;
                      const costNum = Number(costVal.replace(',', '.')) || 0;
                      const diff = cntNum - sysNum;
                      const totalVal = cntNum * costNum;

                      const setDraftField = (
                        field: 'systemStock' | 'countedStock' | 'unitCost' | 'notes',
                        value: string,
                      ) => {
                        setInvDrafts((prev) => ({
                          ...prev,
                          [item.id]: {
                            systemStock: prev[item.id]?.systemStock ?? String(item.systemStock),
                            countedStock: prev[item.id]?.countedStock ?? String(item.countedStock),
                            unitCost: prev[item.id]?.unitCost ?? String(item.unitCost),
                            notes: prev[item.id]?.notes ?? (item.notes || ''),
                            [field]: value,
                          },
                        }));
                      };

                      return (
                        <tr key={item.id}>
                          <td className="px-4 py-2.5">
                            <p className="font-medium">{item.name}</p>
                            <p className="text-xs text-slate-500">
                              {item.category} · {item.unit}
                            </p>
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {canEdit && !isPeriodLocked ? (
                              <input
                                type="number"
                                step="0.01"
                                value={sysVal}
                                onChange={(e) => setDraftField('systemStock', e.target.value)}
                                className="w-20 rounded border border-[#E2E7E2] bg-white px-2 py-1 text-right font-mono text-xs tabular-nums dark:border-[#223125] dark:bg-[#0B120D]"
                              />
                            ) : (
                              <span className="font-mono text-xs tabular-nums">
                                {sysNum} {item.unit}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {canEdit && !isPeriodLocked ? (
                              <input
                                type="number"
                                step="0.01"
                                value={cntVal}
                                onChange={(e) => setDraftField('countedStock', e.target.value)}
                                className="w-20 rounded border border-[#E2E7E2] bg-white px-2 py-1 text-right font-mono text-xs font-semibold tabular-nums dark:border-[#223125] dark:bg-[#0B120D]"
                              />
                            ) : (
                              <span className="font-mono text-xs tabular-nums">
                                {cntNum} {item.unit}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {canEdit && !isPeriodLocked ? (
                              <input
                                type="number"
                                step="0.01"
                                value={costVal}
                                onChange={(e) => setDraftField('unitCost', e.target.value)}
                                className="w-20 rounded border border-[#E2E7E2] bg-white px-2 py-1 text-right font-mono text-xs tabular-nums dark:border-[#223125] dark:bg-[#0B120D]"
                              />
                            ) : (
                              <span className="font-mono text-xs tabular-nums">
                                {formatBRL(costNum)}
                              </span>
                            )}
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right font-mono text-xs tabular-nums ${
                              diff < 0
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {diff > 0 ? `+${diff.toFixed(2)}` : diff.toFixed(2)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-xs font-semibold tabular-nums">
                            {formatBRL(totalVal)}
                          </td>
                          <td className="px-4 py-2.5">
                            {canEdit && !isPeriodLocked ? (
                              <input
                                type="text"
                                placeholder="Obs..."
                                value={notesVal}
                                onChange={(e) => setDraftField('notes', e.target.value)}
                                className="w-28 rounded border border-[#E2E7E2] bg-white px-2 py-1 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                              />
                            ) : (
                              <span className="text-xs text-slate-500">{notesVal}</span>
                            )}
                          </td>
                          {canAdmin && !isPeriodLocked && (
                            <td className="px-4 py-2.5 text-right">
                              <button
                                type="button"
                                onClick={async () => {
                                  const ok = await confirmAction({
                                    variant: 'danger',
                                    title: 'Excluir item do inventário',
                                    message: `Você deseja mesmo excluir "${item.name}" do inventário?`,
                                  });
                                  if (!ok) return;
                                  await deleteDocRecord('inventory_items', item.id);
                                  notifyAction(`Item "${item.name}" excluído do inventário.`);
                                }}
                                className="rounded p-1 text-red-600 hover:bg-red-50 dark:text-red-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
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

      {/* ===================== 5. STOCK VALUATION TAB (PRECIFICAÇÃO COMPRA DE ESTOQUE · 114 ITENS) ===================== */}
      {subTab === 'valuation' && (
        <div className="space-y-4">
          {/* Sheet Title & Reference Date Header */}
          <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-1 flex-wrap items-end gap-3">
              <div className="min-w-[200px] flex-1">
                <label className="block text-[11px] font-medium text-slate-500">
                  Título da Planilha de Compra
                </label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={valSheetTitle}
                  onChange={(e) => setValSheetTitle(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-1.5 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500">
                  Data de Referência
                </label>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={valRefDate}
                  onChange={(e) => setValRefDate(e.target.value)}
                  className="mt-1 rounded-lg border border-[#E2E7E2] bg-white px-3 py-1.5 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              {canEdit && storeValuations.length > 0 && (
                <button
                  type="button"
                  onClick={handleSaveValuationHeader}
                  className="rounded-lg border border-[#E2E7E2] px-3 py-2 text-xs font-semibold hover:bg-[#F6F8F6] dark:border-[#223125] dark:hover:bg-[#18261B]"
                >
                  Salvar Cabeçalho
                </button>
              )}
            </div>
            <div className="rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-4 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]">
              Valor Total Precificado:{' '}
              <strong className="font-mono text-sm text-[#193920] dark:text-emerald-400">
                {formatBRL(valGrandTotal)}
              </strong>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E7E2] bg-white p-3 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-wrap items-center gap-2">
              {Object.keys(valDrafts).length > 0 && (
                <button
                  type="button"
                  disabled={savingBatchVal}
                  onClick={handleSaveBatchValuation}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  <Save className="h-3.5 w-3.5" />
                  Salvar Lote ({Object.keys(valDrafts).length})
                </button>
              )}
              {canEdit && storeValuations.length < RESTAURANT_INVENTORY_SEED.length && (
                <button
                  type="button"
                  onClick={handleSeedStockValuations}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#193920] px-3 py-2 text-xs font-semibold text-[#193920] dark:border-emerald-500 dark:text-emerald-400"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Carregar {RESTAURANT_INVENTORY_SEED.length} Ingredientes do Restaurante
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setCategoryExportModal({
                    target: 'valuation',
                    format: 'excel',
                    selectedCats: inventoryCategories,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] px-3 py-2 text-xs font-medium dark:border-[#223125]"
              >
                <FileSpreadsheet className="h-4 w-4" />
                Excel (Categorias)
              </button>
              <button
                type="button"
                onClick={() =>
                  setCategoryExportModal({
                    target: 'valuation',
                    format: 'pdf',
                    selectedCats: inventoryCategories,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] px-3 py-2 text-xs font-medium dark:border-[#223125]"
              >
                <Download className="h-4 w-4" />
                PDF (Categorias)
              </button>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => setShowValModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white hover:bg-[#122B18]"
                >
                  <Plus className="h-4 w-4" />
                  Novo Item
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
              <input
                type="text"
                placeholder="Filtrar insumo..."
                value={valSearch}
                onChange={(e) => setValSearch(e.target.value)}
                className="w-full rounded-lg border border-[#E2E7E2] bg-white py-2 pr-3 pl-9 text-xs dark:border-[#223125] dark:bg-[#121C14]"
              />
            </div>
            <select
              value={valCatFilter}
              onChange={(e) => setValCatFilter(e.target.value)}
              className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#121C14]"
            >
              <option value="all">Todas categorias</option>
              {inventoryCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              value={valStatusFilter}
              onChange={(e) => setValStatusFilter(e.target.value as typeof valStatusFilter)}
              className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#121C14]"
            >
              <option value="all">Todos ({storeValuations.length})</option>
              <option value="valued">Com Preço e Qtd (&gt; 0)</option>
              <option value="qty_no_price">Com Qtd sem Preço</option>
              <option value="zero">Qtd = 0</option>
            </select>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#F6F8F6] text-xs font-medium text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Insumo / Categoria</th>
                    <th className="px-4 py-3">Unidade</th>
                    <th className="px-4 py-3 text-right">Preço Compra (R$)</th>
                    <th className="px-4 py-3 text-right">Quantidade</th>
                    <th className="px-4 py-3 text-right">Subtotal Linha</th>
                    {canAdmin && <th className="px-4 py-3 text-right">Ação</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                  {filteredValuations.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-6 py-10 text-center text-slate-500">
                        Nenhum item na planilha de valoração. Clique em &quot;Carregar {RESTAURANT_INVENTORY_SEED.length} Ingredientes do Restaurante&quot;.
                      </td>
                    </tr>
                  ) : (
                    filteredValuations.map((v) => {
                      const d = valDrafts[v.id];
                      const uVal = d ? d.unit : v.unit;
                      const costVal = d ? d.unitCost : String(v.unitCost);
                      const qtyVal = d ? d.stockQty : String(v.stockQty);
                      const costNum = Number(costVal.replace(',', '.')) || 0;
                      const qtyNum = Number(qtyVal.replace(',', '.')) || 0;
                      const lineTotal = costNum * qtyNum;

                      const setValDraft = (
                        field: 'unit' | 'unitCost' | 'stockQty',
                        value: string,
                      ) => {
                        setValDrafts((prev) => ({
                          ...prev,
                          [v.id]: {
                            unit: prev[v.id]?.unit ?? v.unit,
                            unitCost: prev[v.id]?.unitCost ?? String(v.unitCost),
                            stockQty: prev[v.id]?.stockQty ?? String(v.stockQty),
                            [field]: value,
                          },
                        }));
                      };

                      return (
                        <tr key={v.id}>
                          <td className="px-4 py-2.5">
                            <p className="font-medium">{v.name}</p>
                            <p className="text-xs text-slate-500">{v.category}</p>
                          </td>
                          <td className="px-4 py-2.5">
                            {canEdit ? (
                              <select
                                value={uVal}
                                onChange={(e) => setValDraft('unit', e.target.value)}
                                className="rounded border border-[#E2E7E2] bg-white px-2 py-1 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                              >
                                <option value="kg">kg</option>
                                <option value="gr">gr</option>
                                <option value="un">un</option>
                              </select>
                            ) : (
                              <span className="font-mono text-xs">{uVal}</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {canEdit ? (
                              <input
                                type="number"
                                step="0.01"
                                value={costVal}
                                onChange={(e) => setValDraft('unitCost', e.target.value)}
                                className="w-24 rounded border border-[#E2E7E2] bg-white px-2 py-1 text-right font-mono text-xs tabular-nums dark:border-[#223125] dark:bg-[#0B120D]"
                              />
                            ) : (
                              <span className="font-mono text-xs">{formatBRL(costNum)}</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {canEdit ? (
                              <input
                                type="number"
                                step="0.01"
                                value={qtyVal}
                                onChange={(e) => setValDraft('stockQty', e.target.value)}
                                className="w-24 rounded border border-[#E2E7E2] bg-white px-2 py-1 text-right font-mono text-xs tabular-nums dark:border-[#223125] dark:bg-[#0B120D]"
                              />
                            ) : (
                              <span className="font-mono text-xs">{qtyNum}</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-xs font-semibold tabular-nums text-[#193920] dark:text-emerald-400">
                            {formatBRL(lineTotal)}
                          </td>
                          {canAdmin && (
                            <td className="px-4 py-2.5 text-right">
                              <button
                                type="button"
                                onClick={async () => {
                                  const ok = await confirmAction({
                                    variant: 'danger',
                                    title: 'Excluir item',
                                    message: `Você deseja mesmo excluir "${v.name}" da compra de estoque?`,
                                  });
                                  if (!ok) return;
                                  await deleteDocRecord('stock_valuations', v.id);
                                  notifyAction(`Item "${v.name}" excluído da compra de estoque.`);
                                }}
                                className="rounded p-1 text-red-600 hover:bg-red-50 dark:text-red-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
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

      {/* ===================== 6. RELATÓRIOS & ACERTO ENTRE SÓCIOS ===================== */}
      {subTab === 'reports' && (() => {
        const monthlyMap = new Map<string, { month: string; pago: number; pendente: number }>();
        filteredPayments.forEach((p) => {
          const ym = (p.dueDate || '').slice(0, 7);
          if (!ym) return;
          const prev = monthlyMap.get(ym) || { month: ym, pago: 0, pendente: 0 };
          if (p.status === 'pago') prev.pago += p.amount || 0;
          else prev.pendente += p.amount || 0;
          monthlyMap.set(ym, prev);
        });
        const monthlyComparison = Array.from(monthlyMap.values()).sort((a, b) =>
          a.month.localeCompare(b.month),
        );
        return (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
              <div>
                <h3 className="font-display text-base font-bold">
                  Acerto Financeiro &amp; Rateio entre Sócios
                </h3>
                <p className="text-xs text-slate-500">
                  Cálculo automático da cota justa entre os sócios selecionados e saldo de reembolso
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToExcel(
                      'Relatório Acerto Sócios',
                      `crepelocks-360-acerto-${opsStoreId}`,
                      overviewStats.partnerTotals.map((p) => ({
                        Socio: p.name,
                        TotalAportado: p.total,
                        CotaJusta: overviewStats.fairShare,
                        SaldoDiferenca: p.total - overviewStats.fairShare,
                      })),
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] px-3 py-1.5 text-xs font-medium dark:border-[#223125]"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Excel Acerto
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportTableToPdf(
                      'Relatório Financeiro por Categoria',
                      `Total Geral: ${formatBRL(overviewStats.totalSpent)}`,
                      ['Categoria', 'Total Lançado', '% Participação'],
                      overviewStats.paymentsByCategory.map((c) => [
                        c.name,
                        formatBRL(c.total),
                        overviewStats.totalSpent > 0
                          ? formatPct((c.total / overviewStats.totalSpent) * 100)
                          : '0%',
                      ]),
                      `crepelocks-360-relatorio-${opsStoreId}`,
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] px-3 py-1.5 text-xs font-medium dark:border-[#223125]"
                >
                  <Download className="h-3.5 w-3.5" />
                  PDF Categorias
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportTableToPdf(
                      'Comparativo Mensal de Pagamentos',
                      `Unidade: ${storeNameMap.get(opsStoreId) || 'Consolidado'}`,
                      ['Mês', 'Quitados (R$)', 'A Vencer/Atraso (R$)', 'Total Mês'],
                      monthlyComparison.map((m) => [
                        m.month,
                        formatBRL(m.pago),
                        formatBRL(m.pendente),
                        formatBRL(m.pago + m.pendente),
                      ]),
                      `crepelocks-360-mensal-${opsStoreId}`,
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-3 py-1.5 text-xs font-semibold text-white"
                >
                  <Download className="h-3.5 w-3.5" />
                  PDF Mensal
                </button>
              </div>
            </div>

            {monthlyComparison.length > 0 && (
              <div className="rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
                <h4 className="font-display text-sm font-bold">
                  Evolução Mensal de Pagamentos (Quitado vs Pendente)
                </h4>
                <div className="mt-4 h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={monthlyComparison}>
                      <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                      <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                      <YAxis
                        tick={{ fontSize: 11 }}
                        tickFormatter={(v) => `R$ ${Math.round(Number(v) / 1000)}k`}
                      />
                      <Tooltip formatter={(v) => formatBRL(Number(v))} />
                      <Bar dataKey="pago" stackId="a" name="Quitado" fill="#193920" />
                      <Bar dataKey="pendente" stackId="a" name="Pendente/Atraso" fill="#D97706" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            <div className="grid gap-6 lg:grid-cols-2">
              <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
                <div className="border-b border-[#E2E7E2] px-5 py-3.5 dark:border-[#223125]">
                  <h4 className="font-display text-sm font-bold">
                    Cota Justa por Sócio (Total: {formatBRL(overviewStats.partnersSum)})
                  </h4>
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F6F8F6] text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5">Sócio</th>
                      <th className="px-4 py-2.5 text-right">Pago</th>
                      <th className="px-4 py-2.5 text-right">Cota Justa</th>
                      <th className="px-4 py-2.5 text-right">Saldo (A Receber/Pagar)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                    {overviewStats.partnerTotals.map((p) => {
                      const diff = p.total - overviewStats.fairShare;
                      return (
                        <tr key={p.name}>
                          <td className="px-4 py-2.5 font-medium">{p.name}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                            {formatBRL(p.total)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500">
                            {formatBRL(overviewStats.fairShare)}
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right font-mono font-bold tabular-nums ${
                              diff >= 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {diff >= 0 ? `Receber ${formatBRL(diff)}` : `Transferir ${formatBRL(Math.abs(diff))}`}
                          </td>
                        </tr>
                      );
                    })}
                    {overviewStats.partnerTotals.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                          Nenhum aporte individual de sócio registrado nesta unidade.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
                <div className="border-b border-[#E2E7E2] px-5 py-3.5 dark:border-[#223125]">
                  <h4 className="font-display text-sm font-bold">
                    Resumo por Categoria de Lançamento
                  </h4>
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F6F8F6] text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5">Categoria</th>
                      <th className="px-4 py-2.5 text-right">Total</th>
                      <th className="px-4 py-2.5 text-right">% Participação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                    {overviewStats.paymentsByCategory.map((cat) => (
                      <tr key={cat.name}>
                        <td className="px-4 py-2.5 font-medium">{cat.name}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatBRL(cat.total)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500">
                          {overviewStats.totalSpent > 0
                            ? formatPct((cat.total / overviewStats.totalSpent) * 100)
                            : '0,0%'}
                        </td>
                      </tr>
                    ))}
                    {overviewStats.paymentsByCategory.length === 0 && (
                      <tr>
                        <td colSpan={3} className="px-4 py-6 text-center text-slate-500">
                          Nenhum pagamento registrado nesta unidade.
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

      {/* ===================== 7. AUDITORIA DA LOJA (COM FILTROS) ===================== */}
      {subTab === 'store_audit' && (() => {
        const storeLogs = auditLogs.filter(
          (log) =>
            log.module === 'store_ops' &&
            log.storeId === opsStoreId,
        );
        const actionOpts = Array.from(new Set(storeLogs.map((l) => l.action))).sort();
        const q = auditSearch.trim().toLowerCase();
        const filteredStoreLogs = storeLogs
          .filter((l) => auditActionFilter === 'all' || l.action === auditActionFilter)
          .filter(
            (l) =>
              !q ||
              l.entityName.toLowerCase().includes(q) ||
              l.actorName.toLowerCase().includes(q) ||
              l.details.toLowerCase().includes(q),
          );
        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
              <div>
                <h3 className="font-display text-base font-bold">
                  Trilha de Auditoria Operacional ({storeNameMap.get(opsStoreId) || 'Loja'})
                </h3>
                <p className="text-xs text-slate-500">
                  Registro imutável de aprovações de inventário, baixas de pagamento, tarefas e edições nesta loja
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Buscar log..."
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                    className="w-44 rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] py-1.5 pr-2.5 pl-8 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <select
                  value={auditActionFilter}
                  onChange={(e) => setAuditActionFilter(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-1.5 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  <option value="all">Todas Ações ({storeLogs.length})</option>
                  {actionOpts.map((a) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F6F8F6] text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Data / Hora</th>
                      <th className="px-4 py-3">Usuário</th>
                      <th className="px-4 py-3">Ação</th>
                      <th className="px-4 py-3">Item</th>
                      <th className="px-4 py-3">Detalhes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                    {filteredStoreLogs.slice(0, 100).map((log) => (
                      <tr key={log.id}>
                        <td className="px-4 py-2.5 font-mono text-slate-500">
                          {new Date(log.timestamp).toLocaleString('pt-BR')}
                        </td>
                        <td className="px-4 py-2.5 font-medium">{log.actorName}</td>
                        <td className="px-4 py-2.5 font-mono text-[11px] font-semibold text-[#193920] dark:text-emerald-400">
                          {log.action}
                        </td>
                        <td className="px-4 py-2.5">
                          {log.entityType}: {log.entityName}
                        </td>
                        <td className="px-4 py-2.5 text-slate-500">{log.details}</td>
                      </tr>
                    ))}
                    {filteredStoreLogs.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                          Nenhuma movimentação operacional encontrada para este filtro.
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

      {/* ===================== MODALS ===================== */}
      {showTaskModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleSaveTask}
            className="w-full max-w-md rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">
                {editingTask ? 'Editar Tarefa' : 'Nova Tarefa Operacional'}
              </h3>
              <button type="button" onClick={() => setShowTaskModal(false)}>
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <select
                value={tStoreId}
                onChange={(e) => setTStoreId(e.target.value)}
                className="w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                placeholder="Título da tarefa"
                value={tTitle}
                onChange={(e) => setTTitle(e.target.value)}
                className="w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={tCategory}
                  onChange={(e) => setTCategory(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  {TASK_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <select
                  value={tPriority}
                  onChange={(e) => setTPriority(e.target.value as TaskPriority)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  <option value="baixa">Prioridade Baixa</option>
                  <option value="media">Prioridade Média</option>
                  <option value="alta">Prioridade Alta</option>
                  <option value="urgente">Prioridade Urgente</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-slate-500">Prazo</label>
                  <input
                    type="date"
                    value={tDueDate}
                    onChange={(e) => setTDueDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-2 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-500">Recorrência</label>
                  <select
                    value={tRecurrence}
                    onChange={(e) => setTRecurrence(e.target.value as TaskRecurrence)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <option value="unica">Única</option>
                    <option value="diaria">Diária</option>
                    <option value="semanal">Semanal</option>
                    <option value="mensal">Mensal</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Responsável"
                  value={tAssignee}
                  onChange={(e) => setTAssignee(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                />
                <select
                  value={tStatus}
                  onChange={(e) => setTStatus(e.target.value as TaskStatus)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-2 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  <option value="pendente">Pendente</option>
                  <option value="em_andamento">Em Andamento</option>
                  <option value="concluida">Concluída</option>
                </select>
              </div>
              <textarea
                rows={2}
                placeholder="Observações operacionais (opcional)"
                value={tNotes}
                onChange={(e) => setTNotes(e.target.value)}
                className="w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowTaskModal(false)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white"
              >
                Salvar Tarefa
              </button>
            </div>
          </form>
        </div>
      )}

      {showPayModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleSavePayment}
            className="w-full max-w-lg rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">
                {editingPayment ? 'Editar Pagamento' : 'Novo Pagamento de Loja'}
              </h3>
              <button type="button" onClick={() => setShowPayModal(false)}>
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={pStoreId}
                  onChange={(e) => setPStoreId(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <select
                  value={pCategory}
                  onChange={(e) => setPCategory(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  {TASK_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <input
                type="text"
                required
                placeholder="Descrição da conta ou aporte"
                value={pDesc}
                onChange={(e) => setPDesc(e.target.value)}
                className="w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  placeholder="Fornecedor"
                  value={pSupplier}
                  onChange={(e) => setPSupplier(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                />
                <select
                  value={pPayer}
                  onChange={(e) => setPPayer(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  {payerOptions.map((po) => (
                    <option key={po} value={po}>
                      Pagador: {po}
                    </option>
                  ))}
                  <option value="__custom__">+ Outro pagador / sócio</option>
                </select>
              </div>
              {pPayer === '__custom__' && (
                <input
                  type="text"
                  required
                  placeholder="Nome do sócio ou pagador"
                  value={pCustomPayer}
                  onChange={(e) => setPCustomPayer(e.target.value)}
                  className="w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                />
              )}
              <div className="grid grid-cols-3 gap-2">
                <select
                  value={pMethod}
                  onChange={(e) => setPMethod(e.target.value as PaymentMethod)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-2 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <input
                  type="date"
                  value={pDueDate}
                  onChange={(e) => setPDueDate(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-2 py-2 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                />
                <input
                  type="number"
                  step="0.01"
                  required
                  placeholder="Valor (R$)"
                  value={pAmount}
                  onChange={(e) => setPAmount(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-2 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <select
                  value={pStatus}
                  onChange={(e) => setPStatus(e.target.value as PaymentStatus)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-2 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  <option value="a_vencer">A Vencer</option>
                  <option value="pago">Pago</option>
                  <option value="atrasado">Atrasado</option>
                </select>
                <input
                  type="date"
                  placeholder="Data pgto"
                  value={pPaidAt}
                  disabled={pStatus !== 'pago'}
                  onChange={(e) => setPPaidAt(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-2 py-2 font-mono text-xs disabled:opacity-40 dark:border-[#223125] dark:bg-[#0B120D]"
                />
                <input
                  type="text"
                  placeholder="NSU / Comprovante"
                  value={pReceiptRef}
                  onChange={(e) => setPReceiptRef(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              <textarea
                rows={2}
                placeholder="Observações (opcional)"
                value={pNotes}
                onChange={(e) => setPNotes(e.target.value)}
                className="w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPayModal(false)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white"
              >
                Salvar Pagamento
              </button>
            </div>
          </form>
        </div>
      )}

      {showInvModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleCreateInventoryItem}
            className="w-full max-w-md rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">Novo Item de Inventário</h3>
              <button type="button" onClick={() => setShowInvModal(false)}>
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                type="text"
                required
                placeholder="Nome do insumo"
                value={iName}
                onChange={(e) => setIName(e.target.value)}
                className="w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={iCategory}
                  onChange={(e) => setICategory(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  {inventoryCategories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Unidade (kg, und)"
                  value={iUnit}
                  onChange={(e) => setIUnit(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[11px] text-slate-500">Base</label>
                  <input
                    type="number"
                    step="0.01"
                    value={iSysStock}
                    onChange={(e) => setISysStock(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E7E2] bg-white px-2 py-1.5 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-500">Contado</label>
                  <input
                    type="number"
                    step="0.01"
                    value={iCountedStock}
                    onChange={(e) => setICountedStock(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E7E2] bg-white px-2 py-1.5 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-500">Custo (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={iUnitCost}
                    onChange={(e) => setIUnitCost(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E7E2] bg-white px-2 py-1.5 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
              </div>
              <input
                type="text"
                placeholder="Observação (opcional)"
                value={iNotes}
                onChange={(e) => setINotes(e.target.value)}
                className="w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowInvModal(false)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white"
              >
                Adicionar ao Inventário
              </button>
            </div>
          </form>
        </div>
      )}

      {showValModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleCreateValuationItem}
            className="w-full max-w-md rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">Novo Item de Valoração</h3>
              <button type="button" onClick={() => setShowValModal(false)}>
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                type="text"
                required
                placeholder="Nome do insumo"
                value={vName}
                onChange={(e) => setVName(e.target.value)}
                className="w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={vCat}
                  onChange={(e) => setVCat(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  {inventoryCategories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <select
                  value={vUnit}
                  onChange={(e) => setVUnit(e.target.value as 'kg' | 'gr' | 'un')}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  <option value="kg">kg</option>
                  <option value="gr">gr</option>
                  <option value="un">un</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  step="0.01"
                  required
                  placeholder="Preço Un. (R$)"
                  value={vCost}
                  onChange={(e) => setVCost(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                />
                <input
                  type="number"
                  step="0.01"
                  required
                  placeholder="Quantidade"
                  value={vQty}
                  onChange={(e) => setVQty(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowValModal(false)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white"
              >
                Salvar Item
              </button>
            </div>
          </form>
        </div>
      )}

      {showNewCatModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleCreateInventoryCategory}
            className="w-full max-w-sm rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">Nova Categoria de Estoque</h3>
              <button type="button" onClick={() => setShowNewCatModal(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              type="text"
              required
              placeholder="Ex.: Bebidas & Sucos"
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              className="mt-4 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewCatModal(false)}
                className="rounded-lg border border-[#E2E7E2] px-3 py-1.5 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#193920] px-4 py-1.5 text-xs font-semibold text-white"
              >
                Criar Categoria
              </button>
            </div>
          </form>
        </div>
      )}

      {showRejectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">Recusar Inventário</h3>
              <button type="button" onClick={() => setShowRejectModal(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <textarea
              rows={3}
              required
              placeholder="Descreva o motivo ou divergência para a equipe recontar..."
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              className="mt-4 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowRejectModal(false)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => handleReviewPeriod('recusado')}
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
              >
                Confirmar Recusa
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Criar Novo Mês de Inventário */}
      {showNewMonthModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleCreateNewInventoryMonth}
            className="w-full max-w-sm rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">Criar Novo Mês de Inventário</h3>
              <button type="button" onClick={() => setShowNewMonthModal(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="text-slate-500">Competência (YYYY-MM)</label>
                <input
                  type="month"
                  required
                  value={newMonthValue}
                  onChange={(e) => setNewMonthValue(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={newMonthInheritBase}
                  onChange={(e) => setNewMonthInheritBase(e.target.checked)}
                />
                <span>Herdar contagem final e custos do mês anterior</span>
              </label>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewMonthModal(false)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white"
              >
                Abrir Mês ({RESTAURANT_INVENTORY_SEED.length} itens)
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Escolhedor de Categorias para Exportação PDF/Excel */}
      {categoryExportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                Selecionar Categorias para {categoryExportModal.format.toUpperCase()}
              </h3>
              <button type="button" onClick={() => setCategoryExportModal(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 flex gap-2 text-xs">
              <button
                type="button"
                onClick={() =>
                  setCategoryExportModal((m) =>
                    m ? { ...m, selectedCats: inventoryCategories } : null,
                  )
                }
                className="font-semibold text-[#193920] hover:underline dark:text-emerald-400"
              >
                Selecionar Todas
              </button>
              <button
                type="button"
                onClick={() =>
                  setCategoryExportModal((m) => (m ? { ...m, selectedCats: [] } : null))
                }
                className="text-slate-500 hover:underline"
              >
                Limpar
              </button>
            </div>
            <div className="mt-3 max-h-60 space-y-1.5 overflow-y-auto text-xs">
              {inventoryCategories.map((cat) => {
                const checked = categoryExportModal.selectedCats.includes(cat);
                return (
                  <label
                    key={cat}
                    className="flex cursor-pointer items-center justify-between rounded-lg border border-[#E2E7E2] px-3 py-2 dark:border-[#223125]"
                  >
                    <span>{cat}</span>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setCategoryExportModal((m) => {
                          if (!m) return null;
                          return {
                            ...m,
                            selectedCats: e.target.checked
                              ? [...m.selectedCats, cat]
                              : m.selectedCats.filter((x) => x !== cat),
                          };
                        })
                      }
                      className="h-4 w-4 accent-[#193920]"
                    />
                  </label>
                );
              })}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCategoryExportModal(null)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={categoryExportModal.selectedCats.length === 0}
                onClick={() => {
                  const selSet = new Set(categoryExportModal.selectedCats);
                  if (categoryExportModal.target === 'inventory') {
                    const rows = storeMonthInventory.filter((i) => selSet.has(i.category));
                    exportTableToPdf(
                      `Inventário (${storeNameMap.get(opsStoreId) || opsStoreId} · ${month})`,
                      `${rows.length} itens · Total: ${formatBRL(rows.reduce((s, r) => s + r.countedStock * r.unitCost, 0))}`,
                      ['Categoria', 'Item', 'Un.', 'Base', 'Atual', 'Diverg.', 'Total'],
                      rows.map((i) => [
                        i.category,
                        i.name,
                        i.unit,
                        i.systemStock,
                        i.countedStock,
                        (i.countedStock - i.systemStock).toFixed(2),
                        formatBRL(i.countedStock * i.unitCost),
                      ]),
                      `crepelocks-360-inventario-${opsStoreId}-${month}`,
                    );
                  } else {
                    const rows = storeValuations.filter((v) => selSet.has(v.category));
                    if (categoryExportModal.format === 'excel') {
                      exportRowsToExcel(
                        'Valoração Estoque',
                        `crepelocks-360-valoracao-${opsStoreId}`,
                        rows.map((v) => ({
                          Titulo: valSheetTitle,
                          DataRef: valRefDate,
                          Categoria: v.category,
                          Item: v.name,
                          Unidade: v.unit,
                          PrecoUnitario: v.unitCost,
                          Quantidade: v.stockQty,
                          TotalLinha: Number((v.unitCost * v.stockQty).toFixed(2)),
                        })),
                      );
                    } else {
                      exportTableToPdf(
                        `${valSheetTitle || 'Compra de Estoque'} (${storeNameMap.get(opsStoreId) || opsStoreId})`,
                        `Ref: ${valRefDate} · Total: ${formatBRL(rows.reduce((s, r) => s + r.unitCost * r.stockQty, 0))}`,
                        ['Categoria', 'Insumo', 'Un.', 'Preço Un.', 'Qtd.', 'Total'],
                        rows.map((v) => [
                          v.category,
                          v.name,
                          v.unit,
                          formatBRL(v.unitCost),
                          v.stockQty,
                          formatBRL(v.unitCost * v.stockQty),
                        ]),
                        `crepelocks-360-valoracao-${opsStoreId}`,
                      );
                    }
                  }
                  setCategoryExportModal(null);
                }}
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                Gerar {categoryExportModal.format.toUpperCase()}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sticky Bottom Batch Save Bar for Inventory & Valuation */}
      {(subTab === 'inventory' && Object.keys(invDrafts).length > 0) ||
      (subTab === 'valuation' && Object.keys(valDrafts).length > 0) ? (
        <div className="sticky bottom-4 z-30 flex items-center justify-between rounded-xl border border-emerald-400 bg-[#193920] px-5 py-3 text-white shadow-xl">
          <span className="text-xs font-medium">
            {subTab === 'inventory'
              ? `${Object.keys(invDrafts).length} alteração(ões) pendente(s) no Inventário`
              : `${Object.keys(valDrafts).length} alteração(ões) pendente(s) na Compra de Estoque`}
          </span>
          <button
            type="button"
            disabled={savingBatchInv || savingBatchVal}
            onClick={subTab === 'inventory' ? handleSaveBatchInventory : handleSaveBatchValuation}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-600"
          >
            <Save className="h-3.5 w-3.5" />
            Salvar Alterações Agora
          </button>
        </div>
      ) : null}
    </div>
  );
};
