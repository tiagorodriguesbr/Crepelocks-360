import { getApps, initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { collection, getDocs, getFirestore } from 'firebase/firestore';
import * as XLSX from 'xlsx';
import {
  commitBatchDocs,
  deleteDocRecord,
  writeAuditLog,
  type UnifiedCollectionsSnapshot,
} from '../lib/unifiedStore';
import { DEFAULT_CMV_SETTINGS } from '../lib/seedCatalogs';
import { emailToInviteId, normalizeEmail } from '../lib/rbac';
import {
  DEFAULT_FRANCHISEE_PERMISSIONS,
  FULL_ADMIN_PERMISSIONS,
  type ChecklistTask,
  type CmvCategoryRecord,
  type CmvSettingsRecord,
  type IngredientRecord,
  type InventoryItemRecord,
  type InventoryPeriodRecord,
  type InvoiceRecord,
  type MarkupCardConfig,
  type MarkupCardKey,
  type ModuleId,
  type ModulePermissionMap,
  type MonthlySalesRecord,
  type PaymentMethod,
  type PermissionLevel,
  type ProductRecipeRecord,
  type StockValuationItemRecord,
  type StorePayment,
  type StoreUnit,
  type SubRecipeRecord,
  type UserInvite,
  type UserRole,
} from '../types/unified';

export interface LegacySourceDescriptor {
  id:
    | 'gestao-urca'
    | 'gestao-crepelocks'
    | 'crepelocks-cmv'
    | 'notas-web'
    | 'stockcrepelocks'
    | 'previous-aistudio';
  label: string;
  description: string;
  config: {
    apiKey: string;
    authDomain: string;
    projectId: string;
    appId: string;
    firestoreDatabaseId?: string;
  };
}

export const LEGACY_FIREBASE_SOURCES: LegacySourceDescriptor[] = [
  {
    id: 'notas-web',
    label: 'NOTAS-WEB (Planilha Fiscal AI Studio)',
    description: 'Notas fiscais de fornecedores, lojas e vendas mensais.',
    config: {
      apiKey: 'AIzaSyB9_paKJxkhBTampuejiQ4TFP1YUpNXwCY',
      authDomain: 'coastal-plate-llxdt.firebaseapp.com',
      projectId: 'coastal-plate-llxdt',
      appId: '1:792123727392:web:aaf662daffa5cc04e1a645',
      firestoreDatabaseId:
        'ai-studio-planilhafiscalmu-a91dd523-daec-4563-911d-9babe6910def',
    },
  },
  {
    id: 'stockcrepelocks',
    label: 'NOTAS-WEB Produção (stockcrepelocks)',
    description: 'Banco de produção crepelocks-boletos / stockcrepelocks.',
    config: {
      apiKey: 'AIzaSyDI6VR6Sk0z8eJxgAg_9mo7BAbzwBa5Z08',
      authDomain: 'stockcrepelocks.firebaseapp.com',
      projectId: 'stockcrepelocks',
      appId: '1:297475436397:web:12cba057765a357d46b464',
      firestoreDatabaseId: '(default)',
    },
  },
  {
    id: 'crepelocks-cmv',
    label: 'Crepelocks-CMV (Precificação)',
    description: 'Insumos, sub-receitas, fichas técnicas e markup.',
    config: {
      apiKey: 'AIzaSyB9_paKJxkhBTampuejiQ4TFP1YUpNXwCY',
      authDomain: 'coastal-plate-llxdt.firebaseapp.com',
      projectId: 'coastal-plate-llxdt',
      appId: '1:792123727392:web:aaf662daffa5cc04e1a645',
      firestoreDatabaseId: 'ai-studio-c851068d-dbef-4965-9e92-21696494135f',
    },
  },
  {
    id: 'gestao-urca',
    label: 'Gestão Urca (Operação da Loja)',
    description: 'Checklists, pagamentos (sócios), inventário mensal e valoração.',
    config: {
      apiKey: 'AIzaSyBFCzmfqaoEJHkdrMov-HgOc7q_f2PPEQQ',
      authDomain: 'tarefas-crepelocks.firebaseapp.com',
      projectId: 'tarefas-crepelocks',
      appId: '1:200970327028:web:43ce52c40c7b3f57bedfa1',
      firestoreDatabaseId: 'ai-studio-d66f2262-5512-45ba-9cb9-7318c7d814bc5',
    },
  },
  {
    id: 'gestao-crepelocks',
    label: 'Gestão Crepelocks (Rede Executiva)',
    description: 'Lojas da rede, faturamento histórico, cotações mensais e receitas.',
    config: {
      apiKey: 'AIzaSyB-GPP_epuCIej7V7Ipc88T88PVcU3jmnE',
      authDomain: 'executivo-crepelocks.firebaseapp.com',
      projectId: 'executivo-crepelocks',
      appId: '1:804338116016:web:64abc61cb76e1d1fbda275',
      firestoreDatabaseId: '(default)',
    },
  },
  {
    id: 'previous-aistudio',
    label: 'Ambiente Anterior AI Studio (coastal-plate-llxdt)',
    description: 'Lê lojas, notas, vendas, precificação, operação e permissões do banco anterior.',
    config: {
      apiKey: 'AIzaSyB9_paKJxkhBTampuejiQ4TFP1YUpNXwCY',
      authDomain: 'coastal-plate-llxdt.firebaseapp.com',
      projectId: 'coastal-plate-llxdt',
      appId: '1:792123727392:web:82a95b7c0c8ecf78e1a645',
      firestoreDatabaseId: 'ai-studio-d29d64c8-fc58-4f0c-8982-ee3099432361',
    },
  },
];

function getLegacyApp(source: LegacySourceDescriptor) {
  const appName = `legacy_${source.id}`;
  const existing = getApps().find((a) => a.name === appName);
  return existing || initializeApp(source.config, appName);
}

function getLegacyFirestore(source: LegacySourceDescriptor) {
  const app = getLegacyApp(source);
  const dbId = source.config.firestoreDatabaseId;
  return dbId && dbId !== '(default)' ? getFirestore(app, dbId) : getFirestore(app);
}

export async function signInLegacySourceWithGoogle(
  source: LegacySourceDescriptor,
): Promise<{ ok: boolean; email?: string; error?: string }> {
  try {
    const legacyAuth = getAuth(getLegacyApp(source));
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const cred = await signInWithPopup(legacyAuth, provider);
    return { ok: true, email: cred.user.email || undefined };
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (code === 'auth/unauthorized-domain') {
      return {
        ok: false,
        error: `O domínio atual não está autorizado no Firebase Auth do projeto "${source.config.projectId}". Exporte o backup JSON/Excel diretamente pelo site antigo e importe na seção 1 acima.`,
      };
    }
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Não foi possível conectar via Google no projeto legado.',
    };
  }
}

export function getLegacySignedInEmail(source: LegacySourceDescriptor): string | null {
  try {
    const appName = `legacy_${source.id}`;
    const existing = getApps().find((a) => a.name === appName);
    if (!existing) return null;
    return getAuth(existing).currentUser?.email || null;
  } catch {
    return null;
  }
}

export interface MigrationReport {
  sourceLabel: string;
  ok: boolean;
  importedCounts: Record<string, number>;
  error?: string;
}

export type BackupCollectionName =
  | 'stores'
  | 'invoices'
  | 'monthly_sales'
  | 'ingredients'
  | 'subrecipes'
  | 'products'
  | 'cmv_settings'
  | 'cmv_categories'
  | 'tasks'
  | 'payments'
  | 'inventory_periods'
  | 'inventory_items'
  | 'stock_valuations'
  | 'user_invites';

export interface BackupCollectionPreview {
  collection: BackupCollectionName;
  label: string;
  rawCount: number;
  newCount: number;
  updateCount: number;
  storeScoped: boolean;
  records: Array<{ id: string } & Record<string, unknown>>;
}

export interface BackupInspectionPreview {
  fileName: string;
  format: 'json' | 'excel';
  detectedLegacyFormat: string;
  collections: BackupCollectionPreview[];
  detectedStoreIds: string[];
  warnings: string[];
  totalValidRecords: number;
}

export interface BackupCommitResult {
  importedCounts: Record<string, number>;
  totalCommitted: number;
  errors: string[];
}

const COLLECTION_META: Record<
  BackupCollectionName,
  { label: string; storeScoped: boolean; prefix: string }
> = {
  stores: { label: 'Lojas / Unidades', storeScoped: false, prefix: 'store' },
  invoices: { label: 'Notas Fiscais & Boletos', storeScoped: true, prefix: 'inv' },
  monthly_sales: { label: 'Faturamento Mensal', storeScoped: true, prefix: 'sales' },
  ingredients: { label: 'Insumos (Base de Custos)', storeScoped: false, prefix: 'ing' },
  subrecipes: { label: 'Sub-Receitas & Preparos', storeScoped: false, prefix: 'sub' },
  products: { label: 'Fichas Técnicas / Cardápio', storeScoped: false, prefix: 'prod' },
  cmv_settings: { label: 'Parâmetros & Markup CMV', storeScoped: false, prefix: 'cfg' },
  cmv_categories: { label: 'Categorias CMV & Inventário', storeScoped: false, prefix: 'cat' },
  tasks: { label: 'Checklist Operacional', storeScoped: true, prefix: 'task' },
  payments: { label: 'Pagamentos & Rateio Sócios', storeScoped: true, prefix: 'pay' },
  inventory_periods: { label: 'Períodos de Inventário', storeScoped: true, prefix: 'per' },
  inventory_items: { label: 'Itens de Inventário', storeScoped: true, prefix: 'inv_item' },
  stock_valuations: { label: 'Valoração de Estoque', storeScoped: true, prefix: 'val' },
  user_invites: { label: 'Usuários & Permissões', storeScoped: false, prefix: 'usr' },
};

const slugId = (raw: string, fallbackPrefix: string) => {
  const clean = (raw || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 96);
  return clean || `${fallbackPrefix}_${Math.random().toString(36).slice(2, 8)}`;
};

function stripUndefined<T extends Record<string, unknown>>(obj: T): { id: string } & Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out as { id: string } & Record<string, unknown>;
}

function parsePtBrNumber(raw: unknown, fallback = 0): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : fallback;
  if (typeof raw === 'boolean') return raw ? 1 : 0;
  if (raw === null || raw === undefined || raw === '') return fallback;
  let s = String(raw).trim().replace(/[R$\s%]/gi, '');
  if (!s) return fallback;
  if (s.includes(',') && s.includes('.')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : fallback;
}

function parseBool(raw: unknown, fallback = false): boolean {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw !== 0;
  if (typeof raw === 'string') {
    const low = raw.trim().toLowerCase();
    if (['sim', 'true', '1', 'yes', 'ativo', 'ativa', 'ok'].includes(low)) return true;
    if (['nao', 'não', 'false', '0', 'no', 'inativo', 'inativa'].includes(low)) return false;
  }
  return fallback;
}

