import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from './firebase';
import {
  emailToInviteId,
  isBootstrappedAdminUser,
  normalizeEmail,
} from './rbac';
import {
  DEFAULT_CMV_SETTINGS,
  DEFAULT_STORES_SEED,
  getCatalogCategoriesSeed,
  getCatalogIngredientsSeed,
  getCatalogProductsSeed,
  getCatalogSubRecipesSeed,
  getStarterInvoicesSeed,
  getStarterMonthlySalesSeed,
  getStarterPaymentsSeed,
  getStarterStockValuationSeed,
  getUrcaStarterChecklist,
  getUrcaStarterInventory,
  getUrcaStarterInventoryPeriod,
} from './seedCatalogs';
import {
  DEFAULT_FRANCHISEE_PERMISSIONS,
  FULL_ADMIN_PERMISSIONS,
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
} from '../types/unified';

const cleanFirestoreValue = (value: unknown): unknown => {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value
      .map((item) => cleanFirestoreValue(item))
      .filter((item) => item !== undefined);
  }
  if (value instanceof Date) return value;
  const proto = Object.getPrototypeOf(value);
  if (proto !== null && proto !== Object.prototype) return value;
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v !== undefined) {
      const sanitized = cleanFirestoreValue(v);
      if (sanitized !== undefined) {
        cleaned[k] = sanitized;
      }
    }
  }
  return cleaned;
};

const cleanDoc = <T extends Record<string, unknown>>(obj: T): T =>
  cleanFirestoreValue(obj) as T;

export async function syncOrBootstrapUserProfile(
  firebaseUser: User,
): Promise<UserProfile> {
  const uid = firebaseUser.uid;
  const email = normalizeEmail(firebaseUser.email);
  const now = new Date().toISOString();
  const isRootAdmin = isBootstrappedAdminUser(email, uid);

  const userRef = doc(db, 'users', uid);
  let existingSnap;
  try {
    existingSnap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }

  try {
    const inviteId = email ? emailToInviteId(email) : '';
    let invite: UserInvite | null = null;

    if (inviteId) {
      try {
        const inviteSnap = await getDoc(doc(db, 'user_invites', inviteId));
        if (inviteSnap.exists()) {
          invite = inviteSnap.data() as UserInvite;
        }
      } catch {
        // Non-admins may not read user_invites directly if not matched; ignore gracefully
      }
    }

    if (existingSnap.exists()) {
      const current = existingSnap.data() as UserProfile;
      const hasValidRootRole =
        current.role === 'socio' || current.role === 'diretor';
      if (
        isRootAdmin &&
        (!current.active ||
          !hasValidRootRole ||
          !current.fullAccessEnabled ||
          !current.allStores)
      ) {
        const effectiveEmail = email || current.email || BOOTSTRAPPED_ADMIN_EMAIL;
        const preservedRole = current.role === 'diretor' ? 'diretor' : 'socio';
        const updated: UserProfile = {
          ...current,
          email: effectiveEmail,
          name: firebaseUser.displayName || current.name || 'Tiago Rodrigues',
          role: preservedRole,
          active: true,
          fullAccessEnabled: true,
          allStores: true,
          modulePermissions: FULL_ADMIN_PERMISSIONS,
          photoURL: firebaseUser.photoURL || current.photoURL || '',
          updatedAt: now,
          updatedBy: effectiveEmail,
        };
        await setDoc(userRef, cleanDoc(updated as unknown as Record<string, unknown>));
        return updated;
      }
      return current;
    }

    if (!isRootAdmin && !firebaseUser.emailVerified) {
      throw new Error(
        'Esta conta ainda não possui perfil liberado pelo Administrador. Solicite o cadastro na aba Administração ou entre com sua conta Google autorizada.',
      );
    }

    const profile: UserProfile = isRootAdmin
      ? {
          uid,
          email: email || BOOTSTRAPPED_ADMIN_EMAIL,
          name:
            invite?.name ||
            firebaseUser.displayName ||
            (email && email !== BOOTSTRAPPED_ADMIN_EMAIL
              ? email.split('@')[0]
              : 'Tiago Rodrigues'),
          role: invite?.role === 'diretor' ? 'diretor' : 'socio',
          active: true,
          fullAccessEnabled: true,
          allStores: true,
          allowedStoreIds: [],
          modulePermissions: FULL_ADMIN_PERMISSIONS,
          photoURL: firebaseUser.photoURL || '',
          createdAt: now,
          updatedAt: now,
          updatedBy: email || BOOTSTRAPPED_ADMIN_EMAIL,
        }
      : invite
        ? {
            uid,
            email,
            name: invite.name || firebaseUser.displayName || email.split('@')[0],
            role: invite.role,
            active: invite.active,
            fullAccessEnabled: invite.fullAccessEnabled,
            allStores: invite.allStores,
            allowedStoreIds: invite.allowedStoreIds || [],
            modulePermissions: invite.modulePermissions || DEFAULT_FRANCHISEE_PERMISSIONS,
            inviteId,
            photoURL: firebaseUser.photoURL || '',
            createdAt: now,
            updatedAt: now,
            updatedBy: invite.updatedBy || email,
          }
        : {
            uid,
            email,
            name: firebaseUser.displayName || email.split('@')[0] || 'Colaborador',
            role: 'franqueado',
            active: false, // Aguarda ativação por Sócio/Diretor
            fullAccessEnabled: false,
            allStores: false,
            allowedStoreIds: [],
            modulePermissions: DEFAULT_FRANCHISEE_PERMISSIONS,
            photoURL: firebaseUser.photoURL || '',
            createdAt: now,
            updatedAt: now,
            updatedBy: 'auto-register',
          };

    await setDoc(userRef, cleanDoc(profile as unknown as Record<string, unknown>));
    return profile;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }
}

