import rawIngredients from '../data/generated_ingredients.json';
import rawSubRecipes from '../data/generated_subrecipes.json';
import rawProducts from '../data/generated_products.json';
import {
  buildHistoricalSeries,
  CATEGORY_SEEDS,
  RAW_OFFICIAL_CATALOG,
} from '../data/quotesSeedData';
import { RESTAURANT_INVENTORY_SEED } from '../data/restaurantInventorySeed';
import { REVENUE_ENTRY_SEEDS, REVENUE_STORE_SEEDS } from '../data/revenueSeedData';
import {
  type ChecklistTask,
  type CmvCategoryRecord,
  type CmvSettingsRecord,
  type IngredientRecord,
  type InventoryItemRecord,
  type InventoryPeriodRecord,
  type InvoiceRecord,
  type MonthlySalesRecord,
  type ProductRecipeRecord,
  type StockValuationItemRecord,
  type StorePayment,
  type StoreUnit,
  type SubRecipeRecord,
} from '../types/unified';

const nowIso = () => new Date().toISOString();

const slugId = (raw: string) =>
  raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 64);

const STORE_TAG_MAP: Record<string, string> = {
  americas: 'AME',
  botafogo: 'BTF',
  boulevard: 'BLV',
  barra: 'BAR',
  urca: 'URC',
  carioca: 'CAR',
  metropolitano: 'MET',
};

export const DEFAULT_STORES_SEED: StoreUnit[] = REVENUE_STORE_SEEDS.map((s) => {
  const cleanId = s.id.replace(/^rev_/, '');
  return {
    id: cleanId,
    name: `Loja ${s.name}`,
    tag: STORE_TAG_MAP[cleanId] || cleanId.slice(0, 3).toUpperCase(),
    city: 'Rio de Janeiro',
    type: s.classification,
    active: s.status === 'ativa',
    cmvTargetPct: 30,
    closedYear: s.closedYear,
    sortOrder: s.sortOrder,
    description: s.notes,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
});

export const DEFAULT_CMV_SETTINGS: CmvSettingsRecord = {
  id: 'global',
  roundingRule: 'half',
  kitViagemCost: 0.81,
  embalagemLojaCost: 0.27,
  embalagemExpressCost: 0.27,
  cards: {
    delivery: {
      id: 'card_del',
      key: 'delivery',
      title: 'Markup Delivery Padrão (iFood)',
      usageNote: 'Regra principal para precificação sugerida no canal Delivery / iFood.',
      ifoodCom: 21,
      trans: 2.8,
      tax: 4,
      gift: 0,
      profit: 33.5,
      storeInc: 17,
      despesasTotais: 78.3,
      markupDivisor: 4.61,
    },
    store: {
      id: 'card_store',
      key: 'store',
      title: 'Markup Loja Física Padrão',
      usageNote: 'Regra principal para precificação sugerida no Salão, Balcão e Express.',
      ifoodCom: 41,
      trans: 2.5,
      tax: 11,
      gift: 0,
      profit: 21.5,
      storeInc: 0,
      despesasTotais: 76.0,
      markupDivisor: 4.17,
    },
    promo1: {
      id: 'card_promo1',
      key: 'promo1',
      title: 'Campanha Promocional Delivery',
      usageNote: 'Usado em combos ou itens promocionais no Delivery com margem reduzida.',
      ifoodCom: 21,
      trans: 2.8,
      tax: 4,
      gift: 5,
      profit: 22.2,
      storeInc: 10,
      despesasTotais: 65.0,
      markupDivisor: 2.86,
    },
    promo2: {
      id: 'card_promo2',
      key: 'promo2',
      title: 'Combo Balcão / Fidelidade',
      usageNote: 'Usado em combos ou promoções de balcão na Loja Física.',
      ifoodCom: 35,
      trans: 2.5,
      tax: 11,
      gift: 2,
      profit: 19.5,
      storeInc: 0,
      despesasTotais: 70.0,
      markupDivisor: 3.33,
    },
  },
  updatedAt: '2026-01-01T00:00:00.000Z',
};

export function getCatalogIngredientsSeed(): IngredientRecord[] {
  const ts = nowIso();
  const thresholdByCat = new Map(
    CATEGORY_SEEDS.map((c) => [c.name.toLowerCase(), c.alertThresholdPct]),
  );

  // Merge Crepelocks-CMV generated ingredients with Gestao-Crepelocks 114 official 12-month quote series
  const byName = new Map<string, IngredientRecord>();

  for (const row of rawIngredients as Array<Record<string, unknown>>) {
    const name = String(row.name || '');
    byName.set(name.trim().toLowerCase(), {
      id: String(row.id),
      name,
      category: String(row.category || 'Geral'),
      unit: String(row.unit || 'kg'),
      costPerKg: Number(row.costPerKg || 0),
      cost: Number(row.cost || 0),
      lossFactor: Number(row.lossFactor || 0),
      currentStock: Number(row.currentStock || 0),
      minStock: Number(row.minStock || 2),
      supplier: String(row.supplier || ''),
      prices: {},
      updatedAt: ts,
    });
  }

  RAW_OFFICIAL_CATALOG.forEach(([cat, name, baseCost, unit, annualDrift, momJump], idx) => {
    const key = name.trim().toLowerCase();
    const existing = byName.get(key);
    const prices =
      baseCost !== null && baseCost > 0
        ? buildHistoricalSeries(baseCost, annualDrift, momJump, idx)
        : {};
    const costPerKg = baseCost !== null ? baseCost : existing?.costPerKg || 0;
    const normUnit = unit.trim().toLowerCase();
    const baseCostUnit =
      normUnit === 'kg' || normUnit === 'l'
        ? Number((costPerKg / 1000).toFixed(6))
        : costPerKg;

    if (existing) {
      const keepExistingPrice = existing.costPerKg > 0;
      byName.set(key, {
        ...existing,
        sku: `INS-${String(idx + 1).padStart(3, '0')}`,
        alertThresholdPct: thresholdByCat.get(cat.toLowerCase()) || 5.5,
        prices,
        costPerKg: keepExistingPrice ? existing.costPerKg : costPerKg,
        cost: keepExistingPrice ? existing.cost : baseCostUnit,
      });
    } else {
      byName.set(key, {
        id: `ing_off_${slugId(cat)}_${slugId(name)}_${idx}`,
        sku: `INS-${String(idx + 1).padStart(3, '0')}`,
        name,
        category: cat,
        unit,
        costPerKg,
        cost: baseCostUnit,
        lossFactor: 0,
        alertThresholdPct: thresholdByCat.get(cat.toLowerCase()) || 5.5,
        currentStock: 0,
        minStock: 2,
        supplier: '',
        prices,
        updatedAt: ts,
      });
    }
  });

  return Array.from(byName.values());
}

export function getCatalogCategoriesSeed(): CmvCategoryRecord[] {
  const ts = nowIso();
  const ingCats: CmvCategoryRecord[] = CATEGORY_SEEDS.map((c) => ({
    id: `cat_ing_${c.id}`,
    name: c.name,
    type: 'ingredient',
    alertThresholdPct: c.alertThresholdPct,
    sortOrder: c.sortOrder,
    updatedAt: ts,
  }));
  const prodCatNames = Array.from(
    new Set((rawProducts as Array<Record<string, unknown>>).map((p) => String(p.category || 'Classicos'))),
  );
  const prodCats: CmvCategoryRecord[] = prodCatNames.map((name, idx) => ({
    id: `cat_prod_${slugId(name)}`,
    name,
    type: 'product',
    sortOrder: idx + 1,
    updatedAt: ts,
  }));
  return [...ingCats, ...prodCats];
}

export function getCatalogSubRecipesSeed(): SubRecipeRecord[] {
  const ts = nowIso();
  return (rawSubRecipes as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    name: String(row.name),
    category: String(row.category || 'Preparos Base'),
    unit: String(row.unit || 'g'),
    rendimento: Number(row.rendimento || 1),
    totalCost: Number(row.totalCost || 0),
    costPerUnit: Number(row.costPerUnit || 0),
    items: Array.isArray(row.items)
      ? (row.items as SubRecipeRecord['items'])
      : [],
    updatedAt: ts,
  }));
}

