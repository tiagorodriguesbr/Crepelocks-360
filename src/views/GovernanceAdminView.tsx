import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileUp,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  Terminal,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import firestoreRulesText from '../../firestore.rules?raw';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  createAuthUserWithSecondaryApp,
  getAuthErrorMessage,
  getFirestoreErrorMessage,
  sendPasswordReset,
} from '../lib/firebase';
import { notifyAction } from '../lib/actionToast';
import { confirmAction } from '../lib/confirmAction';
import { downloadUnifiedBackupJson } from '../lib/exportService';
import {
  emailToInviteId,
  isBootstrappedAdminUser,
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
  getLegacySignedInEmail,
  inspectBackupFiles,
  LEGACY_FIREBASE_SOURCES,
  mergeDuplicateStore,
  migrateFromLegacySource,
  signInLegacySourceWithGoogle,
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
  onOpenStoreModal,
}) => {
  const [tab, setTab] = useState<AdminTab>(activeSubTab || 'users');
  React.useEffect(() => {
    if (activeSubTab && activeSubTab !== tab) setTab(activeSubTab);
  }, [activeSubTab, tab]);

  // User/Invite Editor
  const [showUserModal, setShowUserModal] = useState(false);
  const [editingUserRow, setEditingUserRow] = useState<{
    email: string;
    uid?: string;
  } | null>(null);
  const [uEmail, setUEmail] = useState('');
  const [uName, setUName] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [uShowPassword, setUShowPassword] = useState(false);
  const [uCreatePasswordLogin, setUCreatePasswordLogin] = useState(true);
  const [uSaving, setUSaving] = useState(false);
  const [uModalError, setUModalError] = useState<string | null>(null);
  const [userFeedbackMsg, setUserFeedbackMsg] = useState<{
    type: 'success' | 'warning';
    text: string;
  } | null>(null);
  const [resettingEmail, setResettingEmail] = useState<string | null>(null);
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
  const [copiedRules, setCopiedRules] = useState(false);
  const [copiedDomain, setCopiedDomain] = useState(false);
  const [copiedExtractorScript, setCopiedExtractorScript] = useState(false);
  const [copiedExtractorCmd, setCopiedExtractorCmd] = useState(false);
  const [confirmDeleteUserEmail, setConfirmDeleteUserEmail] = useState<string | null>(null);
  const [confirmDeleteStoreId, setConfirmDeleteStoreId] = useState<string | null>(null);
  const [mergingStoreId, setMergingStoreId] = useState<string | null>(null);
  const [mergeTargetStoreId, setMergeTargetStoreId] = useState<string>('');
  const [storeBusyId, setStoreBusyId] = useState<string | null>(null);
  const [storeFeedback, setStoreFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);

  const currentHostname =
    typeof window !== 'undefined' ? window.location.hostname : '';

  const firebaseExtractorScript = `import fs from 'node:fs';
import path from 'node:path';
import { cert, deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

function sanitizeValue(val) {
  if (val === null || val === undefined) return val;
  if (typeof val?.toDate === 'function') return val.toDate().toISOString();
  if (Array.isArray(val)) return val.map(sanitizeValue);
  if (typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) out[k] = sanitizeValue(v);
    return out;
  }
  return val;
}

const keyFiles = fs
  .readdirSync('.')
  .filter((f) => f.endsWith('.json') && !f.startsWith('backup-') && f !== 'package.json' && f !== 'package-lock.json')
  .filter((f) => {
    try {
      const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
      return parsed?.type === 'service_account' && parsed?.project_id;
    } catch {
      return false;
    }
  });

if (keyFiles.length === 0) {
  console.error('Nenhuma chave privada (.json) do Firebase encontrada nesta pasta.');
  process.exit(1);
}

const seenProjects = new Set();

for (const keyPath of keyFiles) {
  const serviceAccount = JSON.parse(fs.readFileSync(path.resolve(keyPath), 'utf8'));
  const projectId = serviceAccount.project_id;

  if (seenProjects.has(projectId)) {
    console.log('\\n[Pulando chave duplicada do mesmo projeto]:', projectId, '(' + keyPath + ')');
    continue;
  }
  seenProjects.add(projectId);

  console.log('\\n=== Lendo projeto:', projectId, '(' + keyPath + ') ===');
  const app = initializeApp({ credential: cert(serviceAccount) }, 'exp_' + projectId + '_' + Date.now());

  let dbIds = ['(default)'];
  try {
    const tokenObj = await app.options.credential.getAccessToken();
    const res = await fetch(\`https://firestore.googleapis.com/v1/projects/\${projectId}/databases\`, {
      headers: { Authorization: \`Bearer \${tokenObj.access_token}\` },
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.databases) && data.databases.length > 0) {
        dbIds = data.databases.map((d) => d.name.split('/').pop());
      }
    }
  } catch (e) {
    console.warn('Aviso ao listar bancos via API, tentando (default):', e?.message || e);
  }

  console.log('Bancos encontrados:', dbIds.join(', '));

  for (const dbId of dbIds) {
    try {
      const db = dbId === '(default)' ? getFirestore(app) : getFirestore(app, dbId);
      const cols = await db.listCollections();
      if (cols.length === 0) continue;

      const collections = {};
      let totalDocs = 0;
      for (const col of cols) {
        const snap = await col.get();
        if (!snap.empty) {
          collections[col.id] = snap.docs.map((d) => ({ id: d.id, ...sanitizeValue(d.data()) }));
          totalDocs += snap.size;
        }
      }
      if (totalDocs === 0) continue;

      const safeDbSuffix = dbId === '(default)' ? 'default' : dbId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const outFile = \`backup-\${projectId}-\${safeDbSuffix}.json\`;
      const payload = {
        exportedAt: new Date().toISOString(),
        projectId,
        databaseId: dbId,
        label: \`\${projectId} (\${dbId})\`,
        collections,
      };
      fs.writeFileSync(outFile, JSON.stringify(payload, null, 2), 'utf8');
      console.log('OK ->', outFile, '| Registros:', totalDocs, '| Colecoes:', Object.keys(collections).join(', '));
    } catch (err) {
      console.warn('Erro ao ler banco [' + dbId + ']:', err?.message || err);
    }
  }
  await deleteApp(app);
}
console.log('\\nExtracao concluida! Arraste os arquivos backup-*.json no Importador do Crepelocks 360.');
`;

  const firebaseExtractorCmd = 'npm init -y && npm install firebase-admin && node extrair-firebase.mjs';

  const handleCopyRules = async () => {
    try {
      await navigator.clipboard.writeText(firestoreRulesText);
      setCopiedRules(true);
      setTimeout(() => setCopiedRules(false), 3000);
    } catch {
      setImportErrorMsg(
        'Não foi possível copiar automaticamente. Abra o arquivo firestore.rules na raiz do projeto.',
      );
    }
  };

  const handleCopyDomain = async () => {
    if (!currentHostname) return;
    try {
      await navigator.clipboard.writeText(currentHostname);
      setCopiedDomain(true);
      setTimeout(() => setCopiedDomain(false), 3000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCopyExtractorScript = async () => {
    try {
      await navigator.clipboard.writeText(firebaseExtractorScript);
      setCopiedExtractorScript(true);
      setTimeout(() => setCopiedExtractorScript(false), 3000);
    } catch {
      setImportErrorMsg('Não foi possível copiar o script automaticamente.');
    }
  };

  const handleCopyExtractorCmd = async () => {
    try {
      await navigator.clipboard.writeText(firebaseExtractorCmd);
      setCopiedExtractorCmd(true);
      setTimeout(() => setCopiedExtractorCmd(false), 3000);
    } catch {
      // ignore clipboard errors
    }
  };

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
    setEditingUserRow(null);
    setUEmail('');
    setUName('');
    setUPassword('');
    setUShowPassword(false);
    setUCreatePasswordLogin(true);
    setUModalError(null);
    setURole('franqueado');
    setUActive(true);
    setUFullAccess(false);
    setUAllStores(false);
    setUAllowedStores(stores[0] ? [stores[0].id] : []);
    setUPerms({ ...DEFAULT_FRANCHISEE_PERMISSIONS });
    setShowUserModal(true);
  };

  const openEditUser = (row: (typeof combinedUsersList)[number]) => {
    setEditingUserRow({ email: row.email, uid: row.uid });
    setUEmail(row.email);
    setUName(row.name);
    setUPassword('');
    setUShowPassword(false);
    setUCreatePasswordLogin(!row.uid);
    setUModalError(null);
    setURole(row.role);
    setUActive(row.active);
    setUFullAccess(row.fullAccessEnabled);
    setUAllStores(row.allStores);
    setUAllowedStores(row.allowedStoreIds);
    setUPerms({ ...row.modulePermissions });
    setShowUserModal(true);
  };

  const handleSendPasswordReset = async (targetEmail: string) => {
    const cleanEmail = normalizeEmail(targetEmail);
    if (!cleanEmail) return;
    setResettingEmail(cleanEmail);
    setUModalError(null);
    try {
      await sendPasswordReset(cleanEmail);
      setUserFeedbackMsg({
        type: 'success',
        text: `Link de redefinição de senha enviado para ${cleanEmail}.`,
      });
    } catch (err) {
      const msg = getAuthErrorMessage(err);
      if (showUserModal) setUModalError(msg);
      else setUserFeedbackMsg({ type: 'warning', text: msg });
    } finally {
      setResettingEmail(null);
    }
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = normalizeEmail(uEmail);
    const shouldProvisionPassword =
      !editingUserRow?.uid && uCreatePasswordLogin;

    if (shouldProvisionPassword && uPassword.length < 6) {
      setUModalError('A senha de acesso deve ter pelo menos 6 caracteres.');
      return;
    }

    const confirmed = await confirmAction({
      message: 'Você deseja mesmo alterar / salvar as alterações deste usuário?',
      detail: `${uName.trim() || email.split('@')[0]} (${email})`,
    });
    if (!confirmed) return;

    setUSaving(true);
    setUModalError(null);

    const isEditingRoot = isBootstrappedAdminUser(email, editingUserRow?.uid);
    const effectiveRole = isEditingRoot
      ? uRole === 'diretor'
        ? 'diretor'
        : 'socio'
      : uRole;
    const isPartnerOrDirector =
      effectiveRole === 'socio' || effectiveRole === 'diretor';
    const effectiveFull = isEditingRoot || isPartnerOrDirector ? true : uFullAccess;
    const effectiveActive = isEditingRoot ? true : uActive;
    const now = new Date().toISOString();
    const displayName = uName.trim() || email.split('@')[0];

    const invite: UserInvite = {
      id: emailToInviteId(email),
      email,
      name: displayName,
      role: effectiveRole,
      active: effectiveActive,
      fullAccessEnabled: effectiveFull,
      allStores: effectiveFull ? true : uAllStores,
      allowedStoreIds: effectiveFull || uAllStores ? [] : uAllowedStores,
      modulePermissions: effectiveFull ? FULL_ADMIN_PERMISSIONS : uPerms,
      createdAt: now,
      updatedAt: now,
      updatedBy: currentUser.email,
    };

    try {
      let createdUid: string | undefined;
      let alreadyInAuth = false;

      if (shouldProvisionPassword) {
        try {
          const res = await createAuthUserWithSecondaryApp(
            email,
            uPassword,
            displayName,
          );
          createdUid = res.uid;
        } catch (authErr) {
          const code =
            typeof authErr === 'object' && authErr !== null && 'code' in authErr
              ? String((authErr as { code?: unknown }).code)
              : '';
          if (code === 'auth/email-already-in-use') {
            alreadyInAuth = true;
          } else {
            setUModalError(getAuthErrorMessage(authErr));
            return;
          }
        }
      }

      await saveUserInviteAndSyncActiveUser(
        invite,
        users,
        currentUser.email,
        currentUser.name,
        createdUid || editingUserRow?.uid,
      );

      if (createdUid) {
        const msg = `Usuário ${displayName} (${email}) criado com e-mail e senha definidos. Sua sessão de administrador foi mantida.`;
        setUserFeedbackMsg({ type: 'success', text: msg });
        notifyAction(msg);
      } else if (alreadyInAuth) {
        const msg = `Permissões de ${email} salvas! Este e-mail já possuía conta no Auth — use "Redefinir Senha" se o usuário precisar alterar a senha atual.`;
        setUserFeedbackMsg({ type: 'warning', text: msg });
        notifyAction(msg, 'info');
      } else {
        const msg = `Permissões de ${displayName} (${email}) atualizadas com sucesso.`;
        setUserFeedbackMsg({ type: 'success', text: msg });
        notifyAction(msg);
      }

      setShowUserModal(false);
    } catch (err) {
      setUModalError(
        err instanceof Error
          ? getFirestoreErrorMessage(err)
          : 'Falha ao salvar usuário.',
      );
    } finally {
      setUSaving(false);
    }
  };

  const handleQuickToggleUser = async (
    row: (typeof combinedUsersList)[number],
    field: 'active' | 'fullAccessEnabled',
  ) => {
    if (isBootstrappedAdminUser(row.email, row.uid)) return;
    const now = new Date().toISOString();
    const nextActive = field === 'active' ? !row.active : row.active;
    const nextFull =
      field === 'fullAccessEnabled'
        ? !row.fullAccessEnabled
        : row.fullAccessEnabled;

    const confirmed = await confirmAction({
      message: 'Você deseja mesmo alterar esta permissão do usuário?',
      detail:
        field === 'active'
          ? `${row.name}: ${nextActive ? 'Habilitar conta' : 'Desabilitar conta'}`
          : `${row.name}: ${nextFull ? 'Ativar Acesso Total' : 'Remover Acesso Total'}`,
    });
    if (!confirmed) return;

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
    notifyAction(
      field === 'active'
        ? `Conta de ${row.name} ${nextActive ? 'habilitada' : 'desabilitada'}.`
        : `Acesso Total de ${row.name} ${nextFull ? 'ativado' : 'removido'}.`,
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
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo alterar / salvar as alterações desta loja?',
      detail: `${sName.trim()} (${sTag.trim().toUpperCase().slice(0, 8) || 'LOJ'})`,
    });
    if (!confirmed) return;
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
    notifyAction(
      editingStore
        ? `Loja "${store.name}" atualizada com sucesso.`
        : `Loja "${store.name}" criada com sucesso.`,
    );
  };

  const [legacyConnectedEmails, setLegacyConnectedEmails] = useState<
    Record<string, string>
  >({});

  const handleConnectLegacyGoogle = async (
    src: (typeof LEGACY_FIREBASE_SOURCES)[number],
  ) => {
    setMigratingId(`auth_${src.id}`);
    try {
      const res = await signInLegacySourceWithGoogle(src);
      if (res.ok) {
        if (res.email) {
          setLegacyConnectedEmails((prev) => ({ ...prev, [src.id]: res.email! }));
        }
        const report = await migrateFromLegacySource(
          src,
          currentUser.email,
          currentUser.name,
        );
        setMigrationReports((prev) => [report, ...prev]);
      } else {
        setMigrationReports((prev) => [
          {
            sourceLabel: src.label,
            ok: false,
            importedCounts: {},
            error: res.error || 'Falha ao autenticar no projeto legado.',
          },
          ...prev,
        ]);
      }
    } finally {
      setMigratingId(null);
    }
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
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo carregar os dados iniciais do catálogo na base?',
      confirmLabel: 'Sim, carregar base',
    });
    if (!confirmed) return;
    setMigratingId('seed');
    setSeedingMsg(null);
    try {
      const counts = await seedCrepelocksBaseline(
        currentUser.email,
        currentUser.name,
      );
      const msg = `Catálogo carregado: ${counts.ingCount} insumos, ${counts.subCount} sub-receitas, ${counts.prodCount} produtos, ${counts.invoiceCount} notas e dados iniciais de operação.`;
      setSeedingMsg(msg);
      notifyAction(msg);
    } finally {
      setMigratingId(null);
    }
  };

  const handleInspectBackupFiles = async (fileList: File[]) => {
    if (fileList.length === 0) return;
    setImportErrorMsg(null);
    setSeedingMsg(null);
    setMigratingId('inspect');
    try {
      const preview = await inspectBackupFiles(
        fileList,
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
      const names = fileList.map((f) => f.name).join(', ');
      setImportErrorMsg(
        err instanceof Error
          ? `Falha ao ler "${names}": ${err.message}`
          : `Não foi possível analisar os arquivos "${names}".`,
      );
      setBackupPreview(null);
    } finally {
      setMigratingId(null);
    }
  };

  const handleBackupInputChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const selected = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (selected.length === 0) return;
    await handleInspectBackupFiles(selected);
  };

  const handleDeleteUserRow = async (row: {
    email: string;
    name: string;
    uid?: string;
    inviteId?: string;
  }) => {
    const confirmed = await confirmAction({
      variant: 'danger',
      title: 'Excluir usuário',
      message: `Você deseja mesmo excluir o usuário "${row.name}"?`,
      detail: row.email,
    });
    if (!confirmed) return;
    setUserFeedbackMsg(null);
    try {
      if (row.inviteId) {
        await deleteDocRecord('user_invites', row.inviteId, {
          actorEmail: currentUser.email,
          actorName: currentUser.name,
          module: 'governance',
          action: 'CONVITE_REMOVIDO',
          entityType: 'Usuário',
          entityName: `${row.name} (${row.email})`,
          details: `Cadastro/convite ${row.inviteId} removido`,
        });
      }
      if (row.uid) {
        await deleteDocRecord('users', row.uid, {
          actorEmail: currentUser.email,
          actorName: currentUser.name,
          module: 'governance',
          action: 'USUARIO_REMOVIDO',
          entityType: 'Usuário',
          entityName: `${row.name} (${row.email})`,
          details: `Perfil UID ${row.uid} removido`,
        });
      }
      setConfirmDeleteUserEmail(null);
      const delUserMsg = `Usuário "${row.email}" excluído com sucesso.`;
      setUserFeedbackMsg({ type: 'success', text: delUserMsg });
      notifyAction(delUserMsg);
    } catch (err) {
      const errMsg = getFirestoreErrorMessage(err);
      setUserFeedbackMsg({ type: 'warning', text: errMsg });
      notifyAction(errMsg, 'error');
    }
  };

  const handleDeleteStore = async (store: StoreUnit) => {
    const confirmed = await confirmAction({
      variant: 'danger',
      title: 'Excluir loja',
      message: `Você deseja mesmo excluir a loja "${store.name}"?`,
      detail: store.id,
    });
    if (!confirmed) return;
    setStoreBusyId(store.id);
    setStoreFeedback(null);
    try {
      await deleteDocRecord('stores', store.id, {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'governance',
        action: 'LOJA_REMOVIDA',
        entityType: 'Loja',
        entityName: store.name,
        details: `Loja ${store.id} removida em Lojas da Rede`,
        storeId: store.id,
      });
      setConfirmDeleteStoreId(null);
      const delStoreMsg = `Loja "${store.name}" (${store.id}) excluída.`;
      setStoreFeedback({ type: 'success', text: delStoreMsg });
      notifyAction(delStoreMsg);
    } catch (err) {
      const errMsg = getFirestoreErrorMessage(err);
      setStoreFeedback({ type: 'error', text: errMsg });
      notifyAction(errMsg, 'error');
    } finally {
      setStoreBusyId(null);
    }
  };

  const handleMergeStore = async (sourceStore: StoreUnit) => {
    if (!mergeTargetStoreId || mergeTargetStoreId === sourceStore.id) return;
    const targetLabel =
      stores.find((s) => s.id === mergeTargetStoreId)?.name || mergeTargetStoreId;
    const confirmed = await confirmAction({
      variant: 'danger',
      title: 'Unificar lojas',
      message: `Você deseja mesmo transferir os registros de "${sourceStore.name}" para "${targetLabel}" e excluir a duplicata?`,
    });
    if (!confirmed) return;
    setStoreBusyId(sourceStore.id);
    setStoreFeedback(null);
    try {
      const res = await mergeDuplicateStore(
        sourceStore.id,
        mergeTargetStoreId,
        snapshot,
        currentUser.email,
        currentUser.name,
      );
      const targetName =
        stores.find((s) => s.id === mergeTargetStoreId)?.name || mergeTargetStoreId;
      setMergingStoreId(null);
      setMergeTargetStoreId('');
      const mergeMsg = `Loja "${sourceStore.name}" unificada em "${targetName}" (${res.movedRecords} registros transferidos e duplicata removida).`;
      setStoreFeedback({ type: 'success', text: mergeMsg });
      notifyAction(mergeMsg);
    } catch (err) {
      const errMsg = getFirestoreErrorMessage(err);
      setStoreFeedback({ type: 'error', text: errMsg });
      notifyAction(errMsg, 'error');
    } finally {
      setStoreBusyId(null);
    }
  };

  const handleConfirmBackupCommit = async () => {
    if (!backupPreview || selectedImportCols.size === 0) return;
    const confirmed = await confirmAction({
      message: 'Você deseja mesmo importar os registros deste backup?',
      detail: `Arquivo: ${backupPreview.fileName}`,
      confirmLabel: 'Sim, importar backup',
    });
    if (!confirmed) return;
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
      const importMsg = `Importação concluída (${res.totalCommitted} registros gravados de "${backupPreview.fileName}")${summaryText ? ` — ${summaryText}` : ''}.`;
      setSeedingMsg(importMsg);
      notifyAction(importMsg, res.errors.length > 0 ? 'info' : 'success');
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
            Controle de acessos, cadastro de unidades e importador de backups
          </p>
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

          {userFeedbackMsg && (
            <div
              className={`flex items-center justify-between gap-3 rounded-xl border p-3.5 text-xs ${
                userFeedbackMsg.type === 'success'
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200'
                  : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200'
              }`}
            >
              <div className="flex items-center gap-2">
                {userFeedbackMsg.type === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                )}
                <span>{userFeedbackMsg.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setUserFeedbackMsg(null)}
                className="opacity-70 hover:opacity-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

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
                    const isRoot = isBootstrappedAdminUser(row.email, row.uid);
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
                            {!row.uid && !isRoot && (
                              <span className="ml-2 font-sans text-[11px] font-medium text-amber-700 dark:text-amber-400">
                                · Aguardando 1º acesso / senha
                              </span>
                            )}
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
                          <div className="inline-flex items-center justify-end gap-3">
                            {!isRoot && (
                              <button
                                type="button"
                                disabled={resettingEmail === normalizeEmail(row.email)}
                                onClick={() => handleSendPasswordReset(row.email)}
                                title="Enviar e-mail de redefinição de senha"
                                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-[#193920] hover:underline disabled:opacity-50 dark:text-slate-400 dark:hover:text-emerald-400"
                              >
                                <KeyRound className="h-3.5 w-3.5" />
                                {resettingEmail === normalizeEmail(row.email)
                                  ? 'Enviando...'
                                  : 'Redefinir Senha'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditUser(row)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#193920] hover:underline dark:text-emerald-400"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Permissões
                            </button>
                            {!isRoot &&
                              (confirmDeleteUserEmail === row.email ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteUserRow(row)}
                                    className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-red-700"
                                  >
                                    Confirmar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteUserEmail(null)}
                                    className="text-[11px] text-slate-500 hover:underline"
                                  >
                                    Cancelar
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteUserEmail(row.email)}
                                  className="inline-flex items-center gap-1 text-xs text-red-600 hover:underline"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  Excluir
                                </button>
                              ))}
                          </div>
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
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500">
              Se alguma loja duplicou na importação, use <strong>Unificar / Mesclar</strong> para transferir notas e vendas antes de excluir a duplicata.
            </p>
            <button
              type="button"
              onClick={() => (onOpenStoreModal ? onOpenStoreModal() : openStoreEditor())}
              className="inline-flex items-center gap-2 rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white hover:bg-[#122B18]"
            >
              <Plus className="h-4 w-4" />
              Nova Loja
            </button>
          </div>

          {storeFeedback && (
            <div
              className={`flex items-center justify-between gap-3 rounded-xl border p-3.5 text-xs ${
                storeFeedback.type === 'success'
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200'
                  : 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/50 dark:text-red-200'
              }`}
            >
              <span>{storeFeedback.text}</span>
              <button
                type="button"
                onClick={() => setStoreFeedback(null)}
                className="opacity-70 hover:opacity-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            {stores.map((store) => {
              const invCount = snapshot.invoices.filter((i) => i.storeId === store.id).length;
              const salesCount = snapshot.monthlySales.filter((m) => m.storeId === store.id).length;
              const opsCount =
                snapshot.tasks.filter((t) => t.storeId === store.id).length +
                snapshot.payments.filter((p) => p.storeId === store.id).length +
                snapshot.inventoryItems.filter((it) => it.storeId === store.id).length;
              const otherStores = stores.filter((s) => s.id !== store.id);
              const isBusy = storeBusyId === store.id;

              return (
                <div
                  key={store.id}
                  className="flex flex-col justify-between rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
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
                      ID: <span className="font-mono">{store.id}</span> · {store.city} · Tipo: {store.type} · Meta CMV: {store.cmvTargetPct}%
                    </p>
                    <p className="mt-1.5 font-mono text-[11px] text-slate-500">
                      Registros vinculados: Notas ({invCount}) · Faturamento ({salesCount}) · Operação ({opsCount})
                    </p>
                    {store.description && (
                      <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
                        {store.description}
                      </p>
                    )}

                    {mergingStoreId === store.id && otherStores.length > 0 && (
                      <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs dark:border-amber-900/60 dark:bg-amber-950/30">
                        <p className="font-semibold text-amber-900 dark:text-amber-200">
                          Transferir todos os dados de "{store.name}" para:
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <select
                            value={mergeTargetStoreId}
                            onChange={(e) => setMergeTargetStoreId(e.target.value)}
                            className="flex-1 rounded border border-[#E2E7E2] bg-white px-2.5 py-1.5 text-xs dark:border-[#223125] dark:bg-[#0B120D]"
                          >
                            {otherStores.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.name} ({opt.id})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={isBusy || !mergeTargetStoreId}
                            onClick={() => handleMergeStore(store)}
                            className="rounded bg-[#193920] px-3 py-1.5 font-semibold text-white hover:bg-[#122B18] disabled:opacity-50"
                          >
                            {isBusy ? 'Unificando...' : 'Confirmar Mesclagem'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMergingStoreId(null);
                              setMergeTargetStoreId('');
                            }}
                            className="px-2 py-1 text-slate-600 hover:underline dark:text-slate-300"
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-end gap-3 border-t border-[#E2E7E2] pt-3 dark:border-[#223125]">
                    {otherStores.length > 0 && mergingStoreId !== store.id && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setConfirmDeleteStoreId(null);
                          setMergingStoreId(store.id);
                          setMergeTargetStoreId(otherStores[0]?.id || '');
                        }}
                        className="text-xs font-medium text-amber-700 hover:underline dark:text-amber-400"
                      >
                        Unificar / Mesclar Duplicata
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => (onOpenStoreModal ? onOpenStoreModal(store) : openStoreEditor(store))}
                      className="text-xs font-semibold text-[#193920] hover:underline dark:text-emerald-400"
                    >
                      Editar Loja
                    </button>
                    {confirmDeleteStoreId === store.id ? (
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleDeleteStore(store)}
                          className="rounded bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                        >
                          {isBusy ? 'Excluindo...' : 'Confirmar Exclusão'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteStoreId(null)}
                          className="text-xs text-slate-500 hover:underline"
                        >
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setMergingStoreId(null);
                          setConfirmDeleteStoreId(store.id);
                        }}
                        className="inline-flex items-center gap-1 text-xs text-red-600 hover:underline"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Excluir
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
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

          {/* GUIA DO NOVO PROJETO FIREBASE */}
          <div className="rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[#193920] dark:text-emerald-400">
                  Projeto conectado · {firebaseConfig.projectId}
                </p>
                <h3 className="mt-1 font-display text-base font-bold">
                  Checklist Rápido do Firebase Console ({firebaseConfig.projectId})
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Execute estes 3 passos uma única vez no console do novo projeto para liberar login, gravação e importação:
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleCopyRules}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#122B18] whitespace-nowrap shrink-0"
                >
                  {copiedRules ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedRules ? 'Regras Copiadas!' : 'Copiar Regras (firestore.rules)'}
                </button>
                {currentHostname && (
                  <button
                    type="button"
                    onClick={handleCopyDomain}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] px-3 py-2 text-xs font-medium hover:bg-[#F6F8F6] dark:border-[#223125] dark:hover:bg-[#0B120D] whitespace-nowrap shrink-0"
                  >
                    {copiedDomain ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedDomain ? 'Domínio Copiado!' : `Copiar Domínio (${currentHostname})`}
                  </button>
                )}
              </div>
            </div>

            <div className="mt-4 grid gap-3 text-xs text-slate-600 md:grid-cols-3 dark:text-slate-300">
              <div className="rounded-lg border border-[#E2E7E2] p-3.5 dark:border-[#223125]">
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  01. Firestore Database
                </p>
                <p className="mt-1 leading-relaxed text-slate-500">
                  Crie o banco padrão <span className="font-mono">(default)</span> e cole as regras copiadas acima na aba <strong>Regras (Rules)</strong>.
                </p>
              </div>
              <div className="rounded-lg border border-[#E2E7E2] p-3.5 dark:border-[#223125]">
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  02. Authentication
                </p>
                <p className="mt-1 leading-relaxed text-slate-500">
                  Em <strong>Sign-in method</strong>, ative os provedores <strong>Google</strong> e <strong>E-mail/senha</strong>.
                </p>
              </div>
              <div className="rounded-lg border border-[#E2E7E2] p-3.5 dark:border-[#223125]">
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  03. Domínios &amp; Equipe
                </p>
                <p className="mt-1 leading-relaxed text-slate-500">
                  Adicione o domínio de acesso em <strong>Authorized domains</strong>. Após importar o JSON, defina a senha dos usuários que não usam Google.
                </p>
              </div>
            </div>
          </div>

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
              multiple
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
                const dropped = e.dataTransfer.files
                  ? Array.from(e.dataTransfer.files)
                  : [];
                if (dropped.length > 0) await handleInspectBackupFiles(dropped);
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
                  ? 'Analisando estrutura dos arquivos...'
                  : 'Arraste 1 ou vários arquivos .JSON, .XLSX, .XLS ou .CSV aqui (ou clique para selecionar todos juntos)'}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                Detecção automática de coleções, unificação automática de lojas pelo nome e pré-visualização antes de gravar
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
              Lê em modo somente leitura as coleções dos sistemas legados e
              grava sem duplicidade neste novo banco unificado. Se o banco
              anterior exigir login Google (<span className="font-mono">tiago.rodrigues2933@gmail.com</span>),
              use <strong>Conectar Google &amp; Migrar</strong>.
            </p>

            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {LEGACY_FIREBASE_SOURCES.map((src) => {
                const connectedEmail =
                  legacyConnectedEmails[src.id] || getLegacySignedInEmail(src);
                return (
                  <div
                    key={src.id}
                    className="flex flex-col justify-between gap-3 rounded-lg border border-[#E2E7E2] p-4 dark:border-[#223125]"
                  >
                    <div>
                      <p className="text-sm font-semibold">{src.label}</p>
                      <p className="text-xs text-slate-500">{src.description}</p>
                      {connectedEmail && (
                        <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                          Google conectado: {connectedEmail}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={migratingId !== null}
                        onClick={() => handleRunLegacyMigration(src)}
                        className="rounded-lg bg-[#193920] px-3 py-2 text-xs font-semibold text-white hover:bg-[#122B18] disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        {migratingId === src.id ? 'Migrando...' : 'Migrar Agora'}
                      </button>
                      <button
                        type="button"
                        disabled={migratingId !== null}
                        onClick={() => handleConnectLegacyGoogle(src)}
                        className="rounded-lg border border-[#E2E7E2] px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-[#F6F8F6] disabled:opacity-50 dark:border-[#223125] dark:text-slate-200 dark:hover:bg-[#0B120D] whitespace-nowrap shrink-0"
                      >
                        {migratingId === `auth_${src.id}`
                          ? 'Conectando...'
                          : 'Conectar Google & Migrar'}
                      </button>
                    </div>
                  </div>
                );
              })}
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

          <div className="rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[#193920] dark:text-emerald-400">
                  Passo a passo guiado · Firebase Console + VS Code
                </p>
                <h3 className="mt-1 font-display text-base font-bold">
                  4. Extrair JSON Completo dos Projetos Firebase Antigos
                </h3>
                <p className="mt-1 max-w-2xl text-xs text-slate-500">
                  Baixe a chave privada de leitura em cada projeto antigo abaixo, salve em uma pasta no seu computador com o arquivo <span className="font-mono">extrair-firebase.mjs</span> e rode o comando no terminal do VS Code. O script lê todos os bancos automaticamente (inclusive bancos AI Studio) e gera os arquivos <span className="font-mono">backup-*.json</span> para você arrastar no bloco 1 acima.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleCopyExtractorScript}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#122B18] whitespace-nowrap shrink-0"
                >
                  {copiedExtractorScript ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedExtractorScript
                    ? 'Script Copiado!'
                    : 'Copiar Script Extrator (extrair-firebase.mjs)'}
                </button>
                <button
                  type="button"
                  onClick={handleCopyExtractorCmd}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-200 whitespace-nowrap shrink-0"
                >
                  {copiedExtractorCmd ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Terminal className="h-3.5 w-3.5" />
                  )}
                  {copiedExtractorCmd ? 'Comando Copiado!' : 'Copiar Comando Terminal'}
                </button>
              </div>
            </div>

            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {[
                {
                  projectId: 'coastal-plate-llxdt',
                  title: 'Projeto 1 · coastal-plate-llxdt (3 bancos juntos)',
                  detail: 'Exporta de uma vez: Crepelocks-CMV (Precificação), NOTAS-WEB AI Studio e Ambiente Anterior AI Studio.',
                },
                {
                  projectId: 'executivo-crepelocks',
                  title: 'Projeto 2 · executivo-crepelocks',
                  detail: 'Exporta Gestão Crepelocks (Rede Executiva): lojas, faturamento mensal e insumos.',
                },
                {
                  projectId: 'stockcrepelocks',
                  title: 'Projeto 3 · stockcrepelocks',
                  detail: 'Exporta NOTAS-WEB Produção (crepelocks-boletos): notas fiscais, boletos e vendas.',
                },
                {
                  projectId: 'tarefas-crepelocks',
                  title: 'Projeto 4 · tarefas-crepelocks',
                  detail: 'Exporta Gestão Urca: checklist, pagamentos, inventário mensal e valoração de estoque.',
                },
              ].map((proj) => (
                <div
                  key={proj.projectId}
                  className="flex items-start justify-between gap-3 rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] p-3.5 dark:border-[#223125] dark:bg-[#0B120D]"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 dark:text-white">
                      {proj.title}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">{proj.detail}</p>
                  </div>
                  <a
                    href={`https://console.firebase.google.com/project/${proj.projectId}/settings/serviceaccounts/adminsdk`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#193920] hover:bg-emerald-50 dark:border-[#223125] dark:bg-[#121C14] dark:text-emerald-400 whitespace-nowrap shrink-0"
                  >
                    Contas de Serviço
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              ))}
            </div>

            <div className="mt-4 grid gap-3 text-xs md:grid-cols-4">
              <div className="rounded-lg border border-[#E2E7E2] p-3 dark:border-[#223125]">
                <p className="font-semibold text-slate-900 dark:text-white">
                  Passo 1 · Baixar chave
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Clique em <strong>Contas de Serviço</strong> no projeto antigo e depois em <strong>Gerar nova chave privada</strong>.
                </p>
              </div>
              <div className="rounded-lg border border-[#E2E7E2] p-3 dark:border-[#223125]">
                <p className="font-semibold text-slate-900 dark:text-white">
                  Passo 2 · Criar script
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Coloque o arquivo da chave numa pasta no VS Code, crie <span className="font-mono">extrair-firebase.mjs</span> e cole o script copiado acima.
                </p>
              </div>
              <div className="rounded-lg border border-[#E2E7E2] p-3 dark:border-[#223125]">
                <p className="font-semibold text-slate-900 dark:text-white">
                  Passo 3 · Gerar JSONs
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  No terminal do VS Code rode: <span className="font-mono break-all">{firebaseExtractorCmd}</span>
                </p>
              </div>
              <div className="rounded-lg border border-[#E2E7E2] p-3 dark:border-[#223125]">
                <p className="font-semibold text-slate-900 dark:text-white">
                  Passo 4 · Importar &amp; Re-sincronizar
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Selecione todos os <span className="font-mono">backup-*.json</span> juntos no Importador acima. Sempre que houver alterações nos sites antigos, basta rodar <span className="font-mono">node extrair-firebase.mjs</span> e reimportar.
                </p>
              </div>
            </div>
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
                {editingUserRow ? 'Editar Usuário & Permissões' : 'Cadastrar Usuário & Senha'}
              </h3>
              <button type="button" onClick={() => setShowUserModal(false)}>
                <X className="h-5 w-5" />
              </button>
            </div>

            {uModalError && (
              <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{uModalError}</span>
              </div>
            )}

            <div className="mt-5 space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium">E-mail de Acesso</label>
                  <input
                    type="email"
                    required
                    readOnly={Boolean(editingUserRow?.uid)}
                    value={uEmail}
                    onChange={(e) => setUEmail(e.target.value)}
                    placeholder="franqueado@crepelocks.com.br"
                    className={`mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D] ${
                      editingUserRow?.uid ? 'cursor-not-allowed opacity-70' : ''
                    }`}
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

              {!editingUserRow?.uid ? (
                <div className="rounded-xl border border-[#E2E7E2] bg-[#F6F8F6]/60 p-3.5 dark:border-[#223125] dark:bg-[#0B120D]/50">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                      <input
                        type="checkbox"
                        checked={uCreatePasswordLogin}
                        onChange={(e) => setUCreatePasswordLogin(e.target.checked)}
                      />
                      Definir senha de acesso (login por E-mail e Senha)
                    </label>
                    <span className="text-[11px] text-slate-500">
                      Também compatível com login Google
                    </span>
                  </div>

                  {uCreatePasswordLogin && (
                    <div className="mt-3">
                      <label className="block text-xs font-medium">
                        Senha Inicial (mínimo 6 caracteres)
                      </label>
                      <div className="relative mt-1">
                        <input
                          type={uShowPassword ? 'text' : 'password'}
                          required={uCreatePasswordLogin}
                          minLength={6}
                          value={uPassword}
                          onChange={(e) => setUPassword(e.target.value)}
                          placeholder="Digite a senha para este usuário"
                          className="w-full rounded-lg border border-[#E2E7E2] bg-white py-2 pl-3 pr-10 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                        />
                        <button
                          type="button"
                          onClick={() => setUShowPassword((prev) => !prev)}
                          aria-label={uShowPassword ? 'Ocultar senha' : 'Mostrar senha'}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                        >
                          {uShowPassword ? (
                            <EyeOff className="h-4 w-4" />
                          ) : (
                            <Eye className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E7E2] bg-[#F6F8F6]/60 p-3.5 text-xs dark:border-[#223125] dark:bg-[#0B120D]/50">
                  <div>
                    <p className="font-semibold text-slate-800 dark:text-slate-100">
                      Conta de acesso já provisionada
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Para alterar a senha deste usuário com segurança, envie um link de redefinição para o e-mail cadastrado.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={resettingEmail === normalizeEmail(uEmail)}
                    onClick={() => handleSendPasswordReset(uEmail)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-white px-3 py-1.5 text-xs font-semibold text-[#193920] hover:bg-[#EBF3EC] disabled:opacity-50 dark:border-[#223125] dark:bg-[#121C14] dark:text-emerald-400"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    {resettingEmail === normalizeEmail(uEmail)
                      ? 'Enviando...'
                      : 'Enviar redefinição de senha'}
                  </button>
                </div>
              )}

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
                disabled={uSaving}
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white hover:bg-[#122B18] disabled:opacity-60"
              >
                {uSaving ? 'Salvando...' : 'Salvar Usuário & Permissões'}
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