function excelSerialToIsoDate(serial: number): string {
  const utcDays = Math.floor(serial - 25569);
  const d = new Date(utcDays * 86400 * 1000);
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function normalizeDateStr(raw: unknown, fallback: string): string {
  if (typeof raw === 'number' && raw > 20000 && raw < 90000) {
    return excelSerialToIsoDate(raw);
  }
  const s = String(raw ?? '').trim();
  if (!s) return fallback.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const brMatch = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (brMatch) {
    const d = brMatch[1].padStart(2, '0');
    const m = brMatch[2].padStart(2, '0');
    const y = brMatch[3].length === 2 ? `20${brMatch[3]}` : brMatch[3];
    return `${y}-${m}-${d}`;
  }
  return fallback.slice(0, 10);
}

function normalizeMonthStr(raw: unknown, fallback: string): string {
  if (typeof raw === 'number' && raw > 20000 && raw < 90000) {
    return excelSerialToIsoDate(raw).slice(0, 7);
  }
  const s = String(raw ?? '').trim();
  if (!s) return fallback.slice(0, 7);
  if (/^\d{4}-\d{2}/.test(s)) return s.slice(0, 7);
  const ymSlash = s.match(/^(\d{4})[/.-](\d{1,2})/);
  if (ymSlash) return `${ymSlash[1]}-${ymSlash[2].padStart(2, '0')}`;
  const myMatch = s.match(/^(\d{1,2})[/.-](\d{4})$/);
  if (myMatch) return `${myMatch[2]}-${myMatch[1].padStart(2, '0')}`;
  const brDate = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (brDate) return `${brDate[3]}-${brDate[2].padStart(2, '0')}`;
  return fallback.slice(0, 7);
}

function resolveStoreIdHint(raw: unknown, knownStores: StoreUnit[], fallback = 'urca'): string {
  const s = String(raw ?? '').trim();
  if (!s) return fallback;
  const cleanedRaw = s.replace(/^rev_/i, '').trim();
  const byId = knownStores.find(
    (st) => st.id.toLowerCase() === cleanedRaw.toLowerCase(),
  );
  if (byId) return byId.id;
  const cleanName = cleanedRaw
    .replace(/^loja\s+/i, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const byName = knownStores.find((st) => {
    const sn = st.name
      .replace(/^loja\s+/i, '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    return sn === cleanName || st.tag.toLowerCase() === cleanName;
  });
  if (byName) return byName.id;
  return slugId(cleanedRaw, fallback);
}

function safeParseJsonArray(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function safeParseJsonObject(raw: unknown): Record<string, unknown> | undefined {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string' && raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function normalizeStoreDoc(
  raw: Record<string, unknown>,
  idx: number,
  now: string,
): ({ id: string } & Record<string, unknown>) | null {
  const name = String(raw.name || raw.Nome || raw.loja || raw.title || '').trim();
  if (!name) return null;
  const rawId = String(raw.id || raw.storeId || raw.ID || name).replace(/^rev_/i, '');
  const id = slugId(rawId, `store_${idx}`);
  const rawType = String(raw.type || raw.classification || raw.Tipo || 'filial').toLowerCase();
  const type: StoreUnit['type'] =
    rawType === 'matriz'
      ? 'matriz'
      : rawType.includes('franq')
        ? 'franquia'
        : 'filial';
  const active =
    raw.status === 'encerrada' || raw.status === 'inactive'
      ? false
      : raw.active !== undefined
        ? parseBool(raw.active, true)
        : raw.Ativa !== undefined
          ? parseBool(raw.Ativa, true)
          : true;

  return stripUndefined({
    id,
    name: name.slice(0, 100),
    tag: String(raw.tag || raw.code || raw.Sigla || id.slice(0, 3)).toUpperCase().slice(0, 12) || 'LOJ',
    city: String(raw.city || raw.Cidade || 'Rio de Janeiro').slice(0, 100),
    type,
    active,
    cmvTargetPct: parsePtBrNumber(raw.cmvTargetPct ?? raw.MetaCMV, 30),
    closedYear: raw.closedYear !== undefined && raw.closedYear !== '' && raw.closedYear !== null
      ? parsePtBrNumber(raw.closedYear, 0) || null
      : undefined,
    sortOrder: raw.sortOrder !== undefined ? parsePtBrNumber(raw.sortOrder, idx + 1) : undefined,
    revenueIncluded: raw.revenueIncluded !== undefined ? parseBool(raw.revenueIncluded, true) : undefined,
    description: raw.description || raw.notes || raw.Descricao
      ? String(raw.description || raw.notes || raw.Descricao).slice(0, 240)
      : undefined,
    createdAt: String(raw.createdAt || now).slice(0, 64),
    updatedAt: now,
  });
}

function normalizeInvoiceDoc(
  raw: Record<string, unknown>,
  idx: number,
  knownStores: StoreUnit[],
  actorEmail: string,
  now: string,
): ({ id: string } & Record<string, unknown>) | null {
  const supplierName = String(
    raw.supplierName || raw.Fornecedor || raw.fornecedor || raw.FORNECEDOR || raw.supplier || '',
  ).trim();
  if (!supplierName) return null;

  const storeId = resolveStoreIdHint(raw.storeId ?? raw.Loja ?? raw.loja ?? raw.unit, knownStores, knownStores[0]?.id || 'urca');
  const statusRaw = String(raw.status ?? raw.Status ?? 'a_pagar').toLowerCase();
  const status: InvoiceRecord['status'] =
    statusRaw.includes('pag') && !statusRaw.includes('a ') && !statusRaw.includes('a_')
      ? 'pago'
      : statusRaw.includes('venc') || statusRaw.includes('atras')
        ? 'vencido'
        : 'a_pagar';

  const entryDate = normalizeDateStr(raw.entryDate ?? raw.Entrada ?? raw.DataEntrada, now);
  const dueDate = normalizeDateStr(raw.dueDate ?? raw.Vencimento ?? raw.DataVencimento, entryDate);
  const paidAmountRaw = raw.paidAmount ?? raw.ValorPago;

  return stripUndefined({
    id: slugId(String(raw.id || `inv_${idx}_${supplierName.slice(0, 10)}`), `inv_${idx}`),
    storeId,
    invoiceCode: String(raw.invoiceCode ?? raw.Nota ?? raw.CodigoNF ?? raw.codigo ?? ''),
    supplierName: supplierName.slice(0, 140),
    category: String(raw.category ?? raw.Categoria ?? 'Insumos').slice(0, 80),
    entryDate: entryDate.slice(0, 20),
    dueDate: dueDate.slice(0, 20),
    amount: parsePtBrNumber(raw.amount ?? raw.Valor ?? raw.valor, 0),
    paidAmount:
      paidAmountRaw !== undefined && paidAmountRaw !== '' && paidAmountRaw !== null
        ? parsePtBrNumber(paidAmountRaw, 0)
        : undefined,
    barcode: String(raw.barcode ?? raw.CodigoBarras ?? raw.Boleto ?? ''),
    status,
    paidAt: raw.paidAt ? normalizeDateStr(raw.paidAt, dueDate) : undefined,
    notes: raw.notes || raw.Observacoes ? String(raw.notes || raw.Observacoes).slice(0, 500) : undefined,
    createdAt: String(raw.createdAt || now).slice(0, 64),
    updatedAt: now,
    createdBy: String(raw.createdBy || actorEmail),
  });
}

function normalizeMonthlySalesDoc(
  raw: Record<string, unknown>,
  idx: number,
  knownStores: StoreUnit[],
  now: string,
): ({ id: string } & Record<string, unknown>) | null {
  const month = normalizeMonthStr(
    raw.month ?? raw.yearMonth ?? raw.Mes ?? raw.mes ?? raw.Competencia,
    '',
  );
  if (!/^\d{4}-\d{2}$/.test(month)) return null;
  const storeId = resolveStoreIdHint(
    raw.storeId ?? raw.Loja ?? raw.storeName ?? raw.loja,
    knownStores,
    knownStores[0]?.id || 'urca',
  );
  return stripUndefined({
    id: `${storeId}_${month}`,
    storeId,
    month,
    storeSales: parsePtBrNumber(raw.storeSales ?? raw.storeRevenue ?? raw.VendasLoja, 0),
    ifoodSales: parsePtBrNumber(raw.ifoodSales ?? raw.ifoodRevenue ?? raw.VendasIfood, 0),
    storeOrders:
      raw.storeOrders !== undefined || raw.PedidosLoja !== undefined
        ? parsePtBrNumber(raw.storeOrders ?? raw.PedidosLoja, 0)
        : undefined,
    ifoodOrders:
      raw.ifoodOrders !== undefined || raw.PedidosIfood !== undefined
        ? parsePtBrNumber(raw.ifoodOrders ?? raw.PedidosIfood, 0)
        : undefined,
    updatedAt: now,
  });
}

function normalizeIngredientDoc(
  raw: Record<string, unknown>,
  idx: number,
  now: string,
): ({ id: string } & Record<string, unknown>) | null {
  const name = String(raw.name || raw.Nome || raw.Insumo || '').trim();
  if (!name) return null;
  const unit = String(raw.unit || raw.Unidade || 'kg').trim().slice(0, 24) || 'kg';
  const prices = safeParseJsonObject(raw.prices) as Record<string, number> | undefined;
  let costPerKg = parsePtBrNumber(raw.costPerKg ?? raw.CustoCompra ?? raw.CustoKg ?? raw.baseCost, NaN);
  if (!Number.isFinite(costPerKg) && prices) {
    const latest = Object.keys(prices).sort().pop();
    costPerKg = latest ? parsePtBrNumber(prices[latest], 0) : 0;
  }
  if (!Number.isFinite(costPerKg)) {
    costPerKg = parsePtBrNumber(raw.cost, 0);
  }
  const unitLow = unit.toLowerCase();
  const defaultUnitCost =
    unitLow === 'kg' || unitLow === 'l' || unitLow === 'lt'
      ? Number((costPerKg / 1000).toFixed(6))
      : costPerKg;
  const cost =
    raw.cost !== undefined && raw.cost !== ''
      ? parsePtBrNumber(raw.cost, defaultUnitCost)
      : defaultUnitCost;

  const storeOverridesObj = safeParseJsonObject(raw.storeCostOverrides) as
    | Record<string, number>
    | undefined;

  return stripUndefined({
    id: slugId(String(raw.id || `ing_${idx}_${name.slice(0, 12)}`), `ing_${idx}`),
    sku: raw.sku || raw.SKU ? String(raw.sku || raw.SKU) : undefined,
    name: name.slice(0, 160),
    category: String(raw.category || raw.categoryName || raw.Categoria || 'Geral').slice(0, 80),
    unit,
    costPerKg,
    cost,
    packageWeight:
      raw.packageWeight !== undefined && raw.packageWeight !== ''
        ? parsePtBrNumber(raw.packageWeight, 0)
        : undefined,
    packageCost:
      raw.packageCost !== undefined && raw.packageCost !== ''
        ? parsePtBrNumber(raw.packageCost, 0)
        : undefined,
    lossFactor:
      raw.lossFactor !== undefined || raw.PerdaPct !== undefined
        ? raw.PerdaPct !== undefined
          ? parsePtBrNumber(raw.PerdaPct, 0) / 100
          : parsePtBrNumber(raw.lossFactor, 0)
        : 0,
    alertThresholdPct:
      raw.alertThresholdPct !== undefined
        ? parsePtBrNumber(raw.alertThresholdPct, 5.5)
        : undefined,
    currentStock:
      raw.currentStock !== undefined ? parsePtBrNumber(raw.currentStock, 0) : undefined,
    minStock: raw.minStock !== undefined ? parsePtBrNumber(raw.minStock, 0) : undefined,
    supplier:
      raw.supplier || raw.Fornecedor ? String(raw.supplier || raw.Fornecedor) : undefined,
    prices,
    storeCostManual:
      raw.storeCostManual !== undefined && raw.storeCostManual !== null && raw.storeCostManual !== ''
        ? parsePtBrNumber(raw.storeCostManual, 0)
        : undefined,
    storeCostOverrides: storeOverridesObj,
    updatedAt: now,
  });
}

function normalizeSubRecipeDoc(
  raw: Record<string, unknown>,
  idx: number,
  now: string,
): ({ id: string } & Record<string, unknown>) | null {
  const name = String(raw.name || raw.Nome || raw.SubReceita || '').trim();
  if (!name) return null;
  const items = safeParseJsonArray(raw.items).slice(0, 100);
  const rendimento = Math.max(0.01, parsePtBrNumber(raw.rendimento ?? raw.Rendimento, 1));
  const totalCost = parsePtBrNumber(raw.totalCost ?? raw.CustoLote, 0);
  const costPerUnit =
    raw.costPerUnit !== undefined && raw.costPerUnit !== ''
      ? parsePtBrNumber(raw.costPerUnit, totalCost / rendimento)
      : Number((totalCost / rendimento).toFixed(6));

  return stripUndefined({
    id: slugId(String(raw.id || `sub_${idx}_${name.slice(0, 12)}`), `sub_${idx}`),
    name: name.slice(0, 160),
    category: String(raw.category || raw.Categoria || 'Preparos Base').slice(0, 80),
    unit: String(raw.unit || raw.Unidade || 'g').slice(0, 24),
    pesoBruto:
      raw.pesoBruto !== undefined && raw.pesoBruto !== ''
        ? parsePtBrNumber(raw.pesoBruto, rendimento)
        : undefined,
    perdaGrama:
      raw.perdaGrama !== undefined && raw.perdaGrama !== ''
        ? parsePtBrNumber(raw.perdaGrama, 0)
        : undefined,
    perdaPercentual:
      raw.perdaPercentual !== undefined && raw.perdaPercentual !== ''
        ? parsePtBrNumber(raw.perdaPercentual, 0)
        : undefined,
    rendimento,
    totalCost,
    costPerUnit,
    items,
    updatedAt: now,
  });
}

function normalizeProductDoc(
  raw: Record<string, unknown>,
  idx: number,
  now: string,
): ({ id: string } & Record<string, unknown>) | null {
  const name = String(raw.name || raw.Nome || raw.Produto || '').trim();
  if (!name) return null;
  const items = safeParseJsonArray(raw.items).slice(0, 100);
  const packagingItems = safeParseJsonArray(raw.packagingItems).slice(0, 30);
  const comboType = String(raw.comboDiscountType || 'pct');
  const validMarkupKeys = ['delivery', 'store', 'promo1', 'promo2', 'custom'];
  const storeOverrides = safeParseJsonObject(raw.storeOverrides);

  return stripUndefined({
    id: slugId(String(raw.id || `prod_${idx}_${name.slice(0, 12)}`), `prod_${idx}`),
    name: name.slice(0, 160),
    classification: String(raw.classification || raw.Classificacao || raw.category || 'Crepe').slice(0, 80),
    category: String(raw.category || raw.Categoria || raw.classification || 'Classicos').slice(0, 80),
    items,
    packagingItems,
    storePrice: parsePtBrNumber(raw.storePrice ?? raw.PrecoLoja, 0),
    ifoodPrice: parsePtBrNumber(raw.ifoodPrice ?? raw.PrecoDelivery ?? raw.deliveryPrice, 0),
    expressPrice:
      raw.expressPrice !== undefined || raw.PrecoExpress !== undefined
        ? parsePtBrNumber(raw.expressPrice ?? raw.PrecoExpress, 0)
        : undefined,
    targetMarkup:
      raw.targetMarkup !== undefined || raw.Markup !== undefined
        ? parsePtBrNumber(raw.targetMarkup ?? raw.Markup, 4.17)
        : undefined,
    storeMarkupKey: validMarkupKeys.includes(String(raw.storeMarkupKey))
      ? (raw.storeMarkupKey as MarkupCardKey | 'custom')
      : undefined,
    deliveryMarkupKey: validMarkupKeys.includes(String(raw.deliveryMarkupKey))
      ? (raw.deliveryMarkupKey as MarkupCardKey | 'custom')
      : undefined,
    storeMarkupConfirmed:
      raw.storeMarkupConfirmed !== undefined ? parseBool(raw.storeMarkupConfirmed) : undefined,
    deliveryMarkupConfirmed:
      raw.deliveryMarkupConfirmed !== undefined ? parseBool(raw.deliveryMarkupConfirmed) : undefined,
    promoDiscountPct:
      raw.promoDiscountPct !== undefined ? parsePtBrNumber(raw.promoDiscountPct, 0) : undefined,
    comboDiscountType: comboType === 'brl' ? 'brl' : raw.comboDiscountType ? 'pct' : undefined,
    comboDiscountValue:
      raw.comboDiscountValue !== undefined ? parsePtBrNumber(raw.comboDiscountValue, 0) : undefined,
    skipDefaultPackaging:
      raw.skipDefaultPackaging !== undefined ? parseBool(raw.skipDefaultPackaging) : undefined,
    notes: raw.notes ? String(raw.notes).slice(0, 500) : undefined,
    storeOverrides,
    updatedAt: now,
  });
}

function normalizeCmvSettingsDoc(
  raw: Record<string, unknown>,
  now: string,
): ({ id: string } & Record<string, unknown>) | null {
  const rawRule = String(raw.roundingRule || 'half');
  const roundingRule: CmvSettingsRecord['roundingRule'] =
    rawRule === 'ceil' || rawRule === 'exact' ? rawRule : 'half';
  const rawCards = (safeParseJsonObject(raw.cards) || {}) as Record<
    string,
    Partial<MarkupCardConfig>
  >;

  const normalizeCard = (k: MarkupCardKey): MarkupCardConfig => {
    const def = DEFAULT_CMV_SETTINGS.cards[k];
    const inc = rawCards[k] || {};
    return {
      ...def,
      ...inc,
      id: k,
      ifoodCom: parsePtBrNumber(inc.ifoodCom, def.ifoodCom),
      trans: parsePtBrNumber(inc.trans, def.trans),
      tax: parsePtBrNumber(inc.tax, def.tax),
      gift: parsePtBrNumber(inc.gift, def.gift),
      profit: parsePtBrNumber(inc.profit, def.profit),
      storeInc: parsePtBrNumber(inc.storeInc, def.storeInc),
      despesasTotais: parsePtBrNumber(inc.despesasTotais, def.despesasTotais),
      markupDivisor: Math.max(0.5, parsePtBrNumber(inc.markupDivisor, def.markupDivisor)),
    };
  };

  return stripUndefined({
    id: slugId(String(raw.id || 'global'), 'global'),
    roundingRule,
    kitViagemCost: parsePtBrNumber(raw.kitViagemCost, DEFAULT_CMV_SETTINGS.kitViagemCost),
    embalagemLojaCost: parsePtBrNumber(
      raw.embalagemLojaCost,
      DEFAULT_CMV_SETTINGS.embalagemLojaCost,
    ),
    embalagemExpressCost: parsePtBrNumber(
      raw.embalagemExpressCost,
      DEFAULT_CMV_SETTINGS.embalagemExpressCost ?? DEFAULT_CMV_SETTINGS.embalagemLojaCost,
    ),
    cards: {
      delivery: normalizeCard('delivery'),
      store: normalizeCard('store'),
      promo1: normalizeCard('promo1'),
      promo2: normalizeCard('promo2'),
    },
    updatedAt: now,
  });
}

function normalizeCmvCategoryDoc(
  raw: Record<string, unknown>,
  idx: number,
  now: string,
): ({ id: string } & Record<string, unknown>) | null {
  const name = String(raw.name || raw.Nome || raw.Categoria || '').trim();
  if (!name) return null;
  const rawType = String(raw.type || raw.Tipo || 'product').toLowerCase();
  const type: CmvCategoryRecord['type'] =
    rawType === 'ingredient' || rawType === 'insumo'
      ? 'ingredient'
      : rawType === 'inventory' || rawType === 'inventario'
        ? 'inventory'
        : 'product';
  return stripUndefined({
    id: slugId(String(raw.id || `cat_${type}_${name}`), `cat_${idx}`),
    name: name.slice(0, 80),
    type,
    alertThresholdPct:
      raw.alertThresholdPct !== undefined || raw.alert_threshold_pct !== undefined
        ? parsePtBrNumber(raw.alertThresholdPct ?? raw.alert_threshold_pct, 5.5)
        : undefined,
    sortOrder:
      raw.sortOrder !== undefined || raw.sort_order !== undefined
        ? parsePtBrNumber(raw.sortOrder ?? raw.sort_order, idx + 1)
        : idx + 1,
    updatedAt: now,
  });
}

function normalizeTaskDoc(
  raw: Record<string, unknown>,
  idx: number,
  knownStores: StoreUnit[],
  now: string,
): ({ id: string } & Record<string, unknown>) | null {
  const title = String(raw.title || raw.Tarefa || raw.Atividade || '').trim();
  if (!title) return null;
  const storeId = resolveStoreIdHint(raw.storeId ?? raw.Loja, knownStores, 'urca');
  const rawStatus = String(raw.status ?? raw.Status ?? 'pendente').toLowerCase();
  const status: ChecklistTask['status'] =
    rawStatus.includes('conclu')
      ? 'concluida'
      : rawStatus.includes('andamento') || rawStatus.includes('progres')
        ? 'em_andamento'
        : 'pendente';
  const rawPrio = String(raw.priority ?? raw.Prioridade ?? 'media').toLowerCase();
  const priority: ChecklistTask['priority'] =
    rawPrio.includes('urgen')
      ? 'urgente'
      : rawPrio.includes('alt')
        ? 'alta'
        : rawPrio.includes('baix')
          ? 'baixa'
          : 'media';

  return stripUndefined({
    id: slugId(String(raw.id || `task_${idx}_${title.slice(0, 10)}`), `task_${idx}`),
    storeId,
    title: title.slice(0, 160),
    category: String(raw.category || raw.Categoria || 'Operacional').slice(0, 80),
    status,
    priority,
    dueDate: normalizeDateStr(raw.dueDate ?? raw.Prazo ?? raw.Vencimento, now),
    assignee: String(raw.assignee ?? raw.Responsavel ?? 'Equipe Urca').slice(0, 100),
    notes: raw.notes || raw.Observacoes ? String(raw.notes || raw.Observacoes).slice(0, 500) : undefined,
    completedAt: raw.completedAt ? String(raw.completedAt) : undefined,
    createdAt: String(raw.createdAt || now).slice(0, 64),
    updatedAt: now,
  });
}

function normalizePaymentDoc(
  raw: Record<string, unknown>,
  idx: number,
  knownStores: StoreUnit[],
  now: string,
): ({ id: string } & Record<string, unknown>) | null {
  const description = String(
    raw.description || raw.title || raw.Descricao || '',
  ).trim();
  if (!description) return null;
  const storeId = resolveStoreIdHint(raw.storeId ?? raw.Loja, knownStores, 'urca');
  const rawStatus = String(raw.status ?? raw.Status ?? 'a_vencer').toLowerCase();
  const status: StorePayment['status'] =
    rawStatus.includes('pag') && !rawStatus.includes('a_') && !rawStatus.includes('a ')
      ? 'pago'
      : rawStatus.includes('atras') || rawStatus.includes('venc')
        ? 'atrasado'
        : 'a_vencer';

  return stripUndefined({
    id: slugId(String(raw.id || `pay_${idx}_${description.slice(0, 10)}`), `pay_${idx}`),
    storeId,
    description: description.slice(0, 160),
    supplier: String(raw.supplier || raw.vendor || raw.Fornecedor || 'Fornecedor').slice(0, 120),
    category: String(raw.category || raw.Categoria || 'Operacional').slice(0, 80),
    payer:
      raw.payer || raw.paidBy || raw.Pagador
        ? String(raw.payer || raw.paidBy || raw.Pagador)
        : undefined,
    paymentMethod: String(raw.paymentMethod || raw.Forma || 'PIX') as PaymentMethod,
    receiptRef: raw.receiptRef ? String(raw.receiptRef) : undefined,
    dueDate: normalizeDateStr(raw.dueDate ?? raw.Vencimento ?? raw.Data, now),
    amount: parsePtBrNumber(raw.amount ?? raw.Valor, 0),
    status,
    paidAt: raw.paidAt ? normalizeDateStr(raw.paidAt, now) : undefined,
    notes: raw.notes ? String(raw.notes).slice(0, 500) : undefined,
    createdAt: String(raw.createdAt || now).slice(0, 64),
    updatedAt: now,
  });
}

function normalizeInventoryPeriodDoc(
  raw: Record<string, unknown>,
  idx: number,
  knownStores: StoreUnit[],
  now: string,
): ({ id: string } & Record<string, unknown>) | null {
  const month = normalizeMonthStr(raw.month ?? raw.monthKey ?? raw.Mes, now);
  if (!/^\d{4}-\d{2}$/.test(month)) return null;
  const storeId = resolveStoreIdHint(raw.storeId ?? raw.Loja, knownStores, 'urca');
  const rawStatus = String(raw.status || 'rascunho').toLowerCase();
  const status: InventoryPeriodRecord['status'] =
    rawStatus === 'aprovado' || rawStatus === 'recusado' || rawStatus === 'aguardando_validacao'
      ? (rawStatus as InventoryPeriodRecord['status'])
      : 'rascunho';

  return stripUndefined({
    id: `${storeId}_${month}`,
    storeId,
    month,
    baseDate: normalizeDateStr(raw.baseDate, `${month}-01`),
    currentDate: normalizeDateStr(raw.currentDate, now),
    baseValidated: parseBool(raw.baseValidated),
    currentValidated: parseBool(raw.currentValidated),
    baseValidatedAt: raw.baseValidatedAt ? String(raw.baseValidatedAt) : undefined,
    currentValidatedAt: raw.currentValidatedAt ? String(raw.currentValidatedAt) : undefined,
    status,
    submittedAt: raw.submittedAt ? String(raw.submittedAt) : undefined,
    reviewedAt: raw.reviewedAt ? String(raw.reviewedAt) : undefined,
    reviewedBy: raw.reviewedBy ? String(raw.reviewedBy) : undefined,
    rejectionReason: raw.rejectionReason ? String(raw.rejectionReason) : undefined,
    updatedAt: now,
  });
}

function normalizeInventoryItemDoc(
  raw: Record<string, unknown>,
  idx: number,
  knownStores: StoreUnit[],
  now: string,
): ({ id: string } & Record<string, unknown>) | null {
  const name = String(raw.name || raw.Nome || raw.Item || '').trim();
  if (!name) return null;
  const storeId = resolveStoreIdHint(raw.storeId ?? raw.Loja, knownStores, 'urca');
  const month = normalizeMonthStr(raw.month ?? raw.monthKey ?? raw.Mes, now);
  const rawStatus = String(raw.status ?? raw.Status ?? 'aberto').toLowerCase();
  const status: InventoryItemRecord['status'] =
    rawStatus === 'validado' || rawStatus === 'enviado'
      ? (rawStatus as InventoryItemRecord['status'])
      : 'aberto';

  return stripUndefined({
    id: slugId(String(raw.id || `inv_item_${storeId}_${month}_${idx}`), `inv_item_${idx}`),
    storeId,
    periodId: `${storeId}_${month}`,
    name: name.slice(0, 140),
    category: String(raw.category || raw.Categoria || 'Geral').slice(0, 80),
    unit: String(raw.unit || raw.Unidade || 'kg').slice(0, 24),
    systemStock: parsePtBrNumber(raw.systemStock ?? raw.baseQty ?? raw.expectedQty ?? raw.SaldoInicial, 0),
    countedStock: parsePtBrNumber(raw.countedStock ?? raw.currentQty ?? raw.countedQty ?? raw.ContagemAtual, 0),
    unitCost: parsePtBrNumber(raw.unitCost ?? raw.CustoUnitario, 0),
    minStock: raw.minStock !== undefined ? parsePtBrNumber(raw.minStock, 2) : 2,
    month,
    status,
    notes: raw.notes ? String(raw.notes).slice(0, 400) : undefined,
    sortOrder: raw.sortOrder !== undefined ? parsePtBrNumber(raw.sortOrder, idx + 1) : idx + 1,
    updatedAt: now,
  });
}

function normalizeStockValuationDoc(
  raw: Record<string, unknown>,
  idx: number,
  knownStores: StoreUnit[],
  now: string,
): ({ id: string } & Record<string, unknown>) | null {
  const name = String(raw.name || raw.Nome || raw.Item || '').trim();
  if (!name) return null;
  const storeId = resolveStoreIdHint(raw.storeId ?? raw.Loja, knownStores, 'urca');
  const unitLow = String(raw.unit || raw.Unidade || 'kg').trim().toLowerCase();
  const unit: StockValuationItemRecord['unit'] =
    unitLow === 'g' || unitLow === 'gr'
      ? 'gr'
      : unitLow === 'un' || unitLow === 'und' || unitLow === 'pct' || unitLow === 'cx'
        ? 'un'
        : 'kg';

  return stripUndefined({
    id: slugId(String(raw.id || `val_${storeId}_${idx}_${name.slice(0, 8)}`), `val_${idx}`),
    storeId,
    referenceDate: normalizeDateStr(raw.referenceDate ?? raw.DataReferencia, now),
    sheetTitle: raw.sheetTitle ? String(raw.sheetTitle).slice(0, 140) : undefined,
    name: name.slice(0, 140),
    category: String(raw.category || raw.Categoria || 'Geral').slice(0, 80),
    unit,
    unitCost: parsePtBrNumber(raw.unitCost ?? raw.CustoUnitario, 0),
    stockQty: parsePtBrNumber(raw.stockQty ?? raw.QtdEstoque ?? raw.Quantidade, 0),
    sortOrder: raw.sortOrder !== undefined ? parsePtBrNumber(raw.sortOrder, idx + 1) : idx + 1,
    updatedAt: now,
  });
}

function parsePermLevel(raw: unknown, fallback: PermissionLevel): PermissionLevel {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'admin' || s === 'total' || s === 'total no módulo') return 'admin';
  if (s === 'edit' || s === 'editar') return 'edit';
  if (s === 'view' || s === 'visualizar') return 'view';
  if (s === 'none' || s === 'oculto') return 'none';
  return fallback;
}

function normalizeUserInviteDoc(
  raw: Record<string, unknown>,
  knownStores: StoreUnit[],
  actorEmail: string,
  now: string,
): ({ id: string } & Record<string, unknown>) | null {
  const email = normalizeEmail(
    String(raw.email || raw.Email || raw['E-mail'] || raw.userEmail || ''),
  );
  if (!email || !email.includes('@') || email.length < 3 || email.length > 200) {
    return null;
  }

  const rawRole = String(raw.role || raw.Cargo || raw.cargo || 'franqueado')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const role: UserRole =
    rawRole.includes('socio')
      ? 'socio'
      : rawRole.includes('diretor')
        ? 'diretor'
        : rawRole.includes('gerent')
          ? 'gerente'
          : rawRole.includes('operad')
            ? 'operador'
            : 'franqueado';

  const isNativeFull = role === 'socio' || role === 'diretor';
  const active =
    raw.active !== undefined
      ? parseBool(raw.active, true)
      : raw.Ativo !== undefined
        ? parseBool(raw.Ativo, true)
        : true;
  const fullAccessEnabled = isNativeFull
    ? true
    : parseBool(raw.fullAccessEnabled ?? raw.AcessoTotal, false);
  const allStores = fullAccessEnabled
    ? true
    : parseBool(raw.allStores ?? raw.TodasLojas, false);

  let allowedStoreIds: string[] = [];
  if (!allStores) {
    const rawList = raw.allowedStoreIds ?? raw.Lojas ?? raw.lojas;
    if (Array.isArray(rawList)) {
      allowedStoreIds = rawList
        .map((s) => resolveStoreIdHint(s, knownStores, String(s)))
        .filter(Boolean);
    } else if (typeof rawList === 'string' && rawList.trim()) {
      const trimmed = rawList.trim();
      const parsedArr = trimmed.startsWith('[') ? safeParseJsonArray(trimmed) : trimmed.split(/[,;]+/);
      allowedStoreIds = parsedArr
        .map((s) => resolveStoreIdHint(s, knownStores, String(s)))
        .filter(Boolean);
    }
    allowedStoreIds = Array.from(new Set(allowedStoreIds)).slice(0, 100);
  }

  const rawPerms = safeParseJsonObject(raw.modulePermissions) as
    | Partial<ModulePermissionMap>
    | undefined;
  const basePerms = fullAccessEnabled
    ? FULL_ADMIN_PERMISSIONS
    : DEFAULT_FRANCHISEE_PERMISSIONS;
  const modulePermissions: ModulePermissionMap = fullAccessEnabled
    ? { ...FULL_ADMIN_PERMISSIONS }
    : {
        executive: parsePermLevel(
          rawPerms?.executive ?? raw.Perm_Gestao,
          basePerms.executive,
        ),
        invoices: parsePermLevel(
          rawPerms?.invoices ?? raw.Perm_Contas,
          basePerms.invoices,
        ),
        store_ops: parsePermLevel(
          rawPerms?.store_ops ?? raw.Perm_Operacao,
          basePerms.store_ops,
        ),
        cmv: parsePermLevel(
          rawPerms?.cmv ?? raw.Perm_Precificacao,
          basePerms.cmv,
        ),
        governance: parsePermLevel(
          rawPerms?.governance ?? raw.Perm_Admin,
          basePerms.governance,
        ),
      };

  const id = emailToInviteId(email);
  const name = String(raw.name || raw.Nome || email.split('@')[0])
    .trim()
    .slice(0, 120) || email.split('@')[0];

  return stripUndefined({
    id,
    email,
    name,
    role,
    active,
    fullAccessEnabled,
    allStores,
    allowedStoreIds,
    modulePermissions,
    createdAt: String(raw.createdAt || now).slice(0, 64),
    updatedAt: now.slice(0, 64),
    updatedBy: String(raw.updatedBy || actorEmail).slice(0, 200),
  });
}

function getExistingIdSet(
  snapshot: UnifiedCollectionsSnapshot,
  col: BackupCollectionName,
): Set<string> {
  switch (col) {
    case 'stores':
      return new Set(snapshot.stores.map((x) => x.id));
    case 'invoices':
      return new Set(snapshot.invoices.map((x) => x.id));
    case 'monthly_sales':
      return new Set(snapshot.monthlySales.map((x) => x.id));
    case 'ingredients':
      return new Set(snapshot.ingredients.map((x) => x.id));
    case 'subrecipes':
      return new Set(snapshot.subRecipes.map((x) => x.id));
    case 'products':
      return new Set(snapshot.products.map((x) => x.id));
    case 'cmv_settings':
      return new Set([snapshot.cmvSettings.id]);
    case 'cmv_categories':
      return new Set(snapshot.cmvCategories.map((x) => x.id));
    case 'tasks':
      return new Set(snapshot.tasks.map((x) => x.id));
    case 'payments':
      return new Set(snapshot.payments.map((x) => x.id));
    case 'inventory_periods':
      return new Set(snapshot.inventoryPeriods.map((x) => x.id));
    case 'inventory_items':
      return new Set(snapshot.inventoryItems.map((x) => x.id));
    case 'stock_valuations':
      return new Set(snapshot.stockValuations.map((x) => x.id));
    case 'user_invites':
      return new Set([
        ...snapshot.invites.map((x) => x.id),
        ...snapshot.users.map((u) => emailToInviteId(u.email)),
      ]);
  }
}

function detectSheetCollection(
  sheetName: string,
  rows: Array<Record<string, unknown>>,
): BackupCollectionName | null {
  const sn = sheetName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (sn.includes('usuar') || sn.includes('permiss') || sn.includes('invite') || sn === 'users') {
    return 'user_invites';
  }
  if (sn.includes('loja') || sn === 'stores' || sn === 'unidades') return 'stores';
  if (sn.includes('nota') || sn.includes('bolet') || sn.includes('fiscal') || sn === 'invoices') {
    return 'invoices';
  }
  if (sn.includes('fatur') || sn.includes('venda') || sn.includes('sales') || sn.includes('receita')) {
    return 'monthly_sales';
  }
  if (sn.includes('subrec') || sn.includes('preparo')) return 'subrecipes';
  if (sn.includes('insumo') || sn.includes('ingred') || sn.includes('custo')) return 'ingredients';
  if (sn.includes('produt') || sn.includes('ficha') || sn.includes('cardap')) return 'products';
  if (sn.includes('categ')) return 'cmv_categories';
  if (sn.includes('check') || sn.includes('tarefa') || sn.includes('task')) return 'tasks';
  if (sn.includes('pagam') || sn.includes('socio') || sn.includes('rateio')) return 'payments';
  if (sn.includes('valor') || sn.includes('stock_val')) return 'stock_valuations';
  if (sn.includes('invent')) return 'inventory_items';

  const first = rows.find((r) => Object.keys(r).length > 0);
  if (!first) return null;
  const cols = new Set(
    Object.keys(first).map((k) =>
      k
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim(),
    ),
  );

  if (cols.has('email') && (cols.has('cargo') || cols.has('role') || cols.has('modulepermissions') || cols.has('perm_gestao'))) {
    return 'user_invites';
  }
  if (cols.has('fornecedor') || cols.has('suppliername') || cols.has('vencimento') || cols.has('codigobarras')) {
    return cols.has('pagador') || cols.has('payer') || cols.has('paymentmethod')
      ? 'payments'
      : 'invoices';
  }
  if (cols.has('vendasloja') || cols.has('storesales') || cols.has('storerevenue') || cols.has('ifoodsales')) {
    return 'monthly_sales';
  }
  if (cols.has('costperkg') || cols.has('custocompra') || cols.has('custokg')) {
    return 'ingredients';
  }
  if (cols.has('rendimento') || cols.has('pesobruto') || cols.has('costperunit')) {
    return 'subrecipes';
  }
  if (cols.has('storeprice') || cols.has('precoloja') || cols.has('ifoodprice') || cols.has('precodelivery')) {
    return 'products';
  }
  if (cols.has('systemstock') || cols.has('countedstock') || cols.has('saldoinicial') || cols.has('contagematual')) {
    return 'inventory_items';
  }
  if (cols.has('stockqty') || cols.has('qtdestoque')) {
    return 'stock_valuations';
  }
  if (cols.has('prioridade') || cols.has('priority') || cols.has('tarefa') || cols.has('responsavel')) {
    return 'tasks';
  }
  if (cols.has('cmvtargetpct') || cols.has('metacmv')) {
    return 'stores';
  }
  return null;
}

function normalizeStoreNameKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^(loja|unidade|filial|franquia|crepelocks)\s+/i, '')
    .replace(/[^a-z0-9]+/g, '');
}

export async function inspectBackupFile(
  file: File,
  existingSnapshot: UnifiedCollectionsSnapshot,
  actorEmail = 'admin@crepelocks.com.br',
): Promise<BackupInspectionPreview> {
  return inspectBackupFiles([file], existingSnapshot, actorEmail);
}

export async function inspectBackupFiles(
  files: File[],
  existingSnapshot: UnifiedCollectionsSnapshot,
  actorEmail = 'admin@crepelocks.com.br',
): Promise<BackupInspectionPreview> {
  const now = new Date().toISOString();
  const warnings: string[] = [];
  const rawBuckets = new Map<BackupCollectionName, Array<Record<string, unknown>>>();

  const pushRaw = (col: BackupCollectionName, arr: unknown[]) => {
    if (!arr || arr.length === 0) return;
    const prev = rawBuckets.get(col) || [];
    const cleaned = arr.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
    rawBuckets.set(col, [...prev, ...cleaned]);
  };

  const detectedFormats = new Set<string>();
  let anyExcel = false;
  let anyJson = false;

  for (const file of files) {
    const lowerName = file.name.toLowerCase();
    const isExcel =
      lowerName.endsWith('.xlsx') ||
      lowerName.endsWith('.xls') ||
      lowerName.endsWith('.csv');

    if (isExcel) anyExcel = true;
    else anyJson = true;

    let fileFormat = isExcel
      ? 'Planilha Excel / CSV Multi-Abas'
      : 'Backup JSON Unificado Crepelocks 360';

    if (isExcel) {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf);
      for (const sheetName of wb.SheetNames) {
        const sheet = wb.Sheets[sheetName];
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
        if (rows.length === 0) continue;
        const targetCol = detectSheetCollection(sheetName, rows);
        if (!targetCol) {
          warnings.push(`[${file.name}] Aba "${sheetName}" ignorada (colunas não reconhecidas).`);
          continue;
        }
        pushRaw(targetCol, rows);
      }
    } else {
      const text = await file.text();
      const parsedUnknown = JSON.parse(text) as unknown;

      if (Array.isArray(parsedUnknown)) {
        const rows = parsedUnknown.filter(
          (x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'),
        );
        const inferred = detectSheetCollection(file.name, rows);
        if (inferred) {
          pushRaw(inferred, rows);
          fileFormat = `JSON Lista Simples (${COLLECTION_META[inferred].label})`;
        } else {
          warnings.push(`[${file.name}] Array JSON raiz não possui campos reconhecidos.`);
        }
      } else if (parsedUnknown && typeof parsedUnknown === 'object') {
        const detectLabelFromKeys = (obj: Record<string, unknown>) => {
          const keys = Object.keys(obj);
          if (keys.some((k) => k === 'revenueStores' || k === 'revenueEntries')) {
            fileFormat = 'Exportação Legada Gestão Crepelocks (Rede Executiva)';
          } else if (
            keys.includes('system_state') ||
            (keys.includes('subRecipes') && (keys.includes('settings') || keys.includes('products')))
          ) {
            fileFormat = 'Exportação Legada Crepelocks-CMV';
          } else if (keys.includes('invoices') && !keys.includes('tasks') && !keys.includes('products')) {
            fileFormat = 'Exportação Legada NOTAS-WEB / Crepelocks Boletos';
          } else if (keys.includes('tasks') || keys.includes('stock_valuation_items') || keys.includes('stockValuation')) {
            fileFormat = 'Exportação Legada Gestão Urca';
          } else if (keys.includes('databases') || (keys.includes('collections') && keys.includes('projectId'))) {
            fileFormat = 'Exportação Direta Firebase (Admin SDK)';
          }
        };

        const ingestObjectRecord = (obj: Record<string, unknown>, depth = 0) => {
          if (depth > 5) return;
          detectLabelFromKeys(obj);

          if (Array.isArray(obj.databases)) {
            for (const entry of obj.databases) {
              if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
                ingestObjectRecord(entry as Record<string, unknown>, depth + 1);
              }
            }
          }

          if (obj.collections && typeof obj.collections === 'object' && !Array.isArray(obj.collections)) {
            ingestObjectRecord(obj.collections as Record<string, unknown>, depth + 1);
          }

          if (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)) {
            ingestObjectRecord(obj.data as Record<string, unknown>, depth + 1);
          }

          if (obj.system_state) {
            if (Array.isArray(obj.system_state)) {
              for (const stateDoc of obj.system_state) {
                if (stateDoc && typeof stateDoc === 'object' && !Array.isArray(stateDoc)) {
                  ingestObjectRecord(stateDoc as Record<string, unknown>, depth + 1);
                }
              }
            } else if (typeof obj.system_state === 'object') {
              for (const stateDoc of Object.values(obj.system_state as Record<string, unknown>)) {
                if (stateDoc && typeof stateDoc === 'object' && !Array.isArray(stateDoc)) {
                  ingestObjectRecord(stateDoc as Record<string, unknown>, depth + 1);
                }
              }
            }
          }

          const mapKey = (key: string, targetCol: BackupCollectionName) => {
            const val = obj[key];
            if (val === undefined || val === null) return;
            if (Array.isArray(val)) {
              if (targetCol === 'cmv_categories') {
                const normalizedCatRows = val.map((entry) =>
                  typeof entry === 'string' ? { name: entry, type: 'product' } : entry,
                );
                pushRaw(targetCol, normalizedCatRows);
              } else {
                pushRaw(targetCol, val);
              }
            } else if (typeof val === 'object') {
              const valObj = val as Record<string, unknown>;
              if (targetCol === 'cmv_settings') {
                const looksLikeSettingsDoc =
                  'cards' in valObj ||
                  'roundingRule' in valObj ||
                  'kitViagemCost' in valObj ||
                  'embalagemLojaCost' in valObj;
                if (looksLikeSettingsDoc) {
                  pushRaw(targetCol, [valObj]);
                } else {
                  const nested = Object.entries(valObj)
                    .filter(([, child]) => child && typeof child === 'object' && !Array.isArray(child))
                    .map(([docId, child]) => ({ id: docId, ...(child as Record<string, unknown>) }));
                  if (nested.length > 0) pushRaw(targetCol, nested);
                }
              } else {
                const docRows = Object.entries(valObj)
                  .filter(([, child]) => child && typeof child === 'object' && !Array.isArray(child))
                  .map(([docId, child]) => ({ id: docId, ...(child as Record<string, unknown>) }));
                if (docRows.length > 0) pushRaw(targetCol, docRows);
              }
            }
          };

          mapKey('stores', 'stores');
          mapKey('revenueStores', 'stores');
          mapKey('invoices', 'invoices');
          mapKey('monthlySales', 'monthly_sales');
          mapKey('monthly_sales', 'monthly_sales');
          mapKey('revenueEntries', 'monthly_sales');
          mapKey('ingredients', 'ingredients');
          mapKey('subRecipes', 'subrecipes');
          mapKey('subrecipes', 'subrecipes');
          mapKey('products', 'products');
          mapKey('cmvSettings', 'cmv_settings');
          mapKey('cmv_settings', 'cmv_settings');
          mapKey('settings', 'cmv_settings');
          mapKey('cmvCategories', 'cmv_categories');
          mapKey('cmv_categories', 'cmv_categories');
          mapKey('categories', 'cmv_categories');
          mapKey('tasks', 'tasks');
          mapKey('payments', 'payments');
          mapKey('inventoryPeriods', 'inventory_periods');
          mapKey('inventory_periods', 'inventory_periods');
          mapKey('inventoryItems', 'inventory_items');
          mapKey('inventory_items', 'inventory_items');
          mapKey('stockValuations', 'stock_valuations');
          mapKey('stock_valuations', 'stock_valuations');
          mapKey('stock_valuation_items', 'stock_valuations');
          mapKey('stockValuation', 'stock_valuations');
          mapKey('invites', 'user_invites');
          mapKey('user_invites', 'user_invites');
          mapKey('userInvites', 'user_invites');
          mapKey('users', 'user_invites');
        };

        ingestObjectRecord(parsedUnknown as Record<string, unknown>);
      }
    }
    detectedFormats.add(fileFormat);
  }

  const detectedLegacyFormat =
    files.length > 1
      ? `Importação Consolidada (${files.length} arquivos)`
      : Array.from(detectedFormats)[0] || 'Backup JSON Unificado Crepelocks 360';

  // First resolve stores and canonicalize by existing store ID or normalized store name
  // so re-importing from multiple Firebase projects never duplicates stores.
  const canonicalByNameKey = new Map<string, string>();
  for (const st of existingSnapshot.stores) {
    const key = normalizeStoreNameKey(st.name);
    if (key && !canonicalByNameKey.has(key)) canonicalByNameKey.set(key, st.id);
  }

  const rawIdToCanonicalStoreId = new Map<string, string>();
  const normalizedStores: Array<{ id: string } & Record<string, unknown>> = [];
  const rawStores = rawBuckets.get('stores') || [];
  rawStores.forEach((r, idx) => {
    const docItem = normalizeStoreDoc(r, idx, now);
    if (!docItem) {
      warnings.push(`Loja linha ${idx + 1} ignorada (nome ausente).`);
      return;
    }
    const rawId = String(r.id || r.storeId || r.ID || '').trim();
    const nameKey = normalizeStoreNameKey(String(docItem.name || ''));
    const existingById = existingSnapshot.stores.find(
      (s) => s.id.toLowerCase() === docItem.id.toLowerCase(),
    );
    const canonicalId =
      existingById?.id ||
      (nameKey ? canonicalByNameKey.get(nameKey) : undefined) ||
      docItem.id;

    if (nameKey && !canonicalByNameKey.has(nameKey)) {
      canonicalByNameKey.set(nameKey, canonicalId);
    }
    if (rawId) {
      rawIdToCanonicalStoreId.set(rawId, canonicalId);
      rawIdToCanonicalStoreId.set(rawId.replace(/^rev_/i, ''), canonicalId);
    }
    rawIdToCanonicalStoreId.set(docItem.id, canonicalId);

    docItem.id = canonicalId;
    normalizedStores.push(docItem);
  });

  const combinedStoresForLookup: StoreUnit[] = [
    ...existingSnapshot.stores,
    ...(normalizedStores as unknown as StoreUnit[]),
  ];

  const collectionsOrder: BackupCollectionName[] = [
    'stores',
    'user_invites',
    'cmv_settings',
    'cmv_categories',
    'ingredients',
    'subrecipes',
    'products',
    'invoices',
    'monthly_sales',
    'tasks',
    'payments',
    'inventory_periods',
    'inventory_items',
    'stock_valuations',
  ];

  const previews: BackupCollectionPreview[] = [];
  const detectedStoreIdSet = new Set<string>();

  for (const colName of collectionsOrder) {
    const rawArr = rawBuckets.get(colName);
    if (!rawArr || rawArr.length === 0) continue;

    let normalized: Array<{ id: string } & Record<string, unknown>> = [];
    if (colName === 'stores') {
      normalized = normalizedStores;
    } else {
      rawArr.forEach((origRow, idx) => {
        const rawSid = String(origRow.storeId ?? origRow.Loja ?? origRow.loja ?? '').trim();
        const canonicalMapped =
          rawIdToCanonicalStoreId.get(rawSid) ||
          rawIdToCanonicalStoreId.get(rawSid.replace(/^rev_/i, ''));
        const row = canonicalMapped
          ? { ...origRow, storeId: canonicalMapped }
          : origRow;

        let item: ({ id: string } & Record<string, unknown>) | null = null;
        switch (colName) {
          case 'user_invites':
            item = normalizeUserInviteDoc(row, combinedStoresForLookup, actorEmail, now);
            break;
          case 'invoices':
            item = normalizeInvoiceDoc(row, idx, combinedStoresForLookup, actorEmail, now);
            break;
          case 'monthly_sales':
            item = normalizeMonthlySalesDoc(row, idx, combinedStoresForLookup, now);
            break;
          case 'ingredients':
            item = normalizeIngredientDoc(row, idx, now);
            break;
          case 'subrecipes':
            item = normalizeSubRecipeDoc(row, idx, now);
            break;
          case 'products':
            item = normalizeProductDoc(row, idx, now);
            break;
          case 'cmv_settings':
            item = normalizeCmvSettingsDoc(row, now);
            break;
          case 'cmv_categories':
            item = normalizeCmvCategoryDoc(row, idx, now);
            break;
          case 'tasks':
            item = normalizeTaskDoc(row, idx, combinedStoresForLookup, now);
            break;
          case 'payments':
            item = normalizePaymentDoc(row, idx, combinedStoresForLookup, now);
            break;
          case 'inventory_periods':
            item = normalizeInventoryPeriodDoc(row, idx, combinedStoresForLookup, now);
            break;
          case 'inventory_items':
            item = normalizeInventoryItemDoc(row, idx, combinedStoresForLookup, now);
            break;
          case 'stock_valuations':
            item = normalizeStockValuationDoc(row, idx, combinedStoresForLookup, now);
            break;
        }
        if (item) {
          normalized.push(item);
        } else {
          warnings.push(`${COLLECTION_META[colName].label} #${idx + 1} ignorado (campos obrigatórios ausentes).`);
        }
      });
    }

    // Deduplicate by id keeping latest
    const dedupMap = new Map<string, { id: string } & Record<string, unknown>>();
    for (const rec of normalized) {
      dedupMap.set(rec.id, rec);
      if (COLLECTION_META[colName].storeScoped && typeof rec.storeId === 'string') {
        detectedStoreIdSet.add(rec.storeId);
      }
    }
    const deduped = Array.from(dedupMap.values());
    if (deduped.length === 0) continue;

    const existingIds = getExistingIdSet(existingSnapshot, colName);
    let newCount = 0;
    let updateCount = 0;
    for (const rec of deduped) {
      if (existingIds.has(rec.id)) updateCount += 1;
      else newCount += 1;
    }

    previews.push({
      collection: colName,
      label: COLLECTION_META[colName].label,
      rawCount: rawArr.length,
      newCount,
      updateCount,
      storeScoped: COLLECTION_META[colName].storeScoped,
      records: deduped,
    });
  }

  return {
    fileName:
      files.length > 1
        ? files.map((f) => f.name).join(' + ')
        : files[0]?.name || 'backup.json',
    format: anyExcel && !anyJson ? 'excel' : 'json',
    detectedLegacyFormat,
    collections: previews,
    detectedStoreIds: Array.from(detectedStoreIdSet).sort(),
    warnings: warnings.slice(0, 30),
    totalValidRecords: previews.reduce((acc, c) => acc + c.records.length, 0),
  };
}