export function getCatalogProductsSeed(): ProductRecipeRecord[] {
  const ts = nowIso();
  return (rawProducts as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    name: String(row.name),
    classification: String(row.classification || 'Crepe'),
    category: String(row.category || 'Classicos'),
    items: Array.isArray(row.items) ? (row.items as ProductRecipeRecord['items']) : [],
    packagingItems: Array.isArray(row.packagingItems)
      ? (row.packagingItems as ProductRecipeRecord['packagingItems'])
      : [],
    storePrice: Number(row.storePrice || 0),
    ifoodPrice: Number(row.ifoodPrice || 0),
    targetMarkup: Number(row.targetMarkup || 4.17),
    updatedAt: ts,
  }));
}

export function getUrcaStarterChecklist(): ChecklistTask[] {
  const ts = nowIso();
  const today = ts.slice(0, 10);
  return [
    {
      id: 'task_urca_abertura_1',
      storeId: 'urca',
      title: 'Conferir temperatura de geladeiras e freezers da cozinha',
      category: 'Operacional',
      status: 'pendente',
      priority: 'alta',
      dueDate: today,
      assignee: 'Gerente de Turno',
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'task_urca_estoque_1',
      storeId: 'urca',
      title: 'Validar validade de proteínas e queijos porcionados',
      category: 'Estoque & Inventário',
      status: 'pendente',
      priority: 'urgente',
      dueDate: today,
      assignee: 'Cozinha',
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'task_urca_pdv_1',
      storeId: 'urca',
      title: 'Conferir abertura de caixa e integração iFood / PDV',
      category: 'Sistemas & PDV',
      status: 'em_andamento',
      priority: 'media',
      dueDate: today,
      assignee: 'Caixa',
      createdAt: ts,
      updatedAt: ts,
    },
  ];
}

