import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  FileUp,
  History,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { downloadUnifiedBackupJson } from '../lib/exportService';
import {
  emailToInviteId,
  isBootstrappedAdminEmail,
  normalizeEmail,
} from '../lib/rbac';
import {
  deleteDocRecord,
  saveUserInviteAndSyncActiveUser,
  seedCrepelocksBaseline,
  upsertDocRecord,
  type UnifiedCollectionsSnapshot,
} from '../lib/unifiedStore';
import {
  commitInspectedBackup,
  downloadUnifiedTemplateExcel,
  inspectBackupFile,
  LEGACY_FIREBASE_SOURCES,
  migrateFromLegacySource,
  type BackupCollectionName,
  type BackupInspectionPreview,
  type MigrationReport,
} from '../services/legacyMigration';
import {
  DEFAULT_FRANCHISEE_PERMISSIONS,
  FULL_ADMIN_PERMISSIONS,
  MODULE_DEFINITIONS,
  PERMISSION_LEVEL_LABELS,
  ROLE_LABELS,
  type AuditLogRecord,
  type ModuleId,
  type ModulePermissionMap,
  type PermissionLevel,
  type StoreType,
  type StoreUnit,
  type UserInvite,
  type UserProfile,
  type UserRole,
} from '../types/unified';

export type AdminTab = 'users' | 'stores' | 'migration' | 'audit';

interface GovernanceAdminViewProps {
  stores: StoreUnit[];
  users: UserProfile[];
  invites: UserInvite[];
  auditLogs: AuditLogRecord[];
  currentUser: UserProfile;
  snapshot: UnifiedCollectionsSnapshot;
  activeSubTab?: AdminTab;
  onSubTabChange?: (tab: AdminTab) => void;
  onOpenStoreModal?: (store?: StoreUnit) => void;
}