export async function commitInspectedBackup(
  preview: BackupInspectionPreview,
  selectedCollections: Set<BackupCollectionName>,
  storeIdMap: Record<string, string>,
  actorEmail: string,
  actorName: string,
): Promise<BackupCommitResult> {
  const importedCounts: Record<string, number> = {};
  const errors: string[] = [];
  let totalCommitted = 0;

  for (const colPreview of preview.collections) {
    if (!selectedCollections.has(colPreview.collection)) continue;

    const finalDocs = colPreview.records.map((rec) => {
      if (!colPreview.storeScoped || typeof rec.storeId !== 'string') {
        return rec;
      }
      const mappedStore = storeIdMap[rec.storeId] || rec.storeId;
      if (mappedStore === rec.storeId) return rec;

      const updated: { id: string } & Record<string, unknown> = {
        ...rec,
        storeId: mappedStore,
      };
      if (colPreview.collection === 'monthly_sales' && typeof rec.month === 'string') {
        updated.id = `${mappedStore}_${rec.month}`;
      } else if (colPreview.collection === 'inventory_periods' && typeof rec.month === 'string') {
        updated.id = `${mappedStore}_${rec.month}`;
      } else if (colPreview.collection === 'inventory_items' && typeof rec.month === 'string') {
        updated.periodId = `${mappedStore}_${rec.month}`;
      }
      return updated;
    });

    try {
      const count = await commitBatchDocs(colPreview.collection, finalDocs);
      importedCounts[colPreview.collection] = count;
      totalCommitted += count;
    } catch (err) {
      errors.push(
        `${colPreview.label}: ${err instanceof Error ? err.message : 'erro de gravação'}`,
      );
    }
  }

  await writeAuditLog({
    actorEmail,
    actorName,
    module: 'governance',
    action: 'IMPORTACAO_BACKUP_UNIFICADO',
    entityType: preview.format === 'excel' ? 'Planilha Excel' : 'Backup JSON',
    entityName: preview.fileName,
    details: `Origem: ${preview.detectedLegacyFormat} | Gravados: ${JSON.stringify(importedCounts)}`,
  });

  return { importedCounts, totalCommitted, errors };
}