export function getUrcaStarterInventoryPeriod(
  storeId: string,
  month: string,
): InventoryPeriodRecord {
  const ts = nowIso();
  return {
    id: `${storeId}_${month}`,
    storeId,
    month,
    baseDate: `${month}-01`,
    currentDate: ts.slice(0, 10),
    baseValidated: true,
    currentValidated: false,
    status: 'rascunho',
    updatedAt: ts,
  };
}

export function getUrcaStarterInventory(
  month: string,
  storeId = 'urca',
): InventoryItemRecord[] {
  const ts = nowIso();
  const priceByName = new Map(
    RAW_OFFICIAL_CATALOG.map((r) => [r[1].trim().toLowerCase(), r[2] ?? 0]),
  );

  return RESTAURANT_INVENTORY_SEED.map((item, idx) => {
    const unitCost = priceByName.get(item.name.trim().toLowerCase()) || 0;
    return {
      id: `inv_${storeId}_${month}_${idx}`,
      storeId,
      periodId: `${storeId}_${month}`,
      name: item.name,
      category: item.category,
      unit: item.unit,
      systemStock: 0,
      countedStock: 0,
      unitCost,
      minStock: 2,
      month,
      status: 'aberto',
      sortOrder: idx + 1,
      updatedAt: ts,
    };
  });
}

export function getStarterStockValuationSeed(
  storeId = 'urca',
): StockValuationItemRecord[] {
  const ts = nowIso();
  const today = ts.slice(0, 10);
  const priceByName = new Map(
    RAW_OFFICIAL_CATALOG.map((r) => [r[1].trim().toLowerCase(), r[2] ?? 0]),
  );

  return RESTAURANT_INVENTORY_SEED.map((item, idx) => {
    const rawUnit = item.unit.toLowerCase();
    const unit: StockValuationItemRecord['unit'] =
      rawUnit === 'kg' ? 'kg' : rawUnit === 'gr' || rawUnit === 'g' ? 'gr' : 'un';
    return {
      id: `val_${storeId}_${idx}`,
      storeId,
      referenceDate: today,
      name: item.name,
      category: item.category,
      unit,
      unitCost: priceByName.get(item.name.trim().toLowerCase()) || 0,
      stockQty: 0,
      sortOrder: idx + 1,
      updatedAt: ts,
    };
  });
}

export function getStarterInvoicesSeed(): InvoiceRecord[] {
  const ts = nowIso();
  const month = ts.slice(0, 7);
  return [
    {
      id: 'inv_seed_1',
      storeId: 'urca',
      invoiceCode: 'NF-004821',
      supplierName: 'Distribuidora Rio Frios',
      category: 'Proteínas & Queijos',
      entryDate: `${month}-03`,
      dueDate: `${month}-15`,
      amount: 2480.5,
      barcode: '341917900101043510047910201500082910700248050',
      status: 'a_pagar',
      createdAt: ts,
      updatedAt: ts,
      createdBy: 'sistema',
    },
    {
      id: 'inv_seed_2',
      storeId: 'botafogo',
      invoiceCode: 'NF-004839',
      supplierName: 'Atacadão Embalagens RJ',
      category: 'Embalagens',
      entryDate: `${month}-04`,
      dueDate: `${month}-12`,
      amount: 980.0,
      paidAmount: 980.0,
      paidAt: `${month}-10`,
      barcode: '2379338128600000000030000000040018910000098000',
      status: 'pago',
      createdAt: ts,
      updatedAt: ts,
      createdBy: 'sistema',
    },
  ];
}

export function getStarterMonthlySalesSeed(): MonthlySalesRecord[] {
  const ts = nowIso();
  return REVENUE_ENTRY_SEEDS.map((e) => {
    const cleanStoreId = e.storeId.replace(/^rev_/, '');
    return {
      id: `${cleanStoreId}_${e.yearMonth}`,
      storeId: cleanStoreId,
      month: e.yearMonth,
      storeSales: e.storeRevenue,
      ifoodSales: e.ifoodRevenue,
      storeOrders: e.storeOrders,
      ifoodOrders: e.ifoodOrders,
      updatedAt: ts,
    };
  });
}

export function getStarterPaymentsSeed(): StorePayment[] {
  const ts = nowIso();
  const month = ts.slice(0, 7);
  return [
    {
      id: 'pay_urca_energia',
      storeId: 'urca',
      description: 'Energia Elétrica — Unidade Urca',
      supplier: 'Light S.A.',
      category: 'Serviços & Sistemas',
      payer: 'Empresa Creps Urca',
      paymentMethod: 'PIX',
      dueDate: `${month}-20`,
      amount: 1850.0,
      status: 'a_vencer',
      createdAt: ts,
      updatedAt: ts,
    },
  ];
}