export const GovernanceAdminView: React.FC<GovernanceAdminViewProps> = ({
  stores,
  users,
  invites,
  auditLogs,
  currentUser,
  snapshot,
  activeSubTab,
  onSubTabChange,
  onOpenStoreModal,
}) => {
  const [tab, setTab] = useState<AdminTab>(activeSubTab || 'users');
  React.useEffect(() => {
    if (activeSubTab && activeSubTab !== tab) setTab(activeSubTab);
  }, [activeSubTab, tab]);
  const selectTab = (next: AdminTab) => {
    setTab(next);
    onSubTabChange?.(next);
  };

  // User/Invite Editor
  const [showUserModal, setShowUserModal] = useState(false);
  const [uEmail, setUEmail] = useState('');
  const [uName, setUName] = useState('');
  const [uRole, setURole] = useState<UserRole>('franqueado');
  const [uActive, setUActive] = useState(true);
  const [uFullAccess, setUFullAccess] = useState(false);
  const [uAllStores, setUAllStores] = useState(false);
  const [uAllowedStores, setUAllowedStores] = useState<string[]>([]);
  const [uPerms, setUPerms] = useState<ModulePermissionMap>({
    ...DEFAULT_FRANCHISEE_PERMISSIONS,
  });

  // Store Editor
  const [showStoreModal, setShowStoreModal] = useState(false);
  const [editingStore, setEditingStore] = useState<StoreUnit | null>(null);
  const [sName, setSName] = useState('');
  const [sTag, setSTag] = useState('');
  const [sCity, setSCity] = useState('Rio de Janeiro');
  const [sType, setSType] = useState<StoreType>('franquia');
  const [sCmvTarget, setSCmvTarget] = useState('30');
  const [sActive, setSActive] = useState(true);
  const [sDesc, setSDesc] = useState('');

  // Migration & Backup Importer state
  const [migratingId, setMigratingId] = useState<string | null>(null);
  const [migrationReports, setMigrationReports] = useState<MigrationReport[]>(
    [],
  );
  const [seedingMsg, setSeedingMsg] = useState<string | null>(null);
  const [importErrorMsg, setImportErrorMsg] = useState<string | null>(null);
  const [backupPreview, setBackupPreview] =
    useState<BackupInspectionPreview | null>(null);
  const [selectedImportCols, setSelectedImportCols] = useState<
    Set<BackupCollectionName>
  >(new Set());
  const [storeIdMapping, setStoreIdMapping] = useState<Record<string, string>>(
    {},
  );
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const backupInputRef = useRef<HTMLInputElement>(null);

  const combinedUsersList = useMemo(() => {
    const byEmail = new Map<
      string,
      {
        email: string;
        name: string;
        role: UserRole;
        active: boolean;
        fullAccessEnabled: boolean;
        allStores: boolean;
        allowedStoreIds: string[];
        modulePermissions: ModulePermissionMap;
        uid?: string;
        inviteId?: string;
      }
    >();

    for (const inv of invites) {
      byEmail.set(normalizeEmail(inv.email), {
        email: inv.email,
        name: inv.name,
        role: inv.role,
        active: inv.active,
        fullAccessEnabled: inv.fullAccessEnabled,
        allStores: inv.allStores,
        allowedStoreIds: inv.allowedStoreIds || [],
        modulePermissions: inv.modulePermissions || DEFAULT_FRANCHISEE_PERMISSIONS,
        inviteId: inv.id,
      });
    }

    for (const u of users) {
      const key = normalizeEmail(u.email);
      byEmail.set(key, {
        email: u.email,
        name: u.name,
        role: u.role,
        active: u.active,
        fullAccessEnabled: u.fullAccessEnabled,
        allStores: u.allStores,
        allowedStoreIds: u.allowedStoreIds || [],
        modulePermissions: u.modulePermissions || DEFAULT_FRANCHISEE_PERMISSIONS,
        uid: u.uid,
        inviteId: emailToInviteId(u.email),
      });
    }

    return Array.from(byEmail.values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }, [users, invites]);

  const openNewUser = () => {
    setUEmail('');
    setUName('');
    setURole('franqueado');
    setUActive(true);
    setUFullAccess(false);
    setUAllStores(false);
    setUAllowedStores(stores[0] ? [stores[0].id] : []);
    setUPerms({ ...DEFAULT_FRANCHISEE_PERMISSIONS });
    setShowUserModal(true);
  };

  const openEditUser = (row: (typeof combinedUsersList)[number]) => {
    setUEmail(row.email);
    setUName(row.name);
    setURole(row.role);
    setUActive(row.active);
    setUFullAccess(row.fullAccessEnabled);
    setUAllStores(row.allStores);
    setUAllowedStores(row.allowedStoreIds);
    setUPerms({ ...row.modulePermissions });
    setShowUserModal(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = normalizeEmail(uEmail);
    const isPartnerOrDirector = uRole === 'socio' || uRole === 'diretor';
    const effectiveFull = isPartnerOrDirector ? true : uFullAccess;
    const now = new Date().toISOString();

    const invite: UserInvite = {
      id: emailToInviteId(email),
      email,
      name: uName.trim() || email.split('@')[0],
      role: uRole,
      active: uActive,
      fullAccessEnabled: effectiveFull,
      allStores: effectiveFull ? true : uAllStores,
      allowedStoreIds: effectiveFull || uAllStores ? [] : uAllowedStores,
      modulePermissions: effectiveFull ? FULL_ADMIN_PERMISSIONS : uPerms,
      createdAt: now,
      updatedAt: now,
      updatedBy: currentUser.email,
    };

    await saveUserInviteAndSyncActiveUser(
      invite,
      users,
      currentUser.email,
      currentUser.name,
    );
    setShowUserModal(false);
  };

  const handleQuickToggleUser = async (
    row: (typeof combinedUsersList)[number],
    field: 'active' | 'fullAccessEnabled',
  ) => {
    if (isBootstrappedAdminEmail(row.email)) return;
    const now = new Date().toISOString();
    const nextActive = field === 'active' ? !row.active : row.active;
    const nextFull =
      field === 'fullAccessEnabled'
        ? !row.fullAccessEnabled
        : row.fullAccessEnabled;

    const invite: UserInvite = {
      id: emailToInviteId(row.email),
      email: normalizeEmail(row.email),
      name: row.name,
      role: row.role,
      active: nextActive,
      fullAccessEnabled:
        row.role === 'socio' || row.role === 'diretor' ? true : nextFull,
      allStores: nextFull ? true : row.allStores,
      allowedStoreIds: row.allowedStoreIds,
      modulePermissions: nextFull
        ? FULL_ADMIN_PERMISSIONS
        : row.modulePermissions,
      createdAt: now,
      updatedAt: now,
      updatedBy: currentUser.email,
    };

    await saveUserInviteAndSyncActiveUser(
      invite,
      users,
      currentUser.email,
      currentUser.name,
    );
  };

  const openStoreEditor = (store?: StoreUnit) => {
    setEditingStore(store || null);
    setSName(store?.name || '');
    setSTag(store?.tag || '');
    setSCity(store?.city || 'Rio de Janeiro');
    setSType(store?.type || 'franquia');
    setSCmvTarget(String(store?.cmvTargetPct ?? 30));
    setSActive(store?.active ?? true);
    setSDesc(store?.description || '');
    setShowStoreModal(true);
  };

  const handleSaveStore = async (e: React.FormEvent) => {
    e.preventDefault();
    const now = new Date().toISOString();
    const generatedId =
      editingStore?.id ||
      sName
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '');

    const store: StoreUnit = {
      id: generatedId || `loja_${Date.now()}`,
      name: sName.trim(),
      tag: sTag.trim().toUpperCase().slice(0, 8) || 'LOJ',
      city: sCity.trim(),
      type: sType,
      active: sActive,
      cmvTargetPct: Number(sCmvTarget) || 30,
      description: sDesc.trim(),
      createdAt: editingStore?.createdAt || now,
      updatedAt: now,
    };

    await upsertDocRecord('stores', store, {
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'governance',
      action: editingStore ? 'LOJA_EDITADA' : 'LOJA_CRIADA',
      entityType: 'Loja',
      entityName: `${store.name} (${store.tag})`,
      details: `Tipo: ${store.type} | Meta CMV: ${store.cmvTargetPct}% | Ativa: ${store.active ? 'Sim' : 'Não'}`,
      storeId: store.id,
    });
    setShowStoreModal(false);
  };

  const handleRunLegacyMigration = async (
    src: (typeof LEGACY_FIREBASE_SOURCES)[number],
  ) => {
    setMigratingId(src.id);
    try {
      const report = await migrateFromLegacySource(
        src,
        currentUser.email,
        currentUser.name,
      );
      setMigrationReports((prev) => [report, ...prev]);
    } finally {
      setMigratingId(null);
    }
  };

  const handleSeedBaseline = async () => {
    setMigratingId('seed');
    setSeedingMsg(null);
    try {
      const counts = await seedCrepelocksBaseline(
        currentUser.email,
        currentUser.name,
      );
      setSeedingMsg(
        `Catálogo carregado: ${counts.ingCount} insumos, ${counts.subCount} sub-receitas, ${counts.prodCount} produtos, ${counts.invoiceCount} notas e dados iniciais de operação.`,
      );
    } finally {
      setMigratingId(null);
    }
  };

  const handleInspectBackupFile = async (file: File) => {
    setImportErrorMsg(null);
    setSeedingMsg(null);
    setMigratingId('inspect');
    try {
      const preview = await inspectBackupFile(
        file,
        snapshot,
        currentUser.email,
      );
      setBackupPreview(preview);
      setSelectedImportCols(
        new Set(preview.collections.map((c) => c.collection)),
      );
      const initialMap: Record<string, string> = {};
      for (const sid of preview.detectedStoreIds) {
        const match = stores.find(
          (st) => st.id.toLowerCase() === sid.toLowerCase(),
        );
        initialMap[sid] = match ? match.id : stores[0]?.id || sid;
      }
      setStoreIdMapping(initialMap);
    } catch (err) {
      setImportErrorMsg(
        err instanceof Error
          ? `Falha ao ler "${file.name}": ${err.message}`
          : `Não foi possível analisar o arquivo "${file.name}".`,
      );
      setBackupPreview(null);
    } finally {
      setMigratingId(null);
    }
  };

  const handleBackupInputChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await handleInspectBackupFile(file);
  };

  const handleConfirmBackupCommit = async () => {
    if (!backupPreview || selectedImportCols.size === 0) return;
    setMigratingId('commit_backup');
    setImportErrorMsg(null);
    try {
      const res = await commitInspectedBackup(
        backupPreview,
        selectedImportCols,
        storeIdMapping,
        currentUser.email,
        currentUser.name,
      );
      if (res.errors.length > 0) {
        setImportErrorMsg(res.errors.join(' | '));
      }
      const summaryText = Object.entries(res.importedCounts)
        .map(([col, qty]) => `${col}: ${qty}`)
        .join(' · ');
      setSeedingMsg(
        `Importação concluída (${res.totalCommitted} registros gravados de "${backupPreview.fileName}")${summaryText ? ` — ${summaryText}` : ''}.`,
      );
      if (res.errors.length === 0) {
        setBackupPreview(null);
      }
    } finally {
      setMigratingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
            Administração, Lojas &amp; Migração
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Controle instantâneo de acessos, cadastro de unidades e migração segura dos 4 bancos anteriores
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#E2E7E2] bg-white p-1 dark:border-[#223125] dark:bg-[#121C14]">
          <button
            type="button"
            onClick={() => selectTab('users')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
              tab === 'users' ? 'bg-[#193920] text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            Usuários &amp; Permissões
          </button>
          <button
            type="button"
            onClick={() => selectTab('stores')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
              tab === 'stores' ? 'bg-[#193920] text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <Building2 className="h-3.5 w-3.5" />
            Lojas ({stores.length})
          </button>
          <button
            type="button"
            onClick={() => selectTab('migration')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
              tab === 'migration' ? 'bg-[#193920] text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <Database className="h-3.5 w-3.5" />
            Migração &amp; Backup
          </button>
          <button
            type="button"
            onClick={() => selectTab('audit')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
              tab === 'audit' ? 'bg-[#193920] text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            Auditoria
          </button>
        </div>
      </div>

      {/* USERS & RBAC TAB */}
      {tab === 'users' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E7E2] bg-white p-4 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300">
              <Shield className="h-4 w-4 text-[#193920] dark:text-emerald-400" />
              <span>
                Sócios e Diretores possuem acesso total nativo. Outros perfis podem
                receber Acesso Total no cadastro e ser ativados/desativados a qualquer
                instante.
              </span>
            </div>
            <button
              type="button"
              onClick={openNewUser}
              className="inline-flex items-center gap-2 rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white hover:bg-[#122B18] whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              Novo Usuário / Franqueado
            </button>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#F6F8F6] text-xs font-medium text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Usuário</th>
                    <th className="px-4 py-3">Cargo</th>
                    <th className="px-4 py-3">Lojas Liberadas</th>
                    <th className="px-4 py-3">Conta Ativa</th>
                    <th className="px-4 py-3">Acesso Total</th>
                    <th className="px-4 py-3 text-right">Configurar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                  {combinedUsersList.map((row) => {
                    const isRoot = isBootstrappedAdminEmail(row.email);
                    const isNativeFull =
                      row.role === 'socio' || row.role === 'diretor';
                    return (
                      <tr key={row.email}>
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-900 dark:text-slate-100">
                            {row.name}
                          </p>
                          <p className="font-mono text-xs text-slate-500">
                            {row.email}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs font-medium">
                          {ROLE_LABELS[row.role]}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                          {isNativeFull || row.fullAccessEnabled || row.allStores
                            ? 'Todas as lojas'
                            : row.allowedStoreIds.length > 0
                              ? row.allowedStoreIds.join(', ')
                              : 'Nenhuma loja'}
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            disabled={isRoot}
                            onClick={() => handleQuickToggleUser(row, 'active')}
                            className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                              row.active
                                ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                            } ${isRoot ? 'opacity-60 cursor-not-allowed' : 'hover:opacity-80'}`}
                          >
                            {row.active ? 'Habilitado' : 'Desabilitado'}
                          </button>
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            disabled={isRoot || isNativeFull}
                            onClick={() =>
                              handleQuickToggleUser(row, 'fullAccessEnabled')
                            }
                            className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                              isNativeFull || row.fullAccessEnabled
                                ? 'bg-[#EBF3EC] text-[#193920] dark:bg-emerald-950/60 dark:text-emerald-300'
                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                            } ${
                              isRoot || isNativeFull
                                ? 'opacity-75 cursor-not-allowed'
                                : 'hover:opacity-80'
                            }`}
                          >
                            {isNativeFull
                              ? 'Nativo'
                              : row.fullAccessEnabled
                                ? 'Liberado'
                                : 'Personalizado'}
                          </button>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openEditUser(row)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#193920] hover:underline dark:text-emerald-400"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Permissões
                          </button>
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

      {/* STORES TAB */}
      {tab === 'stores' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => (onOpenStoreModal ? onOpenStoreModal() : openStoreEditor())}
              className="inline-flex items-center gap-2 rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white hover:bg-[#122B18]"
            >
              <Plus className="h-4 w-4" />
              Nova Loja
            </button>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {stores.map((store) => (
              <div
                key={store.id}
                className="flex flex-col justify-between rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-base font-bold">
                      {store.name}{' '}
                      <span className="font-mono text-xs text-slate-500">
                        · {store.tag}
                      </span>
                    </h3>
                    <span
                      className={`text-xs font-semibold ${
                        store.active
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600'
                      }`}
                    >
                      {store.active ? 'Ativa' : 'Inativa'}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {store.city} · Tipo: {store.type} · Meta CMV: {store.cmvTargetPct}%
                  </p>
                  {store.description && (
                    <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
                      {store.description}
                    </p>
                  )}
                </div>
                <div className="mt-4 flex items-center justify-end gap-3 border-t border-[#E2E7E2] pt-3 dark:border-[#223125]">
                  <button
                    type="button"
                    onClick={() => (onOpenStoreModal ? onOpenStoreModal(store) : openStoreEditor(store))}
                    className="text-xs font-semibold text-[#193920] hover:underline dark:text-emerald-400"
                  >
                    Editar Loja
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      deleteDocRecord('stores', store.id, {
                        actorEmail: currentUser.email,
                        actorName: currentUser.name,
                        module: 'governance',
                        action: 'LOJA_REMOVIDA',
                        entityType: 'Loja',
                        entityName: store.name,
                        details: `Loja ${store.id} removida`,
                      })
                    }
                    className="inline-flex items-center gap-1 text-xs text-red-600 hover:underline"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Excluir
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* MIGRATION & BACKUP TAB */}
      {tab === 'migration' && (
        <div className="space-y-6">
          {seedingMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-xs text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{seedingMsg}</span>
            </div>
          )}

          {importErrorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 p-4 text-xs text-red-900 dark:border-red-800 dark:bg-red-950/50 dark:text-red-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{importErrorMsg}</span>
            </div>
          )}

          {/* 1. IMPORTADOR INTERATIVO JSON & EXCEL */}
          <div className="rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h3 className="font-display text-base font-bold">
                  1. Importador Unificado JSON &amp; Excel (Backup dos 4 Sites)
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Suporta backups JSON do Crepelocks 360, Crepelocks-CMV, Gestão Crepelocks, NOTAS-WEB, Gestão Urca e planilhas Excel multi-abas (.xlsx/.xls/.csv) com pré-visualização antes de gravar.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => downloadUnifiedTemplateExcel()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] px-3 py-2 text-xs font-medium hover:bg-[#F6F8F6] dark:border-[#223125] dark:hover:bg-[#0B120D] whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="h-4 w-4 text-[#193920] dark:text-emerald-400" />
                  Baixar Modelo Excel
                </button>
                <button
                  type="button"
                  onClick={() => downloadUnifiedBackupJson(snapshot)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] px-3 py-2 text-xs font-medium hover:bg-[#F6F8F6] dark:border-[#223125] dark:hover:bg-[#0B120D] whitespace-nowrap shrink-0"
                >
                  <Download className="h-4 w-4" />
                  Exportar Backup JSON
                </button>
              </div>
            </div>

            <input
              ref={backupInputRef}
              type="file"
              accept=".json,.xlsx,.xls,.csv"
              onChange={handleBackupInputChange}
              className="hidden"
            />

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingFile(true);
              }}
              onDragLeave={() => setIsDraggingFile(false)}
              onDrop={async (e) => {
                e.preventDefault();
                setIsDraggingFile(false);
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) await handleInspectBackupFile(dropped);
              }}
              onClick={() => backupInputRef.current?.click()}
              className={`mt-4 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition ${
                isDraggingFile
                  ? 'border-[#193920] bg-[#EBF3EC]/60 dark:border-emerald-500 dark:bg-emerald-950/30'
                  : 'border-[#E2E7E2] bg-[#F6F8F6]/60 hover:border-[#193920]/50 dark:border-[#223125] dark:bg-[#0B120D]/50'
              }`}
            >
              <FileUp className="h-7 w-7 text-[#193920] dark:text-emerald-400" />
              <p className="mt-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                {migratingId === 'inspect'
                  ? 'Analisando estrutura do arquivo...'
                  : 'Arraste seu arquivo .JSON, .XLSX, .XLS ou .CSV aqui (ou clique para selecionar)'}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                Detecção automática de coleções, sanitização estrita para o Firestore e pré-visualização de Novos vs Atualizações
              </p>
            </div>

            {/* DRY-RUN INSPECTION PREVIEW */}
            {backupPreview && (
              <div className="mt-5 space-y-4 rounded-xl border border-[#193920]/30 bg-[#F6F8F6]/70 p-4 dark:border-emerald-800/50 dark:bg-[#0B120D]/70">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                        {backupPreview.fileName}
                      </span>
                      <span className="rounded bg-[#193920] px-2 py-0.5 text-[10px] font-semibold text-white uppercase">
                        {backupPreview.format}
                      </span>
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-900 dark:bg-emerald-950 dark:text-emerald-300">
                        {backupPreview.detectedLegacyFormat}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {backupPreview.totalValidRecords} registro(s) válidos prontos para importação em {backupPreview.collections.length} coleção(ões)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setBackupPreview(null)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-1 text-xs font-medium dark:border-[#223125] dark:bg-[#121C14]"
                  >
                    <X className="h-3.5 w-3.5" />
                    Descartar
                  </button>
                </div>

                {backupPreview.collections.length > 0 ? (
                  <div className="overflow-hidden rounded-lg border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#F6F8F6] text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
                        <tr>
                          <th className="px-3 py-2">Importar</th>
                          <th className="px-3 py-2">Coleção Destino</th>
                          <th className="px-3 py-2 text-right">Válidos</th>
                          <th className="px-3 py-2 text-right">Novos</th>
                          <th className="px-3 py-2 text-right">Atualizações (Merge)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                        {backupPreview.collections.map((col) => {
                          const checked = selectedImportCols.has(col.collection);
                          return (
                            <tr key={col.collection}>
                              <td className="px-3 py-2">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setSelectedImportCols((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(col.collection)) next.delete(col.collection);
                                      else next.add(col.collection);
                                      return next;
                                    })
                                  }
                                />
                              </td>
                              <td className="px-3 py-2 font-medium">
                                {col.label}{' '}
                                <span className="font-mono text-[10px] text-slate-400">
                                  ({col.collection})
                                </span>
                              </td>
                              <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                                {col.records.length}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                                +{col.newCount}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                                {col.updateCount}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    Nenhum registro compatível foi encontrado neste arquivo.
                  </p>
                )}

                {backupPreview.detectedStoreIds.length > 0 && (
                  <div className="rounded-lg border border-[#E2E7E2] bg-white p-3 dark:border-[#223125] dark:bg-[#121C14]">
                    <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Mapeamento de Lojas Detectadas
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Associe cada identificador de loja encontrado no arquivo à unidade oficial correspondente no Crepelocks 360:
                    </p>
                    <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                      {backupPreview.detectedStoreIds.map((srcStoreId) => (
                        <div
                          key={srcStoreId}
                          className="flex items-center justify-between gap-2 rounded-lg border border-[#E2E7E2] px-2.5 py-1.5 text-xs dark:border-[#223125]"
                        >
                          <span className="font-mono text-slate-600 dark:text-slate-300">
                            {srcStoreId} →
                          </span>
                          <select
                            value={storeIdMapping[srcStoreId] || ''}
                            onChange={(e) =>
                              setStoreIdMapping((prev) => ({
                                ...prev,
                                [srcStoreId]: e.target.value,
                              }))
                            }
                            className="rounded border border-[#E2E7E2] bg-[#F6F8F6] px-2 py-1 text-xs font-medium dark:border-[#223125] dark:bg-[#0B120D]"
                          >
                            {stores.map((st) => (
                              <option key={st.id} value={st.id}>
                                {st.name} ({st.tag})
                              </option>
                            ))}
                            <option value={srcStoreId}>
                              Manter ID original ({srcStoreId})
                            </option>
                          </select>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {backupPreview.warnings.length > 0 && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    <p className="font-semibold">
                      Avisos durante a validação ({backupPreview.warnings.length}):
                    </p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4">
                      {backupPreview.warnings.slice(0, 8).map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setBackupPreview(null)}
                    className="rounded-lg border border-[#E2E7E2] bg-white px-4 py-2 text-xs font-medium dark:border-[#223125] dark:bg-[#121C14]"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={
                      migratingId === 'commit_backup' ||
                      selectedImportCols.size === 0 ||
                      backupPreview.collections.length === 0
                    }
                    onClick={handleConfirmBackupCommit}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#193920] px-5 py-2 text-xs font-semibold text-white hover:bg-[#122B18] disabled:opacity-50"
                  >
                    <Upload className="h-4 w-4" />
                    {migratingId === 'commit_backup'
                      ? 'Gravando no Firebase...'
                      : 'Confirmar Importação no Banco'}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
              <h3 className="font-display text-base font-bold">
                2. Inicializar Catálogo Mestre Crepelocks
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Carrega as lojas padrão (Urca, Botafogo, Boulevard, Américas), 73
                insumos, 23 sub-receitas, 206 fichas técnicas de produtos e
                modelos operacionais no novo banco.
              </p>
              <button
                type="button"
                disabled={migratingId !== null}
                onClick={handleSeedBaseline}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white hover:bg-[#122B18] disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-4 w-4 ${migratingId === 'seed' ? 'animate-spin' : ''}`}
                />
                {migratingId === 'seed'
                  ? 'Carregando Catálogo...'
                  : 'Carregar Catálogo Inicial Crepelocks'}
              </button>
            </div>

            <div className="rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
              <h3 className="font-display text-base font-bold">
                Resumo Atual do Banco Unificado
              </h3>
              <div className="mt-3 grid grid-cols-2 gap-2 font-mono text-xs tabular-nums sm:grid-cols-3">
                <div className="rounded-lg bg-[#F6F8F6] p-2.5 dark:bg-[#0B120D]">
                  <p className="text-[10px] text-slate-500">Lojas</p>
                  <p className="font-bold">{snapshot.stores.length}</p>
                </div>
                <div className="rounded-lg bg-[#F6F8F6] p-2.5 dark:bg-[#0B120D]">
                  <p className="text-[10px] text-slate-500">Notas Fiscais</p>
                  <p className="font-bold">{snapshot.invoices.length}</p>
                </div>
                <div className="rounded-lg bg-[#F6F8F6] p-2.5 dark:bg-[#0B120D]">
                  <p className="text-[10px] text-slate-500">Fichas CMV</p>
                  <p className="font-bold">{snapshot.products.length}</p>
                </div>
                <div className="rounded-lg bg-[#F6F8F6] p-2.5 dark:bg-[#0B120D]">
                  <p className="text-[10px] text-slate-500">Insumos</p>
                  <p className="font-bold">{snapshot.ingredients.length}</p>
                </div>
                <div className="rounded-lg bg-[#F6F8F6] p-2.5 dark:bg-[#0B120D]">
                  <p className="text-[10px] text-slate-500">Inventário</p>
                  <p className="font-bold">{snapshot.inventoryItems.length}</p>
                </div>
                <div className="rounded-lg bg-[#F6F8F6] p-2.5 dark:bg-[#0B120D]">
                  <p className="text-[10px] text-slate-500">Pagamentos</p>
                  <p className="font-bold">{snapshot.payments.length}</p>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
            <h3 className="font-display text-base font-bold">
              3. Migração Direta dos Bancos Firebase Anteriores
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Lê em modo somente leitura as coleções dos 4 sistemas legados e
              grava sem duplicidade neste novo banco unificado.
            </p>

            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {LEGACY_FIREBASE_SOURCES.map((src) => (
                <div
                  key={src.id}
                  className="flex items-center justify-between rounded-lg border border-[#E2E7E2] p-4 dark:border-[#223125]"
                >
                  <div className="pr-3">
                    <p className="text-sm font-semibold">{src.label}</p>
                    <p className="text-xs text-slate-500">{src.description}</p>
                  </div>
                  <button
                    type="button"
                    disabled={migratingId !== null}
                    onClick={() => handleRunLegacyMigration(src)}
                    className="rounded-lg bg-[#193920] px-3 py-2 text-xs font-semibold text-white hover:bg-[#122B18] disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {migratingId === src.id ? 'Migrando...' : 'Migrar Agora'}
                  </button>
                </div>
              ))}
            </div>

            {migrationReports.length > 0 && (
              <div className="mt-4 space-y-2 border-t border-[#E2E7E2] pt-4 text-xs dark:border-[#223125]">
                {migrationReports.map((rep, i) => (
                  <div
                    key={`${rep.sourceLabel}_${i}`}
                    className={`rounded-lg p-3 ${
                      rep.ok
                        ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200'
                        : 'bg-amber-50 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200'
                    }`}
                  >
                    <strong>{rep.sourceLabel}:</strong>{' '}
                    {rep.ok
                      ? `Migrado (${JSON.stringify(rep.importedCounts)})`
                      : rep.error}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* AUDIT TAB */}
      {tab === 'audit' && (
        <div className="overflow-hidden rounded-xl border border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]">
          <table className="w-full text-left text-sm">
            <thead className="bg-[#F6F8F6] text-xs font-medium text-slate-600 dark:bg-[#0B120D] dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Data / Hora</th>
                <th className="px-4 py-3">Usuário</th>
                <th className="px-4 py-3">Ação / Módulo</th>
                <th className="px-4 py-3">Registro</th>
                <th className="px-4 py-3">Detalhes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-500">
                    {log.timestamp.replace('T', ' ').slice(0, 19)}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <p className="font-medium">{log.actorName}</p>
                    <p className="text-slate-500">{log.actorEmail}</p>
                  </td>
                  <td className="px-4 py-3 text-xs font-semibold">
                    {log.action} · {log.module}
                  </td>
                  <td className="px-4 py-3 text-xs">{log.entityName}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{log.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* USER & PERMISSIONS MODAL */}
      {showUserModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleSaveUser}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">
                Configurar Usuário &amp; Permissões
              </h3>
              <button type="button" onClick={() => setShowUserModal(false)}>
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5 space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium">E-mail Google</label>
                  <input
                    type="email"
                    required
                    value={uEmail}
                    onChange={(e) => setUEmail(e.target.value)}
                    placeholder="franqueado@crepelocks.com.br"
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium">Nome</label>
                  <input
                    type="text"
                    required
                    value={uName}
                    onChange={(e) => setUName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium">Cargo Base</label>
                  <select
                    value={uRole}
                    onChange={(e) => setURole(e.target.value as UserRole)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <option value="socio">Sócio (Acesso Total)</option>
                    <option value="diretor">Diretor (Acesso Total)</option>
                    <option value="franqueado">Franqueado</option>
                    <option value="gerente">Gerente de Loja</option>
                    <option value="operador">Operador</option>
                  </select>
                </div>

                <label className="flex items-center gap-2 rounded-lg border border-[#E2E7E2] px-3 py-2 text-xs font-medium dark:border-[#223125]">
                  <input
                    type="checkbox"
                    checked={uActive}
                    onChange={(e) => setUActive(e.target.checked)}
                  />
                  Conta Habilitada (Ativa)
                </label>

                <label className="flex items-center gap-2 rounded-lg border border-[#E2E7E2] px-3 py-2 text-xs font-medium dark:border-[#223125]">
                  <input
                    type="checkbox"
                    disabled={uRole === 'socio' || uRole === 'diretor'}
                    checked={
                      uRole === 'socio' || uRole === 'diretor' || uFullAccess
                    }
                    onChange={(e) => setUFullAccess(e.target.checked)}
                  />
                  Conceder Acesso Total
                </label>
              </div>

              {uRole !== 'socio' && uRole !== 'diretor' && !uFullAccess && (
                <>
                  <div className="rounded-xl border border-[#E2E7E2] p-4 dark:border-[#223125]">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold">Lojas Permitidas</p>
                      <label className="flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={uAllStores}
                          onChange={(e) => setUAllStores(e.target.checked)}
                        />
                        Liberar todas as lojas
                      </label>
                    </div>
                    {!uAllStores && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {stores.map((s) => {
                          const checked = uAllowedStores.includes(s.id);
                          return (
                            <label
                              key={s.id}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] px-3 py-1.5 text-xs dark:border-[#223125]"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setUAllowedStores((prev) =>
                                    checked
                                      ? prev.filter((id) => id !== s.id)
                                      : [...prev, s.id],
                                  )
                                }
                              />
                              {s.name}
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-[#E2E7E2] p-4 dark:border-[#223125]">
                    <p className="mb-3 text-xs font-semibold">
                      Permissões por Módulo (Franqueado / Gerente)
                    </p>
                    <div className="space-y-2">
                      {MODULE_DEFINITIONS.map((mod) => (
                        <div
                          key={mod.id}
                          className="flex items-center justify-between gap-4 border-b border-[#E2E7E2] pb-2 last:border-none last:pb-0 dark:border-[#223125]"
                        >
                          <div>
                            <p className="text-xs font-medium">{mod.label}</p>
                            <p className="text-[11px] text-slate-500">
                              {mod.description}
                            </p>
                          </div>
                          <select
                            value={uPerms[mod.id as ModuleId] || 'none'}
                            onChange={(e) =>
                              setUPerms((prev) => ({
                                ...prev,
                                [mod.id]: e.target.value as PermissionLevel,
                              }))
                            }
                            className="rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-1.5 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                          >
                            {(
                              Object.keys(PERMISSION_LEVEL_LABELS) as PermissionLevel[]
                            ).map((lvl) => (
                              <option key={lvl} value={lvl}>
                                {PERMISSION_LEVEL_LABELS[lvl]}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowUserModal(false)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white hover:bg-[#122B18]"
              >
                Salvar Usuário &amp; Permissões
              </button>
            </div>
          </form>
        </div>
      )}

      {/* STORE MODAL */}
      {showStoreModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleSaveStore}
            className="w-full max-w-md rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">
                {editingStore ? 'Editar Loja' : 'Cadastrar Nova Loja'}
              </h3>
              <button type="button" onClick={() => setShowStoreModal(false)}>
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                type="text"
                required
                placeholder="Nome da Loja (ex: Loja Ipanema)"
                value={sName}
                onChange={(e) => setSName(e.target.value)}
                className="w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Sigla (ex: IPN)"
                  value={sTag}
                  onChange={(e) => setSTag(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm font-mono uppercase dark:border-[#223125] dark:bg-[#0B120D]"
                />
                <input
                  type="text"
                  placeholder="Cidade"
                  value={sCity}
                  onChange={(e) => setSCity(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={sType}
                  onChange={(e) => setSType(e.target.value as StoreType)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  <option value="matriz">Matriz</option>
                  <option value="filial">Filial</option>
                  <option value="franquia">Franquia</option>
                </select>
                <input
                  type="number"
                  step="0.5"
                  placeholder="Meta CMV (%)"
                  value={sCmvTarget}
                  onChange={(e) => setSCmvTarget(e.target.value)}
                  className="rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm font-mono dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
              <input
                type="text"
                placeholder="Descrição / Endereço"
                value={sDesc}
                onChange={(e) => setSDesc(e.target.value)}
                className="w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
              />
              <label className="flex items-center gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={sActive}
                  onChange={(e) => setSActive(e.target.checked)}
                />
                Unidade Ativa na Rede
              </label>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowStoreModal(false)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white"
              >
                Salvar Loja
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