export function downloadUnifiedTemplateExcel() {
  const wb = XLSX.utils.book_new();
  const today = new Date().toISOString().slice(0, 10);
  const month = today.slice(0, 7);

  const sheets: Array<{ name: string; rows: Array<Record<string, string | number | boolean>> }> = [
    {
      name: 'Lojas',
      rows: [
        { id: 'urca', name: 'Loja Urca', tag: 'URC', city: 'Rio de Janeiro', type: 'matriz', active: true, cmvTargetPct: 30 },
      ],
    },
    {
      name: 'Notas_Fiscais',
      rows: [
        { Loja: 'urca', Nota: 'NF-1024', Fornecedor: 'Distribuidora Exemplo', Categoria: 'Insumos', Entrada: today, Vencimento: today, Valor: 850.5, Status: 'a_pagar', CodigoBarras: '' },
      ],
    },
    {
      name: 'Faturamento_Mensal',
      rows: [
        { Loja: 'urca', Mes: month, VendasLoja: 45000, VendasIfood: 38000, PedidosLoja: 820, PedidosIfood: 640 },
      ],
    },
    {
      name: 'Insumos',
      rows: [
        { Nome: 'Queijo Mussarela', Categoria: 'Queijos', Unidade: 'kg', CustoCompra: 34.9, PerdaPct: 2, Fornecedor: 'Laticinios Sul' },
      ],
    },
    {
      name: 'Produtos',
      rows: [
        { Nome: 'Crepe Frango Catupiry', Classificacao: 'Crepes Salgados', Categoria: 'Classicos', PrecoLoja: 39.0, PrecoDelivery: 44.0, PrecoExpress: 39.0, Markup: 4.17 },
      ],
    },
    {
      name: 'Checklist',
      rows: [
        { Loja: 'urca', Tarefa: 'Conferir validade da câmara fria', Categoria: 'Operacional', Prioridade: 'alta', Status: 'pendente', Prazo: today, Responsavel: 'Gerente' },
      ],
    },
    {
      name: 'Pagamentos',
      rows: [
        { Loja: 'urca', Descricao: 'Compra Emergencial Embalagens', Fornecedor: 'Casa das Embalagens', Categoria: 'Embalagens', Pagador: 'Eduardo Sampaio', Forma: 'PIX', Vencimento: today, Valor: 320.0, Status: 'pago' },
      ],
    },
    {
      name: 'Inventario',
      rows: [
        { Loja: 'urca', Mes: month, Nome: 'Farinha de Trigo Tipo 1', Categoria: 'Massa e Base', Unidade: 'kg', SaldoInicial: 25, ContagemAtual: 22.5, CustoUnitario: 4.8 },
      ],
    },
    {
      name: 'Valoracao_Estoque',
      rows: [
        { Loja: 'urca', DataReferencia: today, Nome: 'Nutella Balde 3kg', Categoria: 'Doces', Unidade: 'kg', CustoUnitario: 64.0, QtdEstoque: 6 },
      ],
    },
    {
      name: 'Usuarios',
      rows: [
        { Email: 'gerente@crepelocks.com.br', Nome: 'Gerente Exemplo', Cargo: 'gerente', Ativo: true, AcessoTotal: false, TodasLojas: false, Lojas: 'urca', Perm_Gestao: 'view', Perm_Contas: 'edit', Perm_Operacao: 'edit', Perm_Precificacao: 'view', Perm_Admin: 'none' },
      ],
    },
  ];

  for (const s of sheets) {
    const ws = XLSX.utils.json_to_sheet(s.rows);
    XLSX.utils.book_append_sheet(wb, ws, s.name);
  }
  XLSX.writeFile(wb, `crepelocks-360-modelo-importacao.xlsx`);
}