export async function writeAuditLog(entry: {
  actorEmail: string;
  actorName: string;
  module: ModuleId;
  action: string;
  entityType: string;
  entityName: string;
  details: string;
  storeId?: string;
}): Promise<void> {
  const id = `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const payload: AuditLogRecord = {
    id,
    timestamp: new Date().toISOString(),
    ...entry,
  };
  try {
    await setDoc(doc(db, 'audit_logs', id), cleanDoc(payload as unknown as Record<string, unknown>));
  } catch (err) {
    console.warn('Audit log write skipped:', err);
  }
}

export function subscribeUserDoc(
  uid: string,
  onChange: (profile: UserProfile | null) => void,
) {
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      onChange(snap.exists() ? (snap.data() as UserProfile) : null);
    },
    (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}`),
  );
}

export function subscribeCollectionList<T>(
  colName: string,
  onData: (rows: T[]) => void,
  maxRows = 500,
  orderField?: string,
  storeFilter?: { field: 'id' | 'storeId'; ids: string[] },
) {
  if (storeFilter && storeFilter.ids.length === 0) {
    onData([]);
    return () => {};
  }
  const baseCol = collection(db, colName);
  const constraints = [];
  if (storeFilter && storeFilter.ids.length > 0) {
    constraints.push(where(storeFilter.field, 'in', storeFilter.ids.slice(0, 30)));
  }
  if (orderField) {
    constraints.push(orderBy(orderField, 'desc'));
  }
  constraints.push(limit(maxRows));
  const q = query(baseCol, ...constraints);
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, colName),
  );
}

export async function upsertDocRecord<T extends { id?: string; uid?: string }>(
  colName: string,
  record: T,
  audit?: {
    actorEmail: string;
    actorName: string;
    module: ModuleId;
    action: string;
    entityType: string;
    entityName: string;
    details: string;
    storeId?: string;
  },
  explicitId?: string,
): Promise<void> {
  const targetId = explicitId || record.id || record.uid || '';
  try {
    await setDoc(
      doc(db, colName, targetId),
      cleanDoc(record as unknown as Record<string, unknown>),
      { merge: true },
    );
    if (audit) {
      await writeAuditLog(audit);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `${colName}/${targetId}`);
  }
}

