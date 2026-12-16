import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Calculator,
  Check,
  CheckCircle2,
  ChefHat,
  ChevronRight,
  Copy,
  Download,
  FileSpreadsheet,
  FolderCog,
  GripVertical,
  Layers,
  Link2,
  Package,
  Pencil,
  Percent,
  Plus,
  Search,
  Sparkles,
  Store,
  Tag,
  Trash2,
  Truck,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  applyPriceRounding,
  buildCatalogLookupMaps,
  calculateCardMarkup,
  computeProductCostSummary,
  computeSubRecipeMetrics,
  formatBRL,
  formatMarkupX,
  formatPct,
  normalizeIngredientKey,
  resolveProductAppliedMarkups,
} from '../lib/cmvMath';
import { notifyAction } from '../lib/actionToast';
import { confirmAction } from '../lib/confirmAction';
import { exportRowsToExcel, exportTableToPdf } from '../lib/exportService';
import { deleteDocRecord, upsertBatchRecords, upsertDocRecord } from '../lib/unifiedStore';
import type {
  CmvCategoryRecord,
  CmvSettingsRecord,
  IngredientRecord,
  MarkupCardConfig,
  MarkupCardKey,
  PackagingItemRecord,
  ProductRecipeRecord,
  RecipeItemRecord,
  StoreUnit,
  SubRecipeItemRecord,
  SubRecipeRecord,
  UserProfile,
} from '../types/unified';

export type CmvTab =
  | 'pricing_delivery'
  | 'pricing_store'
  | 'pricing_express'
  | 'markup'
  | 'products'
  | 'subrecipes'
  | 'ingredients'
  | 'categories_rep';

interface CmvEngineeringViewProps {
  stores: StoreUnit[];
  selectedStoreId: string;
  activeStoreId?: string;
  ingredients: IngredientRecord[];
  subRecipes: SubRecipeRecord[];
  products: ProductRecipeRecord[];
  cmvSettings: CmvSettingsRecord;
  cmvCategories: CmvCategoryRecord[];
  currentUser: UserProfile;
  canEdit: boolean;
  canAdmin: boolean;
  isFullAdmin?: boolean;
  activeSubTab?: CmvTab;
  onSubTabChange?: (tab: CmvTab) => void;
  onOpenStoreModal?: (store?: StoreUnit) => void;
  onOpenMigrationTab?: () => void;
}

type FichaChannel = 'delivery' | 'loja' | 'express';
type DiagnosticFilter = 'all' | 'over_cmv' | 'below_suggested' | 'unlinked';

const CREPELOCKS_MENU_CATEGORIES = [
  'Crepe Mega Salgados',
  'Crepe Mega Doces',
  'Crepe Midi Salgados',
  'Crepe Midi Doces',
  'Combo Crepe Mega Salgado + Crepe Midi Doce',
  'Combo Crepe Mega Salgado + Salada Midi',
  'Saladas Inteiras',
  'Saladas Midi',
  'Panquecas Doces',
  'Panquecas Salgadas',
  'Wraps',
  'Tapiocas Doces',
  'Tapiocas Salgadas',
];

const slugCatId = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 64);

const sanitizeDecimalText = (raw: string): string => {
  const cleaned = raw.replace(/[^\d.,]/g, '');
  let seenSep = false;
  let out = '';
  for (const ch of cleaned) {
    if (ch === ',' || ch === '.') {
      if (seenSep) continue;
      seenSep = true;
    }
    out += ch;
  }
  return out;
};

const parseDecimalInput = (raw: string): number => {
  const normalized = raw.trim().replace(',', '.');
  if (!normalized || normalized === '.') return 0;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : 0;
};

const DEFAULT_ING_CATEGORIES = [
  'Proteínas',
  'Queijos',
  'Massa e Base',
  'Hortifruti',
  'Doces',
  'Molhos',
  'Secos e Temperos',
  'Embalagens',
  'Bebidas',
  'Polpas e Açaí',
];

function getBaseUnitCost(purchaseCost: number, unit: string): number {
  const normU = normalizeIngredientKey(unit);
  if (normU === 'kg' || normU === 'l' || normU === 'lt') {
    return Number((purchaseCost / 1000).toFixed(6));
  }
  return purchaseCost;
}

function formatShortDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const CmvEngineeringView: React.FC<CmvEngineeringViewProps> = ({
  stores,
  selectedStoreId,
  activeStoreId,
  ingredients,
  subRecipes,
  products,
  cmvSettings,
  cmvCategories,
  currentUser,
  canEdit,
  canAdmin,
  activeSubTab,
  onOpenMigrationTab,
}) => {
  const [tab, setTab] = useState<CmvTab>(activeSubTab || 'pricing_delivery');
  useEffect(() => {
    if (activeSubTab && activeSubTab !== tab) setTab(activeSubTab);
  }, [activeSubTab, tab]);

  const [fichaChannel, setFichaChannel] = useState<FichaChannel>('delivery');
  const [diagFilter, setDiagFilter] = useState<DiagnosticFilter>('all');
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [ingSearch, setIngSearch] = useState('');
  const [ingCatFilter, setIngCatFilter] = useState('all');
  const [subSearch, setSubSearch] = useState('');
  const [pricingPresetKey, setPricingPresetKey] = useState<MarkupCardKey>('delivery');
  useEffect(() => {
    if (tab === 'pricing_delivery') setPricingPresetKey('delivery');
    else if (tab === 'pricing_store' || tab === 'pricing_express') setPricingPresetKey('store');
  }, [tab]);
  const flashToast = (msg: string, variant: 'success' | 'error' | 'info' = 'success') => {
    notifyAction(msg, variant);
  };

  const scopedStoreId =
    (tab === 'pricing_delivery' ||
      tab === 'pricing_store' ||
      tab === 'pricing_express') &&
    activeStoreId
      ? activeStoreId
      : selectedStoreId;
  const activeStoreFilter = scopedStoreId === 'all' ? undefined : scopedStoreId;
  const activeStoreLabel = activeStoreFilter
    ? stores.find((s) => s.id === activeStoreFilter)?.name || activeStoreFilter
    : tab === 'pricing_delivery'
      ? 'Tabela Base Delivery'
      : tab === 'pricing_express'
        ? 'Tabela Base Express'
        : 'Tabela Base Global (Todas as Lojas)';

  const getEffectiveIngredientPurchaseCost = (ing: IngredientRecord): number => {
    if (activeStoreFilter && ing.storeCostOverrides?.[activeStoreFilter] !== undefined) {
      return ing.storeCostOverrides[activeStoreFilter];
    }
    if (
      ing.storeCostManual !== undefined &&
      ing.storeCostManual !== null &&
      ing.storeCostManual > 0
    ) {
      return ing.storeCostManual;
    }
    return ing.costPerKg;
  };

  // Ensure the 13 Crepelocks menu categories exist in cmv_categories once
  useEffect(() => {
    if (!canEdit) return;
    if (typeof window !== 'undefined' && localStorage.getItem('crepelocks_menu_cats_seeded_v1') === '1') {
      return;
    }
    const existingKeys = new Set(
      cmvCategories
        .filter((c) => c.type === 'product')
        .map((c) => c.name.trim().toLowerCase()),
    );
    const now = new Date().toISOString();
    const missing: CmvCategoryRecord[] = CREPELOCKS_MENU_CATEGORIES.filter(
      (name) => !existingKeys.has(name.trim().toLowerCase()),
    ).map((name, idx) => ({
      id: `cat_prod_${slugCatId(name)}`,
      name,
      type: 'product',
      sortOrder: idx + 1,
      updatedAt: now,
    }));

    if (missing.length === 0) {
      if (typeof window !== 'undefined') {
        localStorage.setItem('crepelocks_menu_cats_seeded_v1', '1');
      }
      return;
    }

    let cancelled = false;
    upsertBatchRecords('cmv_categories', missing)
      .then(() => {
        if (!cancelled && typeof window !== 'undefined') {
          localStorage.setItem('crepelocks_menu_cats_seeded_v1', '1');
        }
      })
      .catch(() => {
        // Retry on next mount if offline
      });
    return () => {
      cancelled = true;
    };
  }, [canEdit, cmvCategories]);

  // Ensure default ingredient categories exist in cmv_categories once
  useEffect(() => {
    if (!canEdit) return;
    if (typeof window !== 'undefined' && localStorage.getItem('crepelocks_ing_cats_seeded_v1') === '1') {
      return;
    }
    const existingKeys = new Set(
      cmvCategories
        .filter((c) => c.type === 'ingredient')
        .map((c) => c.name.trim().toLowerCase()),
    );
    const now = new Date().toISOString();
    const missing: CmvCategoryRecord[] = DEFAULT_ING_CATEGORIES.filter(
      (name) => !existingKeys.has(name.trim().toLowerCase()),
    ).map((name, idx) => ({
      id: `cat_ing_${slugCatId(name) || 'cat'}`,
      name,
      type: 'ingredient',
      sortOrder: idx + 1,
      updatedAt: now,
    }));

    if (missing.length === 0) {
      if (typeof window !== 'undefined') {
        localStorage.setItem('crepelocks_ing_cats_seeded_v1', '1');
      }
      return;
    }

    let cancelled = false;
    upsertBatchRecords('cmv_categories', missing)
      .then(() => {
        if (!cancelled && typeof window !== 'undefined') {
          localStorage.setItem('crepelocks_ing_cats_seeded_v1', '1');
        }
      })
      .catch(() => {
        // Retry on next mount if offline
      });
    return () => {
      cancelled = true;
    };
  }, [canEdit, cmvCategories]);

  const [optimisticCatOrder, setOptimisticCatOrder] = useState<string[] | null>(null);
  const [draggedCatName, setDraggedCatName] = useState<string | null>(null);
  const draggedCatRef = useRef<string | null>(null);
  const [dragOverCatName, setDragOverCatName] = useState<string | null>(null);
  const [confirmDeleteCatName, setConfirmDeleteCatName] = useState<string | null>(null);
  const [catDeleteBusy, setCatDeleteBusy] = useState(false);

  const [optimisticIngCatOrder, setOptimisticIngCatOrder] = useState<string[] | null>(null);
  const [draggedIngCatName, setDraggedIngCatName] = useState<string | null>(null);
  const draggedIngCatRef = useRef<string | null>(null);
  const [dragOverIngCatName, setDragOverIngCatName] = useState<string | null>(null);
  const [confirmDeleteIngCatName, setConfirmDeleteIngCatName] = useState<string | null>(null);

  // Clear optimistic drag order once Firestore snapshot catches up
  useEffect(() => {
    setOptimisticCatOrder(null);
    setOptimisticIngCatOrder(null);
  }, [cmvCategories]);

  // Category cards: ALWAYS includes created product categories (even when count is 0) + product categories in use, ordered by sortOrder
  const classificationChips = useMemo(() => {
    const labelByKey = new Map<string, string>();
    const countsByKey = new Map<string, number>();
    const orderByKey = new Map<string, number>();

    const ensureKey = (raw: string) => {
      const clean = raw.trim();
      const key = clean.toLowerCase();
      if (!labelByKey.has(key)) labelByKey.set(key, clean);
      if (!countsByKey.has(key)) countsByKey.set(key, 0);
      return key;
    };

    cmvCategories
      .filter((c) => c.type === 'product')
      .forEach((c) => {
        if (c.name.trim()) {
          const k = ensureKey(c.name);
          if (typeof c.sortOrder === 'number') {
            orderByKey.set(k, c.sortOrder);
          }
        }
      });

    for (const p of products) {
      const cls = (p.category || p.classification || 'Sem Categoria').trim();
      const key = ensureKey(cls);
      countsByKey.set(key, (countsByKey.get(key) || 0) + 1);
    }

    const optIdx = new Map<string, number>();
    if (optimisticCatOrder) {
      optimisticCatOrder.forEach((name, idx) => optIdx.set(name.trim().toLowerCase(), idx));
    }

    return Array.from(labelByKey.entries())
      .map(([key, name]) => ({
        name,
        count: countsByKey.get(key) || 0,
        sortOrder: orderByKey.get(key),
      }))
      .sort((a, b) => {
        const keyA = a.name.toLowerCase();
        const keyB = b.name.toLowerCase();
        if (keyA === 'sem categoria' && keyB !== 'sem categoria') return 1;
        if (keyB === 'sem categoria' && keyA !== 'sem categoria') return -1;

        if (optimisticCatOrder) {
          const oa = optIdx.get(keyA) ?? 99999;
          const ob = optIdx.get(keyB) ?? 99999;
          if (oa !== ob) return oa - ob;
        }

        const sa = a.sortOrder ?? 99999;
        const sb = b.sortOrder ?? 99999;
        if (sa !== sb) return sa - sb;

        const idxA = CREPELOCKS_MENU_CATEGORIES.findIndex((x) => x.toLowerCase() === keyA);
        const idxB = CREPELOCKS_MENU_CATEGORIES.findIndex((x) => x.toLowerCase() === keyB);
        if (idxA >= 0 && idxB >= 0) return idxA - idxB;
        if (idxA >= 0) return -1;
        if (idxB >= 0) return 1;
        return a.name.localeCompare(b.name, 'pt-BR');
      });
  }, [cmvCategories, products, optimisticCatOrder]);

  // Categories dropdown options (respects user deletions & sort order)
  const productCategories = useMemo(() => {
    const names = classificationChips
      .map((c) => c.name)
      .filter((n) => n.trim().toLowerCase() !== 'sem categoria');
    if (names.length > 0) return names;
    return CREPELOCKS_MENU_CATEGORIES;
  }, [classificationChips]);

  const ingredientCategoryChips = useMemo(() => {
    const labelByKey = new Map<string, string>();
    const countsByKey = new Map<string, number>();
    const orderByKey = new Map<string, number>();

    const ensureKey = (raw: string) => {
      const clean = raw.trim();
      const key = clean.toLowerCase();
      if (!labelByKey.has(key)) labelByKey.set(key, clean);
      if (!countsByKey.has(key)) countsByKey.set(key, 0);
      return key;
    };

    const storedIngCats = cmvCategories.filter((c) => c.type === 'ingredient');
    if (storedIngCats.length === 0) {
      DEFAULT_ING_CATEGORIES.forEach((name) => {
        ensureKey(name);
      });
    } else {
      storedIngCats.forEach((c) => {
        if (c.name.trim()) {
          const k = ensureKey(c.name);
          if (typeof c.sortOrder === 'number') {
            orderByKey.set(k, c.sortOrder);
          }
        }
      });
    }

    for (const ing of ingredients) {
      const cat = (ing.category || 'Sem Categoria').trim();
      const key = ensureKey(cat);
      countsByKey.set(key, (countsByKey.get(key) || 0) + 1);
    }

    const optIdx = new Map<string, number>();
    if (optimisticIngCatOrder) {
      optimisticIngCatOrder.forEach((name, idx) => optIdx.set(name.trim().toLowerCase(), idx));
    }

    return Array.from(labelByKey.entries())
      .map(([key, name]) => ({
        name,
        count: countsByKey.get(key) || 0,
        sortOrder: orderByKey.get(key),
      }))
      .sort((a, b) => {
        const keyA = a.name.toLowerCase();
        const keyB = b.name.toLowerCase();
        if (keyA === 'sem categoria' && keyB !== 'sem categoria') return 1;
        if (keyB === 'sem categoria' && keyA !== 'sem categoria') return -1;

        if (optimisticIngCatOrder) {
          const oa = optIdx.get(keyA) ?? 99999;
          const ob = optIdx.get(keyB) ?? 99999;
          if (oa !== ob) return oa - ob;
        }

        const sa = a.sortOrder ?? 99999;
        const sb = b.sortOrder ?? 99999;
        if (sa !== sb) return sa - sb;

        const idxA = DEFAULT_ING_CATEGORIES.findIndex((x) => x.toLowerCase() === keyA);
        const idxB = DEFAULT_ING_CATEGORIES.findIndex((x) => x.toLowerCase() === keyB);
        if (idxA >= 0 && idxB >= 0) return idxA - idxB;
        if (idxA >= 0) return -1;
        if (idxB >= 0) return 1;
        return a.name.localeCompare(b.name, 'pt-BR');
      });
  }, [cmvCategories, ingredients, optimisticIngCatOrder]);

  const ingredientCategories = useMemo(() => {
    const names = ingredientCategoryChips
      .map((c) => c.name)
      .filter((n) => n.trim().toLowerCase() !== 'sem categoria');
    if (names.length > 0) return names;
    return DEFAULT_ING_CATEGORIES;
  }, [ingredientCategoryChips]);

  const effectiveIngredients = useMemo(() => {
    return ingredients.map((ing) => {
      const effCostKg = getEffectiveIngredientPurchaseCost(ing);
      const effUnitCost = getBaseUnitCost(effCostKg, ing.unit);
      if (
        effCostKg === ing.costPerKg &&
        Math.abs((ing.cost || 0) - effUnitCost) < 1e-6
      ) {
        return ing;
      }
      return {
        ...ing,
        costPerKg: effCostKg,
        cost: effUnitCost,
      };
    });
  }, [ingredients, activeStoreFilter]);

  const effectiveSubRecipes = useMemo(() => {
    return subRecipes.map((s) => computeSubRecipeMetrics(s, effectiveIngredients, subRecipes));
  }, [subRecipes, effectiveIngredients]);

  // Pre-compute summaries for all products
  const productSummaries = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeProductCostSummary>>();
    for (const p of products) {
      map.set(
        p.id,
        computeProductCostSummary(
          p,
          effectiveIngredients,
          effectiveSubRecipes,
          cmvSettings,
          activeStoreFilter,
          products,
        ),
      );
    }
    return map;
  }, [products, effectiveIngredients, effectiveSubRecipes, cmvSettings, activeStoreFilter]);

  const baseFilteredProducts = useMemo(() => {
    const q = normalizeIngredientKey(search);
    return products
      .filter((p) => {
        if (catFilter === 'all') return true;
        const target = catFilter.trim().toLowerCase();
        const primaryCat = (p.category || p.classification || 'Sem Categoria').trim().toLowerCase();
        return (
          primaryCat === target ||
          (p.classification || '').trim().toLowerCase() === target
        );
      })
      .filter(
        (p) =>
          !q ||
          normalizeIngredientKey(p.name).includes(q) ||
          normalizeIngredientKey(p.classification || '').includes(q) ||
          normalizeIngredientKey(p.category || '').includes(q),
      );
  }, [products, catFilter, search]);

  const diagCounts = useMemo(() => {
    let overCmv = 0;
    let belowSuggested = 0;
    let unlinked = 0;
    for (const p of baseFilteredProducts) {
      const s = productSummaries.get(p.id);
      if (!s) continue;
      const cmv =
        fichaChannel === 'delivery'
          ? s.ifoodCmvPct
          : fichaChannel === 'express'
            ? s.expressCmvPct
            : s.storeCmvPct;
      const price =
        fichaChannel === 'delivery'
          ? s.activeIfoodPrice
          : fichaChannel === 'express'
            ? s.activeExpressPrice
            : s.activeStorePrice;
      const sug =
        fichaChannel === 'delivery'
          ? s.suggestedIfoodPrice
          : fichaChannel === 'express'
            ? s.suggestedExpressPrice
            : s.suggestedStorePrice;

      if (cmv > 32) overCmv += 1;
      if (price > 0 && sug > price + 0.5) belowSuggested += 1;
      if (s.unlinkedItemsCount > 0) unlinked += 1;
    }
    return {
      all: baseFilteredProducts.length,
      overCmv,
      belowSuggested,
      unlinked,
    };
  }, [baseFilteredProducts, productSummaries, fichaChannel]);

  const filteredProducts = useMemo(() => {
    if (diagFilter === 'all') return baseFilteredProducts;
    return baseFilteredProducts.filter((p) => {
      const s = productSummaries.get(p.id);
      if (!s) return false;
      const cmv =
        fichaChannel === 'delivery'
          ? s.ifoodCmvPct
          : fichaChannel === 'express'
            ? s.expressCmvPct
            : s.storeCmvPct;
      const price =
        fichaChannel === 'delivery'
          ? s.activeIfoodPrice
          : fichaChannel === 'express'
            ? s.activeExpressPrice
            : s.activeStorePrice;
      const sug =
        fichaChannel === 'delivery'
          ? s.suggestedIfoodPrice
          : fichaChannel === 'express'
            ? s.suggestedExpressPrice
            : s.suggestedStorePrice;

      if (diagFilter === 'over_cmv') return cmv > 32;
      if (diagFilter === 'below_suggested') return price > 0 && sug > price + 0.5;
      if (diagFilter === 'unlinked') return s.unlinkedItemsCount > 0;
      return true;
    });
  }, [baseFilteredProducts, diagFilter, productSummaries, fichaChannel]);

  const catalogKpis = useMemo(() => {
    const priced = filteredProducts.filter((p) => {
      const s = productSummaries.get(p.id);
      if (!s) return false;
      const pr =
        fichaChannel === 'delivery'
          ? s.activeIfoodPrice
          : fichaChannel === 'express'
            ? s.activeExpressPrice
            : s.activeStorePrice;
      return pr > 0;
    });

    if (priced.length === 0) {
      return {
        avgCmv: 0,
        avgCost: 0,
        avgSuggested: 0,
        belowSuggestedCount: 0,
      };
    }

    let cmvSum = 0;
    let costSum = 0;
    let sugSum = 0;
    let belowCount = 0;

    for (const p of priced) {
      const s = productSummaries.get(p.id)!;
      const cmv =
        fichaChannel === 'delivery'
          ? s.ifoodCmvPct
          : fichaChannel === 'express'
            ? s.expressCmvPct
            : s.storeCmvPct;
      const cost =
        fichaChannel === 'delivery'
          ? s.totalIfoodCost
          : fichaChannel === 'express'
            ? s.totalExpressCost
            : s.totalStoreCost;
      const pr =
        fichaChannel === 'delivery'
          ? s.activeIfoodPrice
          : fichaChannel === 'express'
            ? s.activeExpressPrice
            : s.activeStorePrice;
      const sug =
        fichaChannel === 'delivery'
          ? s.suggestedIfoodPrice
          : fichaChannel === 'express'
            ? s.suggestedExpressPrice
            : s.suggestedStorePrice;

      cmvSum += cmv;
      costSum += cost;
      sugSum += sug;
      if (sug > pr + 0.5) belowCount += 1;
    }

    return {
      avgCmv: cmvSum / priced.length,
      avgCost: costSum / priced.length,
      avgSuggested: sugSum / priced.length,
      belowSuggestedCount: belowCount,
    };
  }, [filteredProducts, productSummaries, fichaChannel]);

  const filteredIngredients = useMemo(() => {
    const q = normalizeIngredientKey(ingSearch);
    const targetCatKey = ingCatFilter.trim().toLowerCase();
    return ingredients
      .filter(
        (i) =>
          ingCatFilter === 'all' ||
          (i.category || 'Sem Categoria').trim().toLowerCase() === targetCatKey,
      )
      .filter(
        (i) =>
          !q ||
          normalizeIngredientKey(i.name).includes(q) ||
          normalizeIngredientKey(i.category || '').includes(q) ||
          normalizeIngredientKey(i.supplier || '').includes(q),
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [ingredients, ingCatFilter, ingSearch]);

  const filteredSubRecipes = useMemo(() => {
    const q = normalizeIngredientKey(subSearch);
    return subRecipes
      .filter(
        (s) =>
          !q ||
          normalizeIngredientKey(s.name).includes(q) ||
          normalizeIngredientKey(s.category || '').includes(q),
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [subRecipes, subSearch]);

  // ---------------- INLINE PRICE QUICK-EDIT ----------------
  const [inlineEditKey, setInlineEditKey] = useState<string | null>(null);
  const [inlinePriceValue, setInlinePriceValue] = useState('');

  const handleSaveChannelPrice = async (
    prod: ProductRecipeRecord,
    channel: FichaChannel,
    nextPrice: number,
  ) => {
    if (!canEdit || !Number.isFinite(nextPrice) || nextPrice < 0) return;
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo alterar / salvar o preço deste produto?',
      detail: `${prod.name} · Canal ${channel}: ${formatBRL(nextPrice)}`,
    });
    if (!confirmed) return;
    const now = new Date().toISOString();
    let updated: ProductRecipeRecord;
    if (activeStoreFilter) {
      const curOverride = prod.storeOverrides?.[activeStoreFilter] || {};
      updated = {
        ...prod,
        storeOverrides: {
          ...(prod.storeOverrides || {}),
          [activeStoreFilter]: {
            ...curOverride,
            storePrice: channel === 'loja' ? nextPrice : curOverride.storePrice ?? prod.storePrice,
            ifoodPrice: channel === 'delivery' ? nextPrice : curOverride.ifoodPrice ?? prod.ifoodPrice,
            expressPrice:
              channel === 'express'
                ? nextPrice
                : curOverride.expressPrice ?? prod.expressPrice ?? prod.storePrice,
          },
        },
        updatedAt: now,
      };
    } else {
      updated = {
        ...prod,
        storePrice: channel === 'loja' ? nextPrice : prod.storePrice,
        ifoodPrice: channel === 'delivery' ? nextPrice : prod.ifoodPrice,
        expressPrice: channel === 'express' ? nextPrice : prod.expressPrice,
        updatedAt: now,
      };
    }

    await upsertDocRecord('products', updated, {
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'cmv',
      action: 'PRECO_ATUALIZADO',
      entityType: 'Produto',
      entityName: prod.name,
      details: `Canal ${channel}: ${formatBRL(nextPrice)}`,
      storeId: activeStoreFilter,
    });
    setInlineEditKey(null);
    flashToast(`Preço ${channel} de "${prod.name}" salvo (${formatBRL(nextPrice)}).`);
  };

  // ---------------- MARKUP CONFIRMATION & PROMO/COMBO INLINE ----------------
  const [editingPromoProd, setEditingPromoProd] = useState<ProductRecipeRecord | null>(null);
  const [promoPctInput, setPromoPctInput] = useState('0');
  const [comboTypeInput, setComboTypeInput] = useState<'pct' | 'brl'>('pct');
  const [comboValInput, setComboValInput] = useState('0');
  const [batchMarkupBusy, setBatchMarkupBusy] = useState(false);

  const handleToggleProductMarkupConfirm = async (
    prod: ProductRecipeRecord,
    channel: 'store' | 'delivery',
  ) => {
    if (!canEdit) return;
    const nextVal =
      channel === 'store'
        ? !prod.storeMarkupConfirmed
        : !prod.deliveryMarkupConfirmed;
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo alterar a confirmação de markup deste produto?',
      detail: `${prod.name} · Canal ${channel === 'store' ? 'Loja' : 'Delivery'}: ${nextVal ? 'Confirmado' : 'Pendente'}`,
    });
    if (!confirmed) return;
    const now = new Date().toISOString();
    const updated: ProductRecipeRecord = {
      ...prod,
      storeMarkupConfirmed:
        channel === 'store' ? nextVal : prod.storeMarkupConfirmed,
      deliveryMarkupConfirmed:
        channel === 'delivery' ? nextVal : prod.deliveryMarkupConfirmed,
      updatedAt: now,
    };
    await upsertDocRecord('products', updated, {
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'cmv',
      action: nextVal ? 'MARKUP_PRODUTO_CONFIRMADO' : 'MARKUP_PRODUTO_PENDENTE',
      entityType: 'Produto',
      entityName: prod.name,
      details: `Canal ${channel === 'store' ? 'Loja' : 'Delivery'}: ${nextVal ? 'Confirmado' : 'Pendente'}`,
    });
    flashToast(
      `Markup ${channel === 'store' ? 'Loja' : 'Delivery'} de "${prod.name}" ${nextVal ? 'confirmado' : 'marcado como pendente'}.`,
    );
  };

  const handleChangeProductMarkupKey = async (
    prod: ProductRecipeRecord,
    channel: 'store' | 'delivery',
    nextKey: MarkupCardKey | 'custom',
  ) => {
    if (!canEdit) return;
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo alterar a regra de markup deste produto?',
      detail: `${prod.name} · Canal ${channel === 'store' ? 'Loja' : 'Delivery'} -> ${nextKey}`,
    });
    if (!confirmed) return;
    const now = new Date().toISOString();
    const updated: ProductRecipeRecord = {
      ...prod,
      storeMarkupKey: channel === 'store' ? nextKey : prod.storeMarkupKey,
      deliveryMarkupKey: channel === 'delivery' ? nextKey : prod.deliveryMarkupKey,
      storeMarkupConfirmed: channel === 'store' ? true : prod.storeMarkupConfirmed,
      deliveryMarkupConfirmed: channel === 'delivery' ? true : prod.deliveryMarkupConfirmed,
      updatedAt: now,
    };
    await upsertDocRecord('products', updated, {
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'cmv',
      action: 'MARKUP_PRODUTO_ALTERADO',
      entityType: 'Produto',
      entityName: prod.name,
      details: `Regra ${channel === 'store' ? 'Loja' : 'Delivery'} -> ${nextKey}`,
    });
    flashToast(`Markup ${channel === 'store' ? 'Loja' : 'Delivery'} de "${prod.name}" atualizado.`);
  };

  const handleBatchAssignPresetMarkup = async (
    channel: 'store' | 'delivery',
    key: MarkupCardKey,
    targets: ProductRecipeRecord[],
  ) => {
    if (!canAdmin || targets.length === 0) return;
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo aplicar esta regra de markup em lote?',
      detail: `${targets.length} produto(s) no canal ${channel === 'store' ? 'Loja' : 'Delivery'} -> "${cmvSettings.cards[key].title}"`,
    });
    if (!confirmed) return;
    setBatchMarkupBusy(true);
    try {
      const now = new Date().toISOString();
      const updated = targets.map((p) => ({
        ...p,
        storeMarkupKey: channel === 'store' ? key : p.storeMarkupKey,
        deliveryMarkupKey: channel === 'delivery' ? key : p.deliveryMarkupKey,
        storeMarkupConfirmed: channel === 'store' ? true : p.storeMarkupConfirmed,
        deliveryMarkupConfirmed: channel === 'delivery' ? true : p.deliveryMarkupConfirmed,
        updatedAt: now,
      }));
      await upsertBatchRecords('products', updated, {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'cmv',
        action: 'MARKUP_LOTE_CONFIRMADO',
        entityType: 'Cardápio',
        entityName: cmvSettings.cards[key].title,
        details: `${updated.length} produtos confirmados no canal ${channel === 'store' ? 'Loja' : 'Delivery'}`,
      });
      flashToast(
        `${updated.length} produto(s) vinculados e confirmados com "${cmvSettings.cards[key].title}".`,
      );
    } finally {
      setBatchMarkupBusy(false);
    }
  };

  const handleQuickChangeProductCategory = async (
    prod: ProductRecipeRecord,
    nextCategory: string,
  ) => {
    if (!canEdit) return;
    const clean = nextCategory.trim() || 'Sem Categoria';
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo alterar a categoria deste produto?',
      detail: `${prod.name} -> ${clean}`,
    });
    if (!confirmed) return;
    const updated: ProductRecipeRecord = {
      ...prod,
      category: clean,
      classification: clean,
      updatedAt: new Date().toISOString(),
    };
    await upsertDocRecord('products', updated, {
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'cmv',
      action: 'CATEGORIA_PRODUTO_ALTERADA',
      entityType: 'Produto',
      entityName: prod.name,
      details: `Categoria -> ${clean}`,
    });
    flashToast(`"${prod.name}" movido para ${clean}.`);
  };

  // ---------------- BULK PRODUCT IMPORTER (LISTA / EXCEL / GOOGLE SHEETS) ----------------
  const [showBulkProdModal, setShowBulkProdModal] = useState(false);
  const [bulkProdText, setBulkProdText] = useState('');
  const [bulkSheetUrl, setBulkSheetUrl] = useState('');
  const [bulkSheetLoading, setBulkSheetLoading] = useState(false);
  const [bulkSheetError, setBulkSheetError] = useState<string | null>(null);
  const [bulkDefaultCat, setBulkDefaultCat] = useState('Sem Categoria');
  const [bulkBusy, setBulkBusy] = useState(false);

  const openBulkProdModal = () => {
    setBulkProdText('');
    setBulkSheetUrl('');
    setBulkSheetError(null);
    setBulkDefaultCat(catFilter !== 'all' ? catFilter : 'Sem Categoria');
    setShowBulkProdModal(true);
  };

  const parsedBulkProductNames = useMemo(() => {
    const IGNORED_HEADERS = new Set([
      'produto',
      'produtos',
      'nome',
      'item',
      'itens',
      'descricao',
      'descrição',
      'cardapio',
      'cardápio',
      'prato',
      'categoria',
    ]);
    const existingKeys = new Set(products.map((p) => p.name.trim().toLowerCase()));
    const seen = new Set<string>();
    const newNames: string[] = [];
    const skippedExisting: string[] = [];

    for (const rawLine of bulkProdText.split(/\r?\n/)) {
      const cols = rawLine.split(/\t|;/).map((c) => c.trim().replace(/^["']|["']$/g, '').trim());
      const candidate = cols.find((c) => c.length > 0 && !/^r?\$?\s*\d+([.,]\d+)?$/i.test(c)) || '';
      if (!candidate) continue;
      const clean = candidate.slice(0, 160);
      const key = clean.toLowerCase();
      if (IGNORED_HEADERS.has(key)) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      if (existingKeys.has(key)) {
        skippedExisting.push(clean);
      } else {
        newNames.push(clean);
      }
    }
    return { newNames, skippedExisting };
  }, [bulkProdText, products]);

  const appendParsedRowsToBulkText = (rows: unknown[][]) => {
    if (!rows.length) {
      setBulkSheetError('Nenhuma linha encontrada na planilha.');
      return;
    }
    const headerRow = rows[0].map((v) => String(v ?? '').trim().toLowerCase());
    let nameColIdx = headerRow.findIndex((h) =>
      ['produto', 'produtos', 'nome', 'item', 'itens', 'descricao', 'descrição', 'cardapio', 'cardápio'].some(
        (kw) => h === kw || h.includes(kw),
      ),
    );
    const hasHeader = nameColIdx >= 0;
    if (nameColIdx < 0) nameColIdx = 0;

    const extracted: string[] = [];
    rows.slice(hasHeader ? 1 : 0).forEach((row) => {
      const cell = String(row[nameColIdx] ?? '').trim();
      if (cell) extracted.push(cell);
    });

    if (extracted.length === 0) {
      setBulkSheetError('Não encontrei nomes de produtos válidos na coluna selecionada.');
      return;
    }
    setBulkSheetError(null);
    setBulkProdText((prev) => (prev.trim() ? `${prev.trim()}\n${extracted.join('\n')}` : extracted.join('\n')));
  };

  const handleBulkFileUpload = async (file: File) => {
    setBulkSheetError(null);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.SheetNames[0];
      if (!firstSheet) {
        setBulkSheetError('A planilha enviada não possui abas válidas.');
        return;
      }
      const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[firstSheet], { header: 1 });
      appendParsedRowsToBulkText(rows);
    } catch {
      setBulkSheetError('Erro ao ler o arquivo. Envie um arquivo .xlsx, .xls ou .csv válido.');
    }
  };

  const handleFetchGoogleSheetUrl = async () => {
    const raw = bulkSheetUrl.trim();
    if (!raw) return;
    const idMatch = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
    if (!idMatch) {
      setBulkSheetError('Link inválido. Cole a URL completa do Google Sheets.');
      return;
    }
    const gidMatch = raw.match(/[?&#]gid=(\d+)/);
    const gid = gidMatch ? gidMatch[1] : '0';
    const csvUrl = `https://docs.google.com/spreadsheets/d/${idMatch[1]}/export?format=csv&gid=${gid}`;

    setBulkSheetLoading(true);
    setBulkSheetError(null);
    try {
      const res = await fetch(csvUrl);
      if (!res.ok) {
        throw new Error('HTTP ' + res.status);
      }
      const text = await res.text();
      if (text.trim().startsWith('<!DOCTYPE') || text.includes('ServiceLogin')) {
        throw new Error('Planilha privada');
      }
      const wb = XLSX.read(text, { type: 'string' });
      const firstSheet = wb.SheetNames[0];
      const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[firstSheet], { header: 1 });
      appendParsedRowsToBulkText(rows);
    } catch {
      setBulkSheetError(
        'Planilha privada ou bloqueada para leitura direta. Compartilhe como "Qualquer pessoa com o link (Leitor)" ou apenas copie a coluna de nomes no Google Sheets e cole na caixa abaixo!',
      );
    } finally {
      setBulkSheetLoading(false);
    }
  };

  const handleConfirmBulkImportProducts = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || parsedBulkProductNames.newNames.length === 0) return;
    const chosenCatPreview = bulkDefaultCat.trim() || 'Sem Categoria';
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo importar estes produtos para o cardápio?',
      detail: `${parsedBulkProductNames.newNames.length} novo(s) produto(s) na categoria "${chosenCatPreview}"`,
    });
    if (!confirmed) return;
    setBulkBusy(true);
    try {
      const now = new Date().toISOString();
      const chosenCat = bulkDefaultCat.trim() || 'Sem Categoria';
      const batchId = Date.now().toString(36);
      const newRecords: ProductRecipeRecord[] = parsedBulkProductNames.newNames.map((name, idx) => ({
        id: `prod_${slugCatId(name).slice(0, 32) || 'item'}_${batchId}_${idx}`,
        name,
        classification: chosenCat,
        category: chosenCat,
        items: [],
        packagingItems: [],
        storePrice: 0,
        ifoodPrice: 0,
        expressPrice: 0,
        targetMarkup: cmvSettings.cards.store.markupDivisor,
        storeMarkupKey: 'store',
        deliveryMarkupKey: 'delivery',
        storeMarkupConfirmed: false,
        deliveryMarkupConfirmed: false,
        updatedAt: now,
      }));

      await upsertBatchRecords('products', newRecords, {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'cmv',
        action: 'PRODUTOS_IMPORTADOS_LOTE',
        entityType: 'Cardápio',
        entityName: `${newRecords.length} produto(s)`,
        details: `Categoria inicial: ${chosenCat}`,
      });

      setShowBulkProdModal(false);
      flashToast(`${newRecords.length} produto(s) inserido(s) com sucesso!`);
    } finally {
      setBulkBusy(false);
    }
  };

  const openPromoComboEditor = (prod: ProductRecipeRecord) => {
    setEditingPromoProd(prod);
    setPromoPctInput(String(prod.promoDiscountPct ?? 0));
    setComboTypeInput(prod.comboDiscountType || 'pct');
    setComboValInput(String(prod.comboDiscountValue ?? 0));
  };

  const handleSavePromoCombo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPromoProd || !canEdit) return;
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo alterar / salvar os descontos de promoção e combo?',
      detail: editingPromoProd.name,
    });
    if (!confirmed) return;
    const promoPct = Math.max(0, Math.min(90, Number(promoPctInput.replace(',', '.')) || 0));
    const comboVal = Math.max(0, Number(comboValInput.replace(',', '.')) || 0);
    const updated: ProductRecipeRecord = {
      ...editingPromoProd,
      promoDiscountPct: promoPct,
      comboDiscountType: comboTypeInput,
      comboDiscountValue: comboVal,
      updatedAt: new Date().toISOString(),
    };
    await upsertDocRecord('products', updated, {
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'cmv',
      action: 'DESCONTO_PROMO_COMBO_SALVO',
      entityType: 'Produto',
      entityName: updated.name,
      details: `Promo: ${promoPct}% · Combo: ${comboTypeInput === 'pct' ? `${comboVal}%` : formatBRL(comboVal)}`,
    });
    setEditingPromoProd(null);
    flashToast(`Regras de Promo/Combo de "${updated.name}" atualizadas.`);
  };

  // ---------------- INGREDIENT MODAL + PACKAGE CALC ----------------
  const [showIngModal, setShowIngModal] = useState(false);
  const [editingIng, setEditingIng] = useState<IngredientRecord | null>(null);
  const [ingName, setIngName] = useState('');
  const [ingCat, setIngCat] = useState('Proteínas');
  const [ingUnit, setIngUnit] = useState('kg');
  const [ingPkgWeight, setIngPkgWeight] = useState('');
  const [ingPkgCost, setIngPkgCost] = useState('');
  const [ingCostKg, setIngCostKg] = useState('');
  const [ingLossPct, setIngLossPct] = useState('0');
  const [ingSupplier, setIngSupplier] = useState('');
  const [ingClearStoreOverrides, setIngClearStoreOverrides] = useState(true);

  const openIngEditor = (ing?: IngredientRecord) => {
    setEditingIng(ing || null);
    setIngName(ing?.name || '');
    setIngCat(ing?.category || ingredientCategories[0] || 'Proteínas');
    setIngUnit(ing?.unit || 'kg');
    setIngPkgWeight(ing?.packageWeight ? String(ing.packageWeight) : '');
    setIngPkgCost(ing?.packageCost ? String(ing.packageCost) : '');
    setIngCostKg(ing ? String(getEffectiveIngredientPurchaseCost(ing)) : '');
    setIngLossPct(ing?.lossFactor ? String(Math.round(ing.lossFactor * 100)) : '0');
    setIngSupplier(ing?.supplier || '');
    setIngClearStoreOverrides(true);
    setShowIngModal(true);
  };

  const applyPackageCalculator = (pkgW: string, pkgC: string, unit: string) => {
    const w = Number(pkgW.replace(',', '.'));
    const c = Number(pkgC.replace(',', '.'));
    if (w > 0 && c > 0) {
      const normU = normalizeIngredientKey(unit);
      if (normU === 'kg' || normU === 'l' || normU === 'lt') {
        setIngCostKg(((c / w) * 1000).toFixed(2));
      } else {
        setIngCostKg((c / w).toFixed(2));
      }
    }
  };

  const cascadeCatalogCostsToDb = async (
    mergedIngredients: IngredientRecord[],
    now: string,
    includeSubRecipes = true,
  ): Promise<{ subsUpdated: number; prodsUpdated: number }> => {
    const normalizedIngs = mergedIngredients.map((ing) => {
      const eff =
        ing.storeCostManual !== undefined &&
        ing.storeCostManual !== null &&
        ing.storeCostManual > 0
          ? ing.storeCostManual
          : ing.costPerKg;
      return {
        ...ing,
        costPerKg: eff,
        cost: getBaseUnitCost(eff, ing.unit),
      };
    });

    const nextSubsAll = subRecipes.map((sr) =>
      computeSubRecipeMetrics(sr, normalizedIngs, subRecipes),
    );
    const changedSubs: SubRecipeRecord[] = [];
    if (includeSubRecipes) {
      nextSubsAll.forEach((nextSr, i) => {
        const prevSr = subRecipes[i];
        if (
          Math.abs((prevSr.totalCost || 0) - nextSr.totalCost) >= 0.01 ||
          Math.abs((prevSr.costPerUnit || 0) - nextSr.costPerUnit) >= 1e-5
        ) {
          changedSubs.push({ ...nextSr, updatedAt: now });
        }
      });
      if (changedSubs.length > 0) {
        await upsertBatchRecords('subrecipes', changedSubs);
      }
    }

    const changedProds: ProductRecipeRecord[] = [];
    for (const p of products) {
      if (!p.items || p.items.length === 0) continue;
      const summary = computeProductCostSummary(
        p,
        normalizedIngs,
        nextSubsAll,
        cmvSettings,
        undefined,
        products,
      );
      let anyChanged = false;
      const nextItems = summary.resolvedItems.map(({ item, resolved }) => {
        const nextCost = resolved.totalCost;
        const nextId =
          (resolved.matchedType === 'ingredient' || resolved.matchedType === 'subrecipe') &&
          resolved.matchedId
            ? resolved.matchedId
            : item.ingredientId;
        if (
          Math.abs((item.cost || 0) - nextCost) >= 0.01 ||
          (nextId && nextId !== item.ingredientId)
        ) {
          anyChanged = true;
        }
        const nextItem: RecipeItemRecord = {
          ...item,
          cost: nextCost,
        };
        if (nextId !== undefined) {
          nextItem.ingredientId = nextId;
        }
        return nextItem;
      });
      if (anyChanged) {
        changedProds.push({ ...p, items: nextItems, updatedAt: now });
      }
    }
    if (changedProds.length > 0) {
      await upsertBatchRecords('products', changedProds);
    }

    return { subsUpdated: changedSubs.length, prodsUpdated: changedProds.length };
  };

  const handleSaveIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    const enteredCostPerKg = Number(ingCostKg.replace(',', '.')) || 0;
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo alterar / salvar as alterações deste insumo?',
      detail: `${ingName.trim()} · ${formatBRL(enteredCostPerKg)}/${ingUnit}${editingIng && !activeStoreFilter ? ' (recalcula fichas vinculadas)' : ''}`,
    });
    if (!confirmed) return;
    const lossFactor = (Number(ingLossPct.replace(',', '.')) || 0) / 100;
    const now = new Date().toISOString();
    const isStoreOverrideMode = Boolean(editingIng && activeStoreFilter);
    const nextGlobalCostPerKg = isStoreOverrideMode ? editingIng!.costPerKg : enteredCostPerKg;
    const baseCost = getBaseUnitCost(nextGlobalCostPerKg, ingUnit);
    const nextOverrides = isStoreOverrideMode
      ? { ...(editingIng?.storeCostOverrides || {}), [activeStoreFilter!]: enteredCostPerKg }
      : ingClearStoreOverrides
        ? {}
        : editingIng?.storeCostOverrides;

    const currentYm = now.slice(0, 7);
    const nextPrices = { ...(editingIng?.prices || {}) };
    if (!isStoreOverrideMode && nextGlobalCostPerKg > 0) {
      const prevEffective = editingIng ? getEffectiveIngredientPurchaseCost(editingIng) : 0;
      if (
        !editingIng ||
        nextGlobalCostPerKg !== editingIng.costPerKg ||
        nextGlobalCostPerKg !== prevEffective ||
        Object.keys(nextPrices).length === 0
      ) {
        nextPrices[currentYm] = nextGlobalCostPerKg;
      }
    }

    const record: IngredientRecord = {
      id: editingIng?.id || `ing_${Date.now()}`,
      sku: editingIng?.sku,
      name: ingName.trim(),
      category: ingCat.trim() || 'Geral',
      unit: ingUnit,
      costPerKg: nextGlobalCostPerKg,
      cost: baseCost,
      packageWeight: ingPkgWeight ? Number(ingPkgWeight.replace(',', '.')) || 0 : undefined,
      packageCost: ingPkgCost ? Number(ingPkgCost.replace(',', '.')) || 0 : undefined,
      lossFactor,
      alertThresholdPct: editingIng?.alertThresholdPct,
      currentStock: editingIng?.currentStock,
      minStock: editingIng?.minStock,
      supplier: ingSupplier.trim() || undefined,
      prices: nextPrices,
      storeCostManual: isStoreOverrideMode ? editingIng?.storeCostManual ?? null : null,
      storeCostOverrides: nextOverrides,
      updatedAt: now,
    };
    await upsertDocRecord('ingredients', record, {
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'cmv',
      action: editingIng ? 'INSUMO_EDITADO' : 'INSUMO_CRIADO',
      entityType: 'Insumo',
      entityName: record.name,
      details: `${isStoreOverrideMode ? `Override ${activeStoreFilter}: ` : 'Global: '}${formatBRL(enteredCostPerKg)}/${record.unit} · Perda: ${(lossFactor * 100).toFixed(0)}%`,
      storeId: activeStoreFilter,
    });

    let cascadeNote = '';
    if (!isStoreOverrideMode) {
      try {
        const mergedIngredients = editingIng
          ? ingredients.map((i) => (i.id === record.id ? record : i))
          : [...ingredients, record];
        const { subsUpdated, prodsUpdated } = await cascadeCatalogCostsToDb(mergedIngredients, now, true);
        if (subsUpdated > 0 || prodsUpdated > 0) {
          cascadeNote = ` · ${prodsUpdated} ficha(s) e ${subsUpdated} sub-receita(s) recalculadas`;
        }
      } catch (err) {
        console.warn('Recálculo em cascata ignorado:', err);
      }
    }

    setShowIngModal(false);
    flashToast(
      `Insumo "${record.name}" atualizado${isStoreOverrideMode ? ` na unidade ${activeStoreLabel}` : ''}${cascadeNote}.`,
    );
  };

  // ---------------- BATCH INGREDIENT ADJUSTMENT (%) + PREVIEW ----------------
  const [showBatchReajuste, setShowBatchReajuste] = useState(false);
  const [reajustePct, setReajustePct] = useState('5');
  const [reajusteCat, setReajusteCat] = useState('all');
  const [reajusteExcludedIds, setReajusteExcludedIds] = useState<Set<string>>(new Set());
  const [cascadeSubsOnReajuste, setCascadeSubsOnReajuste] = useState(true);
  const [reajusteBusy, setReajusteBusy] = useState(false);

  const reajustePreview = useMemo(() => {
    const pct = Number(reajustePct.replace(',', '.')) || 0;
    const mult = 1 + pct / 100;
    return ingredients
      .filter((i) => reajusteCat === 'all' || i.category === reajusteCat)
      .map((ing) => {
        const currentPurchase = getEffectiveIngredientPurchaseCost(ing);
        return {
          ing,
          selected: !reajusteExcludedIds.has(ing.id),
          nextCostPerKg: Number((currentPurchase * mult).toFixed(2)),
        };
      });
  }, [ingredients, reajusteCat, reajustePct, reajusteExcludedIds, activeStoreFilter]);

  const handleApplyBatchReajuste = async (e: React.FormEvent) => {
    e.preventDefault();
    const pct = Number(reajustePct.replace(',', '.'));
    const targets = reajustePreview.filter((r) => r.selected);
    if (!Number.isFinite(pct) || pct === 0 || targets.length === 0) return;
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo aplicar o reajuste em lote nos insumos?',
      detail: `${targets.length} insumo(s) · Ajuste de ${pct > 0 ? '+' : ''}${pct}%`,
    });
    if (!confirmed) return;
    setReajusteBusy(true);
    try {
      const now = new Date().toISOString();
      const currentYm = now.slice(0, 7);
      const updatedIngredients: IngredientRecord[] = targets.map(({ ing, nextCostPerKg }) => ({
        ...ing,
        costPerKg: nextCostPerKg,
        cost: getBaseUnitCost(nextCostPerKg, ing.unit),
        storeCostManual: null,
        prices: { ...(ing.prices || {}), [currentYm]: nextCostPerKg },
        updatedAt: now,
      }));

      await upsertBatchRecords('ingredients', updatedIngredients, {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'cmv',
        action: 'INSUMOS_REAJUSTE_LOTE',
        entityType: 'Insumo',
        entityName: reajusteCat === 'all' ? 'Insumos Selecionados' : reajusteCat,
        details: `${updatedIngredients.length} insumos ajustados em ${pct > 0 ? '+' : ''}${pct}%`,
      });

      let prodsUpdated = 0;
      try {
        const updatedMap = new Map(updatedIngredients.map((i) => [i.id, i]));
        const mergedIngredients = ingredients.map((i) => updatedMap.get(i.id) || i);
        const res = await cascadeCatalogCostsToDb(
          mergedIngredients,
          now,
          cascadeSubsOnReajuste,
        );
        prodsUpdated = res.prodsUpdated;
      } catch (err) {
        console.warn('Recálculo em cascata ignorado:', err);
      }

      setShowBatchReajuste(false);
      flashToast(
        `${updatedIngredients.length} insumo(s) reajustados em ${pct > 0 ? '+' : ''}${pct}%${prodsUpdated > 0 ? ` e ${prodsUpdated} ficha(s) recalculadas` : ''}.`,
      );
    } finally {
      setReajusteBusy(false);
    }
  };

  // ---------------- BATCH LINK INGREDIENT TO PRODUCTS ----------------
  const [batchLinkIng, setBatchLinkIng] = useState<IngredientRecord | null>(null);
  const [batchLinkIngSearch, setBatchLinkIngSearch] = useState('');
  const [batchLinkIngSelectedIds, setBatchLinkIngSelectedIds] = useState<Set<string>>(new Set());
  const [batchLinkIngWeight, setBatchLinkIngWeight] = useState('50');
  const [batchLinkIngChannel, setBatchLinkIngChannel] = useState<'all' | 'loja' | 'delivery' | 'express'>('all');
  const [batchLinkIngBusy, setBatchLinkIngBusy] = useState(false);

  const handleOpenBatchLinkIng = (ing: IngredientRecord) => {
    const ingKey = normalizeIngredientKey(ing.name);
    const prelinked = new Set(
      products
        .filter((p) =>
          p.items.some(
            (it) =>
              it.ingredientId === ing.id ||
              normalizeIngredientKey(it.ingredientName) === ingKey,
          ),
        )
        .map((p) => p.id),
    );
    setBatchLinkIng(ing);
    setBatchLinkIngSelectedIds(prelinked);
    setBatchLinkIngSearch('');
    setBatchLinkIngWeight('50');
    setBatchLinkIngChannel('all');
  };

  const handleConfirmBatchLinkIng = async () => {
    if (!batchLinkIng || batchLinkIngSelectedIds.size === 0 || !canEdit) return;
    const w = Number(batchLinkIngWeight.replace(',', '.')) || 0;
    if (w <= 0) return;
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo vincular este insumo às fichas selecionadas?',
      detail: `${batchLinkIng.name} (${w}) em ${batchLinkIngSelectedIds.size} produto(s)`,
    });
    if (!confirmed) return;
    setBatchLinkIngBusy(true);
    try {
      const now = new Date().toISOString();
      const ingKey = normalizeIngredientKey(batchLinkIng.name);
      const normU = normalizeIngredientKey(batchLinkIng.unit);
      const itemUnit =
        normU === 'kg' ? 'g' : normU === 'l' || normU === 'lt' ? 'ml' : batchLinkIng.unit;
      const lossMult = 1 + (batchLinkIng.lossFactor || 0);
      const lineCost = Number((w * batchLinkIng.cost * lossMult).toFixed(2));
      const targets = products.filter((p) => batchLinkIngSelectedIds.has(p.id));
      const updatedProds: ProductRecipeRecord[] = targets.map((p) => {
        const idx = p.items.findIndex(
          (it) =>
            it.ingredientId === batchLinkIng.id ||
            normalizeIngredientKey(it.ingredientName) === ingKey,
        );
        const nextItems = [...p.items];
        if (idx >= 0) {
          nextItems[idx] = {
            ...nextItems[idx],
            itemType: 'ingredient',
            ingredientId: batchLinkIng.id,
            ingredientName: batchLinkIng.name,
            weight: w,
            unit: itemUnit,
            channel: batchLinkIngChannel,
            cost: lineCost,
          };
        } else {
          nextItems.push({
            itemType: 'ingredient',
            ingredientId: batchLinkIng.id,
            ingredientName: batchLinkIng.name,
            weight: w,
            unit: itemUnit,
            channel: batchLinkIngChannel,
            cost: lineCost,
          });
        }
        return { ...p, items: nextItems, updatedAt: now };
      });
      await upsertBatchRecords('products', updatedProds, {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'cmv',
        action: 'INSUMO_VINCULO_LOTE',
        entityType: 'Insumo',
        entityName: batchLinkIng.name,
        details: `Vinculado (${w}${itemUnit}) a ${updatedProds.length} fichas`,
      });
      setBatchLinkIng(null);
      flashToast(`Insumo "${batchLinkIng.name}" vinculado a ${updatedProds.length} ficha(s).`);
    } finally {
      setBatchLinkIngBusy(false);
    }
  };

  // ---------------- FULL PRODUCT TECHNICAL SHEET MODAL ----------------
  const [showProdModal, setShowProdModal] = useState(false);
  const [editingProd, setEditingProd] = useState<ProductRecipeRecord | null>(null);
  const [replicaFromName, setReplicaFromName] = useState<string | null>(null);
  const [pName, setPName] = useState('');
  const [pClass, setPClass] = useState('Crepe Mega');
  const [pCat, setPCat] = useState('Classicos');
  const [pStorePrice, setPStorePrice] = useState('');
  const [pIfoodPrice, setPIfoodPrice] = useState('');
  const [pExpressPrice, setPExpressPrice] = useState('');
  const [pStoreMarkupKey, setPStoreMarkupKey] = useState<MarkupCardKey | 'custom'>('store');
  const [pDeliveryMarkupKey, setPDeliveryMarkupKey] = useState<MarkupCardKey | 'custom'>('delivery');
  const [pStoreMarkupConfirmed, setPStoreMarkupConfirmed] = useState(false);
  const [pDeliveryMarkupConfirmed, setPDeliveryMarkupConfirmed] = useState(false);
  const [pPromoDiscountPct, setPPromoDiscountPct] = useState('0');
  const [pComboDiscountType, setPComboDiscountType] = useState<'pct' | 'brl'>('pct');
  const [pComboDiscountValue, setPComboDiscountValue] = useState('0');
  const [pTargetMarkup, setPTargetMarkup] = useState('4.17');
  const [pSkipDefaultPkg, setPSkipDefaultPkg] = useState(false);
  const [pNotes, setPNotes] = useState('');
  const [pItems, setPItems] = useState<RecipeItemRecord[]>([]);
  const [pPkgItems, setPPkgItems] = useState<PackagingItemRecord[]>([]);
  const [linkingIdx, setLinkingIdx] = useState<number | null>(null);

  const [addItemSourceType, setAddItemSourceType] = useState<'ingredient' | 'subrecipe' | 'product' | 'combo_products'>('ingredient');
  const [addItemSourceId, setAddItemSourceId] = useState('');
  const [addItemSearch, setAddItemSearch] = useState('');
  const [addItemDropdownOpen, setAddItemDropdownOpen] = useState(false);
  const [relinkSearch, setRelinkSearch] = useState('');
  const [addItemWeight, setAddItemWeight] = useState('50');
  const [addItemChannel, setAddItemChannel] = useState<'all' | 'loja' | 'delivery' | 'express'>('all');
  const [itemWeightDrafts, setItemWeightDrafts] = useState<Record<number, string>>({});

  const [comboPickerSearch, setComboPickerSearch] = useState('');
  const [comboPickerCat, setComboPickerCat] = useState('all');
  const [comboPickerChannel, setComboPickerChannel] = useState<'all' | 'loja' | 'delivery' | 'express'>('all');
  const [comboPickerQtys, setComboPickerQtys] = useState<Record<string, string>>({});

  const [addPkgName, setAddPkgName] = useState('');
  const [addPkgCost, setAddPkgCost] = useState('');
  const [addPkgChannel, setAddPkgChannel] = useState<'all' | 'loja' | 'delivery' | 'express'>('all');

  // ---------------- BATCH TECHNICAL SHEET REPLICATION ----------------
  const [showBatchReplicaModal, setShowBatchReplicaModal] = useState(false);
  const [replicaSourceCat, setReplicaSourceCat] = useState('all');
  const [replicaTargetCat, setReplicaTargetCat] = useState('Crepe Midi Salgados');
  const [replicaFindText, setReplicaFindText] = useState('Mega');
  const [replicaReplaceText, setReplicaReplaceText] = useState('Midi');
  const [replicaSuffix, setReplicaSuffix] = useState(' (Cópia)');
  const [replicaWeightFactorPct, setReplicaWeightFactorPct] = useState('100');
  const [replicaCopyPrices, setReplicaCopyPrices] = useState(true);
  const [replicaSelectedIds, setReplicaSelectedIds] = useState<Set<string>>(new Set());
  const [replicaBusy, setReplicaBusy] = useState(false);

  const openProdEditor = (prod?: ProductRecipeRecord, asReplica = false) => {
    setEditingProd(asReplica ? null : prod || null);
    setReplicaFromName(asReplica && prod ? prod.name : null);
    setPName(prod ? (asReplica ? `${prod.name} (Cópia)` : prod.name) : '');
    const defaultCat =
      catFilter !== 'all' && catFilter !== 'Sem Categoria'
        ? catFilter
        : productCategories[0] || 'Crepe Mega Salgados';
    setPClass(prod?.classification || defaultCat);
    setPCat(prod?.category || defaultCat);
    const override =
      !asReplica && activeStoreFilter && prod?.storeOverrides
        ? prod.storeOverrides[activeStoreFilter]
        : undefined;
    const baseStore = override?.storePrice ?? prod?.storePrice ?? 0;
    const baseIfood = override?.ifoodPrice ?? prod?.ifoodPrice ?? 0;
    const baseExpress = override?.expressPrice ?? prod?.expressPrice ?? baseStore;
    setPStorePrice(String(baseStore));
    setPIfoodPrice(String(baseIfood));
    setPExpressPrice(String(baseExpress));
    setPStoreMarkupKey(prod?.storeMarkupKey || 'store');
    setPDeliveryMarkupKey(prod?.deliveryMarkupKey || 'delivery');
    setPStoreMarkupConfirmed(asReplica ? false : Boolean(prod?.storeMarkupConfirmed));
    setPDeliveryMarkupConfirmed(asReplica ? false : Boolean(prod?.deliveryMarkupConfirmed));
    setPPromoDiscountPct(String(prod?.promoDiscountPct ?? 0));
    setPComboDiscountType(prod?.comboDiscountType || 'pct');
    setPComboDiscountValue(String(prod?.comboDiscountValue ?? 0));
    setPTargetMarkup(
      String(prod?.targetMarkup || cmvSettings.cards.store.markupDivisor),
    );
    setPSkipDefaultPkg(Boolean(prod?.skipDefaultPackaging));
    setPNotes(prod?.notes || '');
    setPItems(prod?.items ? prod.items.map((it) => ({ ...it })) : []);
    setPPkgItems(
      prod?.packagingItems ? prod.packagingItems.map((pk) => ({ ...pk })) : [],
    );
    setItemWeightDrafts({});
    setLinkingIdx(null);
    setRelinkSearch('');
    setAddItemSourceType('ingredient');
    setAddItemSourceId('');
    setAddItemSearch('');
    setAddItemDropdownOpen(false);
    setAddItemWeight('50');
    setComboPickerSearch('');
    setComboPickerCat('all');
    setComboPickerChannel('all');
    setComboPickerQtys({});
    setShowProdModal(true);
  };

  const suggestTargetCatForSource = (srcCat: string): string => {
    if (srcCat && /mega/i.test(srcCat)) {
      const midiCandidate = srcCat.replace(/mega/gi, 'Midi');
      const matched = productCategories.find(
        (c) => c.trim().toLowerCase() === midiCandidate.trim().toLowerCase(),
      );
      if (matched) return matched;
    }
    const anyMidi = productCategories.find((c) => /midi/i.test(c));
    if (srcCat && srcCat !== 'all' && productCategories.includes(srcCat)) {
      return anyMidi && /mega/i.test(srcCat) ? anyMidi : srcCat;
    }
    return anyMidi || productCategories[0] || 'Sem Categoria';
  };

  const openBatchReplicaModal = () => {
    const initialSrc =
      catFilter !== 'all'
        ? catFilter
        : productCategories.find(
            (c) =>
              /mega/i.test(c) &&
              products.some(
                (p) => (p.category || p.classification || '').trim().toLowerCase() === c.toLowerCase(),
              ),
          ) || 'all';
    setReplicaSourceCat(initialSrc);
    setReplicaTargetCat(suggestTargetCatForSource(initialSrc));

    const matchingProds =
      initialSrc === 'all'
        ? []
        : products.filter((p) => {
            const c = (p.category || p.classification || 'Sem Categoria').trim().toLowerCase();
            return c === initialSrc.trim().toLowerCase();
          });

    const hasMega =
      /mega/i.test(initialSrc) || matchingProds.some((p) => /\bmega\b/i.test(p.name));
    setReplicaFindText(hasMega ? 'Mega' : '');
    setReplicaReplaceText(hasMega ? 'Midi' : '');
    setReplicaSuffix(' (Cópia)');
    setReplicaWeightFactorPct('100');
    setReplicaCopyPrices(true);
    setReplicaSelectedIds(new Set(matchingProds.map((p) => p.id)));
    setShowBatchReplicaModal(true);
  };

  const replicaSourceProducts = useMemo(() => {
    const target = replicaSourceCat.trim().toLowerCase();
    return products
      .filter((p) => {
        if (replicaSourceCat === 'all') return true;
        const c = (p.category || p.classification || 'Sem Categoria').trim().toLowerCase();
        return c === target || (p.classification || '').trim().toLowerCase() === target;
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [products, replicaSourceCat]);

  const computeReplicatedName = (origName: string): string => {
    const findClean = replicaFindText.trim();
    let candidate = origName.trim();
    if (findClean) {
      const escaped = findClean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'gi');
      if (regex.test(candidate)) {
        candidate = candidate.replace(regex, replicaReplaceText).replace(/\s{2,}/g, ' ').trim();
      } else if (replicaSuffix.trim()) {
        candidate = `${candidate}${replicaSuffix}`;
      }
    } else if (replicaSuffix.trim()) {
      candidate = `${candidate}${replicaSuffix}`;
    }
    if (!candidate) candidate = `${origName.trim()} (Cópia)`;
    if (candidate.toLowerCase() === origName.trim().toLowerCase()) {
      candidate = `${candidate}${replicaSuffix.trim() ? replicaSuffix : ' (Cópia)'}`;
    }
    return candidate.slice(0, 160);
  };

  const replicaSelectedPreview = useMemo(() => {
    const existingKeys = new Set(products.map((p) => p.name.trim().toLowerCase()));
    const batchUsedKeys = new Set<string>();
    return replicaSourceProducts
      .filter((p) => replicaSelectedIds.has(p.id))
      .map((src) => {
        let nextName = computeReplicatedName(src.name);
        let dedup = 2;
        while (
          (existingKeys.has(nextName.trim().toLowerCase()) ||
            batchUsedKeys.has(nextName.trim().toLowerCase())) &&
          dedup < 50
        ) {
          nextName = `${computeReplicatedName(src.name).slice(0, 150)} (${dedup})`;
          dedup += 1;
        }
        batchUsedKeys.add(nextName.trim().toLowerCase());
        return { src, nextName };
      });
  }, [
    products,
    replicaSourceProducts,
    replicaSelectedIds,
    replicaFindText,
    replicaReplaceText,
    replicaSuffix,
  ]);

  const handleConfirmBatchReplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || replicaSelectedPreview.length === 0) return;
    const rawPct = parseDecimalInput(replicaWeightFactorPct);
    const factor = rawPct > 0 ? rawPct / 100 : 1;
    const targetCatClean = replicaTargetCat.trim() || 'Sem Categoria';

    const confirmed = await confirmAction({
      message: `Você deseja mesmo replicar ${replicaSelectedPreview.length} ficha(s) técnica(s)?`,
      detail: `Destino: ${targetCatClean} · Proporção dos pesos: ${Math.round(factor * 100)}%`,
    });
    if (!confirmed) return;

    setReplicaBusy(true);
    try {
      const now = new Date().toISOString();
      const baseTs = Date.now();
      const newDocs: ProductRecipeRecord[] = replicaSelectedPreview.map(({ src, nextName }, idx) => {
        const clonedItems: RecipeItemRecord[] = (src.items || []).slice(0, 100).map((it) => {
          const nextWeight = Number((it.weight * factor).toFixed(4));
          const nextCost = Number(((it.cost || 0) * factor).toFixed(2));
          const itemCopy: RecipeItemRecord = {
            ingredientName: it.ingredientName,
            weight: nextWeight,
            unit: it.unit,
            cost: nextCost,
            channel: it.channel || 'all',
          };
          if (it.ingredientId !== undefined) itemCopy.ingredientId = it.ingredientId;
          if (it.productId !== undefined) itemCopy.productId = it.productId;
          if (it.itemType !== undefined) itemCopy.itemType = it.itemType;
          return itemCopy;
        });

        const clonedPkg: PackagingItemRecord[] = (src.packagingItems || [])
          .slice(0, 30)
          .map((pk) => ({
            name: pk.name,
            cost: pk.cost,
            channel: pk.channel || 'all',
          }));

        const docRec: ProductRecipeRecord = {
          id: `prod_${baseTs}_${idx}`,
          name: nextName,
          classification: targetCatClean,
          category: targetCatClean,
          items: clonedItems,
          packagingItems: clonedPkg,
          storePrice: replicaCopyPrices ? src.storePrice || 0 : 0,
          ifoodPrice: replicaCopyPrices ? src.ifoodPrice || 0 : 0,
          expressPrice: replicaCopyPrices ? src.expressPrice ?? src.storePrice ?? 0 : 0,
          targetMarkup:
            typeof src.targetMarkup === 'number'
              ? src.targetMarkup
              : cmvSettings.cards.store.markupDivisor,
          storeMarkupConfirmed: false,
          deliveryMarkupConfirmed: false,
          updatedAt: now,
        };
        if (src.storeMarkupKey !== undefined) docRec.storeMarkupKey = src.storeMarkupKey;
        if (src.deliveryMarkupKey !== undefined) docRec.deliveryMarkupKey = src.deliveryMarkupKey;
        if (typeof src.promoDiscountPct === 'number') docRec.promoDiscountPct = src.promoDiscountPct;
        if (src.comboDiscountType === 'pct' || src.comboDiscountType === 'brl') {
          docRec.comboDiscountType = src.comboDiscountType;
        }
        if (typeof src.comboDiscountValue === 'number') {
          docRec.comboDiscountValue = src.comboDiscountValue;
        }
        if (typeof src.skipDefaultPackaging === 'boolean') {
          docRec.skipDefaultPackaging = src.skipDefaultPackaging;
        }
        if (src.notes) docRec.notes = src.notes;
        return docRec;
      });

      await upsertBatchRecords('products', newDocs, {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'cmv',
        action: 'FICHAS_REPLICADAS_LOTE',
        entityType: 'Produto',
        entityName: targetCatClean,
        details: `${newDocs.length} ficha(s) replicada(s) · Pesos: ${Math.round(factor * 100)}%`,
        storeId: activeStoreFilter,
      });

      setShowBatchReplicaModal(false);
      setCatFilter(targetCatClean);
      flashToast(
        `${newDocs.length} ficha(s) técnica(s) replicada(s) em "${targetCatClean}". Ajuste manualmente cada ficha conforme necessário.`,
      );
    } finally {
      setReplicaBusy(false);
    }
  };

  const handleAddRecipeItem = () => {
    const w = Number(addItemWeight.replace(',', '.')) || 0;
    if (w <= 0) return;

    if (addItemSourceType === 'subrecipe') {
      const sub = effectiveSubRecipes.find((s) => s.id === addItemSourceId) || subRecipes.find((s) => s.id === addItemSourceId);
      if (!sub) return;
      const cost = Number((w * sub.costPerUnit).toFixed(2));
      setPItems((prev) => [
        ...prev,
        {
          ingredientId: sub.id,
          ingredientName: sub.name,
          weight: w,
          unit: sub.unit || 'g',
          cost,
          channel: addItemChannel,
          itemType: 'subrecipe',
        },
      ]);
      setAddItemSourceId('');
      setAddItemSearch('');
      setAddItemDropdownOpen(false);
    } else if (addItemSourceType === 'product') {
      const refProd = products.find((p) => p.id === addItemSourceId);
      if (!refProd || refProd.id === editingProd?.id) return;
      const sum = productSummaries.get(refProd.id);
      const unitCost = !sum
        ? 0
        : addItemChannel === 'delivery'
          ? sum.deliveryItemsCost
          : addItemChannel === 'express'
            ? sum.expressItemsCost
            : addItemChannel === 'loja'
              ? sum.storeItemsCost
              : sum.storeItemsCost > 0
                ? sum.storeItemsCost
                : sum.deliveryItemsCost > 0
                  ? sum.deliveryItemsCost
                  : sum.expressItemsCost;
      setPItems((prev) => [
        ...prev,
        {
          productId: refProd.id,
          ingredientName: refProd.name,
          weight: w,
          unit: 'un',
          cost: Number((w * unitCost).toFixed(2)),
          channel: addItemChannel,
          itemType: 'product',
        },
      ]);
      setAddItemSourceId('');
      setAddItemSearch('');
      setAddItemDropdownOpen(false);
    } else {
      const ing = effectiveIngredients.find((i) => i.id === addItemSourceId) || ingredients.find((i) => i.id === addItemSourceId);
      if (!ing) return;
      const lossMult = 1 + (ing.lossFactor || 0);
      const cost = Number((w * ing.cost * lossMult).toFixed(2));
      const normU = normalizeIngredientKey(ing.unit);
      setPItems((prev) => [
        ...prev,
        {
          ingredientId: ing.id,
          ingredientName: ing.name,
          weight: w,
          unit: normU === 'kg' ? 'g' : normU === 'l' || normU === 'lt' ? 'ml' : ing.unit,
          cost,
          channel: addItemChannel,
          itemType: 'ingredient',
        },
      ]);
      setAddItemSourceId('');
      setAddItemSearch('');
      setAddItemDropdownOpen(false);
    }
  };

  const handleRelinkRecipeItem = (idx: number, sourceValue: string) => {
    const [kind, id] = sourceValue.split('::');
    if (kind === 'sub') {
      const sub = effectiveSubRecipes.find((s) => s.id === id) || subRecipes.find((s) => s.id === id);
      if (!sub) return;
      setPItems((prev) =>
        prev.map((it, i) =>
          i === idx
            ? {
                ...it,
                itemType: 'subrecipe',
                ingredientId: sub.id,
                ingredientName: sub.name,
                unit: sub.unit || it.unit,
                cost: Number((it.weight * sub.costPerUnit).toFixed(2)),
              }
            : it,
        ),
      );
    } else if (kind === 'prod') {
      const refProd = products.find((p) => p.id === id);
      if (!refProd || refProd.id === editingProd?.id) return;
      const sum = productSummaries.get(refProd.id);
      setPItems((prev) =>
        prev.map((it, i) => {
          if (i !== idx) return it;
          const ch = it.channel || 'all';
          const unitCost = !sum
            ? 0
            : ch === 'delivery'
              ? sum.deliveryItemsCost
              : ch === 'express'
                ? sum.expressItemsCost
                : ch === 'loja'
                  ? sum.storeItemsCost
                  : sum.storeItemsCost > 0
                    ? sum.storeItemsCost
                    : sum.deliveryItemsCost > 0
                      ? sum.deliveryItemsCost
                      : sum.expressItemsCost;
          return {
            ...it,
            itemType: 'product',
            productId: refProd.id,
            ingredientName: refProd.name,
            unit: 'un',
            cost: Number(((it.weight > 0 ? it.weight : 1) * unitCost).toFixed(2)),
          };
        }),
      );
    } else if (kind === 'ing') {
      const ing = effectiveIngredients.find((x) => x.id === id) || ingredients.find((x) => x.id === id);
      if (!ing) return;
      const normU = normalizeIngredientKey(ing.unit);
      const nextUnit = normU === 'kg' ? 'g' : normU === 'l' || normU === 'lt' ? 'ml' : ing.unit;
      setPItems((prev) =>
        prev.map((it, i) =>
          i === idx
            ? {
                ...it,
                itemType: 'ingredient',
                ingredientId: ing.id,
                ingredientName: ing.name,
                unit: nextUnit,
                cost: Number((it.weight * ing.cost * (1 + (ing.lossFactor || 0))).toFixed(2)),
              }
            : it,
        ),
      );
    }
    setLinkingIdx(null);
    setRelinkSearch('');
  };

  const handleUpdateRecipeItemWeight = (
    idx: number,
    rawVal: string,
    isFallback: boolean,
    commitZero = false,
  ) => {
    const nextWeight = Math.max(0, parseDecimalInput(rawVal));
    if (isFallback && nextWeight === 0 && !commitZero) return;
    setPItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const nextCost =
          isFallback && it.weight > 0
            ? Number(((it.cost || 0) * (nextWeight / it.weight)).toFixed(2))
            : it.cost;
        return { ...it, weight: nextWeight, cost: nextCost };
      }),
    );
  };

  const handleUpdateRecipeItemChannel = (
    idx: number,
    channel: 'all' | 'loja' | 'delivery' | 'express',
  ) => {
    setPItems((prev) => prev.map((it, i) => (i === idx ? { ...it, channel } : it)));
  };

  const handleAddPkgItem = () => {
    if (!addPkgName.trim()) return;
    setPPkgItems((prev) => [
      ...prev,
      {
        name: addPkgName.trim(),
        cost: Number(addPkgCost.replace(',', '.')) || 0,
        channel: addPkgChannel,
      },
    ]);
    setAddPkgName('');
    setAddPkgCost('');
  };

  const draftProductSummary = useMemo(() => {
    const draft: ProductRecipeRecord = {
      id: editingProd?.id || 'draft',
      name: pName || 'Novo Produto',
      classification: pClass,
      category: pCat,
      items: pItems,
      packagingItems: pPkgItems,
      storePrice: Number(pStorePrice.replace(',', '.')) || 0,
      ifoodPrice: Number(pIfoodPrice.replace(',', '.')) || 0,
      expressPrice: Number(pExpressPrice.replace(',', '.')) || 0,
      targetMarkup: Number(pTargetMarkup.replace(',', '.')) || cmvSettings.cards.store.markupDivisor,
      storeMarkupKey: pStoreMarkupKey,
      deliveryMarkupKey: pDeliveryMarkupKey,
      skipDefaultPackaging: pSkipDefaultPkg,
      updatedAt: editingProd?.updatedAt || new Date().toISOString(),
    };
    return computeProductCostSummary(
      draft,
      effectiveIngredients,
      effectiveSubRecipes,
      cmvSettings,
      activeStoreFilter,
      products,
    );
  }, [
    editingProd,
    pName,
    pClass,
    pCat,
    pItems,
    pPkgItems,
    pStorePrice,
    pIfoodPrice,
    pExpressPrice,
    pTargetMarkup,
    pStoreMarkupKey,
    pDeliveryMarkupKey,
    pSkipDefaultPkg,
    effectiveIngredients,
    effectiveSubRecipes,
    cmvSettings,
    activeStoreFilter,
    products,
  ]);

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo alterar / salvar as alterações desta ficha técnica?',
      detail: pName.trim() || 'Nova Ficha Técnica',
    });
    if (!confirmed) return;
    const storePriceNum = Number(pStorePrice.replace(',', '.')) || 0;
    const ifoodPriceNum = Number(pIfoodPrice.replace(',', '.')) || 0;
    const expressPriceNum = Number(pExpressPrice.replace(',', '.')) || storePriceNum;
    const promoPctNum = Math.max(0, Math.min(90, Number(pPromoDiscountPct.replace(',', '.')) || 0));
    const comboValNum = Math.max(0, Number(pComboDiscountValue.replace(',', '.')) || 0);
    const now = new Date().toISOString();

    const syncedItems: RecipeItemRecord[] = draftProductSummary.resolvedItems.map(
      ({ item, resolved }) => {
        const nextIngId =
          (resolved.matchedType === 'ingredient' || resolved.matchedType === 'subrecipe') &&
          resolved.matchedId
            ? resolved.matchedId
            : item.ingredientId;
        const nextProdId =
          resolved.matchedType === 'product' && resolved.matchedId
            ? resolved.matchedId
            : item.productId;
        const nextItem: RecipeItemRecord = {
          ...item,
          cost: resolved.totalCost,
        };
        if (nextIngId !== undefined) {
          nextItem.ingredientId = nextIngId;
        }
        if (nextProdId !== undefined) {
          nextItem.productId = nextProdId;
        }
        return nextItem;
      },
    );

    let record: ProductRecipeRecord;
    if (editingProd && activeStoreFilter) {
      record = {
        ...editingProd,
        name: pName.trim(),
        classification: pClass.trim(),
        category: pCat.trim(),
        items: syncedItems,
        packagingItems: pPkgItems,
        targetMarkup: Number(pTargetMarkup.replace(',', '.')) || cmvSettings.cards.store.markupDivisor,
        storeMarkupKey: pStoreMarkupKey,
        deliveryMarkupKey: pDeliveryMarkupKey,
        storeMarkupConfirmed: pStoreMarkupConfirmed,
        deliveryMarkupConfirmed: pDeliveryMarkupConfirmed,
        promoDiscountPct: promoPctNum,
        comboDiscountType: pComboDiscountType,
        comboDiscountValue: comboValNum,
        skipDefaultPackaging: pSkipDefaultPkg,
        notes: pNotes.trim() || undefined,
        storeOverrides: {
          ...(editingProd.storeOverrides || {}),
          [activeStoreFilter]: {
            storePrice: storePriceNum,
            ifoodPrice: ifoodPriceNum,
            expressPrice: expressPriceNum,
          },
        },
        updatedAt: now,
      };
    } else {
      record = {
        id: editingProd?.id || `prod_${Date.now()}`,
        name: pName.trim(),
        classification: pClass.trim() || 'Crepe',
        category: pCat.trim() || 'Classicos',
        items: syncedItems,
        packagingItems: pPkgItems,
        storePrice: storePriceNum,
        ifoodPrice: ifoodPriceNum,
        expressPrice: expressPriceNum,
        targetMarkup:
          Number(pTargetMarkup.replace(',', '.')) || cmvSettings.cards.store.markupDivisor,
        storeMarkupKey: pStoreMarkupKey,
        deliveryMarkupKey: pDeliveryMarkupKey,
        storeMarkupConfirmed: pStoreMarkupConfirmed,
        deliveryMarkupConfirmed: pDeliveryMarkupConfirmed,
        promoDiscountPct: promoPctNum,
        comboDiscountType: pComboDiscountType,
        comboDiscountValue: comboValNum,
        skipDefaultPackaging: pSkipDefaultPkg,
        notes: pNotes.trim() || undefined,
        storeOverrides: editingProd?.storeOverrides,
        updatedAt: now,
      };
    }

    await upsertDocRecord('products', record, {
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'cmv',
      action: editingProd ? 'FICHA_TECNICA_EDITADA' : 'FICHA_TECNICA_CRIADA',
      entityType: 'Produto',
      entityName: record.name,
      details: `${pItems.length} itens · Markup Loja: ${draftProductSummary.appliedStoreMarkup.divisor}x · Delivery: ${draftProductSummary.appliedDeliveryMarkup.divisor}x`,
      storeId: activeStoreFilter,
    });
    setShowProdModal(false);
    flashToast(`Ficha "${record.name}" salva com sucesso.`);
  };

  // ---------------- FULL SUB-RECIPE EDITOR + CASCADE + BATCH LINK ----------------
  const [showSubModal, setShowSubModal] = useState(false);
  const [editingSub, setEditingSub] = useState<SubRecipeRecord | null>(null);
  const [subName, setSubName] = useState('');
  const [subCat, setSubCat] = useState('Preparos Base');
  const [subUnit, setSubUnit] = useState('g');
  const [subPesoBruto, setSubPesoBruto] = useState('1000');
  const [subPerdaGrama, setSubPerdaGrama] = useState('0');
  const [subRendimento, setSubRendimento] = useState('1000');
  const [subItems, setSubItems] = useState<SubRecipeItemRecord[]>([]);
  const [subAddIngId, setSubAddIngId] = useState('');
  const [subAddIngSearch, setSubAddIngSearch] = useState('');
  const [subAddDropdownOpen, setSubAddDropdownOpen] = useState(false);
  const [subAddQty, setSubAddQty] = useState('100');
  const [subQtyDrafts, setSubQtyDrafts] = useState<Record<number, string>>({});

  const [batchLinkSub, setBatchLinkSub] = useState<SubRecipeRecord | null>(null);
  const [batchLinkSearch, setBatchLinkSearch] = useState('');
  const [batchLinkSelectedIds, setBatchLinkSelectedIds] = useState<Set<string>>(new Set());
  const [batchLinkWeight, setBatchLinkWeight] = useState('90');
  const [batchLinkChannel, setBatchLinkChannel] = useState<'all' | 'loja' | 'delivery' | 'express'>('all');
  const [batchLinkBusy, setBatchLinkBusy] = useState(false);

  const openSubEditor = (sub?: SubRecipeRecord) => {
    setEditingSub(sub || null);
    setSubName(sub?.name || '');
    setSubCat(sub?.category || 'Preparos Base');
    setSubUnit(sub?.unit || 'g');
    setSubPesoBruto(String(sub?.pesoBruto ?? sub?.rendimento ?? 1000));
    setSubPerdaGrama(String(sub?.perdaGrama ?? 0));
    setSubRendimento(String(sub?.rendimento ?? 1000));
    setSubItems(sub?.items ? sub.items.map((it) => ({ ...it })) : []);
    setSubQtyDrafts({});
    setSubAddIngId('');
    setSubAddIngSearch('');
    setSubAddDropdownOpen(false);
    setSubAddQty('100');
    setShowSubModal(true);
  };

  const recalcSubRendimento = (brutoStr: string, perdaStr: string) => {
    const b = Number(brutoStr.replace(',', '.')) || 0;
    const p = Number(perdaStr.replace(',', '.')) || 0;
    const net = Math.max(1, b - p);
    setSubRendimento(String(net));
  };

  const handleAddSubItem = () => {
    const ing = effectiveIngredients.find((i) => i.id === subAddIngId) || ingredients.find((i) => i.id === subAddIngId);
    const qty = Number(subAddQty.replace(',', '.')) || 0;
    if (!ing || qty <= 0) return;
    const lossMult = 1 + (ing.lossFactor || 0);
    const cost = Number((qty * ing.cost * lossMult).toFixed(2));
    const normU = normalizeIngredientKey(ing.unit);
    setSubItems((prev) => [
      ...prev,
      {
        ingredientId: ing.id,
        ingredientName: ing.name,
        unit: normU === 'kg' ? 'g' : normU === 'l' || normU === 'lt' ? 'ml' : ing.unit,
        quantity: qty,
        cost,
      },
    ]);
    setSubAddIngId('');
    setSubAddIngSearch('');
    setSubAddDropdownOpen(false);
  };

  const filterPickerList = <T extends { id: string; name: string; meta: string }>(
    list: T[],
    query: string,
  ): T[] => {
    const qNorm = normalizeIngredientKey(query);
    const sorted = [...list].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    if (!qNorm) return sorted;
    const tokens = qNorm.split(' ').filter(Boolean);
    const scored: { item: T; rank: number }[] = [];
    for (const item of sorted) {
      const nameNorm = normalizeIngredientKey(item.name);
      const hay = `${nameNorm} ${normalizeIngredientKey(item.meta)}`;
      if (!tokens.every((t) => hay.includes(t))) continue;
      const rank = nameNorm.startsWith(qNorm) ? 0 : nameNorm.includes(qNorm) ? 1 : 2;
      scored.push({ item, rank });
    }
    scored.sort((a, b) => a.rank - b.rank || a.item.name.localeCompare(b.item.name, 'pt-BR'));
    return scored.map((s) => s.item);
  };

  const getProductUnitCostForChannel = (
    sum: ReturnType<typeof computeProductCostSummary> | undefined,
    ch: 'all' | 'loja' | 'delivery' | 'express' = 'all',
  ) => {
    if (!sum) return 0;
    if (ch === 'delivery') return sum.deliveryItemsCost;
    if (ch === 'express') return sum.expressItemsCost;
    if (ch === 'loja') return sum.storeItemsCost;
    return sum.storeItemsCost > 0
      ? sum.storeItemsCost
      : sum.deliveryItemsCost > 0
        ? sum.deliveryItemsCost
        : sum.expressItemsCost;
  };

  const prodPickerOptions = useMemo(() => {
    if (addItemSourceType === 'subrecipe') {
      return effectiveSubRecipes.map((s) => ({
        id: s.id,
        name: s.name,
        meta: `${s.category || 'Sub-Receita'} · R$ ${s.costPerUnit.toFixed(4)}/${s.unit}`,
      }));
    }
    if (addItemSourceType === 'product') {
      return products
        .filter((p) => p.id !== editingProd?.id)
        .map((p) => ({
          id: p.id,
          name: p.name,
          meta: `${p.category || p.classification || 'Produto'} · ${formatBRL(
            getProductUnitCostForChannel(productSummaries.get(p.id), addItemChannel),
          )}`,
        }));
    }
    return effectiveIngredients.map((i) => ({
      id: i.id,
      name: i.name,
      meta: `${i.category || 'Insumo'} · ${formatBRL(i.costPerKg)}/${i.unit}`,
    }));
  }, [addItemSourceType, addItemChannel, effectiveIngredients, effectiveSubRecipes, products, editingProd, productSummaries]);

  const filteredProdPickerOptions = useMemo(
    () => filterPickerList(prodPickerOptions, addItemSearch),
    [prodPickerOptions, addItemSearch],
  );

  const selectedProdPickerOption = useMemo(
    () => prodPickerOptions.find((o) => o.id === addItemSourceId) || null,
    [prodPickerOptions, addItemSourceId],
  );

  const subIngPickerOptions = useMemo(
    () =>
      effectiveIngredients.map((i) => ({
        id: i.id,
        name: i.name,
        meta: `${i.category || 'Insumo'} · ${formatBRL(i.costPerKg)}/${i.unit}`,
      })),
    [effectiveIngredients],
  );

  const filteredSubIngOptions = useMemo(
    () => filterPickerList(subIngPickerOptions, subAddIngSearch),
    [subIngPickerOptions, subAddIngSearch],
  );

  const selectedSubIngOption = useMemo(
    () => subIngPickerOptions.find((o) => o.id === subAddIngId) || null,
    [subIngPickerOptions, subAddIngId],
  );

  const filteredRelinkOptions = useMemo(() => {
    const combined = [
      ...effectiveSubRecipes.map((s) => ({
        id: `sub::${s.id}`,
        name: s.name,
        meta: `Sub-Receita · R$ ${s.costPerUnit.toFixed(4)}/${s.unit}`,
      })),
      ...effectiveIngredients.map((ing) => ({
        id: `ing::${ing.id}`,
        name: ing.name,
        meta: `${ing.category || 'Insumo'} · ${formatBRL(ing.costPerKg)}/${ing.unit}`,
      })),
      ...products
        .filter((p) => p.id !== editingProd?.id)
        .map((p) => ({
          id: `prod::${p.id}`,
          name: p.name,
          meta: `Produto · ${formatBRL(getProductUnitCostForChannel(productSummaries.get(p.id), 'all'))}/un`,
        })),
    ];
    return filterPickerList(combined, relinkSearch).slice(0, 60);
  }, [effectiveSubRecipes, effectiveIngredients, products, editingProd, productSummaries, relinkSearch]);

  const comboPickerFilteredProducts = useMemo(() => {
    const qNorm = normalizeIngredientKey(comboPickerSearch);
    const catKey = comboPickerCat.trim().toLowerCase();
    return products
      .filter((p) => p.id !== editingProd?.id)
      .filter((p) => {
        if (comboPickerCat === 'all') return true;
        const c = (p.category || p.classification || 'Sem Categoria').trim().toLowerCase();
        return c === catKey || (p.classification || '').trim().toLowerCase() === catKey;
      })
      .filter((p) => {
        if (!qNorm) return true;
        return (
          normalizeIngredientKey(p.name).includes(qNorm) ||
          normalizeIngredientKey(p.category || p.classification || '').includes(qNorm)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [products, editingProd, comboPickerCat, comboPickerSearch]);

  const comboPickerSummary = useMemo(() => {
    const selectedList: Array<{
      prod: ProductRecipeRecord;
      qty: number;
      unitCost: number;
      subtotal: number;
    }> = [];
    let totalCost = 0;
    for (const [id, rawQty] of Object.entries(comboPickerQtys)) {
      const prod = products.find((p) => p.id === id);
      if (!prod) continue;
      const qty = Math.max(0, parseDecimalInput(rawQty));
      if (qty <= 0) continue;
      const unitCost = getProductUnitCostForChannel(
        productSummaries.get(prod.id),
        comboPickerChannel,
      );
      const subtotal = Number((qty * unitCost).toFixed(2));
      totalCost += subtotal;
      selectedList.push({ prod, qty, unitCost, subtotal });
    }
    return { selectedList, totalCost: Number(totalCost.toFixed(2)) };
  }, [comboPickerQtys, comboPickerChannel, products, productSummaries]);

  const handleAddSelectedComboProducts = () => {
    if (comboPickerSummary.selectedList.length === 0) return;
    setPItems((prev) => [
      ...prev,
      ...comboPickerSummary.selectedList.map(({ prod, qty, subtotal }) => ({
        productId: prod.id,
        ingredientName: prod.name,
        weight: qty,
        unit: 'un',
        cost: subtotal,
        channel: comboPickerChannel,
        itemType: 'product' as const,
      })),
    ]);
    setComboPickerQtys({});
  };

  const draftSubMetrics = useMemo(() => {
    const bruto = Number(subPesoBruto.replace(',', '.')) || 0;
    const perdaG = Number(subPerdaGrama.replace(',', '.')) || 0;
    const rend = Number(subRendimento.replace(',', '.')) || 1;
    const tempSub: SubRecipeRecord = {
      id: editingSub?.id || 'draft_sub',
      name: subName,
      category: subCat,
      unit: subUnit,
      pesoBruto: bruto,
      perdaGrama: perdaG,
      rendimento: rend,
      totalCost: 0,
      costPerUnit: 0,
      items: subItems,
      updatedAt: '',
    };
    return computeSubRecipeMetrics(tempSub, effectiveIngredients, effectiveSubRecipes);
  }, [editingSub, subName, subCat, subUnit, subPesoBruto, subPerdaGrama, subRendimento, subItems, effectiveIngredients, effectiveSubRecipes]);

  const handleSaveSubRecipe = async (e: React.FormEvent) => {
    e.preventDefault();
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo alterar / salvar esta sub-receita e recalcular fichas?',
      detail: subName.trim() || 'Nova Sub-Receita',
    });
    if (!confirmed) return;
    const now = new Date().toISOString();
    const bruto = Number(subPesoBruto.replace(',', '.')) || 0;
    const perdaG = Number(subPerdaGrama.replace(',', '.')) || 0;
    const rend = Number(subRendimento.replace(',', '.')) || 1;

    const baseSub: SubRecipeRecord = {
      id: editingSub?.id || `sub_${Date.now()}`,
      name: subName.trim(),
      category: subCat.trim() || 'Preparos Base',
      unit: subUnit,
      pesoBruto: bruto,
      perdaGrama: perdaG,
      perdaPercentual: draftSubMetrics.perdaPercentual,
      rendimento: rend,
      totalCost: draftSubMetrics.totalCost,
      costPerUnit: draftSubMetrics.costPerUnit,
      items: draftSubMetrics.items,
      updatedAt: now,
    };

    const computed = computeSubRecipeMetrics(baseSub, effectiveIngredients, effectiveSubRecipes);
    await upsertDocRecord('subrecipes', computed, {
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'cmv',
      action: editingSub ? 'SUBRECEITA_EDITADA' : 'SUBRECEITA_CRIADA',
      entityType: 'Sub-Receita',
      entityName: computed.name,
      details: `Rendimento: ${computed.rendimento} ${computed.unit} · Custo: ${formatBRL(computed.totalCost)}`,
    });

    const subKey = normalizeIngredientKey(computed.name);
    const affectedProducts = products.filter((p) =>
      p.items.some(
        (it) =>
          it.ingredientId === computed.id ||
          normalizeIngredientKey(it.ingredientName) === subKey,
      ),
    );
    if (affectedProducts.length > 0) {
      const updatedProds = affectedProducts.map((p) => ({
        ...p,
        items: p.items.map((it) => {
          if (
            it.ingredientId === computed.id ||
            normalizeIngredientKey(it.ingredientName) === subKey
          ) {
            return {
              ...it,
              itemType: 'subrecipe' as const,
              ingredientId: computed.id,
              ingredientName: computed.name,
              cost: Number((it.weight * computed.costPerUnit).toFixed(2)),
            };
          }
          return it;
        }),
        updatedAt: now,
      }));
      await upsertBatchRecords('products', updatedProds);
    }

    setShowSubModal(false);
    flashToast(
      `Sub-receita "${computed.name}" salva${affectedProducts.length > 0 ? ` e ${affectedProducts.length} ficha(s) recalculadas` : ''}.`,
    );
  };

  const handleOpenBatchLinkSub = (sub: SubRecipeRecord) => {
    const subKey = normalizeIngredientKey(sub.name);
    const prelinked = new Set(
      products
        .filter((p) =>
          p.items.some(
            (it) =>
              it.ingredientId === sub.id ||
              normalizeIngredientKey(it.ingredientName) === subKey,
          ),
        )
        .map((p) => p.id),
    );
    setBatchLinkSub(sub);
    setBatchLinkSelectedIds(prelinked);
    setBatchLinkSearch('');
    setBatchLinkWeight('90');
    setBatchLinkChannel('all');
  };

  const handleConfirmBatchLinkSub = async () => {
    if (!batchLinkSub || batchLinkSelectedIds.size === 0) return;
    const w = Number(batchLinkWeight.replace(',', '.')) || 0;
    if (w <= 0) return;
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo vincular esta sub-receita às fichas selecionadas?',
      detail: `${batchLinkSub.name} (${w}${batchLinkSub.unit}) em ${batchLinkSelectedIds.size} ficha(s)`,
    });
    if (!confirmed) return;
    setBatchLinkBusy(true);
    try {
      const now = new Date().toISOString();
      const subKey = normalizeIngredientKey(batchLinkSub.name);
      const targetProds = products.filter((p) => batchLinkSelectedIds.has(p.id));
      const updatedProds: ProductRecipeRecord[] = targetProds.map((p) => {
        const idx = p.items.findIndex(
          (it) =>
            it.ingredientId === batchLinkSub.id ||
            normalizeIngredientKey(it.ingredientName) === subKey,
        );
        const lineCost = Number((w * batchLinkSub.costPerUnit).toFixed(2));
        const nextItems = [...p.items];
        if (idx >= 0) {
          nextItems[idx] = {
            ...nextItems[idx],
            itemType: 'subrecipe',
            ingredientId: batchLinkSub.id,
            ingredientName: batchLinkSub.name,
            weight: w,
            unit: batchLinkSub.unit || 'g',
            channel: batchLinkChannel,
            cost: lineCost,
          };
        } else {
          nextItems.push({
            itemType: 'subrecipe',
            ingredientId: batchLinkSub.id,
            ingredientName: batchLinkSub.name,
            weight: w,
            unit: batchLinkSub.unit || 'g',
            channel: batchLinkChannel,
            cost: lineCost,
          });
        }
        return { ...p, items: nextItems, updatedAt: now };
      });

      await upsertBatchRecords('products', updatedProds, {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'cmv',
        action: 'SUBRECEITA_VINCULO_LOTE',
        entityType: 'Sub-Receita',
        entityName: batchLinkSub.name,
        details: `Vinculado (${w}${batchLinkSub.unit}) a ${updatedProds.length} fichas`,
      });
      setBatchLinkSub(null);
      flashToast(`Sub-receita vinculada a ${updatedProds.length} ficha(s).`);
    } finally {
      setBatchLinkBusy(false);
    }
  };

  // ---------------- CATEGORY MANAGER (CREATE / RENAME / DELETE + CASCADE) ----------------
  const [showCatModal, setShowCatModal] = useState(false);
  const [catType, setCatType] = useState<'product' | 'ingredient' | 'inventory'>('product');
  const [catInputName, setCatInputName] = useState('');
  const [renamingCatName, setRenamingCatName] = useState<string | null>(null);
  const [renameTargetValue, setRenameTargetValue] = useState('');
  const [catBusy, setCatBusy] = useState(false);

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = catInputName.trim().slice(0, 80);
    if (!clean) return;
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo criar esta nova categoria?',
      detail: clean,
    });
    if (!confirmed) return;
    const maxOrder = cmvCategories
      .filter((c) => c.type === catType)
      .reduce((acc, c) => Math.max(acc, c.sortOrder ?? 0), 0);
    const id = `cat_${catType}_${slugCatId(clean)}_${Date.now().toString(36)}`;
    await upsertDocRecord('cmv_categories', {
      id,
      name: clean,
      type: catType,
      sortOrder: maxOrder + 1,
      updatedAt: new Date().toISOString(),
    });
    setCatInputName('');
    flashToast(`Categoria "${clean}" criada.`);
  };

  const handleDeleteProductCategory = async (catName: string) => {
    if (!canAdmin) return;
    const targetKey = catName.trim().toLowerCase();
    if (!targetKey || targetKey === 'sem categoria') return;
    const confirmed = await confirmAction({
      variant: 'danger',
      title: 'Excluir categoria',
      message: `Você deseja mesmo excluir a categoria "${catName}"?`,
      detail: 'Os produtos vinculados serão movidos para "Sem Categoria".',
    });
    if (!confirmed) return;
    setCatDeleteBusy(true);
    try {
      const now = new Date().toISOString();
      const affectedProducts = products.filter(
        (p) =>
          (p.category || '').trim().toLowerCase() === targetKey ||
          (p.classification || '').trim().toLowerCase() === targetKey,
      );
      if (affectedProducts.length > 0) {
        await upsertBatchRecords(
          'products',
          affectedProducts.map((p) => ({
            ...p,
            category: 'Sem Categoria',
            classification: 'Sem Categoria',
            updatedAt: now,
          })),
        );
      }
      const matchingDocs = cmvCategories.filter(
        (c) => c.type === 'product' && c.name.trim().toLowerCase() === targetKey,
      );
      for (const d of matchingDocs) {
        await deleteDocRecord('cmv_categories', d.id);
      }
      if (catFilter.trim().toLowerCase() === targetKey) {
        setCatFilter('all');
      }
      setConfirmDeleteCatName(null);
      flashToast(
        affectedProducts.length > 0
          ? `Categoria "${catName}" excluída (${affectedProducts.length} produto(s) movido(s) para Sem Categoria).`
          : `Categoria "${catName}" excluída.`,
      );
    } finally {
      setCatDeleteBusy(false);
    }
  };

  const handleReorderProductCategories = async (sourceName: string, targetName: string) => {
    if (!canEdit) return;
    const srcKey = sourceName.trim().toLowerCase();
    const tgtKey = targetName.trim().toLowerCase();
    if (!srcKey || !tgtKey || srcKey === tgtKey) return;

    const orderedNames = classificationChips
      .map((c) => c.name)
      .filter((n) => n.trim().toLowerCase() !== 'sem categoria');
    const fromIdx = orderedNames.findIndex((n) => n.trim().toLowerCase() === srcKey);
    const toIdx = orderedNames.findIndex((n) => n.trim().toLowerCase() === tgtKey);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;

    const nextNames = [...orderedNames];
    const [moved] = nextNames.splice(fromIdx, 1);
    nextNames.splice(toIdx, 0, moved);

    setOptimisticCatOrder(nextNames);

    const now = new Date().toISOString();
    const existingListByKey = new Map<string, CmvCategoryRecord[]>();
    cmvCategories
      .filter((c) => c.type === 'product')
      .forEach((c) => {
        const k = c.name.trim().toLowerCase();
        const arr = existingListByKey.get(k) || [];
        arr.push(c);
        existingListByKey.set(k, arr);
      });

    const docsToSave: CmvCategoryRecord[] = [];
    nextNames.forEach((name, idx) => {
      const matches = existingListByKey.get(name.trim().toLowerCase()) || [];
      if (matches.length > 0) {
        matches.forEach((existing) => {
          docsToSave.push({
            id: existing.id,
            name: existing.name || name,
            type: 'product',
            alertThresholdPct: existing.alertThresholdPct,
            sortOrder: idx + 1,
            updatedAt: now,
          });
        });
      } else {
        docsToSave.push({
          id: `cat_prod_${slugCatId(name)}_${idx}`,
          name,
          type: 'product',
          sortOrder: idx + 1,
          updatedAt: now,
        });
      }
    });

    try {
      await upsertBatchRecords('cmv_categories', docsToSave);
      flashToast(`Ordem das categorias atualizada.`);
    } catch {
      setOptimisticCatOrder(null);
      flashToast(`Não foi possível salvar a nova ordem das categorias.`);
    }
  };

  const handleDeleteIngredientCategory = async (catName: string) => {
    if (!canAdmin) return;
    const targetKey = catName.trim().toLowerCase();
    if (!targetKey || targetKey === 'sem categoria') return;
    const confirmed = await confirmAction({
      variant: 'danger',
      title: 'Excluir categoria de insumo',
      message: `Você deseja mesmo excluir a categoria "${catName}"?`,
      detail: 'Os insumos vinculados serão movidos para "Sem Categoria".',
    });
    if (!confirmed) return;
    setCatDeleteBusy(true);
    try {
      const now = new Date().toISOString();
      const affectedIngredients = ingredients.filter(
        (i) => (i.category || '').trim().toLowerCase() === targetKey,
      );
      if (affectedIngredients.length > 0) {
        await upsertBatchRecords(
          'ingredients',
          affectedIngredients.map((i) => ({
            ...i,
            category: 'Sem Categoria',
            updatedAt: now,
          })),
        );
      }
      const matchingDocs = cmvCategories.filter(
        (c) => c.type === 'ingredient' && c.name.trim().toLowerCase() === targetKey,
      );
      for (const d of matchingDocs) {
        await deleteDocRecord('cmv_categories', d.id);
      }
      if (ingCatFilter.trim().toLowerCase() === targetKey) {
        setIngCatFilter('all');
      }
      setConfirmDeleteIngCatName(null);
      flashToast(
        affectedIngredients.length > 0
          ? `Categoria "${catName}" excluída (${affectedIngredients.length} insumo(s) movido(s) para Sem Categoria).`
          : `Categoria "${catName}" excluída.`,
      );
    } finally {
      setCatDeleteBusy(false);
    }
  };

  const handleReorderIngredientCategories = async (sourceName: string, targetName: string) => {
    if (!canEdit) return;
    const srcKey = sourceName.trim().toLowerCase();
    const tgtKey = targetName.trim().toLowerCase();
    if (!srcKey || !tgtKey || srcKey === tgtKey) return;

    const orderedNames = ingredientCategoryChips
      .map((c) => c.name)
      .filter((n) => n.trim().toLowerCase() !== 'sem categoria');
    const fromIdx = orderedNames.findIndex((n) => n.trim().toLowerCase() === srcKey);
    const toIdx = orderedNames.findIndex((n) => n.trim().toLowerCase() === tgtKey);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;

    const nextNames = [...orderedNames];
    const [moved] = nextNames.splice(fromIdx, 1);
    nextNames.splice(toIdx, 0, moved);

    setOptimisticIngCatOrder(nextNames);

    const now = new Date().toISOString();
    const existingListByKey = new Map<string, CmvCategoryRecord[]>();
    cmvCategories
      .filter((c) => c.type === 'ingredient')
      .forEach((c) => {
        const k = c.name.trim().toLowerCase();
        const arr = existingListByKey.get(k) || [];
        arr.push(c);
        existingListByKey.set(k, arr);
      });

    const docsToSave: CmvCategoryRecord[] = [];
    nextNames.forEach((name, idx) => {
      const matches = existingListByKey.get(name.trim().toLowerCase()) || [];
      if (matches.length > 0) {
        matches.forEach((existing) => {
          const nextDoc: CmvCategoryRecord = {
            id: existing.id,
            name: existing.name || name,
            type: 'ingredient',
            sortOrder: idx + 1,
            updatedAt: now,
          };
          if (typeof existing.alertThresholdPct === 'number') {
            nextDoc.alertThresholdPct = existing.alertThresholdPct;
          }
          docsToSave.push(nextDoc);
        });
      } else {
        docsToSave.push({
          id: `cat_ing_${slugCatId(name) || 'cat'}_${idx}`,
          name,
          type: 'ingredient',
          sortOrder: idx + 1,
          updatedAt: now,
        });
      }
    });

    try {
      await upsertBatchRecords('cmv_categories', docsToSave);
      flashToast(`Ordem das categorias de insumos atualizada.`);
    } catch {
      setOptimisticIngCatOrder(null);
      flashToast(`Não foi possível salvar a nova ordem das categorias de insumos.`);
    }
  };

  const handleRenameCategoryCascade = async (
    oldName: string,
    newNameRaw: string,
    type: 'product' | 'ingredient' | 'inventory',
  ) => {
    const newName = newNameRaw.trim();
    if (!newName || newName === oldName || !canEdit) {
      setRenamingCatName(null);
      return;
    }
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo renomear esta categoria?',
      detail: `"${oldName}" -> "${newName}"`,
    });
    if (!confirmed) return;
    setCatBusy(true);
    try {
      const now = new Date().toISOString();
      const matchingCatDocs = cmvCategories.filter(
        (c) => c.type === type && c.name === oldName,
      );
      if (matchingCatDocs.length > 0) {
        await upsertBatchRecords(
          'cmv_categories',
          matchingCatDocs.map((c) => ({ ...c, name: newName, updatedAt: now })),
        );
      } else {
        await upsertDocRecord('cmv_categories', {
          id: `cat_${type}_${newName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now().toString(36)}`,
          name: newName,
          type,
          sortOrder: cmvCategories.length + 1,
          updatedAt: now,
        });
      }

      let affectedCount = 0;
      if (type === 'product') {
        const affectedProds = products.filter(
          (p) => p.category === oldName || p.classification === oldName,
        );
        affectedCount = affectedProds.length;
        if (affectedProds.length > 0) {
          await upsertBatchRecords(
            'products',
            affectedProds.map((p) => ({
              ...p,
              category: p.category === oldName ? newName : p.category,
              classification: p.classification === oldName ? newName : p.classification,
              updatedAt: now,
            })),
          );
        }
      } else if (type === 'ingredient') {
        const affectedIngs = ingredients.filter((i) => i.category === oldName);
        affectedCount = affectedIngs.length;
        if (affectedIngs.length > 0) {
          await upsertBatchRecords(
            'ingredients',
            affectedIngs.map((i) => ({
              ...i,
              category: newName,
              updatedAt: now,
            })),
          );
        }
      }

      setRenamingCatName(null);
      flashToast(
        `Categoria "${oldName}" renomeada para "${newName}" (${affectedCount} registro(s) sincronizados).`,
      );
    } finally {
      setCatBusy(false);
    }
  };

  // ---------------- STORE REPLICATION (PRICES + INGREDIENT COSTS) ----------------
  const [showReplicateModal, setShowReplicateModal] = useState(false);
  const [repSourceId, setRepSourceId] = useState(activeStoreFilter || 'base');
  const [repTargets, setRepTargets] = useState<string[]>(
    stores.filter((s) => s.active).map((s) => s.id),
  );
  const [repMode, setRepMode] = useState<'all' | 'prices' | 'ingredients'>('all');
  const [repBusy, setRepBusy] = useState(false);

  const handleReplicateStorePrices = async () => {
    if (repTargets.length === 0 || !canAdmin) return;
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo replicar os dados para as lojas selecionadas?',
      detail: `Origem: ${repSourceId} -> ${repTargets.length} unidade(s)`,
    });
    if (!confirmed) return;
    setRepBusy(true);
    try {
      const now = new Date().toISOString();
      let updatedProdCount = 0;
      let updatedIngCount = 0;

      if (repMode === 'all' || repMode === 'prices') {
        const updatedProducts = products.map((p) => {
          const srcOverride =
            repSourceId !== 'base' && p.storeOverrides
              ? p.storeOverrides[repSourceId]
              : undefined;
          const srcStorePrice = srcOverride?.storePrice ?? p.storePrice;
          const srcIfoodPrice = srcOverride?.ifoodPrice ?? p.ifoodPrice;
          const srcExpressPrice = srcOverride?.expressPrice ?? p.expressPrice ?? srcStorePrice;
          const nextOverrides = { ...(p.storeOverrides || {}) };
          repTargets.forEach((tid) => {
            if (tid !== repSourceId) {
              nextOverrides[tid] = {
                storePrice: srcStorePrice,
                ifoodPrice: srcIfoodPrice,
                expressPrice: srcExpressPrice,
              };
            }
          });
          return {
            ...p,
            storeOverrides: nextOverrides,
            updatedAt: now,
          };
        });
        updatedProdCount = updatedProducts.length;
        await upsertBatchRecords('products', updatedProducts, {
          actorEmail: currentUser.email,
          actorName: currentUser.name,
          module: 'cmv',
          action: 'PRECOS_REPLICADOS_LOJAS',
          entityType: 'Cardápio',
          entityName: `${updatedProducts.length} produtos`,
          details: `Replicado de ${repSourceId} para ${repTargets.length} unidade(s)`,
        });
      }

      if (repMode === 'all' || repMode === 'ingredients') {
        const updatedIngredients = ingredients.map((ing) => {
          const srcCost =
            repSourceId !== 'base' && ing.storeCostOverrides?.[repSourceId] !== undefined
              ? ing.storeCostOverrides[repSourceId]
              : ing.storeCostManual ?? ing.costPerKg;
          const nextOverrides = { ...(ing.storeCostOverrides || {}) };
          repTargets.forEach((tid) => {
            if (tid !== repSourceId) {
              nextOverrides[tid] = srcCost;
            }
          });
          return {
            ...ing,
            storeCostOverrides: nextOverrides,
            updatedAt: now,
          };
        });
        updatedIngCount = updatedIngredients.length;
        await upsertBatchRecords('ingredients', updatedIngredients, {
          actorEmail: currentUser.email,
          actorName: currentUser.name,
          module: 'cmv',
          action: 'CUSTOS_INSUMOS_REPLICADOS',
          entityType: 'Insumos',
          entityName: `${updatedIngredients.length} insumos`,
          details: `Custos replicados de ${repSourceId} para ${repTargets.length} unidade(s)`,
        });
      }

      setShowReplicateModal(false);
      flashToast(
        `Replicação concluída para ${repTargets.length} loja(s): ${updatedProdCount} fichas e ${updatedIngCount} insumos atualizados.`,
      );
    } finally {
      setRepBusy(false);
    }
  };

  // ---------------- MARKUP DRAFTS & EXPLICIT CONFIRMATION ----------------
  const [cardDrafts, setCardDrafts] = useState<Record<MarkupCardKey, MarkupCardConfig>>(
    cmvSettings.cards,
  );
  const [pkgLojaDraft, setPkgLojaDraft] = useState(String(cmvSettings.embalagemLojaCost));
  const [pkgViagemDraft, setPkgViagemDraft] = useState(String(cmvSettings.kitViagemCost));
  const [pkgExpressDraft, setPkgExpressDraft] = useState(
    String(cmvSettings.embalagemExpressCost ?? cmvSettings.embalagemLojaCost),
  );
  const [roundingDraft, setRoundingDraft] = useState<CmvSettingsRecord['roundingRule']>(
    cmvSettings.roundingRule,
  );
  const [savingCardKey, setSavingCardKey] = useState<MarkupCardKey | 'global' | null>(null);

  useEffect(() => {
    setCardDrafts(cmvSettings.cards);
    setPkgLojaDraft(String(cmvSettings.embalagemLojaCost));
    setPkgViagemDraft(String(cmvSettings.kitViagemCost));
    setPkgExpressDraft(
      String(cmvSettings.embalagemExpressCost ?? cmvSettings.embalagemLojaCost),
    );
    setRoundingDraft(cmvSettings.roundingRule);
  }, [cmvSettings]);

  const cardUsageCounts = useMemo(() => {
    const counts: Record<MarkupCardKey, number> = {
      delivery: 0,
      store: 0,
      promo1: 0,
      promo2: 0,
    };
    for (const p of products) {
      const applied = resolveProductAppliedMarkups(p, cmvSettings);
      if (applied.store.key !== 'custom') counts[applied.store.key] += 1;
      if (applied.delivery.key !== 'custom') counts[applied.delivery.key] += 1;
    }
    return counts;
  }, [products, cmvSettings]);

  const handleDraftCardChange = (
    key: MarkupCardKey,
    field: keyof MarkupCardConfig,
    value: string | number,
  ) => {
    setCardDrafts((prev) => {
      const current = prev[key];
      const nextRaw = { ...current, [field]: value };
      if (field === 'markupDivisor') {
        const div = Number(value) || 1;
        return {
          ...prev,
          [key]: {
            ...nextRaw,
            markupDivisor: Number(div.toFixed(2)),
          },
        };
      }
      const { despesasTotais, markupDivisor } = calculateCardMarkup(nextRaw);
      return {
        ...prev,
        [key]: {
          ...nextRaw,
          despesasTotais,
          markupDivisor,
        },
      };
    });
  };

  const handleConfirmSaveMarkupCard = async (key: MarkupCardKey) => {
    if (!canEdit) return;
    const draft = cardDrafts[key];
    if (draft.markupDivisor <= 0 || draft.despesasTotais >= 95) {
      flashToast('Informe um multiplicador válido (ou soma de taxas inferior a 95%).');
      return;
    }
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo alterar / salvar esta regra de markup?',
      detail: `${draft.title} · Multiplicador ${formatMarkupX(draft.markupDivisor)}`,
    });
    if (!confirmed) return;
    setSavingCardKey(key);
    try {
      const now = new Date().toISOString();
      const confirmedCard: MarkupCardConfig = {
        ...draft,
        confirmedAt: now,
        confirmedBy: currentUser.name,
      };
      const updated: CmvSettingsRecord = {
        ...cmvSettings,
        cards: {
          ...cmvSettings.cards,
          [key]: confirmedCard,
        },
        updatedAt: now,
      };
      await upsertDocRecord('cmv_settings', updated, {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'cmv',
        action: 'MARKUP_USO_CONFIRMADO',
        entityType: 'Regra de Markup',
        entityName: confirmedCard.title,
        details: `Markup ${formatMarkupX(confirmedCard.markupDivisor)} confirmado`,
      });
      flashToast(`Uso de "${confirmedCard.title}" (${formatMarkupX(confirmedCard.markupDivisor)}) confirmado.`);
    } finally {
      setSavingCardKey(null);
    }
  };

  const handleConfirmGlobalPackaging = async () => {
    if (!canEdit) return;
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo alterar / salvar os parâmetros globais de embalagem e arredondamento?',
    });
    if (!confirmed) return;
    setSavingCardKey('global');
    try {
      const updated: CmvSettingsRecord = {
        ...cmvSettings,
        embalagemLojaCost: Number(pkgLojaDraft.replace(',', '.')) || 0,
        kitViagemCost: Number(pkgViagemDraft.replace(',', '.')) || 0,
        embalagemExpressCost: Number(pkgExpressDraft.replace(',', '.')) || 0,
        roundingRule: roundingDraft,
        updatedAt: new Date().toISOString(),
      };
      await upsertDocRecord('cmv_settings', updated, {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'cmv',
        action: 'EMBALAGEM_PADRAO_ATUALIZADA',
        entityType: 'Configuração CMV',
        entityName: 'Parâmetros Globais',
        details: `Emb. Loja: ${formatBRL(updated.embalagemLojaCost)} · Emb. Delivery: ${formatBRL(updated.kitViagemCost)} · Emb. Express: ${formatBRL(updated.embalagemExpressCost ?? 0)} · Regra: ${updated.roundingRule}`,
      });
      flashToast('Parâmetros globais de embalagem e arredondamento confirmados.');
    } finally {
      setSavingCardKey(null);
    }
  };

  // ---------------- APPLY MARKUP TO CATALOG WITH PREVIEW MODAL ----------------
  const [applyModalChannel, setApplyModalChannel] = useState<'store' | 'delivery' | 'express' | null>(null);
  const [applyCategoryScope, setApplyCategoryScope] = useState('all');
  const [applyOnlyBelowSuggested, setApplyOnlyBelowSuggested] = useState(false);
  const [applyBusy, setApplyBusy] = useState(false);

  const applyPreviewRows = useMemo(() => {
    if (!applyModalChannel) return [];
    return products
      .filter(
        (p) =>
          applyCategoryScope === 'all' ||
          p.category === applyCategoryScope ||
          p.classification === applyCategoryScope,
      )
      .map((p) => {
        const s = productSummaries.get(p.id)!;
        const currentPrice =
          applyModalChannel === 'delivery'
            ? s.activeIfoodPrice
            : applyModalChannel === 'express'
              ? s.activeExpressPrice
              : s.activeStorePrice;
        const nextPrice =
          applyModalChannel === 'delivery'
            ? s.suggestedIfoodPrice
            : applyModalChannel === 'express'
              ? s.suggestedExpressPrice
              : s.suggestedStorePrice;
        const applied =
          applyModalChannel === 'delivery' ? s.appliedDeliveryMarkup : s.appliedStoreMarkup;
        return {
          product: p,
          currentPrice,
          nextPrice,
          applied,
          changed: Math.abs(currentPrice - nextPrice) >= 0.01,
          isBelow: currentPrice <= 0 || nextPrice > currentPrice + 0.01,
        };
      })
      .filter((row) => (!applyOnlyBelowSuggested || row.isBelow) && row.changed);
  }, [applyModalChannel, applyCategoryScope, applyOnlyBelowSuggested, products, productSummaries]);

  const handleConfirmApplyCatalogPrices = async () => {
    if (!applyModalChannel || !canAdmin || applyPreviewRows.length === 0) return;
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo aplicar os preços sugeridos ao cardápio?',
      detail: `${applyPreviewRows.length} produto(s) serão atualizados.`,
    });
    if (!confirmed) return;
    setApplyBusy(true);
    try {
      const now = new Date().toISOString();
      const updated = applyPreviewRows.map(({ product: p, nextPrice }) => {
        if (activeStoreFilter) {
          const cur = p.storeOverrides?.[activeStoreFilter] || {};
          return {
            ...p,
            storeOverrides: {
              ...(p.storeOverrides || {}),
              [activeStoreFilter]: {
                ...cur,
                storePrice:
                  applyModalChannel === 'store' ? nextPrice : cur.storePrice ?? p.storePrice,
                ifoodPrice:
                  applyModalChannel === 'delivery' ? nextPrice : cur.ifoodPrice ?? p.ifoodPrice,
                expressPrice:
                  applyModalChannel === 'express'
                    ? nextPrice
                    : cur.expressPrice ?? p.expressPrice ?? p.storePrice,
              },
            },
            updatedAt: now,
          };
        }
        return {
          ...p,
          storePrice: applyModalChannel === 'store' ? nextPrice : p.storePrice,
          ifoodPrice: applyModalChannel === 'delivery' ? nextPrice : p.ifoodPrice,
          expressPrice: applyModalChannel === 'express' ? nextPrice : p.expressPrice,
          updatedAt: now,
        };
      });

      const chanDesc =
        applyModalChannel === 'store'
          ? 'Canal Loja'
          : applyModalChannel === 'express'
            ? 'Canal Express'
            : 'Canal Delivery';

      await upsertBatchRecords('products', updated, {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'cmv',
        action: 'PRECOS_SUGERIDOS_APLICADOS',
        entityType: 'Cardápio',
        entityName: chanDesc,
        details: `${updated.length} produtos atualizados via Custo × Markup`,
        storeId: activeStoreFilter,
      });
      setApplyModalChannel(null);
      flashToast(`${updated.length} produto(s) atualizados no ${chanDesc}.`);
    } finally {
      setApplyBusy(false);
    }
  };

  const catalogMaps = useMemo(
    () => buildCatalogLookupMaps(effectiveIngredients, effectiveSubRecipes),
    [effectiveIngredients, effectiveSubRecipes],
  );

  const computePromoComboFinalPrice = (
    basePrice: number,
    promoPct = 0,
    comboType: 'pct' | 'brl' = 'pct',
    comboVal = 0,
  ): number => {
    if (basePrice <= 0) return 0;
    let next = basePrice;
    if (comboVal > 0) {
      next = comboType === 'pct' ? next * (1 - comboVal / 100) : Math.max(0, next - comboVal);
    }
    if (promoPct > 0) {
      next = next * (1 - promoPct / 100);
    }
    return applyPriceRounding(next, cmvSettings.roundingRule);
  };

  const isPricingTab =
    tab === 'pricing_delivery' || tab === 'pricing_store' || tab === 'pricing_express';

  const pricingChan: FichaChannel =
    tab === 'pricing_delivery'
      ? 'delivery'
      : tab === 'pricing_express'
        ? 'express'
        : 'loja';

  const exportChannel: FichaChannel = isPricingTab ? pricingChan : fichaChannel;
  const channelLabel =
    exportChannel === 'delivery'
      ? 'Delivery / iFood'
      : exportChannel === 'express'
        ? 'Express'
        : 'Loja Padrão';

  return (
    <div className="space-y-5">
      {/* Crepelocks Precificação Top Context Bar */}
      {products.length === 0 && ingredients.length === 0 && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-amber-300 bg-amber-50 px-5 py-4 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <div className="space-y-1">
            <p className="font-semibold text-sm">
              Este novo banco ainda não possui produtos ou insumos importados
            </p>
            <p className="opacity-90">
              Conecte ou importe os dados dos projetos anteriores (Crepelocks-CMV, Ambiente Anterior AI Studio ou backup JSON/Excel) para preencher as fichas e replicar entre as lojas.
            </p>
          </div>
          {onOpenMigrationTab && (
            <button
              type="button"
              onClick={onOpenMigrationTab}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#122B18]"
            >
              <ArrowRightLeft className="h-3.5 w-3.5" />
              Ir para Importador &amp; Migração
            </button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E7E2] bg-white px-5 py-3.5 dark:border-[#223125] dark:bg-[#121C14]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Unidade em edição:
          </span>
          <span className="text-sm font-bold text-[#193920] dark:text-emerald-400">
            {activeStoreLabel}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canEdit && (
            <button
              type="button"
              onClick={() => setShowCatModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-3 py-1.5 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0 dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-200"
            >
              <Tag className="h-3.5 w-3.5" />
              Categorias
            </button>
          )}
          {canAdmin && stores.length > 1 && (
            <button
              type="button"
              onClick={() => setShowReplicateModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-3.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#122B18]"
            >
              <Copy className="h-3.5 w-3.5" />
              Replicar para Outra Loja
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              exportRowsToExcel(
                'Crepelocks Precificacao',
                'crepelocks-360-precificacao',
                filteredProducts.map((p) => {
                  const s = productSummaries.get(p.id)!;
                  return isPricingTab
                    ? {
                        Produto: p.name,
                        Classificacao: p.classification,
                        Categoria: p.category,
                        'Custo Insumos Loja': s.storeItemsCost,
                        'Embalagem Loja': s.storePkgCost,
                        'Custo Total Loja': s.totalStoreCost,
                        'Markup Loja': s.appliedStoreMarkup.divisor,
                        'Sugerido Loja': s.suggestedStorePrice,
                        'Preco Loja': s.activeStorePrice,
                        'CMV Loja %': s.storeCmvPct,
                        'Custo Insumos Delivery': s.deliveryItemsCost,
                        'Embalagem Delivery': s.deliveryPkgCost,
                        'Custo Total Delivery': s.totalIfoodCost,
                        'Markup Delivery': s.appliedDeliveryMarkup.divisor,
                        'Sugerido Delivery': s.suggestedIfoodPrice,
                        'Preco Delivery': s.activeIfoodPrice,
                        'CMV Delivery %': s.ifoodCmvPct,
                        'Custo Total Express': s.totalExpressCost,
                        'Sugerido Express': s.suggestedExpressPrice,
                        'Preco Express': s.activeExpressPrice,
                        'CMV Express %': s.expressCmvPct,
                      }
                    : {
                        Produto: p.name,
                        Classificacao: p.classification,
                        Categoria: p.category,
                        'Custo Insumos Loja': s.storeItemsCost,
                        'Embalagem Loja': s.storePkgCost,
                        'Custo Total Loja': s.totalStoreCost,
                        'Preco Loja': s.activeStorePrice,
                        'CMV Loja %': s.storeCmvPct,
                        'Custo Insumos Delivery': s.deliveryItemsCost,
                        'Embalagem Delivery': s.deliveryPkgCost,
                        'Custo Total Delivery': s.totalIfoodCost,
                        'Preco Delivery': s.activeIfoodPrice,
                        'CMV Delivery %': s.ifoodCmvPct,
                        'Custo Total Express': s.totalExpressCost,
                        'Preco Express': s.activeExpressPrice,
                        'CMV Express %': s.expressCmvPct,
                      };
                }),
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-white px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 dark:border-[#223125] dark:bg-[#0B120D]"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Excel
          </button>
          <button
            type="button"
            onClick={() =>
              exportTableToPdf(
                isPricingTab
                  ? 'Precificação — Crepelocks 360'
                  : 'Fichas Técnicas — Crepelocks 360',
                `Unidade: ${activeStoreLabel} · Canal: ${channelLabel}`,
                isPricingTab
                  ? [
                      'Produto',
                      'Categoria',
                      'Insumos',
                      'Emb.',
                      'Custo Total',
                      'Markup',
                      'Sugerido',
                      'Preço Venda',
                      'CMV %',
                    ]
                  : [
                      'Produto',
                      'Categoria',
                      'Insumos',
                      'Emb.',
                      'Custo Total',
                      'Preço Venda',
                      'CMV %',
                    ],
                filteredProducts.slice(0, 140).map((p) => {
                  const s = productSummaries.get(p.id)!;
                  const ins =
                    exportChannel === 'delivery'
                      ? s.deliveryItemsCost
                      : exportChannel === 'express'
                        ? s.expressItemsCost
                        : s.storeItemsCost;
                  const emb =
                    exportChannel === 'delivery'
                      ? s.deliveryPkgCost
                      : exportChannel === 'express'
                        ? s.expressPkgCost
                        : s.storePkgCost;
                  const tot =
                    exportChannel === 'delivery'
                      ? s.totalIfoodCost
                      : exportChannel === 'express'
                        ? s.totalExpressCost
                        : s.totalStoreCost;
                  const mk =
                    exportChannel === 'delivery'
                      ? s.appliedDeliveryMarkup.divisor
                      : s.appliedStoreMarkup.divisor;
                  const sug =
                    exportChannel === 'delivery'
                      ? s.suggestedIfoodPrice
                      : exportChannel === 'express'
                        ? s.suggestedExpressPrice
                        : s.suggestedStorePrice;
                  const pr =
                    exportChannel === 'delivery'
                      ? s.activeIfoodPrice
                      : exportChannel === 'express'
                        ? s.activeExpressPrice
                        : s.activeStorePrice;
                  const cmv =
                    exportChannel === 'delivery'
                      ? s.ifoodCmvPct
                      : exportChannel === 'express'
                        ? s.expressCmvPct
                        : s.storeCmvPct;
                  return isPricingTab
                    ? [
                        p.name,
                        p.classification || p.category,
                        formatBRL(ins),
                        formatBRL(emb),
                        formatBRL(tot),
                        formatMarkupX(mk),
                        formatBRL(sug),
                        formatBRL(pr),
                        formatPct(cmv),
                      ]
                    : [
                        p.name,
                        p.classification || p.category,
                        formatBRL(ins),
                        formatBRL(emb),
                        formatBRL(tot),
                        formatBRL(pr),
                        formatPct(cmv),
                      ];
                }),
                isPricingTab ? 'crepelocks-360-precificacao' : 'crepelocks-360-fichas-tecnicas',
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-white px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 dark:border-[#223125] dark:bg-[#0B120D]"
          >
            <Download className="h-3.5 w-3.5" />
            PDF
          </button>
        </div>
      </div>

      {/* ===================== TABS: PRECIFICAÇÃO POR CANAL (DELIVERY / LOJA / EXPRESS) ===================== */}
      {isPricingTab && (
        <div className="space-y-4">
          {/* Categorias do Cardápio em Cards (4 colunas, clique e arrasta + exclusão) */}
          <div className="rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  Categorias do Cardápio ({classificationChips.length})
                </p>
                <p className="text-[11px] text-slate-500">
                  Clique para filtrar os produtos · Clique e arraste pelo ícone à esquerda para mudar a ordem
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCatFilter('all')}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    catFilter === 'all'
                      ? 'border-[#193920] bg-[#193920] text-white'
                      : 'border-[#E2E7E2] bg-[#F6F8F6] text-slate-700 hover:bg-white dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-200'
                  }`}
                >
                  Todas ({products.length})
                </button>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      setCatType('product');
                      setShowCatModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#193920]/30 bg-[#EBF3EC] px-3 py-1.5 text-xs font-semibold text-[#193920] hover:bg-[#DCEBDD] dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Nova Categoria
                  </button>
                )}
              </div>
            </div>

            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {classificationChips.map((chip) => {
                const isSelected = catFilter.trim().toLowerCase() === chip.name.trim().toLowerCase();
                const isVirtualUnassigned = chip.name.trim().toLowerCase() === 'sem categoria';
                const isDraggable = canEdit && !isVirtualUnassigned;
                const isDragging = draggedCatName === chip.name;
                const isDragOver = dragOverCatName === chip.name && draggedCatName !== chip.name;
                const isConfirmingDel = confirmDeleteCatName === chip.name;

                return (
                  <div
                    key={chip.name}
                    role="button"
                    tabIndex={0}
                    draggable={isDraggable}
                    onClick={() => {
                      setConfirmDeleteCatName(null);
                      setCatFilter(isSelected ? 'all' : chip.name);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setConfirmDeleteCatName(null);
                        setCatFilter(isSelected ? 'all' : chip.name);
                      }
                    }}
                    onDragStart={(e) => {
                      if (!isDraggable) return;
                      draggedCatRef.current = chip.name;
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', chip.name);
                      requestAnimationFrame(() => {
                        setDraggedCatName(chip.name);
                      });
                    }}
                    onDragOver={(e) => {
                      const activeSrc = draggedCatRef.current || draggedCatName;
                      if (!isDraggable || !activeSrc) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverCatName !== chip.name) {
                        setDragOverCatName(chip.name);
                      }
                    }}
                    onDragLeave={(e) => {
                      if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                      if (dragOverCatName === chip.name) {
                        setDragOverCatName(null);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (!isDraggable) return;
                      const src = draggedCatRef.current || draggedCatName || e.dataTransfer.getData('text/plain');
                      draggedCatRef.current = null;
                      setDraggedCatName(null);
                      setDragOverCatName(null);
                      if (src && src !== chip.name) {
                        handleReorderProductCategories(src, chip.name);
                      }
                    }}
                    onDragEnd={() => {
                      draggedCatRef.current = null;
                      setDraggedCatName(null);
                      setDragOverCatName(null);
                    }}
                    title={chip.name}
                    className={`group flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors select-none ${
                      isSelected
                        ? 'border-[#193920] bg-[#193920] text-white dark:border-emerald-500 dark:bg-emerald-900'
                        : 'border-[#E2E7E2] bg-[#F6F8F6] hover:bg-white dark:border-[#223125] dark:bg-[#0B120D]'
                    } ${isDragging ? 'opacity-50' : ''} ${
                      isDragOver ? 'ring-2 ring-[#193920] border-dashed dark:ring-emerald-400' : ''
                    } cursor-pointer`}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                      {isDraggable && (
                        <GripVertical
                          className={`h-3.5 w-3.5 shrink-0 cursor-grab active:cursor-grabbing ${
                            isSelected ? 'text-emerald-200' : 'text-slate-400'
                          }`}
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <p
                          className={`truncate text-xs font-bold ${
                            isSelected ? 'text-white' : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {chip.name}
                        </p>
                        <p
                          className={`truncate text-[10px] ${
                            isSelected ? 'text-emerald-100' : 'text-slate-500'
                          }`}
                        >
                          {chip.count === 0
                            ? 'Sem produtos vinculados'
                            : `${chip.count} ${chip.count === 1 ? 'produto' : 'produtos'}`}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <span
                        className={`font-mono text-xs font-bold tabular-nums ${
                          isSelected ? 'text-white' : 'text-[#193920] dark:text-emerald-400'
                        }`}
                      >
                        {chip.count}
                      </span>
                      {canAdmin && !isVirtualUnassigned && (
                        isConfirmingDel ? (
                          <button
                            type="button"
                            disabled={catDeleteBusy}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteProductCategory(chip.name);
                            }}
                            title="Confirmar exclusão da categoria"
                            className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                          >
                            Excluir?
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={catDeleteBusy}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (chip.count === 0) {
                                handleDeleteProductCategory(chip.name);
                              } else {
                                setConfirmDeleteCatName(chip.name);
                              }
                            }}
                            title={`Excluir categoria "${chip.name}"`}
                            className={`rounded p-1 transition-colors ${
                              isSelected
                                ? 'text-emerald-100 hover:bg-red-600 hover:text-white'
                                : 'text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60 dark:hover:text-red-400'
                            }`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Global Markup Selector + 4 Quick Preset Chips */}
          <div className="rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  Regras de Markup — {pricingChan === 'delivery' ? 'Delivery / iFood' : pricingChan === 'express' ? 'Express' : 'Loja Física'} · Sugerido = Custo Total × Markup
                </p>
                <p className="text-[11px] text-slate-500">
                  Escolha um dos 4 cards de markup abaixo e confirme o vínculo em lote para este canal
                </p>
              </div>
              {canAdmin && (
                <button
                  type="button"
                  disabled={batchMarkupBusy || filteredProducts.length === 0}
                  onClick={() => {
                    const targetSlot = pricingChan === 'delivery' ? 'delivery' : 'store';
                    handleBatchAssignPresetMarkup(targetSlot, pricingPresetKey, filteredProducts);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Confirmar &ldquo;{cmvSettings.cards[pricingPresetKey].title}&rdquo; nos {filteredProducts.length} itens
                </button>
              )}
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {(['delivery', 'promo1', 'store', 'promo2'] as MarkupCardKey[]).map((key) => {
                const c = cmvSettings.cards[key];
                const isSelected = pricingPresetKey === key;
                const maxCmv = c.markupDivisor > 0 ? (1 / c.markupDivisor) * 100 : 0;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setPricingPresetKey(key)}
                    className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left transition-colors ${
                      isSelected
                        ? 'border-[#193920] bg-[#193920]/5 dark:border-emerald-500 dark:bg-emerald-950/40'
                        : 'border-[#E2E7E2] bg-[#F6F8F6] hover:bg-white dark:border-[#223125] dark:bg-[#0B120D]'
                    }`}
                  >
                    <div className="min-w-0 pr-2">
                      <p className="truncate text-xs font-bold text-slate-900 dark:text-slate-100">
                        {c.title}
                      </p>
                      <p className="truncate text-[10px] text-slate-500">
                        {c.confirmedAt ? 'Confirmado em uso' : 'Aguardando confirmação'} · CMV {formatPct(maxCmv)}
                      </p>
                    </div>
                    <span className="font-mono text-sm font-bold tabular-nums text-[#193920] dark:text-emerald-400">
                      {formatMarkupX(c.markupDivisor)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
              <input
                type="text"
                placeholder="Buscar produto, crepe ou combo..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] py-2 pr-3 pl-9 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
              />
            </div>
            <select
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
            >
              <option value="all">Todas as categorias ({products.length})</option>
              {classificationChips.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name} ({c.count})
                </option>
              ))}
            </select>
            {canEdit && (
              <>
                <button
                  type="button"
                  onClick={() => openProdEditor()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap hover:bg-[#122B18]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Novo Produto
                </button>
                <button
                  type="button"
                  onClick={openBulkProdModal}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#193920]/30 bg-[#EBF3EC] px-3.5 py-2 text-xs font-semibold text-[#193920] whitespace-nowrap hover:bg-[#DCEBDD] dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Importar Lista / Planilha
                </button>
              </>
            )}
            {canAdmin && (
              <button
                type="button"
                onClick={() => {
                  setApplyCategoryScope(catFilter);
                  setApplyOnlyBelowSuggested(false);
                  setApplyModalChannel(
                    pricingChan === 'delivery'
                      ? 'delivery'
                      : pricingChan === 'express'
                        ? 'express'
                        : 'store',
                  );
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 whitespace-nowrap hover:bg-[#F6F8F6] dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-200"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Aplicar Sugeridos ({pricingChan === 'delivery' ? 'Delivery' : pricingChan === 'express' ? 'Express' : 'Loja'})
              </button>
            )}
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#F6F8F6] text-xs font-medium text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Produto</th>
                    <th className="px-3 py-3 text-right">Insumos</th>
                    <th className="px-3 py-3 text-right">Embalagem</th>
                    <th className="px-3 py-3 text-right">Custo Total</th>
                    <th className="px-3 py-3">Markup em Uso (Confirmar)</th>
                    <th className="px-3 py-3 text-right">Sugerido (Custo × Markup)</th>
                    <th className="px-3 py-3 text-right">Venda Atual*</th>
                    <th className="px-3 py-3 text-right">CMV (Custo ÷ Venda)</th>
                    <th className="px-3 py-3 text-right">Promo / Combo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                  {filteredProducts.map((prod) => {
                    const s = productSummaries.get(prod.id)!;
                    const itemsCost =
                      pricingChan === 'delivery'
                        ? s.deliveryItemsCost
                        : pricingChan === 'express'
                          ? s.expressItemsCost
                          : s.storeItemsCost;
                    const pkgCost =
                      pricingChan === 'delivery'
                        ? s.deliveryPkgCost
                        : pricingChan === 'express'
                          ? s.expressPkgCost
                          : s.storePkgCost;
                    const totalCost =
                      pricingChan === 'delivery'
                        ? s.totalIfoodCost
                        : pricingChan === 'express'
                          ? s.totalExpressCost
                          : s.totalStoreCost;
                    const markupSlot: 'store' | 'delivery' =
                      pricingChan === 'delivery' ? 'delivery' : 'store';
                    const markupKeyVal =
                      markupSlot === 'delivery'
                        ? prod.deliveryMarkupKey || 'delivery'
                        : prod.storeMarkupKey || 'store';
                    const markupConfirmed =
                      markupSlot === 'delivery'
                        ? Boolean(prod.deliveryMarkupConfirmed)
                        : Boolean(prod.storeMarkupConfirmed);
                    const appliedMarkup =
                      markupSlot === 'delivery'
                        ? s.appliedDeliveryMarkup
                        : s.appliedStoreMarkup;
                    const suggestedPrice =
                      pricingChan === 'delivery'
                        ? s.suggestedIfoodPrice
                        : pricingChan === 'express'
                          ? s.suggestedExpressPrice
                          : s.suggestedStorePrice;
                    const activePrice =
                      pricingChan === 'delivery'
                        ? s.activeIfoodPrice
                        : pricingChan === 'express'
                          ? s.activeExpressPrice
                          : s.activeStorePrice;
                    const cmvPct =
                      pricingChan === 'delivery'
                        ? s.ifoodCmvPct
                        : pricingChan === 'express'
                          ? s.expressCmvPct
                          : s.storeCmvPct;

                    const editKey = `${pricingChan}::${prod.id}`;
                    const promoFinal = computePromoComboFinalPrice(
                      suggestedPrice,
                      prod.promoDiscountPct || 0,
                      prod.comboDiscountType || 'pct',
                      prod.comboDiscountValue || 0,
                    );
                    const hasDiscount =
                      (prod.promoDiscountPct || 0) > 0 || (prod.comboDiscountValue || 0) > 0;
                    const promoCmv =
                      promoFinal > 0 ? (totalCost / promoFinal) * 100 : 0;

                    return (
                      <tr
                        key={prod.id}
                        className="hover:bg-[#F6F8F6]/60 dark:hover:bg-[#18261B]/40"
                      >
                        <td className="px-4 py-2.5">
                          <button
                            type="button"
                            onClick={() => openProdEditor(prod)}
                            className="block text-left font-medium text-slate-900 hover:text-[#193920] hover:underline dark:text-slate-100 dark:hover:text-emerald-400"
                          >
                            {prod.name}
                          </button>
                          {canEdit ? (
                            <select
                              value={prod.category || prod.classification || 'Sem Categoria'}
                              onChange={(e) =>
                                handleQuickChangeProductCategory(prod, e.target.value)
                              }
                              aria-label={`Categoria de ${prod.name}`}
                              className="mt-1 max-w-[230px] rounded border border-[#E2E7E2] bg-[#F6F8F6] px-1.5 py-0.5 text-[11px] text-slate-600 dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-300"
                            >
                              <option value="Sem Categoria">Sem Categoria</option>
                              {productCategories.map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <p className="text-[11px] text-slate-500">
                              {prod.category || prod.classification || 'Sem Categoria'}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                          {formatBRL(itemsCost)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                          {formatBRL(pkgCost)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-xs font-semibold tabular-nums">
                          {formatBRL(totalCost)}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <select
                              disabled={!canEdit}
                              value={markupKeyVal}
                              onChange={(e) =>
                                handleChangeProductMarkupKey(
                                  prod,
                                  markupSlot,
                                  e.target.value as MarkupCardKey | 'custom',
                                )
                              }
                              className="rounded border border-[#E2E7E2] bg-white px-2 py-1 font-mono text-[11px] dark:border-[#223125] dark:bg-[#0B120D]"
                            >
                              <option value="delivery">
                                Delivery ({formatMarkupX(cmvSettings.cards.delivery.markupDivisor)})
                              </option>
                              <option value="promo1">
                                Promo 1 ({formatMarkupX(cmvSettings.cards.promo1.markupDivisor)})
                              </option>
                              <option value="store">
                                Loja ({formatMarkupX(cmvSettings.cards.store.markupDivisor)})
                              </option>
                              <option value="promo2">
                                Promo 2 ({formatMarkupX(cmvSettings.cards.promo2.markupDivisor)})
                              </option>
                              <option value="custom">
                                Manual ({formatMarkupX(prod.targetMarkup || appliedMarkup.divisor)})
                              </option>
                            </select>
                            <button
                              type="button"
                              disabled={!canEdit}
                              onClick={() => handleToggleProductMarkupConfirm(prod, markupSlot)}
                              title="Confirmar uso deste markup"
                              className={`rounded px-2 py-1 text-[10px] font-semibold whitespace-nowrap ${
                                markupConfirmed
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                              }`}
                            >
                              {markupConfirmed ? 'Confirmado' : 'Confirmar'}
                            </button>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                          <div className="flex items-center justify-end gap-2">
                            <span>{formatBRL(suggestedPrice)}</span>
                            {canEdit && Math.abs(suggestedPrice - activePrice) >= 0.05 && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleSaveChannelPrice(prod, pricingChan, suggestedPrice)
                                }
                                className="rounded bg-[#EBF3EC] px-2 py-0.5 font-sans text-[10px] font-semibold text-[#193920] hover:bg-[#DCEBDD] dark:bg-emerald-950/60 dark:text-emerald-300"
                              >
                                Aplicar
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {inlineEditKey === editKey ? (
                            <div className="inline-flex items-center gap-1">
                              <input
                                type="number"
                                step="0.01"
                                autoFocus
                                value={inlinePriceValue}
                                onChange={(e) => setInlinePriceValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    handleSaveChannelPrice(
                                      prod,
                                      pricingChan,
                                      Number(inlinePriceValue.replace(',', '.')),
                                    );
                                  } else if (e.key === 'Escape') {
                                    setInlineEditKey(null);
                                  }
                                }}
                                className="w-24 rounded border border-[#193920] bg-white px-2 py-1 text-right font-mono text-xs dark:bg-[#0B120D]"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  handleSaveChannelPrice(
                                    prod,
                                    pricingChan,
                                    Number(inlinePriceValue.replace(',', '.')),
                                  )
                                }
                                className="rounded bg-[#193920] p-1 text-white"
                              >
                                <Check className="h-3 w-3" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={!canEdit}
                              onClick={() => {
                                if (!canEdit) return;
                                setInlineEditKey(editKey);
                                setInlinePriceValue(String(activePrice));
                              }}
                              className="font-mono text-xs font-bold tabular-nums hover:text-[#193920] hover:underline dark:hover:text-emerald-400"
                            >
                              {formatBRL(activePrice)}
                            </button>
                          )}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-mono text-xs font-bold tabular-nums ${
                            cmvPct > 32
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {formatPct(cmvPct)}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          {hasDiscount ? (
                            <button
                              type="button"
                              disabled={!canEdit}
                              onClick={() => openPromoComboEditor(prod)}
                              className="text-right font-mono text-[11px] hover:underline"
                            >
                              <p className="font-bold text-[#193920] dark:text-emerald-400">
                                {formatBRL(promoFinal)}
                              </p>
                              <p className="text-[10px] text-slate-500">
                                CMV {formatPct(promoCmv)}
                              </p>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={!canEdit}
                              onClick={() => openPromoComboEditor(prod)}
                              className="text-[11px] font-medium text-slate-500 hover:text-[#193920] hover:underline dark:hover:text-emerald-400"
                            >
                              + Promo/Combo
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================== TAB: FICHAS TÉCNICAS (CREPELOCKS-CMV LAYOUT) ===================== */}
      {tab === 'products' && (
        <div className="space-y-4">
          {/* Channel Sub-bar + New Button */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap gap-1.5 rounded-lg border border-[#E2E7E2] bg-white p-1 dark:border-[#223125] dark:bg-[#121C14]">
              {(
                [
                  ['delivery', 'Ficha Técnica Delivery', Truck],
                  ['loja', 'Ficha Técnica Loja Padrão', Store],
                  ['express', 'Ficha Técnica Express', Zap],
                ] as Array<[FichaChannel, string, React.ComponentType<{ className?: string }>]>
              ).map(([ch, lbl, Icon]) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setFichaChannel(ch)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    fichaChannel === ch
                      ? 'bg-[#193920] text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {lbl}
                </button>
              ))}
            </div>

            {canEdit && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={openBatchReplicaModal}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#193920]/30 bg-[#EBF3EC] px-3.5 py-2.5 text-xs font-semibold text-[#193920] whitespace-nowrap shrink-0 hover:bg-[#DCEBDD] dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Replicar Fichas
                </button>
                <button
                  type="button"
                  onClick={() => openProdEditor()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-4 py-2.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#122B18]"
                >
                  <Plus className="h-4 w-4" />
                  Nova Ficha Técnica
                </button>
              </div>
            )}
          </div>

          {/* Search + Category Chip Filter Grid (exact Crepelocks-CMV style) */}
          <div className="space-y-3 rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative min-w-[220px] flex-1">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  placeholder="Buscar produto, crepe ou combo..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] py-2 pr-3 pl-9 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    setCatType('product');
                    setShowCatModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Nova Categoria
                </button>
              )}
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <span>Categorias ({classificationChips.length})</span>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setShowCatModal(true)}
                    className="normal-case font-medium text-[#193920] hover:underline dark:text-emerald-400"
                  >
                    Gerenciar / Renomear Categorias
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setCatFilter('all')}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    catFilter === 'all'
                      ? 'border-[#193920] bg-[#193920] text-white'
                      : 'border-[#E2E7E2] bg-[#F6F8F6] text-slate-700 hover:bg-white dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-300'
                  }`}
                >
                  Todas as Categorias ({products.length})
                </button>
                {classificationChips.map((chip) => (
                  <button
                    key={chip.name}
                    type="button"
                    onClick={() => setCatFilter(chip.name)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                      catFilter === chip.name
                        ? 'border-[#193920] bg-[#193920] text-white'
                        : 'border-[#E2E7E2] bg-white text-slate-700 hover:bg-[#F6F8F6] dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-300'
                    }`}
                  >
                    {chip.name} ({chip.count})
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E7E2] pt-3 dark:border-[#223125]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-xs font-medium text-slate-500">Diagnóstico:</span>
                {(
                  [
                    ['all', `Todos (${diagCounts.all})`],
                    ['over_cmv', `CMV > 32% (${diagCounts.overCmv})`],
                    ['unlinked', `Sem Vínculo (${diagCounts.unlinked})`],
                  ] as Array<[DiagnosticFilter, string]>
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setDiagFilter(id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      diagFilter === id
                        ? 'bg-[#193920] text-white'
                        : 'bg-[#F6F8F6] text-slate-600 hover:text-slate-900 dark:bg-[#0B120D] dark:text-slate-300'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-4 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
                <span>
                  Custo médio: <strong>{formatBRL(catalogKpis.avgCost)}</strong>
                </span>
                <span>
                  CMV médio ({channelLabel}):{' '}
                  <strong className="text-[#193920] dark:text-emerald-400">
                    {formatPct(catalogKpis.avgCmv)}
                  </strong>
                </span>
              </div>
            </div>
          </div>

          {/* Exact Crepelocks-CMV Table Columns */}
          <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#F6F8F6] text-xs font-medium text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Produto</th>
                    <th className="px-4 py-3">Categoria</th>
                    <th className="px-4 py-3 text-right">Custo Insumos</th>
                    <th className="px-4 py-3 text-right">
                      {fichaChannel === 'delivery'
                        ? 'Emb. Delivery'
                        : fichaChannel === 'express'
                          ? 'Emb. Express'
                          : 'Emb. Loja'}
                    </th>
                    <th className="px-4 py-3 text-right">Custo Total</th>
                    <th className="px-4 py-3 text-right">Preço Venda*</th>
                    <th className="px-4 py-3 text-right">CMV (Custo ÷ Venda)</th>
                    <th className="px-4 py-3 text-right">Composição</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                  {filteredProducts.map((prod) => {
                    const summary = productSummaries.get(prod.id)!;
                    const isDel = fichaChannel === 'delivery';
                    const isExp = fichaChannel === 'express';

                    const chItemsCost = isDel
                      ? summary.deliveryItemsCost
                      : isExp
                        ? summary.expressItemsCost
                        : summary.storeItemsCost;
                    const chPkgCost = isDel
                      ? summary.deliveryPkgCost
                      : isExp
                        ? summary.expressPkgCost
                        : summary.storePkgCost;
                    const chTotalCost = isDel
                      ? summary.totalIfoodCost
                      : isExp
                        ? summary.totalExpressCost
                        : summary.totalStoreCost;
                    const chPrice = isDel
                      ? summary.activeIfoodPrice
                      : isExp
                        ? summary.activeExpressPrice
                        : summary.activeStorePrice;
                    const chCmv = isDel
                      ? summary.ifoodCmvPct
                      : isExp
                        ? summary.expressCmvPct
                        : summary.storeCmvPct;
                    const editKey = `ficha::${prod.id}`;
                    const isInlineEditing = inlineEditKey === editKey;

                    return (
                      <tr
                        key={prod.id}
                        className="hover:bg-[#F6F8F6]/60 dark:hover:bg-[#18261B]/40"
                      >
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-900 dark:text-slate-100">
                            {prod.name}{' '}
                            <span className="font-normal text-xs text-slate-500">
                              ({prod.items.length} itens)
                            </span>
                          </p>
                          {summary.unlinkedItemsCount > 0 && (
                            <p className="text-[11px] text-amber-700 dark:text-amber-400">
                              {summary.unlinkedItemsCount} item(ns) sem vínculo dinâmico
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
                          {prod.category || prod.classification || 'Sem Categoria'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                          {formatBRL(chItemsCost)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-500">
                          {formatBRL(chPkgCost)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-bold tabular-nums">
                          {formatBRL(chTotalCost)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {isInlineEditing ? (
                            <div className="inline-flex items-center justify-end gap-1">
                              <input
                                type="number"
                                step="0.01"
                                autoFocus
                                value={inlinePriceValue}
                                onChange={(e) => setInlinePriceValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    handleSaveChannelPrice(
                                      prod,
                                      fichaChannel,
                                      Number(inlinePriceValue.replace(',', '.')),
                                    );
                                  } else if (e.key === 'Escape') {
                                    setInlineEditKey(null);
                                  }
                                }}
                                className="w-20 rounded border border-[#193920] bg-white px-2 py-1 text-right font-mono text-xs dark:bg-[#0B120D]"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  handleSaveChannelPrice(
                                    prod,
                                    fichaChannel,
                                    Number(inlinePriceValue.replace(',', '.')),
                                  )
                                }
                                className="rounded bg-[#193920] p-1 text-white"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setInlineEditKey(null)}
                                className="rounded p-1 text-slate-500 hover:bg-slate-100"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={!canEdit}
                              onClick={() => {
                                if (!canEdit) return;
                                setInlineEditKey(editKey);
                                setInlinePriceValue(String(chPrice));
                              }}
                              title={canEdit ? 'Clique para editar preço de venda' : undefined}
                              className={`font-mono text-sm font-bold tabular-nums ${
                                canEdit
                                  ? 'hover:text-[#193920] hover:underline dark:hover:text-emerald-400'
                                  : ''
                              }`}
                            >
                              {formatBRL(chPrice)}
                            </button>
                          )}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono text-xs font-bold tabular-nums ${
                            chCmv > 32
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {formatPct(chCmv)}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-3">
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openProdEditor(prod, true)}
                              title={`Replicar ficha técnica de ${prod.name}`}
                              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-[#193920] hover:underline dark:text-slate-300 dark:hover:text-emerald-400"
                            >
                              <Copy className="h-3.5 w-3.5" />
                              Replicar
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openProdEditor(prod)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#193920] hover:underline dark:text-emerald-400"
                          >
                            Ver Ficha
                            <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredProducts.length === 0 && (
                    <tr>
                      <td
                        colSpan={8}
                        className="px-4 py-10 text-center text-sm text-slate-500"
                      >
                        Nenhum produto encontrado para o filtro atual.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================== TAB: BASE DE CUSTOS / INSUMOS ===================== */}
      {tab === 'ingredients' && (
        <div className="space-y-4">
          {/* Categorias de Insumos no Topo (4 colunas, seleção + clique e arrasta + exclusão) */}
          <div className="rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  Categorias da Base de Custos ({ingredientCategoryChips.length})
                </p>
                <p className="text-[11px] text-slate-500">
                  Clique para filtrar os insumos · Clique e arraste para organizar a ordem
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDeleteIngCatName(null);
                    setIngCatFilter('all');
                  }}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    ingCatFilter === 'all'
                      ? 'border-[#193920] bg-[#193920] text-white'
                      : 'border-[#E2E7E2] bg-[#F6F8F6] text-slate-700 hover:bg-white dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-200'
                  }`}
                >
                  Todas ({ingredients.length})
                </button>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      setCatType('ingredient');
                      setShowCatModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#193920]/30 bg-[#EBF3EC] px-3 py-1.5 text-xs font-semibold text-[#193920] hover:bg-[#DCEBDD] dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Nova Categoria
                  </button>
                )}
              </div>
            </div>

            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {ingredientCategoryChips.map((chip) => {
                const isSelected =
                  ingCatFilter.trim().toLowerCase() === chip.name.trim().toLowerCase();
                const isVirtualUnassigned = chip.name.trim().toLowerCase() === 'sem categoria';
                const isDraggable = canEdit && !isVirtualUnassigned;
                const isDragging = draggedIngCatName === chip.name;
                const isDragOver =
                  dragOverIngCatName === chip.name && draggedIngCatName !== chip.name;
                const isConfirmingDel = confirmDeleteIngCatName === chip.name;

                return (
                  <div
                    key={chip.name}
                    role="button"
                    tabIndex={0}
                    draggable={isDraggable}
                    onClick={() => {
                      setConfirmDeleteIngCatName(null);
                      setIngCatFilter(isSelected ? 'all' : chip.name);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setConfirmDeleteIngCatName(null);
                        setIngCatFilter(isSelected ? 'all' : chip.name);
                      }
                    }}
                    onDragStart={(e) => {
                      if (!isDraggable) return;
                      draggedIngCatRef.current = chip.name;
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', chip.name);
                      requestAnimationFrame(() => {
                        setDraggedIngCatName(chip.name);
                      });
                    }}
                    onDragOver={(e) => {
                      const activeSrc = draggedIngCatRef.current || draggedIngCatName;
                      if (!isDraggable || !activeSrc) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverIngCatName !== chip.name) {
                        setDragOverIngCatName(chip.name);
                      }
                    }}
                    onDragLeave={(e) => {
                      if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                      if (dragOverIngCatName === chip.name) {
                        setDragOverIngCatName(null);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (!isDraggable) return;
                      const src =
                        draggedIngCatRef.current ||
                        draggedIngCatName ||
                        e.dataTransfer.getData('text/plain');
                      draggedIngCatRef.current = null;
                      setDraggedIngCatName(null);
                      setDragOverIngCatName(null);
                      if (src && src !== chip.name) {
                        handleReorderIngredientCategories(src, chip.name);
                      }
                    }}
                    onDragEnd={() => {
                      draggedIngCatRef.current = null;
                      setDraggedIngCatName(null);
                      setDragOverIngCatName(null);
                    }}
                    title={chip.name}
                    className={`group flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors select-none ${
                      isSelected
                        ? 'border-[#193920] bg-[#193920] text-white dark:border-emerald-500 dark:bg-emerald-900'
                        : 'border-[#E2E7E2] bg-[#F6F8F6] hover:bg-white dark:border-[#223125] dark:bg-[#0B120D]'
                    } ${isDragging ? 'opacity-50' : ''} ${
                      isDragOver ? 'ring-2 ring-[#193920] border-dashed dark:ring-emerald-400' : ''
                    } cursor-pointer`}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                      {isDraggable && (
                        <GripVertical
                          className={`h-3.5 w-3.5 shrink-0 cursor-grab active:cursor-grabbing ${
                            isSelected ? 'text-emerald-200' : 'text-slate-400'
                          }`}
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <p
                          className={`truncate text-xs font-bold ${
                            isSelected ? 'text-white' : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {chip.name}
                        </p>
                        <p
                          className={`truncate text-[10px] ${
                            isSelected ? 'text-emerald-100' : 'text-slate-500'
                          }`}
                        >
                          {chip.count === 0
                            ? 'Sem insumos vinculados'
                            : `${chip.count} ${chip.count === 1 ? 'insumo' : 'insumos'}`}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <span
                        className={`font-mono text-xs font-bold tabular-nums ${
                          isSelected ? 'text-white' : 'text-[#193920] dark:text-emerald-400'
                        }`}
                      >
                        {chip.count}
                      </span>
                      {canAdmin && !isVirtualUnassigned && (
                        isConfirmingDel ? (
                          <button
                            type="button"
                            disabled={catDeleteBusy}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteIngredientCategory(chip.name);
                            }}
                            title="Confirmar exclusão da categoria"
                            className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                          >
                            Excluir?
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={catDeleteBusy}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (chip.count === 0) {
                                handleDeleteIngredientCategory(chip.name);
                              } else {
                                setConfirmDeleteIngCatName(chip.name);
                              }
                            }}
                            title={`Excluir categoria "${chip.name}"`}
                            className={`rounded p-1 transition-colors ${
                              isSelected
                                ? 'text-emerald-100 hover:bg-red-600 hover:text-white'
                                : 'text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60 dark:hover:text-red-400'
                            }`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-1 flex-wrap items-center gap-2.5">
              <div className="relative min-w-[220px] flex-1">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  placeholder="Buscar insumo, categoria ou fornecedor..."
                  value={ingSearch}
                  onChange={(e) => setIngSearch(e.target.value)}
                  className="w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] py-2 pr-3 pl-9 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              {ingCatFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setIngCatFilter('all')}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#193920]/30 bg-[#EBF3EC] px-2.5 py-1.5 text-xs font-semibold text-[#193920] hover:bg-[#DCEBDD] dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                >
                  {ingCatFilter}
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    setReajusteCat(ingCatFilter);
                    setReajusteExcludedIds(new Set());
                    setShowBatchReajuste(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 dark:border-[#223125]"
                >
                  <Percent className="h-3.5 w-3.5" />
                  Reajuste em Lote
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    'Insumos',
                    'crepelocks-360-insumos',
                    filteredIngredients.map((i) => ({
                      SKU: i.sku || '',
                      Insumo: i.name,
                      Categoria: i.category,
                      Unidade: i.unit,
                      CustoCompra: i.costPerKg,
                      CustoBase: i.cost,
                      PerdaPct: Math.round((i.lossFactor || 0) * 100),
                      Fornecedor: i.supplier || '',
                    })),
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 dark:border-[#223125]"
              >
                <FileSpreadsheet className="h-4 w-4" />
                Excel
              </button>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => openIngEditor()}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#122B18]"
                >
                  <Plus className="h-4 w-4" />
                  Novo Insumo
                </button>
              )}
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#F6F8F6] text-xs font-medium text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Insumo</th>
                    <th className="px-4 py-3">Categoria</th>
                    <th className="px-4 py-3">Un.</th>
                    <th className="px-4 py-3 text-right">Custo Compra</th>
                    <th className="px-4 py-3 text-right">Custo Base (g/ml/un)</th>
                    <th className="px-4 py-3 text-right">Perda</th>
                    <th className="px-4 py-3 text-right">Custo Efetivo c/ Perda</th>
                    {canEdit && <th className="px-4 py-3 text-right">Ações</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                  {filteredIngredients.map((ing) => {
                    const effPurchaseCost = getEffectiveIngredientPurchaseCost(ing);
                    const effUnitCost = getBaseUnitCost(effPurchaseCost, ing.unit);
                    const effectiveBase = effUnitCost * (1 + (ing.lossFactor || 0));
                    const hasStoreOv = Boolean(
                      activeStoreFilter && ing.storeCostOverrides?.[activeStoreFilter] !== undefined,
                    );
                    const hasManualCost = Boolean(
                      !hasStoreOv &&
                        ing.storeCostManual !== undefined &&
                        ing.storeCostManual !== null &&
                        ing.storeCostManual > 0,
                    );
                    return (
                      <tr key={ing.id} className="hover:bg-[#F6F8F6]/60 dark:hover:bg-[#18261B]/40">
                        <td className="px-4 py-3">
                          <p className="font-medium">{ing.name}</p>
                          {ing.supplier && (
                            <p className="text-[11px] text-slate-500">{ing.supplier}</p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-500">{ing.category}</td>
                        <td className="px-4 py-3 font-mono text-xs">{ing.unit}</td>
                        <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                          <span>{formatBRL(effPurchaseCost)}</span>
                          {hasStoreOv && (
                            <span className="ml-1.5 rounded bg-emerald-100 px-1 py-0.5 text-[10px] text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                              Loja
                            </span>
                          )}
                          {hasManualCost && (
                            <span className="ml-1.5 rounded bg-amber-100 px-1 py-0.5 text-[10px] text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                              Manual
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-500">
                          R$ {effUnitCost.toFixed(4)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                          {Math.round((ing.lossFactor || 0) * 100)}%
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums text-[#193920] dark:text-emerald-400">
                          R$ {effectiveBase.toFixed(4)}
                        </td>
                        {canEdit && (
                          <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                            <button
                              type="button"
                              onClick={() => handleOpenBatchLinkIng(ing)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:underline dark:text-slate-300"
                            >
                              <Link2 className="h-3.5 w-3.5" />
                              Vincular Lote
                            </button>
                            <button
                              type="button"
                              onClick={() => openIngEditor(ing)}
                              className="text-xs font-semibold text-[#193920] hover:underline dark:text-emerald-400"
                            >
                              Editar
                            </button>
                            {canAdmin && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const confirmed = await confirmAction({
                                    variant: 'danger',
                                    message: `Você deseja mesmo excluir o insumo "${ing.name}"?`,
                                  });
                                  if (!confirmed) return;
                                  await deleteDocRecord('ingredients', ing.id);
                                  flashToast(`Insumo "${ing.name}" excluído.`);
                                }}
                                className="text-xs text-red-600 hover:underline"
                              >
                                Excluir
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {filteredIngredients.length === 0 && (
                    <tr>
                      <td
                        colSpan={canEdit ? 8 : 7}
                        className="px-4 py-10 text-center text-sm text-slate-500"
                      >
                        {ingredients.length === 0 ? (
                          <div className="space-y-3">
                            <p className="font-medium text-slate-700 dark:text-slate-300">
                              Nenhum insumo cadastrado na Base de Custos ainda.
                            </p>
                            <div className="flex flex-wrap items-center justify-center gap-2">
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => openIngEditor()}
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#122B18]"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                  Cadastrar Primeiro Insumo
                                </button>
                              )}
                              {onOpenMigrationTab && (
                                <button
                                  type="button"
                                  onClick={onOpenMigrationTab}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-[#F6F8F6] dark:border-[#223125] dark:text-slate-200"
                                >
                                  <ArrowRightLeft className="h-3.5 w-3.5" />
                                  Importar no Importador
                                </button>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <p>Nenhum insumo encontrado para o filtro atual.</p>
                            <button
                              type="button"
                              onClick={() => {
                                setIngSearch('');
                                setIngCatFilter('all');
                              }}
                              className="text-xs font-semibold text-[#193920] hover:underline dark:text-emerald-400"
                            >
                              Limpar filtros
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================== TAB: CÁLCULO DE RECEITAS (SUB-RECEITAS) ===================== */}
      {tab === 'subrecipes' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
              <input
                type="text"
                placeholder="Buscar base, recheio ou molho..."
                value={subSearch}
                onChange={(e) => setSubSearch(e.target.value)}
                className="w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] py-2 pr-3 pl-9 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
              />
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={() => openSubEditor()}
                className="inline-flex items-center gap-2 rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#122B18]"
              >
                <Plus className="h-4 w-4" />
                Nova Sub-Receita
              </button>
            )}
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#F6F8F6] text-xs font-medium text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Preparo / Sub-Receita</th>
                    <th className="px-4 py-3">Categoria</th>
                    <th className="px-4 py-3 text-right">Rendimento</th>
                    <th className="px-4 py-3 text-right">Perda</th>
                    <th className="px-4 py-3 text-right">Custo Total Lote</th>
                    <th className="px-4 py-3 text-right">Custo / g ou ml</th>
                    {canEdit && <th className="px-4 py-3 text-right">Ações</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                  {filteredSubRecipes.map((sub) => {
                    const liveSub = computeSubRecipeMetrics(sub, effectiveIngredients, effectiveSubRecipes);
                    const subKey = normalizeIngredientKey(sub.name);
                    const linkedCount = products.filter((p) => {
                      const summary = productSummaries.get(p.id);
                      if (summary) {
                        return summary.resolvedItems.some(
                          (r) => r.resolved.matchedId === sub.id,
                        );
                      }
                      return p.items.some(
                        (it) =>
                          it.ingredientId === sub.id ||
                          normalizeIngredientKey(it.ingredientName) === subKey,
                      );
                    }).length;
                    return (
                      <tr key={sub.id} className="hover:bg-[#F6F8F6]/60 dark:hover:bg-[#18261B]/40">
                        <td className="px-4 py-3">
                          <p className="font-medium">{sub.name}</p>
                          <p className="text-xs text-slate-500">
                            {sub.items.length} ingredientes · {linkedCount} fichas vinculadas
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-500">{sub.category}</td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                          {liveSub.rendimento} {liveSub.unit}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-500">
                          {liveSub.perdaPercentual ? `${liveSub.perdaPercentual}%` : '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                          {formatBRL(liveSub.totalCost)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums text-[#193920] dark:text-emerald-400">
                          R$ {liveSub.costPerUnit.toFixed(4)}
                        </td>
                        {canEdit && (
                          <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                            <button
                              type="button"
                              onClick={() => handleOpenBatchLinkSub(liveSub)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:underline dark:text-slate-300"
                            >
                              <Link2 className="h-3.5 w-3.5" />
                              Vincular Lote
                            </button>
                            <button
                              type="button"
                              onClick={() => openSubEditor(liveSub)}
                              className="text-xs font-semibold text-[#193920] hover:underline dark:text-emerald-400"
                            >
                              Editar
                            </button>
                            {canAdmin && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const confirmed = await confirmAction({
                                    variant: 'danger',
                                    message: `Você deseja mesmo excluir a sub-receita "${sub.name}"?`,
                                  });
                                  if (!confirmed) return;
                                  await deleteDocRecord('subrecipes', sub.id);
                                  flashToast(`Sub-receita "${sub.name}" excluída.`);
                                }}
                                className="text-xs text-red-600 hover:underline"
                              >
                                Excluir
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {filteredSubRecipes.length === 0 && (
                    <tr>
                      <td
                        colSpan={canEdit ? 7 : 6}
                        className="px-4 py-10 text-center text-sm text-slate-500"
                      >
                        {subRecipes.length === 0
                          ? 'Nenhuma sub-receita cadastrada ainda.'
                          : 'Nenhuma sub-receita encontrada para esta busca.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================== TAB: MARKUP & TAXAS (4 CARDS C/ CONFIRMAÇÃO) ===================== */}
      {tab === 'markup' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold">
                  Parâmetros Globais de Embalagem &amp; Arredondamento
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Preço Sugerido = Custo Total × Markup Definido · CMV (%) = Custo Total ÷ Preço de Venda
                </p>
              </div>
              {canEdit && (
                <button
                  type="button"
                  disabled={savingCardKey === 'global'}
                  onClick={handleConfirmGlobalPackaging}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {savingCardKey === 'global'
                    ? 'Confirmando...'
                    : 'Confirmar Parâmetros Globais'}
                </button>
              )}
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Embalagem Loja Padrão (R$)
                </label>
                <input
                  type="number"
                  step="0.01"
                  disabled={!canEdit}
                  value={pkgLojaDraft}
                  onChange={(e) => setPkgLojaDraft(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-3 py-2 font-mono text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Embalagem Delivery Padrão (R$)
                </label>
                <input
                  type="number"
                  step="0.01"
                  disabled={!canEdit}
                  value={pkgViagemDraft}
                  onChange={(e) => setPkgViagemDraft(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-3 py-2 font-mono text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Embalagem Express Padrão (R$)
                </label>
                <input
                  type="number"
                  step="0.01"
                  disabled={!canEdit}
                  value={pkgExpressDraft}
                  onChange={(e) => setPkgExpressDraft(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-3 py-2 font-mono text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Arredondamento do Preço Sugerido
                </label>
                <select
                  value={roundingDraft}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setRoundingDraft(e.target.value as CmvSettingsRecord['roundingRule'])
                  }
                  className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  <option value="half">Múltiplos de R$ 0,50</option>
                  <option value="ceil">Inteiro acima (R$ X,00)</option>
                  <option value="exact">Centavos exatos</option>
                </select>
              </div>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {(['store', 'delivery', 'promo2', 'promo1'] as MarkupCardKey[]).map((key) => {
              const card = cardDrafts[key];
              const savedCard = cmvSettings.cards[key];
              const isDirty =
                card.ifoodCom !== savedCard.ifoodCom ||
                card.trans !== savedCard.trans ||
                card.tax !== savedCard.tax ||
                card.gift !== savedCard.gift ||
                card.profit !== savedCard.profit ||
                card.storeInc !== savedCard.storeInc ||
                card.markupDivisor !== savedCard.markupDivisor ||
                (card.usageNote || '') !== (savedCard.usageNote || '');

              const maxCmvPct = card.markupDivisor > 0 ? (1 / card.markupDivisor) * 100 : 0;
              const simPrice = 8 * card.markupDivisor;
              const invalidLimit = card.markupDivisor <= 0;
              const usageCount = cardUsageCounts[key];

              return (
                <div
                  key={card.id}
                  className="flex flex-col justify-between rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                          {card.title}
                        </h3>
                        <p className="mt-0.5 text-xs text-slate-500">
                          Usado em <strong className="text-slate-700 dark:text-slate-300">{usageCount}</strong> ficha(s) ·{' '}
                          {savedCard.confirmedAt
                            ? `Confirmado em ${formatShortDate(savedCard.confirmedAt)} por ${savedCard.confirmedBy || 'Gestor'}`
                            : 'Aguardando confirmação de uso'}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <label className="block text-[10px] font-medium uppercase text-slate-500">
                          Markup Direto
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          disabled={!canEdit}
                          value={card.markupDivisor}
                          onChange={(e) =>
                            handleDraftCardChange(
                              key,
                              'markupDivisor',
                              Number(e.target.value) || 1,
                            )
                          }
                          className="mt-0.5 w-24 rounded-lg border border-[#193920] bg-[#F6F8F6] px-2 py-1 text-right font-mono text-lg font-bold tabular-nums text-[#193920] dark:bg-[#0B120D] dark:text-emerald-400"
                        />
                        <p className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                          CMV alvo: {formatPct(maxCmvPct)}
                        </p>
                      </div>
                    </div>

                    <div className="mt-3">
                      <label className="block text-[11px] font-medium text-slate-500">
                        Onde este Markup está sendo usado
                      </label>
                      <input
                        type="text"
                        disabled={!canEdit}
                        value={card.usageNote || ''}
                        onChange={(e) => handleDraftCardChange(key, 'usageNote', e.target.value)}
                        placeholder="Descreva onde e quando esta regra é aplicada..."
                        className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-2.5 py-1.5 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                      />
                    </div>

                    <div className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                      {(
                        [
                          [
                            'ifoodCom',
                            key === 'store' || key === 'promo2'
                              ? 'Desp. Fixas (%)'
                              : 'Comissão Canal (%)',
                          ],
                          ['trans', 'Taxa Cartão (%)'],
                          ['tax', 'Impostos (%)'],
                          ['storeInc', 'Incentivos Loja (%)'],
                          ['gift', 'Brindes (%)'],
                          ['profit', 'Margem Base (%)'],
                        ] as Array<[keyof MarkupCardConfig, string]>
                      ).map(([field, label]) => (
                        <div key={field}>
                          <label className="block text-slate-600 dark:text-slate-400">
                            {label}
                          </label>
                          <input
                            type="number"
                            step="any"
                            disabled={!canEdit}
                            value={Number(card[field] || 0)}
                            onChange={(e) =>
                              handleDraftCardChange(key, field, Number(e.target.value) || 0)
                            }
                            className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-2.5 py-1.5 font-mono text-xs tabular-nums dark:border-[#223125] dark:bg-[#0B120D]"
                          />
                        </div>
                      ))}
                    </div>

                    {/* Clean Cost x Markup simulation */}
                    <div className="mt-4 rounded-lg bg-[#F6F8F6] p-3 text-xs dark:bg-[#0B120D]">
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
                        <span className="text-slate-600 dark:text-slate-400">
                          Regra: Custo × {formatMarkupX(card.markupDivisor)}
                        </span>
                        <span className="text-slate-700 dark:text-slate-300">
                          Custo R$ 8,00 → Venda{' '}
                          <strong className="text-[#193920] dark:text-emerald-400">
                            {formatBRL(simPrice)}
                          </strong>{' '}
                          (CMV {formatPct(maxCmvPct)})
                        </span>
                      </div>
                      {invalidLimit && (
                        <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-red-600 dark:text-red-400">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          Defina um multiplicador de Markup maior que zero.
                        </p>
                      )}
                      {isDirty && !invalidLimit && (
                        <p className="mt-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                          Alterações pendentes · Confirme abaixo para ativar este Markup.
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2">
                    {canEdit && (
                      <button
                        type="button"
                        disabled={invalidLimit || savingCardKey === key}
                        onClick={() => handleConfirmSaveMarkupCard(key)}
                        className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-50 ${
                          isDirty || !savedCard.confirmedAt
                            ? 'bg-[#193920] text-white hover:bg-[#122B18]'
                            : 'border border-[#E2E7E2] bg-white text-slate-800 hover:bg-[#F6F8F6] dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-200'
                        }`}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {savingCardKey === key
                          ? 'Salvando...'
                          : isDirty
                            ? 'Confirmar Alteração e Uso'
                            : savedCard.confirmedAt
                              ? 'Confirmado (Reconfirmar)'
                              : 'Confirmar Uso e Salvar'}
                      </button>
                    )}

                    {canAdmin && (key === 'store' || key === 'delivery') && (
                      <button
                        type="button"
                        onClick={() => {
                          setApplyCategoryScope('all');
                          setApplyOnlyBelowSuggested(false);
                          setApplyModalChannel(key);
                        }}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#193920] px-3 py-2 text-xs font-semibold text-[#193920] whitespace-nowrap hover:bg-[#193920]/5 dark:border-emerald-500 dark:text-emerald-400"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        Aplicar no Cardápio
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ===================== TAB: CATEGORIAS & REPLICAÇÃO ===================== */}
      {tab === 'categories_rep' && (
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Gerenciador de Categorias com Renomeação em Cascata */}
          <div className="rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#EBF3EC] text-[#193920] dark:bg-emerald-950/60 dark:text-emerald-300">
                  <FolderCog className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="font-display text-base font-bold">
                    Gerenciador de Categorias
                  </h3>
                  <p className="text-xs text-slate-500">
                    Crie, renomeie em cascata ou remova categorias de fichas, insumos e inventário
                  </p>
                </div>
              </div>
              <select
                value={catType}
                onChange={(e) => {
                  setCatType(e.target.value as 'product' | 'ingredient' | 'inventory');
                  setRenamingCatName(null);
                }}
                className="rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-3 py-1.5 text-xs font-semibold dark:border-[#223125] dark:bg-[#0B120D]"
              >
                <option value="product">Produtos / Cardápio</option>
                <option value="ingredient">Insumos / Compras</option>
                <option value="inventory">Inventário Mensal</option>
              </select>
            </div>

            {canEdit && (
              <form onSubmit={handleCreateCategory} className="mt-4 flex gap-2">
                <input
                  type="text"
                  required
                  placeholder={`Nova categoria de ${
                    catType === 'product'
                      ? 'produto'
                      : catType === 'ingredient'
                        ? 'insumo'
                        : 'inventário'
                  }...`}
                  value={catInputName}
                  onChange={(e) => setCatInputName(e.target.value)}
                  className="flex-1 rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#122B18]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Criar
                </button>
              </form>
            )}

            <div className="mt-4 max-h-[420px] divide-y divide-[#E2E7E2] overflow-y-auto rounded-lg border border-[#E2E7E2] dark:divide-[#223125] dark:border-[#223125]">
              {(() => {
                const storedForType = cmvCategories.filter((c) => c.type === catType);
                const activeNames = Array.from(
                  new Set([
                    ...storedForType.map((c) => c.name),
                    ...(catType === 'product'
                      ? products.map((p) => p.category || p.classification).filter(Boolean)
                      : catType === 'ingredient'
                        ? ingredients.map((i) => i.category).filter(Boolean)
                        : []),
                  ]),
                ).sort((a, b) => a.localeCompare(b));

                if (activeNames.length === 0) {
                  return (
                    <p className="p-4 text-center text-xs text-slate-500">
                      Nenhuma categoria cadastrada neste grupo ainda.
                    </p>
                  );
                }

                return activeNames.map((catName) => {
                  const storedDoc = storedForType.find((c) => c.name === catName);
                  const linkedCount =
                    catType === 'product'
                      ? products.filter(
                          (p) => p.category === catName || p.classification === catName,
                        ).length
                      : catType === 'ingredient'
                        ? ingredients.filter((i) => i.category === catName).length
                        : 0;
                  const isRenaming = renamingCatName === catName;

                  return (
                    <div
                      key={catName}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs hover:bg-[#F6F8F6]/70 dark:hover:bg-[#18261B]/40"
                    >
                      {isRenaming ? (
                        <div className="flex flex-1 items-center gap-2">
                          <input
                            type="text"
                            autoFocus
                            value={renameTargetValue}
                            onChange={(e) => setRenameTargetValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleRenameCategoryCascade(catName, renameTargetValue, catType);
                              } else if (e.key === 'Escape') {
                                setRenamingCatName(null);
                              }
                            }}
                            className="flex-1 rounded border border-[#193920] bg-white px-2.5 py-1 text-xs dark:bg-[#0B120D]"
                          />
                          <button
                            type="button"
                            disabled={catBusy}
                            onClick={() =>
                              handleRenameCategoryCascade(catName, renameTargetValue, catType)
                            }
                            className="inline-flex items-center gap-1 rounded bg-[#193920] px-2.5 py-1 font-semibold text-white disabled:opacity-50"
                          >
                            <Check className="h-3 w-3" />
                            Aplicar Cascata
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingCatName(null)}
                            className="rounded border border-[#E2E7E2] px-2 py-1 text-slate-500 dark:border-[#223125]"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <div>
                            <span className="font-semibold text-slate-800 dark:text-slate-100">
                              {catName}
                            </span>
                            {catType !== 'inventory' && (
                              <span className="ml-2 font-mono text-[11px] text-slate-500">
                                {linkedCount} {catType === 'product' ? 'fichas' : 'insumos'}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingCatName(catName);
                                  setRenameTargetValue(catName);
                                }}
                                className="inline-flex items-center gap-1 font-medium text-[#193920] hover:underline dark:text-emerald-400"
                              >
                                <Pencil className="h-3 w-3" />
                                Renomear
                              </button>
                            )}
                            {canAdmin && (storedDoc || catType === 'product' || catType === 'ingredient') && (
                              <button
                                type="button"
                                disabled={catDeleteBusy}
                                onClick={async () => {
                                  if (catType === 'product') {
                                    await handleDeleteProductCategory(catName);
                                  } else if (catType === 'ingredient') {
                                    await handleDeleteIngredientCategory(catName);
                                  } else if (storedDoc) {
                                    const confirmed = await confirmAction({
                                      variant: 'danger',
                                      message: `Você deseja mesmo excluir a categoria "${catName}"?`,
                                    });
                                    if (!confirmed) return;
                                    await deleteDocRecord('cmv_categories', storedDoc.id);
                                    flashToast(`Categoria "${catName}" excluída.`);
                                  }
                                }}
                                className="inline-flex items-center gap-1 text-red-600 hover:underline disabled:opacity-50"
                              >
                                <Trash2 className="h-3 w-3" />
                                Excluir
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  );
                });
              })()}
            </div>
          </div>

          {/* Replicação Multi-Loja de Preços e Custos */}
          <div className="flex flex-col justify-between rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="space-y-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#EBF3EC] text-[#193920] dark:bg-emerald-950/60 dark:text-emerald-300">
                  <ArrowRightLeft className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="font-display text-base font-bold">
                    Replicação Multi-Loja de Tabela &amp; Custos
                  </h3>
                  <p className="text-xs text-slate-500">
                    Copie preços de venda e/ou custos regionais de insumos para múltiplas lojas
                  </p>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Origem da Tabela
                  </label>
                  <select
                    value={repSourceId}
                    onChange={(e) => setRepSourceId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-3 py-2 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <option value="base">Tabela Base Global</option>
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Escopo da Replicação
                  </label>
                  <select
                    value={repMode}
                    onChange={(e) =>
                      setRepMode(e.target.value as 'all' | 'prices' | 'ingredients')
                    }
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-3 py-2 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <option value="all">Preços de Cardápio + Custos de Insumos</option>
                    <option value="prices">Somente Preços de Cardápio</option>
                    <option value="ingredients">Somente Custos de Insumos</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-600 dark:text-slate-400">
                    Unidades de Destino ({repTargets.filter((id) => id !== repSourceId).length} selecionadas)
                  </span>
                  <div className="space-x-2">
                    <button
                      type="button"
                      onClick={() =>
                        setRepTargets(stores.filter((s) => s.id !== repSourceId).map((s) => s.id))
                      }
                      className="text-[11px] font-semibold text-[#193920] hover:underline dark:text-emerald-400"
                    >
                      Todas
                    </button>
                    <button
                      type="button"
                      onClick={() => setRepTargets([])}
                      className="text-[11px] text-slate-500 hover:underline"
                    >
                      Limpar
                    </button>
                  </div>
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {stores
                    .filter((s) => s.id !== repSourceId)
                    .map((s) => {
                      const checked = repTargets.includes(s.id);
                      return (
                        <label
                          key={s.id}
                          className={`flex cursor-pointer items-center justify-between rounded-lg border px-3 py-2 text-xs ${
                            checked
                              ? 'border-[#193920] bg-[#EBF3EC]/60 dark:border-emerald-700 dark:bg-emerald-950/30'
                              : 'border-[#E2E7E2] dark:border-[#223125]'
                          }`}
                        >
                          <span className="flex items-center gap-2 font-medium">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setRepTargets((prev) =>
                                  checked ? prev.filter((id) => id !== s.id) : [...prev, s.id],
                                )
                              }
                            />
                            {s.name}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">{s.tag}</span>
                        </label>
                      );
                    })}
                </div>
              </div>

              <div className="rounded-lg bg-[#F6F8F6] p-3 text-xs text-slate-600 dark:bg-[#0B120D] dark:text-slate-300">
                <p>
                  Serão replicados{' '}
                  {repMode !== 'ingredients' && (
                    <strong>{products.length} fichas de preço</strong>
                  )}
                  {repMode === 'all' && ' e '}
                  {repMode !== 'prices' && <strong>{ingredients.length} custos de insumos</strong>}{' '}
                  a partir de{' '}
                  <strong>
                    {repSourceId === 'base'
                      ? 'Tabela Base Global'
                      : stores.find((s) => s.id === repSourceId)?.name || repSourceId}
                  </strong>
                  .
                </p>
              </div>
            </div>

            {canAdmin && (
              <div className="mt-5 flex justify-end border-t border-[#E2E7E2] pt-4 dark:border-[#223125]">
                <button
                  type="button"
                  disabled={
                    repBusy || repTargets.filter((id) => id !== repSourceId).length === 0
                  }
                  onClick={handleReplicateStorePrices}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#193920] px-5 py-2.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#122B18] disabled:opacity-50"
                >
                  <Copy className="h-4 w-4" />
                  {repBusy ? 'Replicando...' : 'Replicar Tabela Agora'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================== MODAL: CONFIRM APPLY MARKUP TO CATALOG ===================== */}
      {applyModalChannel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex items-center justify-between border-b border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
              <div>
                <h3 className="font-display text-lg font-bold">
                  Confirmar Aplicação no Cardápio (
                  {applyModalChannel === 'store'
                    ? 'Loja Física'
                    : applyModalChannel === 'express'
                      ? 'Express'
                      : 'Delivery / iFood'}
                  )
                </h3>
                <p className="text-xs text-slate-500">
                  Preço Sugerido = Custo Total × Markup Definido
                </p>
              </div>
              <button type="button" onClick={() => setApplyModalChannel(null)}>
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-6 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <select
                  value={applyCategoryScope}
                  onChange={(e) => setApplyCategoryScope(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  <option value="all">Todas as categorias ({products.length} fichas)</option>
                  {classificationChips.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name} ({c.count})
                    </option>
                  ))}
                </select>
                <label className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={applyOnlyBelowSuggested}
                    onChange={(e) => setApplyOnlyBelowSuggested(e.target.checked)}
                  />
                  Apenas onde Preço Atual está abaixo do Sugerido
                </label>
              </div>

              {applyPreviewRows.length > 0 ? (
                <div className="max-h-72 overflow-y-auto rounded-lg border border-[#E2E7E2] dark:border-[#223125]">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F6F8F6] text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                      <tr>
                        <th className="px-3 py-2">Produto</th>
                        <th className="px-3 py-2">Markup</th>
                        <th className="px-3 py-2 text-right">Preço Atual</th>
                        <th className="px-3 py-2 text-right">Novo (Custo × Markup)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                      {applyPreviewRows.slice(0, 120).map((row) => (
                        <tr key={row.product.id}>
                          <td className="px-3 py-2 font-medium">{row.product.name}</td>
                          <td className="px-3 py-2 font-mono text-slate-500">
                            {formatMarkupX(row.applied.divisor)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-500">
                            {formatBRL(row.currentPrice)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-[#193920] dark:text-emerald-400">
                            {formatBRL(row.nextPrice)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="py-6 text-center text-slate-500">
                  Todos os produtos filtrados já estão no preço calculado pelo Markup.
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
              <button
                type="button"
                onClick={() => setApplyModalChannel(null)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={applyBusy || applyPreviewRows.length === 0}
                onClick={handleConfirmApplyCatalogPrices}
                className="rounded-lg bg-[#193920] px-5 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {applyBusy
                  ? 'Aplicando...'
                  : `Confirmar e Atualizar (${applyPreviewRows.length})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== MODAL: INGREDIENT + PACKAGE CALC ===================== */}
      {showIngModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleSaveIngredient}
            className="w-full max-w-lg rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-lg font-bold">
                  {editingIng ? 'Editar Insumo' : 'Novo Insumo'}
                </h3>
                {editingIng && activeStoreFilter && (
                  <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    Salvando custo exclusivo para {activeStoreLabel} (sem alterar a Tabela Base)
                  </p>
                )}
              </div>
              <button type="button" onClick={() => setShowIngModal(false)}>
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                type="text"
                required
                placeholder="Nome do insumo"
                value={ingName}
                onChange={(e) => setIngName(e.target.value)}
                className="w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={ingCat}
                  onChange={(e) => setIngCat(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  {ingredientCategories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <select
                  value={ingUnit}
                  onChange={(e) => setIngUnit(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  <option value="kg">kg (custo/1000g)</option>
                  <option value="L">L (custo/1000ml)</option>
                  <option value="un">un (unidade)</option>
                  <option value="cx">cx (caixa)</option>
                  <option value="pct">pct (pacote)</option>
                </select>
              </div>

              <div className="rounded-lg bg-[#F6F8F6] p-3 dark:bg-[#0B120D]">
                <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  Calculadora de Embalagem / Fardo (opcional)
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    step="0.01"
                    placeholder={
                      ingUnit === 'kg' || ingUnit === 'L'
                        ? 'Peso pacote (g ou ml)'
                        : 'Qtd no fardo (un)'
                    }
                    value={ingPkgWeight}
                    onChange={(e) => {
                      setIngPkgWeight(e.target.value);
                      applyPackageCalculator(e.target.value, ingPkgCost, ingUnit);
                    }}
                    className="rounded border border-[#E2E7E2] bg-white px-2.5 py-1.5 font-mono text-xs dark:border-[#223125] dark:bg-[#121C14]"
                  />
                  <input
                    type="number"
                    step="0.01"
                    placeholder="Preço do pacote (R$)"
                    value={ingPkgCost}
                    onChange={(e) => {
                      setIngPkgCost(e.target.value);
                      applyPackageCalculator(ingPkgWeight, e.target.value, ingUnit);
                    }}
                    className="rounded border border-[#E2E7E2] bg-white px-2.5 py-1.5 font-mono text-xs dark:border-[#223125] dark:bg-[#121C14]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-500">Preço por {ingUnit} (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={ingCostKg}
                    onChange={(e) => setIngCostKg(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-500">Fator de Perda / Quebra (%)</label>
                  <input
                    type="number"
                    step="1"
                    value={ingLossPct}
                    onChange={(e) => setIngLossPct(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
              </div>

              <input
                type="text"
                placeholder="Fornecedor principal"
                value={ingSupplier}
                onChange={(e) => setIngSupplier(e.target.value)}
                className="w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
              />

              {editingIng &&
                !activeStoreFilter &&
                editingIng.storeCostOverrides &&
                Object.keys(editingIng.storeCostOverrides).length > 0 && (
                  <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                    <input
                      type="checkbox"
                      checked={ingClearStoreOverrides}
                      onChange={(e) => setIngClearStoreOverrides(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      Aplicar este novo custo em todas as lojas (remove custo exclusivo de{' '}
                      {Object.keys(editingIng.storeCostOverrides).length} unidade(s))
                    </span>
                  </label>
                )}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowIngModal(false)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white"
              >
                Salvar Insumo
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ===================== MODAL: BATCH REAJUSTE C/ PREVIEW ===================== */}
      {showBatchReajuste && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleApplyBatchReajuste}
            className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]"
          >
            <div className="flex items-center justify-between border-b border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
              <h3 className="font-display text-lg font-bold">
                Reajuste de Insumos em Lote
              </h3>
              <button type="button" onClick={() => setShowBatchReajuste(false)}>
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-6 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-slate-500">Filtrar Categoria</label>
                  <select
                    value={reajusteCat}
                    onChange={(e) => setReajusteCat(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <option value="all">Todos os insumos ({ingredients.length})</option>
                    {ingredientCategories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-slate-500">Percentual de Reajuste (%)</label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={reajustePct}
                    onChange={(e) => setReajustePct(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={cascadeSubsOnReajuste}
                  onChange={(e) => setCascadeSubsOnReajuste(e.target.checked)}
                />
                Recalcular custos de todas as Sub-Receitas em cascata
              </label>

              <div className="max-h-60 overflow-y-auto rounded-lg border border-[#E2E7E2] dark:border-[#223125]">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F6F8F6] text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                    <tr>
                      <th className="px-3 py-2">Aplicar</th>
                      <th className="px-3 py-2">Insumo</th>
                      <th className="px-3 py-2 text-right">Antes</th>
                      <th className="px-3 py-2 text-right">Depois</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                    {reajustePreview.map((row) => (
                      <tr key={row.ing.id}>
                        <td className="px-3 py-1.5">
                          <input
                            type="checkbox"
                            checked={row.selected}
                            onChange={() =>
                              setReajusteExcludedIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(row.ing.id)) next.delete(row.ing.id);
                                else next.add(row.ing.id);
                                return next;
                              })
                            }
                          />
                        </td>
                        <td className="px-3 py-1.5 font-medium">{row.ing.name}</td>
                        <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-500">
                          {formatBRL(row.ing.costPerKg)}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono font-semibold tabular-nums text-[#193920] dark:text-emerald-400">
                          {formatBRL(row.nextCostPerKg)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
              <button
                type="button"
                onClick={() => setShowBatchReajuste(false)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={reajusteBusy || reajustePreview.filter((r) => r.selected).length === 0}
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {reajusteBusy
                  ? 'Aplicando...'
                  : `Confirmar Reajuste (${reajustePreview.filter((r) => r.selected).length})`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ===================== MODAL: FULL TECHNICAL SHEET ===================== */}
      {showProdModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleSaveProduct}
            className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]"
          >
            <div className="flex items-center justify-between border-b border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
              <div>
                <h3 className="font-display text-lg font-bold">
                  {editingProd
                    ? `Ficha Técnica — ${editingProd.name}`
                    : replicaFromName
                      ? `Replicar Ficha Técnica (base: ${replicaFromName})`
                      : 'Nova Ficha Técnica'}
                </h3>
                {replicaFromName && (
                  <p className="text-xs text-emerald-700 dark:text-emerald-400">
                    Ajuste o nome, categoria e pesos dos insumos antes de salvar a nova ficha.
                  </p>
                )}
                {activeStoreFilter && (
                  <p className="text-xs text-emerald-700 dark:text-emerald-400">
                    Override ativo para {stores.find((s) => s.id === activeStoreFilter)?.name}
                  </p>
                )}
              </div>
              <button type="button" onClick={() => setShowProdModal(false)}>
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-6">
              {replicaFromName && /\bmega\b/i.test(pName) && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">
                  <span>Deseja converter o nome e a categoria automaticamente para Midi?</span>
                  <button
                    type="button"
                    onClick={() => {
                      const nextName = pName
                        .replace(/\bmega\b/gi, 'Midi')
                        .replace(/\s*\(Cópia\)\s*$/i, '')
                        .trim();
                      setPName(nextName);
                      const midiCat = productCategories.find(
                        (c) => c.trim().toLowerCase() === pCat.replace(/mega/gi, 'Midi').trim().toLowerCase(),
                      ) || productCategories.find((c) => /midi/i.test(c));
                      if (midiCat) {
                        setPCat(midiCat);
                        setPClass(midiCat);
                      }
                    }}
                    className="rounded-md bg-[#193920] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#122B18]"
                  >
                    Aplicar Mega → Midi
                  </button>
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  required
                  placeholder="Nome do produto"
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                />
                <input
                  type="text"
                  placeholder="Classificação (Ex: Crepe Mega)"
                  value={pClass}
                  onChange={(e) => setPClass(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                />
                <select
                  value={pCat}
                  onChange={(e) => {
                    const nextCat = e.target.value;
                    if (!pClass.trim() || pClass.trim() === pCat.trim()) {
                      setPClass(nextCat);
                    }
                    setPCat(nextCat);
                  }}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  <option value="Sem Categoria">Sem Categoria</option>
                  {productCategories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center">
                <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={pSkipDefaultPkg}
                    onChange={(e) => setPSkipDefaultPkg(e.target.checked)}
                  />
                  Dispensar embalagem padrão
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="text-xs text-slate-500">Preço Venda Loja (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={pStorePrice}
                    onChange={(e) => setPStorePrice(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-500">Preço Venda Delivery (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={pIfoodPrice}
                    onChange={(e) => setPIfoodPrice(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-500">Preço Venda Express (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={pExpressPrice}
                    onChange={(e) => setPExpressPrice(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
              </div>

              {/* Clean Cost & CMV Summary (Markup & Preço Sugerido ficam somente em Precificação) */}
              <div className="grid gap-3 sm:grid-cols-3 text-xs">
                {[
                  {
                    title: 'Canal Loja Padrão',
                    itemsC: draftProductSummary.storeItemsCost,
                    pkgC: draftProductSummary.storePkgCost,
                    totC: draftProductSummary.totalStoreCost,
                    cmv: draftProductSummary.storeCmvPct,
                  },
                  {
                    title: 'Canal Delivery / iFood',
                    itemsC: draftProductSummary.deliveryItemsCost,
                    pkgC: draftProductSummary.deliveryPkgCost,
                    totC: draftProductSummary.totalIfoodCost,
                    cmv: draftProductSummary.ifoodCmvPct,
                  },
                  {
                    title: 'Canal Express',
                    itemsC: draftProductSummary.expressItemsCost,
                    pkgC: draftProductSummary.expressPkgCost,
                    totC: draftProductSummary.totalExpressCost,
                    cmv: draftProductSummary.expressCmvPct,
                  },
                ].map((ch) => (
                  <div
                    key={ch.title}
                    className="rounded-lg bg-[#F6F8F6] p-3 dark:bg-[#0B120D]"
                  >
                    <p className="font-semibold text-slate-800 dark:text-slate-200">{ch.title}</p>
                    <div className="mt-2 space-y-1 font-mono tabular-nums text-[11px]">
                      <div className="flex justify-between text-slate-500">
                        <span>Insumos + Emb.:</span>
                        <span>
                          {formatBRL(ch.itemsC)} + {formatBRL(ch.pkgC)}
                        </span>
                      </div>
                      <div className="flex justify-between font-semibold">
                        <span>Custo Total:</span>
                        <span>{formatBRL(ch.totC)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">CMV (Custo ÷ Venda):</span>
                        <span className="font-bold">{formatPct(ch.cmv)}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Recipe Items Builder */}
              <div className="rounded-xl border border-[#E2E7E2] p-4 dark:border-[#223125]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                    Composição da Ficha ({pItems.length} itens · Insumos{' '}
                    {formatBRL(
                      draftProductSummary.resolvedItems.reduce(
                        (sum, r) => sum + r.resolved.totalCost,
                        0,
                      ),
                    )}
                    )
                  </h4>
                  {draftProductSummary.unlinkedItemsCount > 0 && (
                    <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                      {draftProductSummary.unlinkedItemsCount} item(ns) usando custo fixo (sem vínculo dinâmico)
                    </span>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap items-start gap-2">
                  <select
                    value={addItemSourceType}
                    onChange={(e) => {
                      const t = e.target.value as 'ingredient' | 'subrecipe' | 'product' | 'combo_products';
                      setAddItemSourceType(t);
                      setAddItemSourceId('');
                      setAddItemSearch('');
                      setAddItemDropdownOpen(false);
                      if (t === 'product') {
                        setAddItemWeight('1');
                      } else if (addItemWeight === '1') {
                        setAddItemWeight('50');
                      }
                    }}
                    className="rounded-lg border border-[#E2E7E2] bg-white px-2 py-1.5 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <option value="ingredient">Insumo</option>
                    <option value="subrecipe">Sub-Receita</option>
                    <option value="product">Outro Produto (Combo)</option>
                    <option value="combo_products">Produtos</option>
                  </select>
                  {addItemSourceType !== 'combo_products' && (
                    <>
                      <div className="relative min-w-[220px] flex-1">
                        <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                        <input
                          type="text"
                          value={
                            addItemDropdownOpen
                              ? addItemSearch
                              : selectedProdPickerOption
                                ? `${selectedProdPickerOption.name} (${selectedProdPickerOption.meta})`
                                : addItemSearch
                          }
                          onFocus={() => {
                            setAddItemDropdownOpen(true);
                          }}
                          onBlur={() => {
                            setAddItemDropdownOpen(false);
                          }}
                          onChange={(e) => {
                            setAddItemSearch(e.target.value);
                            if (addItemSourceId) setAddItemSourceId('');
                            if (!addItemDropdownOpen) setAddItemDropdownOpen(true);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              const first = filteredProdPickerOptions[0];
                              if (first) {
                                setAddItemSourceId(first.id);
                                setAddItemSearch('');
                                setAddItemDropdownOpen(false);
                              }
                            } else if (e.key === 'Escape') {
                              setAddItemDropdownOpen(false);
                            }
                          }}
                          placeholder={
                            addItemSourceType === 'ingredient'
                              ? 'Pesquisar insumo pelo nome ou categoria...'
                              : addItemSourceType === 'subrecipe'
                                ? 'Pesquisar sub-receita...'
                                : 'Pesquisar produto para combo...'
                          }
                          className="w-full rounded-lg border border-[#E2E7E2] bg-white py-1.5 pl-8 pr-7 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                        />
                        {(addItemSearch || addItemSourceId) && (
                          <button
                            type="button"
                            title="Limpar seleção"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setAddItemSourceId('');
                              setAddItemSearch('');
                              setAddItemDropdownOpen(true);
                            }}
                            className="absolute right-2 top-1.5 rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {addItemDropdownOpen && (
                          <div className="absolute left-0 right-0 top-full z-40 mt-1 max-h-56 overflow-y-auto rounded-lg border border-[#E2E7E2] bg-white shadow-xl dark:border-[#223125] dark:bg-[#0B120D]">
                            <div className="sticky top-0 border-b border-[#E2E7E2] bg-[#F6F8F6] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:border-[#223125] dark:bg-[#121C14]">
                              {filteredProdPickerOptions.length === 0
                                ? 'Nenhum item encontrado'
                                : `${filteredProdPickerOptions.length} encontrado(s) — clique para selecionar`}
                            </div>
                            {filteredProdPickerOptions.slice(0, 80).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  setAddItemSourceId(opt.id);
                                  setAddItemSearch('');
                                  setAddItemDropdownOpen(false);
                                }}
                                className={`flex w-full items-center justify-between gap-2 border-b border-[#E2E7E2]/60 px-2.5 py-1.5 text-left text-xs last:border-b-0 hover:bg-[#193920]/5 dark:border-[#223125]/60 dark:hover:bg-emerald-950/30 ${
                                  opt.id === addItemSourceId
                                    ? 'bg-emerald-50/80 font-semibold text-[#193920] dark:bg-emerald-950/40 dark:text-emerald-300'
                                    : ''
                                }`}
                              >
                                <span className="truncate font-medium">{opt.name}</span>
                                <span className="shrink-0 font-mono text-[11px] text-slate-500">
                                  {opt.meta}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder={addItemSourceType === 'product' ? 'Qtd (un)' : 'Qtd (g/ml/un)'}
                        value={addItemWeight}
                        onChange={(e) => setAddItemWeight(sanitizeDecimalText(e.target.value))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (addItemSourceId) handleAddRecipeItem();
                          }
                        }}
                        className="w-24 rounded-lg border border-[#E2E7E2] bg-white px-2 py-1.5 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                      />
                      <select
                        value={addItemChannel}
                        onChange={(e) =>
                          setAddItemChannel(e.target.value as typeof addItemChannel)
                        }
                        className="rounded-lg border border-[#E2E7E2] bg-white px-2 py-1.5 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                      >
                        <option value="all">Todos canais</option>
                        <option value="loja">Só Loja</option>
                        <option value="delivery">Só Delivery</option>
                        <option value="express">Só Express</option>
                      </select>
                      <button
                        type="button"
                        disabled={!addItemSourceId}
                        onClick={handleAddRecipeItem}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#193920] px-3 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Incluir
                      </button>
                    </>
                  )}
                </div>

                {addItemSourceType === 'combo_products' && (
                  <div className="mt-3 space-y-2.5 rounded-lg border border-[#193920]/25 bg-[#F6F8F6] p-3 dark:border-emerald-800/40 dark:bg-[#0B120D]">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative min-w-[180px] flex-1">
                        <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                        <input
                          type="text"
                          placeholder="Buscar produto já criado..."
                          value={comboPickerSearch}
                          onChange={(e) => setComboPickerSearch(e.target.value)}
                          className="w-full rounded-lg border border-[#E2E7E2] bg-white py-1.5 pl-8 pr-3 text-xs dark:border-[#223125] dark:bg-[#121C14]"
                        />
                      </div>
                      <select
                        value={comboPickerCat}
                        onChange={(e) => setComboPickerCat(e.target.value)}
                        className="rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-1.5 text-xs dark:border-[#223125] dark:bg-[#121C14]"
                      >
                        <option value="all">Todas categorias ({products.filter((p) => p.id !== editingProd?.id).length})</option>
                        {productCategories.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      <select
                        value={comboPickerChannel}
                        onChange={(e) =>
                          setComboPickerChannel(e.target.value as typeof comboPickerChannel)
                        }
                        className="rounded-lg border border-[#E2E7E2] bg-white px-2 py-1.5 text-xs dark:border-[#223125] dark:bg-[#121C14]"
                      >
                        <option value="all">Todos canais</option>
                        <option value="loja">Só Loja</option>
                        <option value="delivery">Só Delivery</option>
                        <option value="express">Só Express</option>
                      </select>
                    </div>

                    <div className="max-h-52 overflow-y-auto rounded-lg border border-[#E2E7E2] bg-white divide-y divide-[#E2E7E2] dark:border-[#223125] dark:bg-[#121C14] dark:divide-[#223125]">
                      {comboPickerFilteredProducts.length === 0 ? (
                        <p className="p-3 text-center text-xs text-slate-500">
                          Nenhum produto encontrado nesta categoria.
                        </p>
                      ) : (
                        comboPickerFilteredProducts.map((p) => {
                          const isChecked = comboPickerQtys[p.id] !== undefined;
                          const sum = productSummaries.get(p.id);
                          const unitCost = getProductUnitCostForChannel(sum, comboPickerChannel);
                          const qtyNum = isChecked
                            ? Math.max(0, parseDecimalInput(comboPickerQtys[p.id]))
                            : 1;
                          return (
                            <div
                              key={p.id}
                              className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs transition-colors ${
                                isChecked
                                  ? 'bg-emerald-50/70 dark:bg-emerald-950/30'
                                  : 'hover:bg-[#F6F8F6]/70 dark:hover:bg-[#18261B]/40'
                              }`}
                            >
                              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={(e) => {
                                    setComboPickerQtys((prev) => {
                                      const next = { ...prev };
                                      if (e.target.checked) next[p.id] = '1';
                                      else delete next[p.id];
                                      return next;
                                    });
                                  }}
                                />
                                <div className="min-w-0">
                                  <p className="truncate font-semibold text-slate-800 dark:text-slate-100">
                                    {p.name}
                                  </p>
                                  <p className="text-[11px] text-slate-500">
                                    {p.category || p.classification || 'Sem Categoria'} · Custo ficha:{' '}
                                    <span className="font-mono font-semibold text-[#193920] dark:text-emerald-400">
                                      {formatBRL(unitCost)}/un
                                    </span>
                                  </p>
                                </div>
                              </label>

                              <div className="flex items-center gap-2 font-mono tabular-nums">
                                {isChecked ? (
                                  <>
                                    <div className="inline-flex items-center gap-1">
                                      <input
                                        type="text"
                                        inputMode="decimal"
                                        aria-label={`Quantidade de ${p.name}`}
                                        value={comboPickerQtys[p.id]}
                                        onChange={(e) =>
                                          setComboPickerQtys((prev) => ({
                                            ...prev,
                                            [p.id]: sanitizeDecimalText(e.target.value),
                                          }))
                                        }
                                        className="w-14 rounded border border-[#193920] bg-white px-1.5 py-0.5 text-right text-xs dark:bg-[#0B120D]"
                                      />
                                      <span className="text-[11px] text-slate-500">un</span>
                                    </div>
                                    <span className="min-w-[64px] text-right font-semibold text-[#193920] dark:text-emerald-400">
                                      {formatBRL(qtyNum * unitCost)}
                                    </span>
                                  </>
                                ) : (
                                  <span className="text-slate-500">{formatBRL(unitCost)}</span>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-slate-600 dark:text-slate-300">
                        Selecionados:{' '}
                        <strong>{comboPickerSummary.selectedList.length} produto(s)</strong> · Soma:{' '}
                        <strong className="font-mono text-[#193920] dark:text-emerald-400">
                          {formatBRL(comboPickerSummary.totalCost)}
                        </strong>
                      </span>
                      <div className="flex items-center gap-2">
                        {comboPickerSummary.selectedList.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setComboPickerQtys({})}
                            className="rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-[#223125] dark:bg-[#121C14]"
                          >
                            Limpar
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={comboPickerSummary.selectedList.length === 0}
                          onClick={handleAddSelectedComboProducts}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-3 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Adicionar ao Combo ({comboPickerSummary.selectedList.length})
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {draftProductSummary.resolvedItems.length > 0 && (
                  <div className="mt-3 max-h-56 overflow-y-auto divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                    {draftProductSummary.resolvedItems.map(({ item: it, resolved }, idx) => (
                      <div key={idx} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                        <div className="min-w-0 flex-1">
                          <span className="font-medium">{it.ingredientName}</span>
                          <span className="ml-2 text-slate-500">
                            · {it.channel || 'all'} ·{' '}
                            {resolved.matchedType === 'fallback' ? (
                              <span className="text-amber-700 dark:text-amber-400">
                                Fixo ({formatBRL(resolved.totalCost)})
                              </span>
                            ) : (
                              <span className="text-emerald-700 dark:text-emerald-400">
                                {resolved.matchedName}
                                {resolved.lossFactorApplied > 0
                                  ? ` · Perda ${Math.round(resolved.lossFactorApplied * 100)}%`
                                  : ''}
                              </span>
                            )}
                          </span>
                          {linkingIdx === idx && (
                            <div className="mt-1.5 space-y-1.5 rounded-lg border border-[#193920]/40 bg-[#F6F8F6] p-2 dark:border-emerald-700/40 dark:bg-[#0B120D]">
                              <div className="flex items-center gap-2">
                                <div className="relative flex-1">
                                  <Search className="pointer-events-none absolute left-2 top-1.5 h-3.5 w-3.5 text-slate-400" />
                                  <input
                                    type="text"
                                    autoFocus
                                    value={relinkSearch}
                                    onChange={(e) => setRelinkSearch(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        if (filteredRelinkOptions[0]) {
                                          handleRelinkRecipeItem(idx, filteredRelinkOptions[0].id);
                                        }
                                      } else if (e.key === 'Escape') {
                                        setLinkingIdx(null);
                                        setRelinkSearch('');
                                      }
                                    }}
                                    placeholder="Pesquisar insumo ou sub-receita para vincular..."
                                    className="w-full rounded border border-[#E2E7E2] bg-white py-1 pl-7 pr-2 text-xs dark:border-[#223125] dark:bg-[#121C14]"
                                  />
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setLinkingIdx(null);
                                    setRelinkSearch('');
                                  }}
                                  className="text-[11px] text-slate-500 hover:underline"
                                >
                                  Cancelar
                                </button>
                              </div>
                              <div className="max-h-36 overflow-y-auto divide-y divide-[#E2E7E2]/60 rounded border border-[#E2E7E2] bg-white dark:divide-[#223125]/60 dark:border-[#223125] dark:bg-[#121C14]">
                                {filteredRelinkOptions.length === 0 ? (
                                  <div className="px-2.5 py-1.5 text-[11px] text-slate-500">
                                    Nenhum insumo ou sub-receita encontrado.
                                  </div>
                                ) : (
                                  filteredRelinkOptions.map((opt) => (
                                    <button
                                      key={opt.id}
                                      type="button"
                                      onClick={() => handleRelinkRecipeItem(idx, opt.id)}
                                      className="flex w-full items-center justify-between gap-2 px-2.5 py-1 text-left text-xs hover:bg-[#193920]/5 dark:hover:bg-emerald-950/30"
                                    >
                                      <span className="truncate font-medium">{opt.name}</span>
                                      <span className="shrink-0 font-mono text-[11px] text-slate-500">
                                        {opt.meta}
                                      </span>
                                    </button>
                                  ))
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                          {linkingIdx !== idx && (
                            <button
                              type="button"
                              onClick={() => {
                                setLinkingIdx(idx);
                                setRelinkSearch(it.ingredientName || '');
                              }}
                              className="font-sans text-[11px] font-semibold text-[#193920] hover:underline dark:text-emerald-400"
                            >
                              {resolved.matchedType === 'fallback' ? 'Vincular' : 'Trocar'}
                            </button>
                          )}
                          <select
                            aria-label={`Canal de ${it.ingredientName}`}
                            value={it.channel || 'all'}
                            onChange={(e) =>
                              handleUpdateRecipeItemChannel(
                                idx,
                                e.target.value as 'all' | 'loja' | 'delivery' | 'express',
                              )
                            }
                            className="rounded border border-[#E2E7E2] bg-white px-1.5 py-1 font-sans text-[11px] text-slate-600 dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-300"
                          >
                            <option value="all">Todos</option>
                            <option value="loja">Loja</option>
                            <option value="delivery">Delivery</option>
                            <option value="express">Express</option>
                          </select>
                          <div className="inline-flex items-center gap-1">
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label={`Peso de ${it.ingredientName}`}
                              value={
                                itemWeightDrafts[idx] !== undefined
                                  ? itemWeightDrafts[idx]
                                  : String(it.weight)
                              }
                              onChange={(e) => {
                                const clean = sanitizeDecimalText(e.target.value);
                                setItemWeightDrafts((prev) => ({ ...prev, [idx]: clean }));
                                handleUpdateRecipeItemWeight(
                                  idx,
                                  clean,
                                  resolved.matchedType === 'fallback',
                                );
                              }}
                              onBlur={() => {
                                const draft = itemWeightDrafts[idx];
                                if (draft !== undefined) {
                                  handleUpdateRecipeItemWeight(
                                    idx,
                                    draft,
                                    resolved.matchedType === 'fallback',
                                    true,
                                  );
                                  setItemWeightDrafts((prev) => {
                                    const next = { ...prev };
                                    delete next[idx];
                                    return next;
                                  });
                                }
                              }}
                              className="w-20 rounded border border-[#E2E7E2] bg-white px-2 py-1 text-right font-mono text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                            />
                            <span className="text-[11px] text-slate-500">{it.unit}</span>
                          </div>
                          <span className="min-w-[68px] text-right font-semibold">
                            {formatBRL(resolved.totalCost)}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setItemWeightDrafts({});
                              setPItems((prev) => prev.filter((_, i) => i !== idx));
                            }}
                            className="text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Packaging items */}
              <div className="rounded-xl border border-[#E2E7E2] p-4 dark:border-[#223125]">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                  Embalagens Específicas ({pPkgItems.length})
                </h4>
                <div className="mt-2 flex flex-wrap gap-2">
                  <input
                    type="text"
                    placeholder="Ex.: Caixinha Viagem + Guardanapo"
                    value={addPkgName}
                    onChange={(e) => setAddPkgName(e.target.value)}
                    className="min-w-[180px] flex-1 rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-1.5 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                  <select
                    value={addPkgChannel}
                    onChange={(e) =>
                      setAddPkgChannel(e.target.value as typeof addPkgChannel)
                    }
                    className="rounded-lg border border-[#E2E7E2] bg-white px-2 py-1.5 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <option value="all">Todos canais</option>
                    <option value="loja">Só Loja</option>
                    <option value="delivery">Só Delivery</option>
                    <option value="express">Só Express</option>
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="Custo R$"
                    value={addPkgCost}
                    onChange={(e) => setAddPkgCost(e.target.value)}
                    className="w-24 rounded-lg border border-[#E2E7E2] bg-white px-2 py-1.5 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                  <button
                    type="button"
                    onClick={handleAddPkgItem}
                    className="rounded-lg border border-[#E2E7E2] px-3 py-1.5 text-xs font-medium dark:border-[#223125]"
                  >
                    + Embalagem
                  </button>
                </div>
                {pPkgItems.length > 0 && (
                  <div className="mt-2 space-y-1">
                    {pPkgItems.map((pk, idx) => (
                      <div key={idx} className="flex items-center justify-between text-xs">
                        <span>
                          {pk.name} <span className="text-slate-500">· {pk.channel || 'all'}</span>
                        </span>
                        <div className="flex items-center gap-2 font-mono">
                          <span>{formatBRL(pk.cost)}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setPPkgItems((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <textarea
                rows={2}
                placeholder="Modo de preparo ou observações da ficha (opcional)"
                value={pNotes}
                onChange={(e) => setPNotes(e.target.value)}
                className="w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
              <div className="flex flex-wrap items-center gap-2">
                {editingProd && canEdit && (
                  <button
                    type="button"
                    onClick={() => openProdEditor(editingProd, true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#193920]/30 bg-[#EBF3EC] px-3 py-2 text-xs font-semibold text-[#193920] hover:bg-[#DCEBDD] dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Replicar Ficha
                  </button>
                )}
                {editingProd && canAdmin && (
                  <button
                    type="button"
                    onClick={async () => {
                      const confirmed = await confirmAction({
                        variant: 'danger',
                        title: 'Excluir ficha técnica',
                        message: `Você deseja mesmo excluir a ficha "${editingProd.name}"?`,
                      });
                      if (!confirmed) return;
                      await deleteDocRecord('products', editingProd.id);
                      setShowProdModal(false);
                      flashToast(`Ficha "${editingProd.name}" excluída.`);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Excluir Ficha
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowProdModal(false)}
                  className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#193920] px-5 py-2 text-xs font-semibold text-white"
                >
                  {replicaFromName ? 'Criar Ficha Replicada' : 'Salvar Ficha Técnica'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* ===================== MODAL: SUB-RECIPE EDITOR ===================== */}
      {showSubModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleSaveSubRecipe}
            className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]"
          >
            <div className="flex items-center justify-between border-b border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
              <h3 className="font-display text-lg font-bold">
                {editingSub ? `Editar Sub-Receita — ${editingSub.name}` : 'Nova Sub-Receita'}
              </h3>
              <button type="button" onClick={() => setShowSubModal(false)}>
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-6">
              <div className="grid gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  required
                  placeholder="Nome do preparo"
                  value={subName}
                  onChange={(e) => setSubName(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                />
                <input
                  type="text"
                  placeholder="Categoria"
                  value={subCat}
                  onChange={(e) => setSubCat(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                />
                <select
                  value={subUnit}
                  onChange={(e) => setSubUnit(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  <option value="g">Gramas (g)</option>
                  <option value="ml">Mililitros (ml)</option>
                  <option value="un">Unidades (un)</option>
                </select>
              </div>

              <div className="grid gap-3 sm:grid-cols-4">
                <div>
                  <label className="text-xs text-slate-500">Peso Bruto ({subUnit})</label>
                  <input
                    type="number"
                    step="any"
                    value={subPesoBruto}
                    onChange={(e) => {
                      setSubPesoBruto(e.target.value);
                      recalcSubRendimento(e.target.value, subPerdaGrama);
                    }}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-1.5 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-500">Perda Cocção ({subUnit})</label>
                  <input
                    type="number"
                    step="any"
                    value={subPerdaGrama}
                    onChange={(e) => {
                      setSubPerdaGrama(e.target.value);
                      recalcSubRendimento(subPesoBruto, e.target.value);
                    }}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-1.5 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-500">Rendimento Líquido</label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={subRendimento}
                    onChange={(e) => setSubRendimento(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-1.5 font-mono text-xs font-semibold dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div className="rounded-lg bg-[#F6F8F6] p-2 text-xs dark:bg-[#0B120D]">
                  <p className="text-slate-500">Custo / {subUnit}</p>
                  <p className="mt-0.5 font-mono font-bold text-[#193920] dark:text-emerald-400">
                    R$ {draftSubMetrics.costPerUnit.toFixed(4)}
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-[#E2E7E2] p-4 dark:border-[#223125]">
                <h4 className="text-xs font-bold uppercase text-slate-600 dark:text-slate-300">
                  Ingredientes do Lote ({subItems.length} itens · Total {formatBRL(draftSubMetrics.totalCost)})
                </h4>
                <div className="mt-3 flex flex-wrap items-start gap-2">
                  <div className="relative min-w-[220px] flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={
                        subAddDropdownOpen
                          ? subAddIngSearch
                          : selectedSubIngOption
                            ? `${selectedSubIngOption.name} (${selectedSubIngOption.meta})`
                            : subAddIngSearch
                      }
                      onFocus={() => setSubAddDropdownOpen(true)}
                      onBlur={() => setSubAddDropdownOpen(false)}
                      onChange={(e) => {
                        setSubAddIngSearch(e.target.value);
                        if (subAddIngId) setSubAddIngId('');
                        if (!subAddDropdownOpen) setSubAddDropdownOpen(true);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const first = filteredSubIngOptions[0];
                          if (first) {
                            setSubAddIngId(first.id);
                            setSubAddIngSearch('');
                            setSubAddDropdownOpen(false);
                          }
                        } else if (e.key === 'Escape') {
                          setSubAddDropdownOpen(false);
                        }
                      }}
                      placeholder="Pesquisar insumo pelo nome ou categoria..."
                      className="w-full rounded-lg border border-[#E2E7E2] bg-white py-1.5 pl-8 pr-7 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                    />
                    {(subAddIngSearch || subAddIngId) && (
                      <button
                        type="button"
                        title="Limpar seleção"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setSubAddIngId('');
                          setSubAddIngSearch('');
                          setSubAddDropdownOpen(true);
                        }}
                        className="absolute right-2 top-1.5 rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {subAddDropdownOpen && (
                      <div className="absolute left-0 right-0 top-full z-40 mt-1 max-h-56 overflow-y-auto rounded-lg border border-[#E2E7E2] bg-white shadow-xl dark:border-[#223125] dark:bg-[#0B120D]">
                        <div className="sticky top-0 border-b border-[#E2E7E2] bg-[#F6F8F6] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:border-[#223125] dark:bg-[#121C14]">
                          {filteredSubIngOptions.length === 0
                            ? 'Nenhum insumo encontrado'
                            : `${filteredSubIngOptions.length} encontrado(s) — clique para selecionar`}
                        </div>
                        {filteredSubIngOptions.slice(0, 80).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setSubAddIngId(opt.id);
                              setSubAddIngSearch('');
                              setSubAddDropdownOpen(false);
                            }}
                            className={`flex w-full items-center justify-between gap-2 border-b border-[#E2E7E2]/60 px-2.5 py-1.5 text-left text-xs last:border-b-0 hover:bg-[#193920]/5 dark:border-[#223125]/60 dark:hover:bg-emerald-950/30 ${
                              opt.id === subAddIngId
                                ? 'bg-emerald-50/80 font-semibold text-[#193920] dark:bg-emerald-950/40 dark:text-emerald-300'
                                : ''
                            }`}
                          >
                            <span className="truncate font-medium">{opt.name}</span>
                            <span className="shrink-0 font-mono text-[11px] text-slate-500">
                              {opt.meta}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="Qtd"
                    value={subAddQty}
                    onChange={(e) => setSubAddQty(sanitizeDecimalText(e.target.value))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (subAddIngId) handleAddSubItem();
                      }
                    }}
                    className="w-24 rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-1.5 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                  <button
                    type="button"
                    disabled={!subAddIngId}
                    onClick={handleAddSubItem}
                    className="rounded-lg bg-[#193920] px-3 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    + Incluir
                  </button>
                </div>
                {draftSubMetrics.items.length > 0 && (
                  <div className="mt-3 max-h-48 overflow-y-auto divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                    {draftSubMetrics.items.map((it, idx) => (
                      <div key={idx} className="flex items-center justify-between py-1.5 text-xs">
                        <span className="font-medium">
                          {it.ingredientName}{' '}
                          {!catalogMaps.ingByKey.has(normalizeIngredientKey(it.ingredientName)) &&
                            !catalogMaps.subByKey.has(normalizeIngredientKey(it.ingredientName)) && (
                              <span className="text-[11px] text-slate-400">· custo base</span>
                            )}
                        </span>
                        <div className="flex items-center gap-2 font-mono tabular-nums">
                          <div className="inline-flex items-center gap-1">
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label={`Quantidade de ${it.ingredientName}`}
                              value={
                                subQtyDrafts[idx] !== undefined
                                  ? subQtyDrafts[idx]
                                  : String(it.quantity)
                              }
                              onChange={(e) => {
                                const clean = sanitizeDecimalText(e.target.value);
                                setSubQtyDrafts((prev) => ({ ...prev, [idx]: clean }));
                                const nextQty = Math.max(0, parseDecimalInput(clean));
                                setSubItems((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, quantity: nextQty } : row,
                                  ),
                                );
                              }}
                              onBlur={() => {
                                if (subQtyDrafts[idx] !== undefined) {
                                  setSubQtyDrafts((prev) => {
                                    const next = { ...prev };
                                    delete next[idx];
                                    return next;
                                  });
                                }
                              }}
                              className="w-20 rounded border border-[#E2E7E2] bg-white px-2 py-1 text-right font-mono text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                            />
                            <span className="text-[11px] text-slate-500">{it.unit}</span>
                          </div>
                          <span className="min-w-[68px] text-right font-semibold">
                            {formatBRL(it.cost)}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setSubQtyDrafts({});
                              setSubItems((prev) => prev.filter((_, i) => i !== idx));
                            }}
                            className="text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
              <button
                type="button"
                onClick={() => setShowSubModal(false)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#193920] px-5 py-2 text-xs font-semibold text-white"
              >
                Salvar e Recalcular Fichas
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ===================== MODAL: BATCH LINK SUB-RECIPE TO PRODUCTS ===================== */}
      {batchLinkSub && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex items-center justify-between border-b border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
              <div>
                <h3 className="font-display text-base font-bold">
                  Vincular &ldquo;{batchLinkSub.name}&rdquo; às Fichas
                </h3>
                <p className="text-xs text-slate-500">
                  Custo atual: R$ {batchLinkSub.costPerUnit.toFixed(4)} / {batchLinkSub.unit}
                </p>
              </div>
              <button type="button" onClick={() => setBatchLinkSub(null)}>
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-6 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-slate-500">Peso / Qtd Padrão ({batchLinkSub.unit})</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={batchLinkWeight}
                    onChange={(e) => setBatchLinkWeight(sanitizeDecimalText(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="text-slate-500">Canal</label>
                  <select
                    value={batchLinkChannel}
                    onChange={(e) =>
                      setBatchLinkChannel(e.target.value as typeof batchLinkChannel)
                    }
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <option value="all">Todos canais</option>
                    <option value="loja">Só Loja</option>
                    <option value="delivery">Só Delivery</option>
                    <option value="express">Só Express</option>
                  </select>
                </div>
              </div>

              <input
                type="text"
                placeholder="Filtrar produtos..."
                value={batchLinkSearch}
                onChange={(e) => setBatchLinkSearch(e.target.value)}
                className="w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-3 py-2 dark:border-[#223125] dark:bg-[#0B120D]"
              />

              <div className="max-h-60 overflow-y-auto divide-y divide-[#E2E7E2] rounded-lg border border-[#E2E7E2] dark:divide-[#223125] dark:border-[#223125]">
                {products
                  .filter(
                    (p) =>
                      !batchLinkSearch.trim() ||
                      p.name.toLowerCase().includes(batchLinkSearch.trim().toLowerCase()),
                  )
                  .map((p) => (
                    <label
                      key={p.id}
                      className="flex cursor-pointer items-center justify-between px-3 py-2 hover:bg-[#F6F8F6] dark:hover:bg-[#0B120D]"
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={batchLinkSelectedIds.has(p.id)}
                          onChange={() =>
                            setBatchLinkSelectedIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(p.id)) next.delete(p.id);
                              else next.add(p.id);
                              return next;
                            })
                          }
                        />
                        <span className="font-medium">{p.name}</span>
                      </span>
                      <span className="text-slate-500">{p.category}</span>
                    </label>
                  ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
              <button
                type="button"
                onClick={() => setBatchLinkSub(null)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={batchLinkBusy || batchLinkSelectedIds.size === 0}
                onClick={handleConfirmBatchLinkSub}
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {batchLinkBusy
                  ? 'Vinculando...'
                  : `Confirmar Vínculo (${batchLinkSelectedIds.size})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== MODAL: PROMO / COMBO DISCOUNT EDITOR ===================== */}
      {editingPromoProd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleSavePromoCombo}
            className="w-full max-w-md rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                Promoção &amp; Desconto Combo — {editingPromoProd.name}
              </h3>
              <button type="button" onClick={() => setEditingPromoProd(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="text-slate-500">Desconto Campanha Promo (%)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="90"
                  value={promoPctInput}
                  onChange={(e) => setPromoPctInput(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-slate-500">Tipo Desconto Combo</label>
                  <select
                    value={comboTypeInput}
                    onChange={(e) => setComboTypeInput(e.target.value as 'pct' | 'brl')}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-2 dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <option value="pct">% Percentual</option>
                    <option value="brl">R$ Valor Fixo</option>
                  </select>
                </div>
                <div>
                  <label className="text-slate-500">
                    Valor Combo ({comboTypeInput === 'pct' ? '%' : 'R$'})
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    value={comboValInput}
                    onChange={(e) => setComboValInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
              </div>
              {(() => {
                const s = productSummaries.get(editingPromoProd.id);
                if (!s) return null;
                const promoVal = Number(promoPctInput.replace(',', '.')) || 0;
                const comboVal = Number(comboValInput.replace(',', '.')) || 0;
                const finalStore = computePromoComboFinalPrice(
                  s.suggestedStorePrice,
                  promoVal,
                  comboTypeInput,
                  comboVal,
                );
                const finalDel = computePromoComboFinalPrice(
                  s.suggestedIfoodPrice,
                  promoVal,
                  comboTypeInput,
                  comboVal,
                );
                const finalExp = computePromoComboFinalPrice(
                  s.suggestedExpressPrice,
                  promoVal,
                  comboTypeInput,
                  comboVal,
                );
                const cmvStore = finalStore > 0 ? (s.totalStoreCost / finalStore) * 100 : 0;
                const cmvDel = finalDel > 0 ? (s.totalIfoodCost / finalDel) * 100 : 0;
                const cmvExp = finalExp > 0 ? (s.totalExpressCost / finalExp) * 100 : 0;
                return (
                  <div className="rounded-lg bg-[#F6F8F6] p-3 font-mono tabular-nums dark:bg-[#0B120D]">
                    <p className="mb-2 font-sans text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      Calculado sobre o Preço Sugerido (Custo × Markup)
                    </p>
                    <div className="flex justify-between">
                      <span>Loja ({formatBRL(s.suggestedStorePrice)}):</span>
                      <span>
                        <strong>{formatBRL(finalStore)}</strong> (CMV {formatPct(cmvStore)})
                      </span>
                    </div>
                    <div className="mt-1 flex justify-between">
                      <span>Delivery ({formatBRL(s.suggestedIfoodPrice)}):</span>
                      <span>
                        <strong>{formatBRL(finalDel)}</strong> (CMV {formatPct(cmvDel)})
                      </span>
                    </div>
                    <div className="mt-1 flex justify-between">
                      <span>Express ({formatBRL(s.suggestedExpressPrice)}):</span>
                      <span>
                        <strong>{formatBRL(finalExp)}</strong> (CMV {formatPct(cmvExp)})
                      </span>
                    </div>
                  </div>
                );
              })()}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingPromoProd(null)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white"
              >
                Salvar Desconto
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ===================== MODAL: BATCH LINK INGREDIENT TO PRODUCTS ===================== */}
      {batchLinkIng && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex items-center justify-between border-b border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
              <div>
                <h3 className="font-display text-base font-bold">
                  Vincular &ldquo;{batchLinkIng.name}&rdquo; a Múltiplos Produtos
                </h3>
                <p className="text-xs text-slate-500">
                  Custo base: {formatBRL(getEffectiveIngredientPurchaseCost(batchLinkIng))} / {batchLinkIng.unit}
                </p>
              </div>
              <button type="button" onClick={() => setBatchLinkIng(null)}>
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-6 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-slate-500">Quantidade Padrão (g / ml / un)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={batchLinkIngWeight}
                    onChange={(e) => setBatchLinkIngWeight(sanitizeDecimalText(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="text-slate-500">Canal</label>
                  <select
                    value={batchLinkIngChannel}
                    onChange={(e) =>
                      setBatchLinkIngChannel(e.target.value as typeof batchLinkIngChannel)
                    }
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <option value="all">Todos canais</option>
                    <option value="loja">Só Loja</option>
                    <option value="delivery">Só Delivery</option>
                    <option value="express">Só Express</option>
                  </select>
                </div>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Filtrar produtos..."
                  value={batchLinkIngSearch}
                  onChange={(e) => setBatchLinkIngSearch(e.target.value)}
                  className="flex-1 rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-3 py-2 dark:border-[#223125] dark:bg-[#0B120D]"
                />
                <button
                  type="button"
                  onClick={() =>
                    setBatchLinkIngSelectedIds(new Set(products.map((p) => p.id)))
                  }
                  className="rounded-lg border border-[#E2E7E2] px-2.5 py-1.5 font-medium dark:border-[#223125]"
                >
                  Todos
                </button>
                <button
                  type="button"
                  onClick={() => setBatchLinkIngSelectedIds(new Set())}
                  className="rounded-lg border border-[#E2E7E2] px-2.5 py-1.5 font-medium dark:border-[#223125]"
                >
                  Limpar
                </button>
              </div>

              <div className="max-h-60 overflow-y-auto divide-y divide-[#E2E7E2] rounded-lg border border-[#E2E7E2] dark:divide-[#223125] dark:border-[#223125]">
                {products
                  .filter(
                    (p) =>
                      !batchLinkIngSearch.trim() ||
                      p.name.toLowerCase().includes(batchLinkIngSearch.trim().toLowerCase()),
                  )
                  .map((p) => (
                    <label
                      key={p.id}
                      className="flex cursor-pointer items-center justify-between px-3 py-2 hover:bg-[#F6F8F6] dark:hover:bg-[#0B120D]"
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={batchLinkIngSelectedIds.has(p.id)}
                          onChange={() =>
                            setBatchLinkIngSelectedIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(p.id)) next.delete(p.id);
                              else next.add(p.id);
                              return next;
                            })
                          }
                        />
                        <span className="font-medium">{p.name}</span>
                      </span>
                      <span className="text-slate-500">{p.category}</span>
                    </label>
                  ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
              <button
                type="button"
                onClick={() => setBatchLinkIng(null)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={batchLinkIngBusy || batchLinkIngSelectedIds.size === 0}
                onClick={handleConfirmBatchLinkIng}
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {batchLinkIngBusy
                  ? 'Vinculando...'
                  : `Confirmar Vínculo (${batchLinkIngSelectedIds.size})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== MODAL: CATEGORY MANAGER ===================== */}
      {showCatModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">Gerenciar Categorias</h3>
              <button type="button" onClick={() => setShowCatModal(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateCategory} className="mt-4 flex gap-2">
              <select
                value={catType}
                onChange={(e) => setCatType(e.target.value as 'product' | 'ingredient' | 'inventory')}
                className="rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
              >
                <option value="product">Produto</option>
                <option value="ingredient">Insumo</option>
                <option value="inventory">Inventário</option>
              </select>
              <input
                type="text"
                required
                placeholder="Nova categoria..."
                value={catInputName}
                onChange={(e) => setCatInputName(e.target.value)}
                className="flex-1 rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
              />
              <button
                type="submit"
                className="rounded-lg bg-[#193920] px-3 py-2 text-xs font-semibold text-white"
              >
                Criar
              </button>
            </form>
            <div className="mt-4 max-h-60 space-y-1 overflow-y-auto divide-y divide-[#E2E7E2] dark:divide-[#223125]">
              {cmvCategories
                .filter((c) => c.type === catType)
                .sort((a, b) => (a.sortOrder ?? 99999) - (b.sortOrder ?? 99999))
                .map((c) => (
                  <div key={c.id} className="flex items-center justify-between py-2 text-xs">
                    <span>{c.name}</span>
                    {canAdmin && (
                      <button
                        type="button"
                        disabled={catDeleteBusy}
                        onClick={async () => {
                          if (catType === 'product') {
                            await handleDeleteProductCategory(c.name);
                          } else if (catType === 'ingredient') {
                            await handleDeleteIngredientCategory(c.name);
                          } else {
                            const confirmed = await confirmAction({
                              variant: 'danger',
                              message: `Você deseja mesmo excluir a categoria "${c.name}"?`,
                            });
                            if (!confirmed) return;
                            await deleteDocRecord('cmv_categories', c.id);
                            flashToast(`Categoria "${c.name}" removida.`);
                          }
                        }}
                        className="text-red-600 hover:underline disabled:opacity-50"
                      >
                        Remover
                      </button>
                    )}
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* ===================== MODAL: STORE REPLICATION ===================== */}
      {showReplicateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">Replicar Tabela entre Lojas</h3>
              <button type="button" onClick={() => setShowReplicateModal(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="text-slate-500">Origem dos Dados</label>
                <select
                  value={repSourceId}
                  onChange={(e) => setRepSourceId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  <option value="base">Tabela Base Global</option>
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-slate-500">Escopo</label>
                <select
                  value={repMode}
                  onChange={(e) => setRepMode(e.target.value as 'all' | 'prices' | 'ingredients')}
                  className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  <option value="all">Preços de Cardápio + Custos de Insumos</option>
                  <option value="prices">Somente Preços de Cardápio</option>
                  <option value="ingredients">Somente Custos de Insumos</option>
                </select>
              </div>
              <div>
                <label className="text-slate-500">Unidades de Destino</label>
                <div className="mt-1.5 space-y-1.5 max-h-44 overflow-y-auto rounded-lg border border-[#E2E7E2] p-2.5 dark:border-[#223125]">
                  {stores
                    .filter((s) => s.id !== repSourceId)
                    .map((s) => (
                      <label key={s.id} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={repTargets.includes(s.id)}
                          onChange={() =>
                            setRepTargets((prev) =>
                              prev.includes(s.id)
                                ? prev.filter((id) => id !== s.id)
                                : [...prev, s.id],
                            )
                          }
                        />
                        <span>{s.name}</span>
                      </label>
                    ))}
                </div>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowReplicateModal(false)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={repBusy || repTargets.length === 0}
                onClick={handleReplicateStorePrices}
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {repBusy ? 'Replicando...' : 'Replicar Tabela'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ===================== MODAL: BULK PRODUCT IMPORTER ===================== */}
      {showBulkProdModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleConfirmBulkImportProducts}
            className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]"
          >
            <div className="flex items-center justify-between border-b border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
              <div>
                <h3 className="font-display text-base font-bold">
                  Inserir Produtos em Lote (Lista / Planilha / Google Sheets)
                </h3>
                <p className="text-xs text-slate-500">
                  Importe apenas os nomes dos produtos agora e organize as categorias manualmente depois
                </p>
              </div>
              <button type="button" onClick={() => setShowBulkProdModal(false)}>
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-6 text-xs">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-200">
                    Enviar Arquivo (.xlsx, .xls, .csv)
                  </label>
                  <label className="mt-1.5 flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-[#193920]/40 bg-[#F6F8F6] px-3 py-2.5 font-medium text-[#193920] hover:bg-[#EBF3EC] dark:border-emerald-700 dark:bg-[#0B120D] dark:text-emerald-300">
                    <Upload className="h-4 w-4" />
                    Selecionar planilha do computador
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleBulkFileUpload(file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-200">
                    Categoria Inicial dos Itens
                  </label>
                  <select
                    value={bulkDefaultCat}
                    onChange={(e) => setBulkDefaultCat(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2.5 dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <option value="Sem Categoria">Sem Categoria (organizar depois)</option>
                    {productCategories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-200">
                  Ou puxar direto pelo link do Google Sheets (compartilhado como Leitor)
                </label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    type="url"
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                    value={bulkSheetUrl}
                    onChange={(e) => setBulkSheetUrl(e.target.value)}
                    className="flex-1 rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                  <button
                    type="button"
                    disabled={bulkSheetLoading || !bulkSheetUrl.trim()}
                    onClick={handleFetchGoogleSheetUrl}
                    className="rounded-lg border border-[#193920]/30 bg-[#EBF3EC] px-3 py-2 font-semibold text-[#193920] hover:bg-[#DCEBDD] disabled:opacity-50 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                  >
                    {bulkSheetLoading ? 'Lendo...' : 'Ler Planilha'}
                  </button>
                </div>
              </div>

              {bulkSheetError && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                  {bulkSheetError}
                </div>
              )}

              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-200">
                  Ou cole os nomes direto aqui (Ctrl+C da coluna no Google Sheets → Ctrl+V)
                </label>
                <textarea
                  rows={8}
                  placeholder={'Crepe Mega Frango com Catupiry\nCrepe Mega Filé Mignon\nCrepe Midi Nutella com Morango\n...'}
                  value={bulkProdText}
                  onChange={(e) => setBulkProdText(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-3 py-2 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                />
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span>
                    Novos produtos detectados:{' '}
                    <strong className="text-[#193920] dark:text-emerald-400">
                      {parsedBulkProductNames.newNames.length}
                    </strong>
                  </span>
                  {parsedBulkProductNames.skippedExisting.length > 0 && (
                    <span>
                      {parsedBulkProductNames.skippedExisting.length} já cadastrado(s) (ignorados para não duplicar)
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
              <button
                type="button"
                onClick={() => setShowBulkProdModal(false)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={bulkBusy || parsedBulkProductNames.newNames.length === 0}
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {bulkBusy
                  ? 'Inserindo...'
                  : `Inserir ${parsedBulkProductNames.newNames.length} Produto(s)`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ===================== MODAL: BATCH TECHNICAL SHEET REPLICATION ===================== */}
      {showBatchReplicaModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleConfirmBatchReplication}
            className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]"
          >
            <div className="flex items-center justify-between border-b border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
              <div>
                <h3 className="font-display text-lg font-bold">
                  Replicar Fichas Técnicas
                </h3>
                <p className="text-xs text-slate-500">
                  Copie fichas prontas (ex.: Crepes Mega → Midis) com todos os insumos e depois ajuste os pesos manualmente
                </p>
              </div>
              <button type="button" onClick={() => setShowBatchReplicaModal(false)}>
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-6 text-xs">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-200">
                    Categoria de Origem (copiar de)
                  </label>
                  <select
                    value={replicaSourceCat}
                    onChange={(e) => {
                      const nextSrc = e.target.value;
                      setReplicaSourceCat(nextSrc);
                      setReplicaTargetCat(suggestTargetCatForSource(nextSrc));
                      const matching =
                        nextSrc === 'all'
                          ? []
                          : products.filter((p) => {
                              const c = (p.category || p.classification || 'Sem Categoria').trim().toLowerCase();
                              return c === nextSrc.trim().toLowerCase();
                            });
                      const hasMega =
                        /mega/i.test(nextSrc) || matching.some((p) => /\bmega\b/i.test(p.name));
                      setReplicaFindText(hasMega ? 'Mega' : '');
                      setReplicaReplaceText(hasMega ? 'Midi' : '');
                      setReplicaSelectedIds(new Set(matching.map((p) => p.id)));
                    }}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <option value="all">Todas as Categorias ({products.length})</option>
                    {classificationChips.map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.name} ({c.count})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-200">
                    Categoria de Destino (salvar em)
                  </label>
                  <select
                    value={replicaTargetCat}
                    onChange={(e) => setReplicaTargetCat(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <option value="Sem Categoria">Sem Categoria</option>
                    {productCategories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-200">
                    Substituir texto no nome
                  </label>
                  <input
                    type="text"
                    placeholder="Ex.: Mega"
                    value={replicaFindText}
                    onChange={(e) => setReplicaFindText(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-200">
                    Por
                  </label>
                  <input
                    type="text"
                    placeholder="Ex.: Midi"
                    value={replicaReplaceText}
                    onChange={(e) => setReplicaReplaceText(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-200">
                    Proporção dos pesos (%)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={replicaWeightFactorPct}
                    onChange={(e) => setReplicaWeightFactorPct(sanitizeDecimalText(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                  <p className="mt-0.5 text-[10px] text-slate-500">
                    100% copia exatamente igual para ajustar depois
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={replicaCopyPrices}
                    onChange={(e) => setReplicaCopyPrices(e.target.checked)}
                  />
                  Copiar preços de venda atuais (desmarque para começar zerado)
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setReplicaSelectedIds(new Set(replicaSourceProducts.map((p) => p.id)))
                    }
                    className="rounded border border-[#E2E7E2] px-2.5 py-1 font-medium hover:bg-[#F6F8F6] dark:border-[#223125] dark:hover:bg-[#18261B]"
                  >
                    Marcar Todas ({replicaSourceProducts.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setReplicaSelectedIds(new Set())}
                    className="rounded border border-[#E2E7E2] px-2.5 py-1 font-medium hover:bg-[#F6F8F6] dark:border-[#223125] dark:hover:bg-[#18261B]"
                  >
                    Desmarcar
                  </button>
                </div>
              </div>

              <div className="max-h-56 overflow-y-auto rounded-lg border border-[#E2E7E2] divide-y divide-[#E2E7E2] dark:border-[#223125] dark:divide-[#223125]">
                {replicaSourceProducts.length === 0 ? (
                  <p className="p-4 text-center text-slate-500">
                    Nenhuma ficha técnica encontrada na categoria selecionada.
                  </p>
                ) : (
                  replicaSourceProducts.map((p) => {
                    const checked = replicaSelectedIds.has(p.id);
                    const sum = productSummaries.get(p.id);
                    return (
                      <label
                        key={p.id}
                        className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2 hover:bg-[#F6F8F6]/70 dark:hover:bg-[#18261B]/40"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setReplicaSelectedIds((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(p.id);
                                else next.delete(p.id);
                                return next;
                              });
                            }}
                          />
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-slate-800 dark:text-slate-100">
                              {p.name}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {p.category || p.classification || 'Sem Categoria'} · {p.items.length}{' '}
                              itens
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] text-slate-500">
                          {sum ? formatBRL(sum.totalStoreCost) : ''}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>

              {replicaSelectedPreview.length > 0 && (
                <div className="rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] p-3 dark:border-[#223125] dark:bg-[#0B120D]">
                  <p className="mb-1.5 font-semibold text-slate-700 dark:text-slate-200">
                    Prévia das fichas que serão criadas em &ldquo;{replicaTargetCat}&rdquo; ({replicaSelectedPreview.length}):
                  </p>
                  <div className="max-h-28 space-y-1 overflow-y-auto font-mono text-[11px]">
                    {replicaSelectedPreview.map(({ src, nextName }) => (
                      <div key={src.id} className="flex items-center justify-between gap-2">
                        <span className="truncate text-slate-500">{src.name}</span>
                        <span className="shrink-0 text-slate-400">→</span>
                        <span className="truncate font-semibold text-[#193920] dark:text-emerald-400">
                          {nextName}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-[#E2E7E2] px-6 py-4 dark:border-[#223125]">
              <button
                type="button"
                onClick={() => setShowBatchReplicaModal(false)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={replicaBusy || replicaSelectedPreview.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                <Copy className="h-3.5 w-3.5" />
                {replicaBusy
                  ? 'Replicando...'
                  : `Replicar ${replicaSelectedPreview.length} Ficha(s)`}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