export async function migrateFromLegacySource(
  source: LegacySourceDescriptor,
  actorEmail: string,
  actorName: string,
): Promise<MigrationReport> {
  const importedCounts: Record<string, number> = {};
  const now = new Date().toISOString();

  try {
    const legacyDb = getLegacyFirestore(source);

    if (source.id === 'previous-aistudio') {
      const copyCols: BackupCollectionName[] = [
        'stores',
        'cmv_settings',
        'cmv_categories',
        'ingredients',
        'subrecipes',
        'products',
        'invoices',
        'monthly_sales',
        'tasks',
        'payments',
        'inventory_periods',
        'inventory_items',
        'stock_valuations',
        'user_invites',
      ];
      const colWarnings: string[] = [];
      for (const colName of copyCols) {
        try {
          const snap = await getDocs(collection(legacyDb, colName));
          if (!snap.empty) {
            const docs = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Record<string, unknown>),
            }));
            importedCounts[colName] = await commitBatchDocs(colName, docs);
          }
        } catch (colErr) {
          colWarnings.push(
            `${colName}: ${colErr instanceof Error ? colErr.message : 'erro'}`,
          );
        }
      }
      if (Object.keys(importedCounts).length === 0 && colWarnings.length > 0) {
        throw new Error(colWarnings[0]);
      }
    } else if (source.id === 'notas-web' || source.id === 'stockcrepelocks') {
      const storesSnap = await getDocs(collection(legacyDb, 'stores'));
      if (!storesSnap.empty) {
        const stores: StoreUnit[] = storesSnap.docs.map((d) => {
          const x = d.data() as Record<string, unknown>;
          return {
            id: slugId(d.id, 'store'),
            name: String(x.name || d.id),
            tag: String(x.tag || d.id.slice(0, 3).toUpperCase()),
            city: 'Rio de Janeiro',
            type: 'filial',
            active: true,
            cmvTargetPct: Number(x.cmvTargetPct || 30),
            description: String(x.description || ''),
            createdAt: String(x.createdAt || now),
            updatedAt: now,
          };
        });
        importedCounts.stores = await commitBatchDocs(
          'stores',
          stores as unknown as Array<{ id: string } & Record<string, unknown>>,
        );
      }

      const invSnap = await getDocs(collection(legacyDb, 'invoices'));
      if (!invSnap.empty) {
        const invoices: InvoiceRecord[] = invSnap.docs.map((d) => {
          const x = d.data() as Record<string, unknown>;
          return {
            id: slugId(d.id, 'inv'),
            storeId: slugId(String(x.storeId || 'urca'), 'store'),
            invoiceCode: String(x.invoiceCode || ''),
            supplierName: String(x.supplierName || 'Fornecedor'),
            category: String(x.category || 'Insumos'),
            entryDate: String(x.entryDate || now.slice(0, 10)),
            dueDate: String(x.dueDate || now.slice(0, 10)),
            amount: Number(x.amount || 0),
            paidAmount: x.paidAmount !== undefined ? Number(x.paidAmount) : undefined,
            barcode: String(x.barcode || ''),
            status: (x.status as InvoiceRecord['status']) || 'a_pagar',
            paidAt: x.paidAt ? String(x.paidAt) : undefined,
            notes: x.notes ? String(x.notes) : undefined,
            createdAt: String(x.createdAt || now),
            updatedAt: now,
            createdBy: actorEmail,
          };
        });
        importedCounts.invoices = await commitBatchDocs(
          'invoices',
          invoices as unknown as Array<{ id: string } & Record<string, unknown>>,
        );
      }

      const salesSnap = await getDocs(collection(legacyDb, 'monthly_sales'));
      if (!salesSnap.empty) {
        const sales: MonthlySalesRecord[] = salesSnap.docs.map((d) => {
          const x = d.data() as Record<string, unknown>;
          const storeId = slugId(String(x.storeId || 'urca'), 'store');
          const month = String(x.month || now.slice(0, 7));
          return {
            id: `${storeId}_${month}`,
            storeId,
            month,
            storeSales: Number(x.storeSales || 0),
            ifoodSales: Number(x.ifoodSales || 0),
            storeOrders: Number(x.storeOrders || 0),
            ifoodOrders: Number(x.ifoodOrders || 0),
            updatedAt: now,
          };
        });
        importedCounts.monthly_sales = await commitBatchDocs(
          'monthly_sales',
          sales as unknown as Array<{ id: string } & Record<string, unknown>>,
        );
      }
    } else if (source.id === 'crepelocks-cmv') {
      const stateSnap = await getDocs(collection(legacyDb, 'system_state'));
      const validMarkupKeys = ['delivery', 'store', 'promo1', 'promo2', 'custom'];
      for (const docSnap of stateSnap.docs) {
        const state = docSnap.data() as Record<string, unknown>;
        if (Array.isArray(state.ingredients)) {
          const ings = (state.ingredients as Array<Record<string, unknown>>).map((x) => ({
            id: slugId(String(x.id || x.name), 'ing'),
            name: String(x.name || 'Insumo'),
            category: String(x.category || 'Geral'),
            unit: String(x.unit || 'kg'),
            costPerKg: Number(x.costPerKg || 0),
            cost: Number(x.cost || 0),
            packageWeight: x.packageWeight ? Number(x.packageWeight) : undefined,
            packageCost: x.packageCost ? Number(x.packageCost) : undefined,
            lossFactor: Number(x.lossFactor || 0),
            currentStock: Number(x.currentStock || 0),
            minStock: Number(x.minStock || 0),
            supplier: String(x.supplier || ''),
            updatedAt: now,
          })) as IngredientRecord[];
          importedCounts.ingredients = await commitBatchDocs(
            'ingredients',
            ings as unknown as Array<{ id: string } & Record<string, unknown>>,
          );
        }
        if (Array.isArray(state.subRecipes)) {
          const subs = (state.subRecipes as Array<Record<string, unknown>>).map((x) => ({
            id: slugId(String(x.id || x.name), 'sub'),
            name: String(x.name || 'Sub-receita'),
            category: String(x.category || 'Preparos'),
            unit: String(x.unit || 'g'),
            pesoBruto: x.pesoBruto ? Number(x.pesoBruto) : undefined,
            perdaGrama: x.perdaGrama ? Number(x.perdaGrama) : undefined,
            perdaPercentual: x.perdaPercentual ? Number(x.perdaPercentual) : undefined,
            rendimento: Number(x.rendimento || 1),
            totalCost: Number(x.totalCost || 0),
            costPerUnit: Number(x.costPerUnit || 0),
            items: Array.isArray(x.items) ? x.items : [],
            updatedAt: now,
          })) as SubRecipeRecord[];
          importedCounts.subrecipes = await commitBatchDocs(
            'subrecipes',
            subs as unknown as Array<{ id: string } & Record<string, unknown>>,
          );
        }
        if (Array.isArray(state.products)) {
          const prods = (state.products as Array<Record<string, unknown>>).map((x) => ({
            id: slugId(String(x.id || x.name), 'prod'),
            name: String(x.name || 'Produto'),
            classification: String(x.classification || 'Crepe'),
            category: String(x.category || 'Classicos'),
            items: Array.isArray(x.items) ? x.items : [],
            packagingItems: Array.isArray(x.packagingItems) ? x.packagingItems : [],
            storePrice: Number(x.storePrice || 0),
            ifoodPrice: Number(x.ifoodPrice || 0),
            expressPrice:
              x.expressPrice !== undefined && x.expressPrice !== ''
                ? Number(x.expressPrice)
                : undefined,
            targetMarkup: Number(x.targetMarkup || 4.17),
            storeMarkupKey: validMarkupKeys.includes(String(x.storeMarkupKey))
              ? (x.storeMarkupKey as ProductRecipeRecord['storeMarkupKey'])
              : undefined,
            deliveryMarkupKey: validMarkupKeys.includes(String(x.deliveryMarkupKey))
              ? (x.deliveryMarkupKey as ProductRecipeRecord['deliveryMarkupKey'])
              : undefined,
            storeMarkupConfirmed:
              typeof x.storeMarkupConfirmed === 'boolean'
                ? x.storeMarkupConfirmed
                : undefined,
            deliveryMarkupConfirmed:
              typeof x.deliveryMarkupConfirmed === 'boolean'
                ? x.deliveryMarkupConfirmed
                : undefined,
            promoDiscountPct:
              x.promoDiscountPct !== undefined && x.promoDiscountPct !== ''
                ? Number(x.promoDiscountPct)
                : undefined,
            comboDiscountType:
              x.comboDiscountType === 'pct' || x.comboDiscountType === 'brl'
                ? (x.comboDiscountType as ProductRecipeRecord['comboDiscountType'])
                : undefined,
            comboDiscountValue:
              x.comboDiscountValue !== undefined && x.comboDiscountValue !== ''
                ? Number(x.comboDiscountValue)
                : undefined,
            skipDefaultPackaging:
              typeof x.skipDefaultPackaging === 'boolean'
                ? x.skipDefaultPackaging
                : undefined,
            notes: x.notes ? String(x.notes) : undefined,
            storeOverrides:
              x.storeOverrides && typeof x.storeOverrides === 'object'
                ? (x.storeOverrides as ProductRecipeRecord['storeOverrides'])
                : undefined,
            updatedAt: now,
          })) as ProductRecipeRecord[];
          importedCounts.products = await commitBatchDocs(
            'products',
            prods as unknown as Array<{ id: string } & Record<string, unknown>>,
          );
        }
      }
    } else if (source.id === 'gestao-urca') {
      const tasksSnap = await getDocs(collection(legacyDb, 'tasks'));
      if (!tasksSnap.empty) {
        const tasks: ChecklistTask[] = tasksSnap.docs.map((d) => {
          const x = d.data() as Record<string, unknown>;
          const rawStatus = String(x.status || 'pendente');
          const status: ChecklistTask['status'] =
            rawStatus === 'concluido' || rawStatus === 'concluida'
              ? 'concluida'
              : rawStatus === 'em_andamento'
                ? 'em_andamento'
                : 'pendente';
          return {
            id: slugId(d.id, 'task'),
            storeId: 'urca',
            title: String(x.title || 'Tarefa'),
            category: String(x.category || 'Operacional'),
            status,
            priority: (x.priority as ChecklistTask['priority']) || 'media',
            dueDate: String(x.dueDate || now.slice(0, 10)),
            assignee: String(x.assignee || 'Equipe Urca'),
            notes: x.notes ? String(x.notes) : undefined,
            createdAt: String(x.createdAt || now),
            updatedAt: now,
          };
        });
        importedCounts.tasks = await commitBatchDocs(
          'tasks',
          tasks as unknown as Array<{ id: string } & Record<string, unknown>>,
        );
      }

      const paySnap = await getDocs(collection(legacyDb, 'payments'));
      if (!paySnap.empty) {
        const payments: StorePayment[] = paySnap.docs.map((d) => {
          const x = d.data() as Record<string, unknown>;
          const rawStatus = String(x.status || 'a_vencer');
          const status: StorePayment['status'] =
            rawStatus === 'pago'
              ? 'pago'
              : rawStatus === 'atrasado'
                ? 'atrasado'
                : 'a_vencer';
          return {
            id: slugId(d.id, 'pay'),
            storeId: 'urca',
            description: String(x.description || x.title || 'Pagamento'),
            supplier: String(x.supplier || x.vendor || 'Fornecedor'),
            category: String(x.category || 'Operacional'),
            payer: x.paidBy ? String(x.paidBy) : x.payer ? String(x.payer) : undefined,
            paymentMethod: (x.paymentMethod as PaymentMethod) || 'PIX',
            receiptRef: x.receiptRef ? String(x.receiptRef) : undefined,
            dueDate: String(x.dueDate || now.slice(0, 10)),
            amount: Number(x.amount || 0),
            status,
            paidAt: x.paidAt ? String(x.paidAt) : undefined,
            notes: x.notes ? String(x.notes) : undefined,
            createdAt: String(x.createdAt || now),
            updatedAt: now,
          };
        });
        importedCounts.payments = await commitBatchDocs(
          'payments',
          payments as unknown as Array<{ id: string } & Record<string, unknown>>,
        );
      }

      const periodsSnap = await getDocs(collection(legacyDb, 'inventory_periods'));
      if (!periodsSnap.empty) {
        const periods: InventoryPeriodRecord[] = periodsSnap.docs.map((d) => {
          const x = d.data() as Record<string, unknown>;
          const month = String(x.monthKey || x.month || now.slice(0, 7));
          return {
            id: `urca_${month}`,
            storeId: 'urca',
            month,
            baseDate: String(x.baseDate || `${month}-01`),
            currentDate: String(x.currentDate || now.slice(0, 10)),
            baseValidated: Boolean(x.baseValidated),
            currentValidated: Boolean(x.currentValidated),
            status:
              (x.status as InventoryPeriodRecord['status']) || 'rascunho',
            submittedAt: x.submittedAt ? String(x.submittedAt) : undefined,
            reviewedAt: x.reviewedAt ? String(x.reviewedAt) : undefined,
            reviewedBy: x.reviewedBy ? String(x.reviewedBy) : undefined,
            rejectionReason: x.rejectionReason
              ? String(x.rejectionReason)
              : undefined,
            updatedAt: now,
          };
        });
        importedCounts.inventory_periods = await commitBatchDocs(
          'inventory_periods',
          periods as unknown as Array<{ id: string } & Record<string, unknown>>,
        );
      }

      const invSnap = await getDocs(collection(legacyDb, 'inventory_items'));
      if (!invSnap.empty) {
        const items: InventoryItemRecord[] = invSnap.docs.map((d, idx) => {
          const x = d.data() as Record<string, unknown>;
          const month = String(x.monthKey || x.month || now.slice(0, 7));
          return {
            id: slugId(d.id, 'inv_item'),
            storeId: 'urca',
            periodId: `urca_${month}`,
            name: String(x.name || 'Item'),
            category: String(x.category || 'Geral'),
            unit: String(x.unit || 'kg'),
            systemStock: Number(x.baseQty ?? x.systemStock ?? x.expectedQty ?? 0),
            countedStock: Number(x.currentQty ?? x.countedStock ?? x.countedQty ?? 0),
            unitCost: Number(x.unitCost || 0),
            minStock: Number(x.minStock || 2),
            month,
            status: 'aberto',
            notes: x.notes ? String(x.notes) : undefined,
            sortOrder: Number(x.sortOrder || idx + 1),
            updatedAt: now,
          };
        });
        importedCounts.inventory_items = await commitBatchDocs(
          'inventory_items',
          items as unknown as Array<{ id: string } & Record<string, unknown>>,
        );
      }

      const valSnap = await getDocs(collection(legacyDb, 'stock_valuation_items'));
      if (!valSnap.empty) {
        const vals: StockValuationItemRecord[] = valSnap.docs.map((d, idx) => {
          const x = d.data() as Record<string, unknown>;
          return {
            id: slugId(d.id, 'val'),
            storeId: 'urca',
            referenceDate: String(x.referenceDate || now.slice(0, 10)),
            name: String(x.name || 'Item'),
            category: String(x.category || 'Geral'),
            unit: (x.unit as StockValuationItemRecord['unit']) || 'kg',
            unitCost: Number(x.unitCost || 0),
            stockQty: Number(x.stockQty || 0),
            sortOrder: Number(x.sortOrder || idx + 1),
            updatedAt: now,
          };
        });
        importedCounts.stock_valuations = await commitBatchDocs(
          'stock_valuations',
          vals as unknown as Array<{ id: string } & Record<string, unknown>>,
        );
      }
    } else if (source.id === 'gestao-crepelocks') {
      const revStoresSnap = await getDocs(collection(legacyDb, 'revenueStores'));
      if (!revStoresSnap.empty) {
        const stores: StoreUnit[] = revStoresSnap.docs.map((d) => {
          const x = d.data() as Record<string, unknown>;
          const cleanId = slugId(d.id.replace(/^rev_/, ''), 'store');
          return {
            id: cleanId,
            name: String(x.name || d.id),
            tag: String(x.code || cleanId.slice(0, 3).toUpperCase()),
            city: String(x.city || 'Rio de Janeiro'),
            type: (x.classification as StoreUnit['type']) || 'filial',
            active: x.status !== 'encerrada' && x.status !== 'inactive',
            cmvTargetPct: 30,
            closedYear: x.closedYear ? Number(x.closedYear) : null,
            sortOrder: x.sortOrder ? Number(x.sortOrder) : undefined,
            description: String(x.notes || ''),
            createdAt: now,
            updatedAt: now,
          };
        });
        importedCounts.stores = await commitBatchDocs(
          'stores',
          stores as unknown as Array<{ id: string } & Record<string, unknown>>,
        );
      }

      const revSnap = await getDocs(collection(legacyDb, 'revenueEntries'));
      if (!revSnap.empty) {
        const entries: MonthlySalesRecord[] = revSnap.docs.map((d) => {
          const x = d.data() as Record<string, unknown>;
          const storeId = slugId(String(x.storeId || 'urca').replace(/^rev_/, ''), 'store');
          const month = String(x.yearMonth || now.slice(0, 7));
          return {
            id: `${storeId}_${month}`,
            storeId,
            month,
            storeSales: Number(x.storeRevenue || 0),
            ifoodSales: Number(x.ifoodRevenue || 0),
            storeOrders: Number(x.storeOrders || 0),
            ifoodOrders: Number(x.ifoodOrders || 0),
            updatedAt: now,
          };
        });
        importedCounts.monthly_sales = await commitBatchDocs(
          'monthly_sales',
          entries as unknown as Array<{ id: string } & Record<string, unknown>>,
        );
      }

      const ingSnap = await getDocs(collection(legacyDb, 'ingredients'));
      if (!ingSnap.empty) {
        const ings: IngredientRecord[] = ingSnap.docs.map((d) => {
          const x = d.data() as Record<string, unknown>;
          const unit = String(x.unit || 'kg');
          const prices = (x.prices as Record<string, number>) || {};
          const latestMonth = Object.keys(prices).sort().pop();
          const latestCost = latestMonth ? Number(prices[latestMonth] || 0) : Number(x.baseCost || 0);
          return {
            id: slugId(d.id, 'ing'),
            sku: x.sku ? String(x.sku) : undefined,
            name: String(x.name || 'Insumo'),
            category: String(x.categoryName || x.category || 'Geral'),
            unit,
            costPerKg: latestCost,
            cost:
              unit === 'un' || unit === 'und' || unit === 'ml'
                ? latestCost
                : Number((latestCost / 1000).toFixed(6)),
            alertThresholdPct: x.alertThresholdPct ? Number(x.alertThresholdPct) : undefined,
            supplier: String(x.supplier || ''),
            prices,
            updatedAt: now,
          };
        });
        importedCounts.ingredients = await commitBatchDocs(
          'ingredients',
          ings as unknown as Array<{ id: string } & Record<string, unknown>>,
        );
      }

      const catSnap = await getDocs(collection(legacyDb, 'categories'));
      if (!catSnap.empty) {
        const cats: CmvCategoryRecord[] = catSnap.docs.map((d) => {
          const x = d.data() as Record<string, unknown>;
          return {
            id: slugId(`cat_${d.id}`, 'cat'),
            name: String(x.name || d.id),
            type: 'ingredient',
            alertThresholdPct: Number(x.alert_threshold_pct || 5.5),
            sortOrder: Number(x.sort_order || 1),
            updatedAt: now,
          };
        });
        importedCounts.cmv_categories = await commitBatchDocs(
          'cmv_categories',
          cats as unknown as Array<{ id: string } & Record<string, unknown>>,
        );
      }
    }

    await writeAuditLog({
      actorEmail,
      actorName,
      module: 'governance',
      action: 'MIGRACAO_BANCO_LEGADO',
      entityType: 'Migração',
      entityName: source.label,
      details: JSON.stringify(importedCounts),
    });

    return { sourceLabel: source.label, ok: true, importedCounts };
  } catch (error) {
    return {
      sourceLabel: source.label,
      ok: false,
      importedCounts,
      error:
        error instanceof Error
          ? error.message
          : 'Permissão negada ou banco legado offline. Use a importação por arquivo JSON/Excel como alternativa.',
    };
  }
}