export async function deleteDocRecord(
  colName: string,
  id: string,
  audit?: {
    actorEmail: string;
    actorName: string;
    module: ModuleId;
    action: string;
    entityType: string;
    entityName: string;
    details: string;
    storeId?: string;
  },
): Promise<void> {
  try {
    await deleteDoc(doc(db, colName, id));
    if (audit) {
      await writeAuditLog(audit);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${colName}/${id}`);
  }
}

export async function commitBatchDocs(
  colName: string,
  items: Array<{ id: string } & Record<string, unknown>>,
): Promise<number> {
  if (items.length === 0) return 0;
  let written = 0;
  const CHUNK = 400;
  for (let i = 0; i < items.length; i += CHUNK) {
    const slice = items.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    for (const item of slice) {
      batch.set(doc(db, colName, item.id), cleanDoc(item), { merge: true });
      written += 1;
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, colName);
    }
  }
  return written;
}

export async function upsertBatchRecords<T extends { id: string }>(
  colName: string,
  records: T[],
  audit?: {
    actorEmail: string;
    actorName: string;
    module: ModuleId;
    action: string;
    entityType: string;
    entityName: string;
    details: string;
    storeId?: string;
  },
): Promise<number> {
  const written = await commitBatchDocs(
    colName,
    records as unknown as Array<{ id: string } & Record<string, unknown>>,
  );
  if (audit && written > 0) {
    await writeAuditLog(audit);
  }
  return written;
}

export async function seedCrepelocksBaseline(actorEmail: string, actorName: string) {
  const month = new Date().toISOString().slice(0, 7);
  const isColEmpty = async (colName: string) =>
    (await getDocs(query(collection(db, colName), limit(1)))).empty;

  if (await isColEmpty('stores')) {
    await commitBatchDocs(
      'stores',
      DEFAULT_STORES_SEED as unknown as Array<{ id: string } & Record<string, unknown>>,
    );
  }
  if (await isColEmpty('cmv_settings')) {
    await setDoc(
      doc(db, 'cmv_settings', 'global'),
      cleanDoc(DEFAULT_CMV_SETTINGS as unknown as Record<string, unknown>),
      { merge: true },
    );
  }

  const ingCount = (await isColEmpty('ingredients'))
    ? await commitBatchDocs(
        'ingredients',
        getCatalogIngredientsSeed() as unknown as Array<{ id: string } & Record<string, unknown>>,
      )
    : 0;
  const catCount = (await isColEmpty('cmv_categories'))
    ? await commitBatchDocs(
        'cmv_categories',
        getCatalogCategoriesSeed() as unknown as Array<{ id: string } & Record<string, unknown>>,
      )
    : 0;
  const subCount = (await isColEmpty('subrecipes'))
    ? await commitBatchDocs(
        'subrecipes',
        getCatalogSubRecipesSeed() as unknown as Array<{ id: string } & Record<string, unknown>>,
      )
    : 0;
  const prodCount = (await isColEmpty('products'))
    ? await commitBatchDocs(
        'products',
        getCatalogProductsSeed() as unknown as Array<{ id: string } & Record<string, unknown>>,
      )
    : 0;
  const taskCount = (await isColEmpty('tasks'))
    ? await commitBatchDocs(
        'tasks',
        getUrcaStarterChecklist() as unknown as Array<{ id: string } & Record<string, unknown>>,
      )
    : 0;
  if (await isColEmpty('inventory_periods')) {
    await setDoc(
      doc(db, 'inventory_periods', `urca_${month}`),
      cleanDoc(getUrcaStarterInventoryPeriod('urca', month) as unknown as Record<string, unknown>),
      { merge: true },
    );
  }
  const invCount = (await isColEmpty('inventory_items'))
    ? await commitBatchDocs(
        'inventory_items',
        getUrcaStarterInventory(month, 'urca') as unknown as Array<{ id: string } & Record<string, unknown>>,
      )
    : 0;
  const valCount = (await isColEmpty('stock_valuations'))
    ? await commitBatchDocs(
        'stock_valuations',
        getStarterStockValuationSeed('urca') as unknown as Array<{ id: string } & Record<string, unknown>>,
      )
    : 0;
  const invoiceCount = (await isColEmpty('invoices'))
    ? await commitBatchDocs(
        'invoices',
        getStarterInvoicesSeed() as unknown as Array<{ id: string } & Record<string, unknown>>,
      )
    : 0;
  const salesCount = (await isColEmpty('monthly_sales'))
    ? await commitBatchDocs(
        'monthly_sales',
        getStarterMonthlySalesSeed() as unknown as Array<{ id: string } & Record<string, unknown>>,
      )
    : 0;
  const payCount = (await isColEmpty('payments'))
    ? await commitBatchDocs(
        'payments',
        getStarterPaymentsSeed() as unknown as Array<{ id: string } & Record<string, unknown>>,
      )
    : 0;

  await writeAuditLog({
    actorEmail,
    actorName,
    module: 'governance',
    action: 'CARGA_INICIAL_CREPELOCKS',
    entityType: 'Sistema',
    entityName: 'Catálogo Mestre Crepelocks 360',
    details: `Insumos: ${ingCount}, Categorias: ${catCount}, Sub-receitas: ${subCount}, Produtos: ${prodCount}, Tarefas: ${taskCount}, Inventário: ${invCount}, Valoração: ${valCount}, Notas: ${invoiceCount}, Vendas: ${salesCount}, Pagamentos: ${payCount}`,
  });

  return {
    ingCount,
    catCount,
    subCount,
    prodCount,
    taskCount,
    invCount,
    valCount,
    invoiceCount,
    salesCount,
    payCount,
  };
}

export async function saveUserInviteAndSyncActiveUser(
  invite: UserInvite,
  existingUsers: UserProfile[],
  actorEmail: string,
  actorName: string,
  explicitUid?: string,
) {
  await upsertDocRecord('user_invites', invite);
  const matchedUser = existingUsers.find(
    (u) =>
      (explicitUid && u.uid === explicitUid) ||
      normalizeEmail(u.email) === normalizeEmail(invite.email),
  );
  const targetUid = matchedUser?.uid || explicitUid;
  if (targetUid) {
    const updatedUser: UserProfile = {
      uid: targetUid,
      email: normalizeEmail(invite.email),
      name: invite.name,
      role: invite.role,
      active: invite.active,
      fullAccessEnabled: invite.fullAccessEnabled,
      allStores: invite.allStores,
      allowedStoreIds: invite.allowedStoreIds || [],
      modulePermissions: invite.modulePermissions,
      inviteId: invite.id,
      photoURL: matchedUser?.photoURL || '',
      createdAt: matchedUser?.createdAt || invite.createdAt,
      updatedAt: invite.updatedAt,
      updatedBy: actorEmail,
    };
    try {
      await setDoc(
        doc(db, 'users', targetUid),
        cleanDoc(updatedUser as unknown as Record<string, unknown>),
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${targetUid}`);
    }
  }
  await writeAuditLog({
    actorEmail,
    actorName,
    module: 'governance',
    action: 'PERMISSAO_ATUALIZADA',
    entityType: 'Usuário',
    entityName: `${invite.name} (${invite.email})`,
    details: `Cargo: ${invite.role} | Ativo: ${invite.active ? 'Sim' : 'Não'} | Acesso Total: ${invite.fullAccessEnabled ? 'Sim' : 'Não'}`,
  });
}

export type UnifiedCollectionsSnapshot = {
  stores: StoreUnit[];
  invoices: InvoiceRecord[];
  monthlySales: MonthlySalesRecord[];
  ingredients: IngredientRecord[];
  subRecipes: SubRecipeRecord[];
  products: ProductRecipeRecord[];
  cmvSettings: CmvSettingsRecord;
  cmvCategories: CmvCategoryRecord[];
  tasks: ChecklistTask[];
  payments: StorePayment[];
  inventoryPeriods: InventoryPeriodRecord[];
  inventoryItems: InventoryItemRecord[];
  stockValuations: StockValuationItemRecord[];
  users: UserProfile[];
  invites: UserInvite[];
  auditLogs: AuditLogRecord[];
};
