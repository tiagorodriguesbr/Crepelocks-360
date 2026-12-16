import {
  type CmvSettingsRecord,
  type IngredientRecord,
  type MarkupCardConfig,
  type MarkupCardKey,
  type ProductRecipeRecord,
  type RecipeItemRecord,
  type SubRecipeItemRecord,
  type SubRecipeRecord,
} from '../types/unified';

export function formatBRL(val: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(Number.isFinite(val) ? val : 0);
}

export function formatPct(val: number, decimals = 1): string {
  const safe = Number.isFinite(val) ? val : 0;
  return `${safe.toFixed(decimals).replace('.', ',')}%`;
}

export function formatMarkupX(val: number, decimals = 2): string {
  const safe = Number.isFinite(val) ? val : 0;
  return `${safe.toFixed(decimals).replace('.', ',')}x`;
}

export function normalizeIngredientKey(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

const RECIPE_ITEM_ALIASES: Record<string, string> = {
  'massa mega': 'massa liquida mega',
  'massa midi': 'massa liquida mega',
  'peito de peru': 'peito de peru defumado',
  'queijo minas': 'queijo minas frescal',
  minas: 'queijo minas frescal',
  presunto: 'presunto cozido',
  mucarela: 'mucarela especial',
  provolone: 'queijo provolone defumado',
  'parmesao ralado': 'queijo parmesao ralado',
  catupiry: 'catupiry original',
  frango: 'frango inteiro / peito',
  'frango desfiado': 'recheio de frango',
  'carne moida': 'carne moida de primeira',
  tomate: 'tomate fresco',
  alho: 'alho descascado',
  margarina: 'margarina culinaria 80% lipidios',
  azeite: 'azeite extra virgem',
  acucar: 'acucar refinado',
  sal: 'sal refinado',
  'farinha de trigo': 'farinha de trigo especial',
  tapioca: 'goma de tapioca pura',
  'milho verde': 'milho verde conserva',
};

const MASS_UNITS = new Set(['g', 'gr', 'grs', 'grama', 'gramas', 'kg', 'kilo', 'quilo']);
const VOL_UNITS = new Set(['ml', 'l', 'lt', 'lts', 'litro', 'litros']);
const DISCRETE_UNITS = new Set([
  'un',
  'und',
  'unid',
  'unidade',
  'unidades',
  'lata',
  'garrafa',
  'cx',
  'caixa',
  'pct',
  'pacote',
  'maco',
  'bag',
  'bisnaga',
  'sache',
  'pote',
  'frasco',
]);

function normalizeUnitToken(raw: string): string {
  const u = normalizeIngredientKey(raw || 'g');
  if (u === 'gr' || u === 'grs' || u === 'grama' || u === 'gramas') return 'g';
  if (u === 'kilo' || u === 'quilo') return 'kg';
  if (u === 'lt' || u === 'lts' || u === 'litro' || u === 'litros') return 'l';
  return u;
}

export function resolveRecipeUnitMultiplier(
  itemUnitRaw: string,
  sourceUnitRaw: string,
): number | null {
  const itemU = normalizeUnitToken(itemUnitRaw || 'g');
  const srcU = normalizeUnitToken(sourceUnitRaw || 'g');

  if (itemU === srcU) return 1;
  if (itemU === 'kg' && srcU === 'g') return 1000;
  if (itemU === 'g' && srcU === 'kg') return 0.001;
  if (itemU === 'l' && srcU === 'ml') return 1000;
  if (itemU === 'ml' && srcU === 'l') return 0.001;

  if (
    (MASS_UNITS.has(itemU) || VOL_UNITS.has(itemU)) &&
    (MASS_UNITS.has(srcU) || VOL_UNITS.has(srcU))
  ) {
    const itemLarge = itemU === 'kg' || itemU === 'l';
    const srcLarge = srcU === 'kg' || srcU === 'l';
    if (itemLarge === srcLarge) return 1;
    return itemLarge ? 1000 : 0.001;
  }

  if (DISCRETE_UNITS.has(itemU) && DISCRETE_UNITS.has(srcU)) return 1;

  return null;
}

export function getIngredientCostBasisUnit(ing: IngredientRecord): string {
  const u = normalizeIngredientKey(ing.unit);
  if (u === 'kg') return 'g';
  if (u === 'l' || u === 'lt') return 'ml';
  return ing.unit || 'un';
}

export interface LookupMaps {
  ingById: Map<string, IngredientRecord>;
  ingByKey: Map<string, IngredientRecord>;
  subById: Map<string, SubRecipeRecord>;
  subByKey: Map<string, SubRecipeRecord>;
}

export function buildCatalogLookupMaps(
  ingredients: IngredientRecord[],
  subRecipes: SubRecipeRecord[],
): LookupMaps {
  const ingById = new Map<string, IngredientRecord>();
  const ingByKey = new Map<string, IngredientRecord>();
  for (const ing of ingredients) {
    ingById.set(ing.id, ing);
    const k = normalizeIngredientKey(ing.name);
    if (!ingByKey.has(k)) ingByKey.set(k, ing);
  }

  const subById = new Map<string, SubRecipeRecord>();
  const subByKey = new Map<string, SubRecipeRecord>();
  for (const sub of subRecipes) {
    subById.set(sub.id, sub);
    const k = normalizeIngredientKey(sub.name);
    if (!subByKey.has(k)) subByKey.set(k, sub);
  }

  return { ingById, ingByKey, subById, subByKey };
}

export interface ResolvedLineCost {
  totalCost: number;
  unitCost: number;
  matchedType: 'subrecipe' | 'ingredient' | 'product' | 'fallback';
  matchedId?: string;
  matchedName?: string;
  lossFactorApplied: number;
}

export function resolveRecipeLineCost(
  params: {
    id?: string;
    name: string;
    quantity: number;
    unit: string;
    storedCost: number;
    itemType?: 'ingredient' | 'subrecipe' | 'product';
  },
  maps: LookupMaps,
  excludeSubId?: string,
): ResolvedLineCost {
  const { id, name, quantity, unit, storedCost, itemType } = params;
  const rawKey = normalizeIngredientKey(name);
  const aliasKey = RECIPE_ITEM_ALIASES[rawKey] || rawKey;

  const trySub = (): ResolvedLineCost | null => {
    const sub =
      (id ? maps.subById.get(id) : undefined) ||
      maps.subByKey.get(rawKey) ||
      maps.subByKey.get(aliasKey);
    if (!sub || sub.id === excludeSubId) return null;
    const mult = resolveRecipeUnitMultiplier(unit, sub.unit || 'g');
    if (mult === null) return null;
    const total = Number((quantity * mult * (sub.costPerUnit || 0)).toFixed(4));
    return {
      totalCost: Number(total.toFixed(2)),
      unitCost: sub.costPerUnit || 0,
      matchedType: 'subrecipe',
      matchedId: sub.id,
      matchedName: sub.name,
      lossFactorApplied: 0,
    };
  };

  const tryIng = (): ResolvedLineCost | null => {
    const ing =
      (id ? maps.ingById.get(id) : undefined) ||
      maps.ingByKey.get(aliasKey) ||
      maps.ingByKey.get(rawKey);
    if (!ing) return null;
    const basisUnit = getIngredientCostBasisUnit(ing);
    const mult = resolveRecipeUnitMultiplier(unit, basisUnit);
    if (mult === null) return null;
    const lossFactor = ing.lossFactor && ing.lossFactor > 0 ? ing.lossFactor : 0;
    const lossMult = 1 + lossFactor;
    const total = Number((quantity * mult * (ing.cost || 0) * lossMult).toFixed(4));
    return {
      totalCost: Number(total.toFixed(2)),
      unitCost: (ing.cost || 0) * lossMult,
      matchedType: 'ingredient',
      matchedId: ing.id,
      matchedName: ing.name,
      lossFactorApplied: lossFactor,
    };
  };

  if (itemType === 'ingredient') {
    const ingRes = tryIng();
    if (ingRes) return ingRes;
    const subRes = trySub();
    if (subRes) return subRes;
  } else {
    const subRes = trySub();
    if (subRes) return subRes;
    const ingRes = tryIng();
    if (ingRes) return ingRes;
  }

  return {
    totalCost: Number((storedCost || 0).toFixed(2)),
    unitCost: quantity > 0 ? Number(((storedCost || 0) / quantity).toFixed(6)) : 0,
    matchedType: 'fallback',
    lossFactorApplied: 0,
  };
}

export function calculateCardMarkup(
  card: Omit<MarkupCardConfig, 'despesasTotais' | 'markupDivisor'>,
): { despesasTotais: number; markupDivisor: number; opExpensesPct: number } {
  const opExpensesPct =
    (card.ifoodCom || 0) +
    (card.trans || 0) +
    (card.tax || 0) +
    (card.gift || 0) +
    (card.storeInc || 0);
  const despesasTotais = opExpensesPct + (card.profit || 0);
  const divisor = 100 - despesasTotais;
  const markupDivisor = divisor > 0 ? Number((100 / divisor).toFixed(2)) : 1;
  return {
    opExpensesPct: Number(opExpensesPct.toFixed(1)),
    despesasTotais: Number(despesasTotais.toFixed(1)),
    markupDivisor,
  };
}

export function getCardOperationalPct(card: MarkupCardConfig): number {
  return Number(
    (
      (card.ifoodCom || 0) +
      (card.trans || 0) +
      (card.tax || 0) +
      (card.gift || 0) +
      (card.storeInc || 0)
    ).toFixed(1),
  );
}

export function applyPriceRounding(
  rawPrice: number,
  rule: CmvSettingsRecord['roundingRule'],
): number {
  if (!Number.isFinite(rawPrice) || rawPrice <= 0) return 0;
  if (rule === 'exact') return Number(rawPrice.toFixed(2));
  if (rule === 'ceil') return Math.ceil(rawPrice);
  return Number((Math.round(rawPrice * 2) / 2).toFixed(2));
}

export function computeSubRecipeMetrics(
  sub: SubRecipeRecord,
  ingredients: IngredientRecord[],
  allSubRecipes: SubRecipeRecord[] = [],
): SubRecipeRecord {
  const maps = buildCatalogLookupMaps(ingredients, allSubRecipes);

  const updatedItems: SubRecipeItemRecord[] = sub.items.map((item) => {
    const resolved = resolveRecipeLineCost(
      {
        id: item.ingredientId,
        name: item.ingredientName,
        quantity: item.quantity,
        unit: item.unit || 'g',
        storedCost: item.cost || 0,
      },
      maps,
      sub.id,
    );
    return {
      ...item,
      ingredientId:
        resolved.matchedType === 'ingredient' || resolved.matchedType === 'subrecipe'
          ? resolved.matchedId || item.ingredientId
          : item.ingredientId,
      cost: resolved.totalCost,
    };
  });

  const totalCost = Number(
    updatedItems.reduce((acc, it) => acc + (it.cost || 0), 0).toFixed(2),
  );
  const rendimento = sub.rendimento > 0 ? sub.rendimento : 1;
  const costPerUnit = Number((totalCost / rendimento).toFixed(6));
  const pesoBruto = sub.pesoBruto ?? sub.rendimento;
  const perdaGrama = sub.perdaGrama ?? 0;
  const perdaPercentual =
    pesoBruto > 0 && perdaGrama > 0
      ? Number(((perdaGrama / pesoBruto) * 100).toFixed(1))
      : sub.perdaPercentual || 0;

  return {
    ...sub,
    items: updatedItems,
    totalCost,
    costPerUnit,
    perdaPercentual,
  };
}

export interface AppliedMarkupInfo {
  key: MarkupCardKey | 'custom';
  label: string;
  divisor: number;
  operationalPct: number;
  targetProfitPct: number;
  maxCmvPct: number;
}

export function resolveProductAppliedMarkups(
  product: ProductRecipeRecord,
  cmvSettings: CmvSettingsRecord,
): {
  store: AppliedMarkupInfo;
  delivery: AppliedMarkupInfo;
} {
  const resolveSide = (
    explicitKey: MarkupCardKey | 'custom' | undefined,
    defaultKey: MarkupCardKey,
  ): AppliedMarkupInfo => {
    if (explicitKey === 'custom') {
      const customDiv =
        product.targetMarkup > 1
          ? product.targetMarkup
          : cmvSettings.cards[defaultKey].markupDivisor;
      const baseCard = cmvSettings.cards[defaultKey];
      const opPct = getCardOperationalPct(baseCard);
      const maxCmvPct = customDiv > 0 ? Number(((1 / customDiv) * 100).toFixed(1)) : 0;
      const impliedProfitPct = Number(Math.max(0, 100 - maxCmvPct - opPct).toFixed(1));
      return {
        key: 'custom',
        label: 'Markup Personalizado',
        divisor: Number(customDiv.toFixed(2)),
        operationalPct: opPct,
        targetProfitPct: impliedProfitPct,
        maxCmvPct,
      };
    }

    const cardKey: MarkupCardKey =
      explicitKey && cmvSettings.cards[explicitKey] ? explicitKey : defaultKey;
    const card = cmvSettings.cards[cardKey];
    const opPct = getCardOperationalPct(card);
    const div = card.markupDivisor > 0 ? card.markupDivisor : 1;
    const maxCmvPct = Number(((1 / div) * 100).toFixed(1));
    return {
      key: cardKey,
      label: card.title,
      divisor: div,
      operationalPct: opPct,
      targetProfitPct: card.profit,
      maxCmvPct,
    };
  };

  return {
    store: resolveSide(product.storeMarkupKey, 'store'),
    delivery: resolveSide(product.deliveryMarkupKey, 'delivery'),
  };
}

export interface ProductCostSummary {
  itemsCost: number;
  storeItemsCost: number;
  deliveryItemsCost: number;
  expressItemsCost: number;
  storePkgCost: number;
  deliveryPkgCost: number;
  expressPkgCost: number;
  totalStoreCost: number;
  totalIfoodCost: number;
  totalExpressCost: number;
  activeStorePrice: number;
  activeIfoodPrice: number;
  activeExpressPrice: number;
  storeCmvPct: number;
  ifoodCmvPct: number;
  expressCmvPct: number;
  suggestedStorePrice: number;
  suggestedIfoodPrice: number;
  suggestedExpressPrice: number;
  appliedStoreMarkup: AppliedMarkupInfo;
  appliedDeliveryMarkup: AppliedMarkupInfo;
  realizedStoreMarkup: number;
  realizedIfoodMarkup: number;
  realizedExpressMarkup: number;
  storeEstimatedProfitBRL: number;
  storeEstimatedProfitPct: number;
  ifoodEstimatedProfitBRL: number;
  ifoodEstimatedProfitPct: number;
  expressEstimatedProfitBRL: number;
  expressEstimatedProfitPct: number;
  unlinkedItemsCount: number;
  resolvedItems: Array<{
    item: RecipeItemRecord;
    resolved: ResolvedLineCost;
  }>;
}

export function computeProductCostSummary(
  product: ProductRecipeRecord,
  ingredients: IngredientRecord[],
  subRecipes: SubRecipeRecord[],
  cmvSettings: CmvSettingsRecord,
  selectedStoreId?: string,
  allProducts: ProductRecipeRecord[] = [],
  visitedProductIds: Set<string> = new Set(),
): ProductCostSummary {
  const maps = buildCatalogLookupMaps(ingredients, subRecipes);
  const nextVisited = new Set(visitedProductIds);
  nextVisited.add(product.id);

  let storeItemsCost = 0;
  let deliveryItemsCost = 0;
  let expressItemsCost = 0;
  let unlinkedItemsCount = 0;

  const resolvedItems: Array<{
    item: RecipeItemRecord;
    resolved: ResolvedLineCost;
  }> = [];

  for (const item of product.items || []) {
    let resolved: ResolvedLineCost;
    let storeLineCost: number | null = null;
    let deliveryLineCost: number | null = null;
    let expressLineCost: number | null = null;

    if (item.itemType === 'product') {
      const refKey = normalizeIngredientKey(item.ingredientName);
      const refProd =
        (item.productId
          ? allProducts.find((p) => p.id === item.productId && !nextVisited.has(p.id))
          : undefined) ||
        allProducts.find(
          (p) => !nextVisited.has(p.id) && normalizeIngredientKey(p.name) === refKey,
        );
      if (refProd) {
        const subProdSummary = computeProductCostSummary(
          refProd,
          ingredients,
          subRecipes,
          cmvSettings,
          selectedStoreId,
          allProducts,
          nextVisited,
        );
        const qty = item.weight > 0 ? item.weight : 1;
        storeLineCost = Number((qty * subProdSummary.storeItemsCost).toFixed(2));
        deliveryLineCost = Number((qty * subProdSummary.deliveryItemsCost).toFixed(2));
        expressLineCost = Number((qty * subProdSummary.expressItemsCost).toFixed(2));
        const itemCh = item.channel || 'all';
        const displayUnitCost =
          itemCh === 'delivery'
            ? subProdSummary.deliveryItemsCost
            : itemCh === 'express'
              ? subProdSummary.expressItemsCost
              : itemCh === 'loja'
                ? subProdSummary.storeItemsCost
                : subProdSummary.storeItemsCost > 0
                  ? subProdSummary.storeItemsCost
                  : subProdSummary.deliveryItemsCost > 0
                    ? subProdSummary.deliveryItemsCost
                    : subProdSummary.expressItemsCost;
        const displayLineCost =
          itemCh === 'delivery'
            ? deliveryLineCost
            : itemCh === 'express'
              ? expressLineCost
              : itemCh === 'loja'
                ? storeLineCost
                : storeLineCost > 0
                  ? storeLineCost
                  : deliveryLineCost > 0
                    ? deliveryLineCost
                    : expressLineCost;
        resolved = {
          totalCost: displayLineCost,
          unitCost: displayUnitCost,
          matchedType: 'product',
          matchedId: refProd.id,
          matchedName: refProd.name,
          lossFactorApplied: 0,
        };
      } else {
        resolved = resolveRecipeLineCost(
          {
            id: item.ingredientId,
            name: item.ingredientName,
            quantity: item.weight,
            unit: item.unit || 'g',
            storedCost: item.cost || 0,
            itemType: item.itemType,
          },
          maps,
        );
      }
    } else {
      resolved = resolveRecipeLineCost(
        {
          id: item.ingredientId,
          name: item.ingredientName,
          quantity: item.weight,
          unit: item.unit || 'g',
          storedCost: item.cost || 0,
          itemType: item.itemType,
        },
        maps,
      );
    }

    if (resolved.matchedType === 'fallback') {
      unlinkedItemsCount += 1;
    }

    resolvedItems.push({ item, resolved });

    const ch = item.channel || 'all';
    if (ch === 'all' || ch === 'loja') storeItemsCost += storeLineCost ?? resolved.totalCost;
    if (ch === 'all' || ch === 'delivery') {
      deliveryItemsCost += deliveryLineCost ?? resolved.totalCost;
    }
    if (ch === 'all' || ch === 'express') {
      expressItemsCost += expressLineCost ?? resolved.totalCost;
    }
  }

  const pkgs = product.packagingItems || [];
  const rawStorePkg = pkgs
    .filter((p) => !p.channel || p.channel === 'all' || p.channel === 'loja')
    .reduce((acc, p) => acc + (p.cost || 0), 0);
  const rawDeliveryPkg = pkgs
    .filter((p) => !p.channel || p.channel === 'all' || p.channel === 'delivery')
    .reduce((acc, p) => acc + (p.cost || 0), 0);
  const rawExpressPkg = pkgs
    .filter((p) => !p.channel || p.channel === 'all' || p.channel === 'express')
    .reduce((acc, p) => acc + (p.cost || 0), 0);

  const skipDefault = Boolean(product.skipDefaultPackaging);
  const expressPkgDefault =
    typeof cmvSettings.embalagemExpressCost === 'number'
      ? cmvSettings.embalagemExpressCost
      : cmvSettings.embalagemLojaCost;
  const storePkgCost =
    rawStorePkg > 0 ? rawStorePkg : skipDefault ? 0 : cmvSettings.embalagemLojaCost;
  const deliveryPkgCost =
    rawDeliveryPkg > 0 ? rawDeliveryPkg : skipDefault ? 0 : cmvSettings.kitViagemCost;
  const expressPkgCost =
    rawExpressPkg > 0 ? rawExpressPkg : skipDefault ? 0 : expressPkgDefault;

  const totalStoreCost = storeItemsCost + storePkgCost;
  const totalIfoodCost = deliveryItemsCost + deliveryPkgCost;
  const totalExpressCost = expressItemsCost + expressPkgCost;

  const override =
    selectedStoreId && product.storeOverrides
      ? product.storeOverrides[selectedStoreId]
      : undefined;
  const activeStorePrice = override?.storePrice ?? product.storePrice ?? 0;
  const activeIfoodPrice = override?.ifoodPrice ?? product.ifoodPrice ?? 0;
  const activeExpressPrice =
    override?.expressPrice ?? product.expressPrice ?? activeStorePrice;

  const storeCmvPct = activeStorePrice > 0 ? (totalStoreCost / activeStorePrice) * 100 : 0;
  const ifoodCmvPct = activeIfoodPrice > 0 ? (totalIfoodCost / activeIfoodPrice) * 100 : 0;
  const expressCmvPct =
    activeExpressPrice > 0 ? (totalExpressCost / activeExpressPrice) * 100 : 0;

  const applied = resolveProductAppliedMarkups(product, cmvSettings);

  const suggestedStorePrice = applyPriceRounding(
    totalStoreCost * applied.store.divisor,
    cmvSettings.roundingRule,
  );
  const suggestedIfoodPrice = applyPriceRounding(
    totalIfoodCost * applied.delivery.divisor,
    cmvSettings.roundingRule,
  );
  const suggestedExpressPrice = applyPriceRounding(
    totalExpressCost * applied.store.divisor,
    cmvSettings.roundingRule,
  );

  const realizedStoreMarkup =
    totalStoreCost > 0 && activeStorePrice > 0 ? activeStorePrice / totalStoreCost : 0;
  const realizedIfoodMarkup =
    totalIfoodCost > 0 && activeIfoodPrice > 0 ? activeIfoodPrice / totalIfoodCost : 0;
  const realizedExpressMarkup =
    totalExpressCost > 0 && activeExpressPrice > 0
      ? activeExpressPrice / totalExpressCost
      : 0;

  const storeExpensesBRL = activeStorePrice * (applied.store.operationalPct / 100);
  const storeEstimatedProfitBRL = activeStorePrice - totalStoreCost - storeExpensesBRL;
  const storeEstimatedProfitPct =
    activeStorePrice > 0 ? (storeEstimatedProfitBRL / activeStorePrice) * 100 : 0;

  const ifoodExpensesBRL = activeIfoodPrice * (applied.delivery.operationalPct / 100);
  const ifoodEstimatedProfitBRL = activeIfoodPrice - totalIfoodCost - ifoodExpensesBRL;
  const ifoodEstimatedProfitPct =
    activeIfoodPrice > 0 ? (ifoodEstimatedProfitBRL / activeIfoodPrice) * 100 : 0;

  const expressExpensesBRL = activeExpressPrice * (applied.store.operationalPct / 100);
  const expressEstimatedProfitBRL =
    activeExpressPrice - totalExpressCost - expressExpensesBRL;
  const expressEstimatedProfitPct =
    activeExpressPrice > 0 ? (expressEstimatedProfitBRL / activeExpressPrice) * 100 : 0;

  return {
    itemsCost: Number(storeItemsCost.toFixed(2)),
    storeItemsCost: Number(storeItemsCost.toFixed(2)),
    deliveryItemsCost: Number(deliveryItemsCost.toFixed(2)),
    expressItemsCost: Number(expressItemsCost.toFixed(2)),
    storePkgCost: Number(storePkgCost.toFixed(2)),
    deliveryPkgCost: Number(deliveryPkgCost.toFixed(2)),
    expressPkgCost: Number(expressPkgCost.toFixed(2)),
    totalStoreCost: Number(totalStoreCost.toFixed(2)),
    totalIfoodCost: Number(totalIfoodCost.toFixed(2)),
    totalExpressCost: Number(totalExpressCost.toFixed(2)),
    activeStorePrice,
    activeIfoodPrice,
    activeExpressPrice,
    storeCmvPct: Number(storeCmvPct.toFixed(1)),
    ifoodCmvPct: Number(ifoodCmvPct.toFixed(1)),
    expressCmvPct: Number(expressCmvPct.toFixed(1)),
    suggestedStorePrice,
    suggestedIfoodPrice,
    suggestedExpressPrice,
    appliedStoreMarkup: applied.store,
    appliedDeliveryMarkup: applied.delivery,
    realizedStoreMarkup: Number(realizedStoreMarkup.toFixed(2)),
    realizedIfoodMarkup: Number(realizedIfoodMarkup.toFixed(2)),
    realizedExpressMarkup: Number(realizedExpressMarkup.toFixed(2)),
    storeEstimatedProfitBRL: Number(storeEstimatedProfitBRL.toFixed(2)),
    storeEstimatedProfitPct: Number(storeEstimatedProfitPct.toFixed(1)),
    ifoodEstimatedProfitBRL: Number(ifoodEstimatedProfitBRL.toFixed(2)),
    ifoodEstimatedProfitPct: Number(ifoodEstimatedProfitPct.toFixed(1)),
    expressEstimatedProfitBRL: Number(expressEstimatedProfitBRL.toFixed(2)),
    expressEstimatedProfitPct: Number(expressEstimatedProfitPct.toFixed(1)),
    unlinkedItemsCount,
    resolvedItems,
  };
}
