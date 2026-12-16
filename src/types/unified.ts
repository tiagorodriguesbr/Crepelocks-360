export type UserRole = 'socio' | 'diretor' | 'franqueado' | 'gerente' | 'operador';

export type PermissionLevel = 'none' | 'view' | 'edit' | 'admin';

export type ModuleId =
  | 'executive'
  | 'invoices'
  | 'store_ops'
  | 'cmv'
  | 'governance';

export type ModulePermissionMap = Record<ModuleId, PermissionLevel>;

export const MODULE_DEFINITIONS: Array<{
  id: ModuleId;
  label: string;
  description: string;
}> = [
  {
    id: 'executive',
    label: 'Gestão Crepelocks',
    description: 'Faturamento mensal, desempenho por unidade e planilha de custos.',
  },
  {
    id: 'invoices',
    label: 'Contas a Pagar',
    description: 'Planilha fiscal por loja, leitor de boletos e controle de vencimentos.',
  },
  {
    id: 'store_ops',
    label: 'Gestão de Lojas',
    description: 'Operação por unidade: visão geral, checklist, pagamentos, inventário, compra de estoque e auditoria.',
  },
  {
    id: 'cmv',
    label: 'Crepelocks Precificação',
    description: 'Precificação Delivery, Loja e Express, markup, fichas técnicas e insumos.',
  },
  {
    id: 'governance',
    label: 'Administração & Rede',
    description: 'Gestão de lojas, usuários, permissões, importador e auditoria.',
  },
];

export const ROLE_LABELS: Record<UserRole, string> = {
  socio: 'Sócio',
  diretor: 'Diretor',
  franqueado: 'Franqueado',
  gerente: 'Gerente',
  operador: 'Operador',
};

export const PERMISSION_LEVEL_LABELS: Record<PermissionLevel, string> = {
  none: 'Oculto',
  view: 'Visualizar',
  edit: 'Editar',
  admin: 'Total no Módulo',
};

export const DEFAULT_FRANCHISEE_PERMISSIONS: ModulePermissionMap = {
  executive: 'view',
  invoices: 'edit',
  store_ops: 'edit',
  cmv: 'view',
  governance: 'none',
};

export const FULL_ADMIN_PERMISSIONS: ModulePermissionMap = {
  executive: 'admin',
  invoices: 'admin',
  store_ops: 'admin',
  cmv: 'admin',
  governance: 'admin',
};