export async function importBackupJsonFile(
  file: File,
  actorEmail: string,
  actorName: string,
  existingSnapshot?: UnifiedCollectionsSnapshot,
): Promise<Record<string, number>> {
  const emptySnapshot: UnifiedCollectionsSnapshot = {
    stores: [],
    invoices: [],
    monthlySales: [],
    ingredients: [],
    subRecipes: [],
    products: [],
    cmvSettings: DEFAULT_CMV_SETTINGS,
    cmvCategories: [],
    tasks: [],
    payments: [],
    inventoryPeriods: [],
    inventoryItems: [],
    stockValuations: [],
    users: [],
    invites: [],
    auditLogs: [],
  };
  const preview = await inspectBackupFile(
    file,
    existingSnapshot || emptySnapshot,
    actorEmail,
  );
  const selected = new Set(preview.collections.map((c) => c.collection));
  const res = await commitInspectedBackup(preview, selected, {}, actorEmail, actorName);
  return res.importedCounts;
}

export function parseInvoicesSpreadsheetPreview(
  rows: Array<Record<string, unknown>>,
  defaultStoreId: string,
  actorEmail: string,
): InvoiceRecord[] {
  const now = new Date().toISOString();
  return rows
    .filter((r) => Object.keys(r).length > 0)
    .map((r, i) => {
      const supplier = String(
        r.Fornecedor || r.supplierName || r.fornecedor || r.FORNECEDOR || `Fornecedor ${i + 1}`,
      );
      const amount = parsePtBrNumber(r.Valor ?? r.amount ?? r.valor ?? r.VALOR, 0);
      const statusRaw = String(r.Status || r.status || 'a_pagar').toLowerCase();
      const status: InvoiceRecord['status'] =
        statusRaw.includes('pag') && !statusRaw.includes('a ')
          ? 'pago'
          : statusRaw.includes('venc')
            ? 'vencido'
            : 'a_pagar';
      return {
        id: `imp_inv_${Date.now()}_${i}`,
        storeId: String(r.Loja || r.storeId || defaultStoreId),
        invoiceCode: String(r.Nota || r.invoiceCode || r.codigo || ''),
        supplierName: supplier,
        category: String(r.Categoria || r.category || 'Insumos'),
        entryDate: normalizeDateStr(r.Entrada ?? r.entryDate, now),
        dueDate: normalizeDateStr(r.Vencimento ?? r.dueDate, now),
        amount,
        barcode: String(r.CodigoBarras || r.barcode || ''),
        status,
        createdAt: now,
        updatedAt: now,
        createdBy: actorEmail,
      };
    });
}