export interface UserProfile {
  uid: string;
  email: string;
  name: string;
  role: UserRole;
  active: boolean;
  fullAccessEnabled: boolean;
  allStores: boolean;
  allowedStoreIds: string[];
  modulePermissions: ModulePermissionMap;
  inviteId?: string;
  photoURL?: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

export interface UserInvite {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  active: boolean;
  fullAccessEnabled: boolean;
  allStores: boolean;
  allowedStoreIds: string[];
  modulePermissions: ModulePermissionMap;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

export type StoreType = 'matriz' | 'filial' | 'franquia';

export interface StoreUnit {
  id: string;
  name: string;
  tag: string;
  city: string;
  type: StoreType;
  active: boolean;
  cmvTargetPct: number;
  closedYear?: number | null;
  sortOrder?: number;
  revenueIncluded?: boolean;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export type InvoiceStatus = 'a_pagar' | 'pago' | 'vencido';

export interface InvoiceRecord {
  id: string;
  storeId: string;
  invoiceCode: string;
  supplierName: string;
  category: string;
  entryDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  amount: number;
  paidAmount?: number;
  barcode: string;
  status: InvoiceStatus;
  paidAt?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

export interface MonthlySalesRecord {
  id: string; // `${storeId}_${month}`
  storeId: string;
  month: string; // YYYY-MM
  storeSales: number;
  ifoodSales: number;
  storeOrders: number;
  ifoodOrders: number;
  updatedAt: string;
}

export interface IngredientRecord {
  id: string;
  sku?: string;
  name: string;
  category: string;
  unit: string;
  costPerKg: number;
  cost: number; // cost per base unit (g, ml, un)
  packageWeight?: number;
  packageCost?: number;
  lossFactor?: number;
  alertThresholdPct?: number;
  currentStock?: number;
  minStock?: number;
  supplier?: string;
  prices?: Record<string, number>; // YYYY-MM -> historical quoted price
  storeCostManual?: number | null;
  storeCostOverrides?: Record<string, number>;
  updatedAt: string;
}

export interface SubRecipeItemRecord {
  ingredientId?: string;
  ingredientName: string;
  unit: string;
  quantity: number;
  cost: number;
}

export interface SubRecipeRecord {
  id: string;
  name: string;
  category: string;
  unit: string;
  pesoBruto?: number;
  perdaGrama?: number;
  perdaPercentual?: number;
  rendimento: number;
  totalCost: number;
  costPerUnit: number;
  items: SubRecipeItemRecord[];
  updatedAt: string;
}

export interface RecipeItemRecord {
  ingredientId?: string;
  ingredientName: string;
  weight: number;
  unit: string;
  cost: number;
  channel?: 'all' | 'loja' | 'delivery' | 'express';
  itemType?: 'ingredient' | 'subrecipe' | 'product';
  productId?: string;
}

export interface PackagingItemRecord {
  ingredientId?: string;
  name: string;
  cost: number;
  channel?: 'all' | 'loja' | 'delivery' | 'express';
}

export type MarkupCardKey = 'delivery' | 'store' | 'promo1' | 'promo2';

export interface ProductRecipeRecord {
  id: string;
  name: string;
  classification: string;
  category: string;
  items: RecipeItemRecord[];
  packagingItems: PackagingItemRecord[];
  storePrice: number;
  ifoodPrice: number;
  expressPrice?: number;
  targetMarkup: number;
  storeMarkupKey?: MarkupCardKey | 'custom';
  deliveryMarkupKey?: MarkupCardKey | 'custom';
  storeMarkupConfirmed?: boolean;
  deliveryMarkupConfirmed?: boolean;
  promoDiscountPct?: number;
  comboDiscountType?: 'pct' | 'brl';
  comboDiscountValue?: number;
  skipDefaultPackaging?: boolean;
  notes?: string;
  storeOverrides?: Record<string, { storePrice?: number; ifoodPrice?: number; expressPrice?: number }>;
  updatedAt: string;
}

export interface MarkupCardConfig {
  id: string;
  key: MarkupCardKey;
  title: string;
  usageNote?: string;
  confirmedAt?: string;
  confirmedBy?: string;
  ifoodCom: number;
  trans: number;
  tax: number;
  gift: number;
  profit: number;
  storeInc: number;
  despesasTotais: number;
  markupDivisor: number;
}

export interface CmvSettingsRecord {
  id: string; // 'global'
  roundingRule: 'half' | 'ceil' | 'exact';
  kitViagemCost: number;
  embalagemLojaCost: number;
  embalagemExpressCost?: number;
  cards: Record<MarkupCardKey, MarkupCardConfig>;
  updatedAt: string;
}

export interface CmvCategoryRecord {
  id: string;
  name: string;
  type: 'product' | 'ingredient' | 'inventory';
  alertThresholdPct?: number;
  sortOrder?: number;
  updatedAt: string;
}

export type TaskStatus = 'pendente' | 'em_andamento' | 'concluida';
export type TaskPriority = 'baixa' | 'media' | 'alta' | 'urgente';

export interface ChecklistTask {
  id: string;
  storeId: string;
  title: string;
  category: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string;
  assignee: string;
  notes?: string;
  completedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type PaymentStatus = 'a_vencer' | 'pago' | 'atrasado';
export type PaymentMethod =
  | 'PIX'
  | 'Cartão Corporativo'
  | 'Transferência'
  | 'Boleto'
  | 'Dinheiro';

export interface StorePayment {
  id: string;
  storeId: string;
  description: string;
  supplier: string;
  category: string;
  payer?: string;
  paymentMethod?: PaymentMethod;
  receiptRef?: string;
  dueDate: string;
  amount: number;
  status: PaymentStatus;
  paidAt?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export type InventoryPeriodStatus =
  | 'rascunho'
  | 'aguardando_validacao'
  | 'aprovado'
  | 'recusado';

export interface InventoryPeriodRecord {
  id: string; // `${storeId}_${month}`
  storeId: string;
  month: string; // YYYY-MM
  baseDate: string;
  currentDate: string;
  baseValidated: boolean;
  currentValidated: boolean;
  baseValidatedAt?: string;
  currentValidatedAt?: string;
  status: InventoryPeriodStatus;
  submittedAt?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  rejectionReason?: string;
  updatedAt: string;
}

export interface InventoryItemRecord {
  id: string;
  storeId: string;
  periodId?: string;
  name: string;
  category: string;
  unit: string;
  systemStock: number;
  countedStock: number;
  unitCost: number;
  minStock: number;
  month: string; // YYYY-MM
  status: 'aberto' | 'enviado' | 'validado';
  notes?: string;
  sortOrder?: number;
  updatedAt: string;
}

export interface StockValuationItemRecord {
  id: string;
  storeId: string;
  referenceDate: string;
  sheetTitle?: string;
  name: string;
  category: string;
  unit: 'kg' | 'gr' | 'un';
  unitCost: number;
  stockQty: number;
  sortOrder: number;
  updatedAt: string;
}

export interface AuditLogRecord {
  id: string;
  timestamp: string;
  actorEmail: string;
  actorName: string;
  module: ModuleId;
  action: string;
  entityType: string;
  entityName: string;
  details: string;
  storeId?: string;
}