export async function importInvoicesSpreadsheet(
  file: File,
  defaultStoreId: string,
  actorEmail: string,
  actorName: string,
): Promise<number> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf);
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
  const invoices = parseInvoicesSpreadsheetPreview(rows, defaultStoreId, actorEmail);

  const count = await commitBatchDocs(
    'invoices',
    invoices as unknown as Array<{ id: string } & Record<string, unknown>>,
  );
  await writeAuditLog({
    actorEmail,
    actorName,
    module: 'invoices',
    action: 'IMPORTACAO_PLANILHA_NOTAS',
    entityType: 'Notas Fiscais',
    entityName: file.name,
    details: `${count} notas importadas via planilha.`,
    storeId: defaultStoreId,
  });
  return count;
}

export async function importRevenueSpreadsheet(
  file: File,
  stores: StoreUnit[],
  actorEmail: string,
  actorName: string,
): Promise<number> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf);
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
  const now = new Date().toISOString();

  const entries: MonthlySalesRecord[] = [];
  for (const r of rows) {
    const storeId = resolveStoreIdHint(
      r.Loja ?? r.storeName ?? r.storeId ?? '',
      stores,
      stores[0]?.id || 'urca',
    );
    const month = normalizeMonthStr(r.Mes ?? r.yearMonth ?? r.month ?? '', '');
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    entries.push({
      id: `${storeId}_${month}`,
      storeId,
      month,
      storeSales: parsePtBrNumber(r.VendasLoja ?? r.storeRevenue ?? r.storeSales, 0),
      ifoodSales: parsePtBrNumber(r.VendasIfood ?? r.ifoodRevenue ?? r.ifoodSales, 0),
      storeOrders: parsePtBrNumber(r.PedidosLoja ?? r.storeOrders, 0),
      ifoodOrders: parsePtBrNumber(r.PedidosIfood ?? r.ifoodOrders, 0),
      updatedAt: now,
    });
  }

  const count = await commitBatchDocs(
    'monthly_sales',
    entries as unknown as Array<{ id: string } & Record<string, unknown>>,
  );
  await writeAuditLog({
    actorEmail,
    actorName,
    module: 'executive',
    action: 'IMPORTACAO_PLANILHA_FATURAMENTO',
    entityType: 'Faturamento',
    entityName: file.name,
    details: `${count} registros mensais importados.`,
  });
  return count;
}

export async function mergeDuplicateStore(
  sourceStoreId: string,
  targetStoreId: string,
  snapshot: UnifiedCollectionsSnapshot,
  actorEmail: string,
  actorName: string,
): Promise<{ movedRecords: number }> {
  if (!sourceStoreId || !targetStoreId || sourceStoreId === targetStoreId) {
    throw new Error('Selecione uma loja de destino diferente da loja de origem.');
  }

  const now = new Date().toISOString();
  let movedRecords = 0;

  const invoicesToMove = snapshot.invoices
    .filter((i) => i.storeId === sourceStoreId)
    .map((i) => ({ ...i, storeId: targetStoreId, updatedAt: now }));
  if (invoicesToMove.length > 0) {
    await commitBatchDocs(
      'invoices',
      invoicesToMove as unknown as Array<{ id: string } & Record<string, unknown>>,
    );
    movedRecords += invoicesToMove.length;
  }

  const targetSalesByMonth = new Map(
    snapshot.monthlySales
      .filter((m) => m.storeId === targetStoreId)
      .map((m) => [m.month, m]),
  );
  const sourceSales = snapshot.monthlySales.filter((m) => m.storeId === sourceStoreId);
  if (sourceSales.length > 0) {
    const salesToUpsert = sourceSales.map((m) => {
      const existingTarget = targetSalesByMonth.get(m.month);
      return {
        id: `${targetStoreId}_${m.month}`,
        storeId: targetStoreId,
        month: m.month,
        storeSales: existingTarget && existingTarget.storeSales > 0 ? existingTarget.storeSales : m.storeSales,
        ifoodSales: existingTarget && existingTarget.ifoodSales > 0 ? existingTarget.ifoodSales : m.ifoodSales,
        storeOrders: existingTarget?.storeOrders ?? m.storeOrders ?? 0,
        ifoodOrders: existingTarget?.ifoodOrders ?? m.ifoodOrders ?? 0,
        updatedAt: now,
      };
    });
    await commitBatchDocs(
      'monthly_sales',
      salesToUpsert as unknown as Array<{ id: string } & Record<string, unknown>>,
    );
    for (const s of sourceSales) {
      await deleteDocRecord('monthly_sales', s.id);
    }
    movedRecords += sourceSales.length;
  }

  const tasksToMove = snapshot.tasks
    .filter((t) => t.storeId === sourceStoreId)
    .map((t) => ({ ...t, storeId: targetStoreId, updatedAt: now }));
  if (tasksToMove.length > 0) {
    await commitBatchDocs(
      'tasks',
      tasksToMove as unknown as Array<{ id: string } & Record<string, unknown>>,
    );
    movedRecords += tasksToMove.length;
  }

  const paymentsToMove = snapshot.payments
    .filter((p) => p.storeId === sourceStoreId)
    .map((p) => ({ ...p, storeId: targetStoreId, updatedAt: now }));
  if (paymentsToMove.length > 0) {
    await commitBatchDocs(
      'payments',
      paymentsToMove as unknown as Array<{ id: string } & Record<string, unknown>>,
    );
    movedRecords += paymentsToMove.length;
  }

  const targetPeriodsByMonth = new Set(
    snapshot.inventoryPeriods
      .filter((p) => p.storeId === targetStoreId)
      .map((p) => p.month),
  );
  const sourcePeriods = snapshot.inventoryPeriods.filter((p) => p.storeId === sourceStoreId);
  if (sourcePeriods.length > 0) {
    const periodsToUpsert = sourcePeriods
      .filter((p) => !targetPeriodsByMonth.has(p.month))
      .map((p) => ({
        ...p,
        id: `${targetStoreId}_${p.month}`,
        storeId: targetStoreId,
        updatedAt: now,
      }));
    if (periodsToUpsert.length > 0) {
      await commitBatchDocs(
        'inventory_periods',
        periodsToUpsert as unknown as Array<{ id: string } & Record<string, unknown>>,
      );
    }
    for (const p of sourcePeriods) {
      await deleteDocRecord('inventory_periods', p.id);
    }
    movedRecords += sourcePeriods.length;
  }

  const invItemsToMove = snapshot.inventoryItems
    .filter((it) => it.storeId === sourceStoreId)
    .map((it) => ({
      ...it,
      storeId: targetStoreId,
      periodId: `${targetStoreId}_${it.month}`,
      updatedAt: now,
    }));
  if (invItemsToMove.length > 0) {
    await commitBatchDocs(
      'inventory_items',
      invItemsToMove as unknown as Array<{ id: string } & Record<string, unknown>>,
    );
    movedRecords += invItemsToMove.length;
  }

  const valsToMove = snapshot.stockValuations
    .filter((v) => v.storeId === sourceStoreId)
    .map((v) => ({ ...v, storeId: targetStoreId, updatedAt: now }));
  if (valsToMove.length > 0) {
    await commitBatchDocs(
      'stock_valuations',
      valsToMove as unknown as Array<{ id: string } & Record<string, unknown>>,
    );
    movedRecords += valsToMove.length;
  }

  const srcStoreName = snapshot.stores.find((s) => s.id === sourceStoreId)?.name || sourceStoreId;
  const tgtStoreName = snapshot.stores.find((s) => s.id === targetStoreId)?.name || targetStoreId;

  await deleteDocRecord('stores', sourceStoreId, {
    actorEmail,
    actorName,
    module: 'governance',
    action: 'LOJA_MESCLADA',
    entityType: 'Loja',
    entityName: `${srcStoreName} -> ${tgtStoreName}`,
    details: `${movedRecords} registros transferidos de "${sourceStoreId}" para "${targetStoreId}" e loja duplicada excluída.`,
    storeId: targetStoreId,
  });

  return { movedRecords };
}

