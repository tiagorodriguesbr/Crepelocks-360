import React, { useEffect, useState } from 'react';
import { Building2, CheckCircle2, Trash2, X } from 'lucide-react';
import { notifyAction } from '../lib/actionToast';
import { confirmAction } from '../lib/confirmAction';
import { getFirestoreErrorMessage } from '../lib/firebase';
import { DEFAULT_STORES_SEED } from '../lib/seedCatalogs';
import { commitBatchDocs, deleteDocRecord, upsertDocRecord } from '../lib/unifiedStore';
import type { ModuleId, StoreType, StoreUnit, UserProfile } from '../types/unified';

interface QuickStoreModalProps {
  open: boolean;
  onClose: () => void;
  stores: StoreUnit[];
  initialStore?: StoreUnit | null;
  hasPersistedStores: boolean;
  onStoresPersisted?: () => void;
  currentUser: UserProfile;
  sourceModule?: ModuleId;
  onStoreSaved?: (saved: StoreUnit) => void;
}

function slugifyStoreId(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

export const QuickStoreModal: React.FC<QuickStoreModalProps> = ({
  open,
  onClose,
  stores,
  initialStore,
  hasPersistedStores,
  onStoresPersisted,
  currentUser,
  sourceModule = 'governance',
  onStoreSaved,
}) => {
  const [selectedId, setSelectedId] = useState<string>('__new__');
  const [storeIdInput, setStoreIdInput] = useState('');
  const [name, setName] = useState('');
  const [tag, setTag] = useState('');
  const [city, setCity] = useState('Rio de Janeiro');
  const [type, setType] = useState<StoreType>('filial');
  const [cmvTargetPct, setCmvTargetPct] = useState('28');
  const [active, setActive] = useState(true);
  const [closedYear, setClosedYear] = useState('');
  const [revenueIncluded, setRevenueIncluded] = useState(true);
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState('');

  const applyStoreFields = (store: StoreUnit | null) => {
    setError('');
    setConfirmDelete(false);
    if (!store) {
      setSelectedId('__new__');
      setStoreIdInput('');
      setName('');
      setTag('');
      setCity('Rio de Janeiro');
      setType('filial');
      setCmvTargetPct('28');
      setActive(true);
      setClosedYear('');
      setRevenueIncluded(true);
      setDescription('');
      return;
    }
    setSelectedId(store.id);
    setStoreIdInput(store.id);
    setName(store.name || '');
    setTag(store.tag || '');
    setCity(store.city || 'Rio de Janeiro');
    setType(store.type || 'filial');
    setCmvTargetPct(String(store.cmvTargetPct ?? 28));
    setActive(store.active !== false);
    setClosedYear(store.closedYear ? String(store.closedYear) : '');
    setRevenueIncluded(store.revenueIncluded !== false);
    setDescription(store.description || '');
  };

  useEffect(() => {
    if (!open) return;
    applyStoreFields(initialStore ?? null);
  }, [open, initialStore]);

  if (!open) return null;

  const isEditing = selectedId !== '__new__';

  const handleSelectTarget = (value: string) => {
    if (value === '__new__') {
      applyStoreFields(null);
    } else {
      const found = stores.find((s) => s.id === value) || null;
      applyStoreFields(found);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const cleanName = name.trim().slice(0, 100);
    if (!cleanName) {
      setError('Informe o nome da loja.');
      return;
    }

    const derivedId = isEditing
      ? selectedId
      : slugifyStoreId(storeIdInput.trim() || cleanName);

    if (!derivedId || !/^[a-zA-Z0-9_-]+$/.test(derivedId)) {
      setError('Identificador inválido. Use apenas letras, números, hífen ou underline.');
      return;
    }

    if (!isEditing && stores.some((s) => s.id === derivedId)) {
      setError(`Já existe uma loja com o ID "${derivedId}". Selecione-a acima para editar ou informe outro ID.`);
      return;
    }

    const cleanTag = (
      tag.trim() ||
      cleanName
        .replace(/^loja\s+/i, '')
        .slice(0, 8)
        .toUpperCase()
    ).slice(0, 12);

    const parsedTarget = Number(cmvTargetPct);
    const safeTarget = Number.isFinite(parsedTarget) && parsedTarget > 0 ? parsedTarget : 28;
    const parsedClosedYear =
      !active && closedYear.trim() && /^\d{4}$/.test(closedYear.trim())
        ? Number(closedYear.trim())
        : null;

    const existing = stores.find((s) => s.id === derivedId);
    const now = new Date().toISOString();

    const payload: StoreUnit = {
      id: derivedId,
      name: cleanName,
      tag: cleanTag,
      city: city.trim() || 'Rio de Janeiro',
      type,
      active,
      cmvTargetPct: safeTarget,
      closedYear: parsedClosedYear,
      sortOrder: existing?.sortOrder ?? stores.length + 1,
      revenueIncluded,
      description: description.trim().slice(0, 240),
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    const confirmed = await confirmAction({
      title: isEditing ? 'Salvar alterações da loja' : 'Criar nova loja',
      message: isEditing
        ? `Você deseja mesmo alterar / salvar as alterações em "${cleanName}"?`
        : `Você deseja mesmo cadastrar a loja "${cleanName}"?`,
      detail: `Código ${cleanTag} · Meta CMV ${safeTarget}%`,
      confirmLabel: isEditing ? 'Sim, salvar alterações' : 'Sim, criar loja',
    });
    if (!confirmed) return;

    setSaving(true);
    try {
      if (!hasPersistedStores) {
        await commitBatchDocs(
          'stores',
          DEFAULT_STORES_SEED as unknown as Array<{ id: string } & Record<string, unknown>>,
        );
        onStoresPersisted?.();
      }

      await upsertDocRecord('stores', payload, {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: sourceModule,
        action: isEditing ? 'LOJA_EDITADA' : 'LOJA_CRIADA',
        entityType: 'Loja',
        entityName: payload.name,
        details: `${isEditing ? 'Loja atualizada' : 'Nova loja criada'} (${payload.id} · ${payload.tag})`,
        storeId: payload.id,
      });

      onStoreSaved?.(payload);
      notifyAction(
        isEditing
          ? `Loja "${payload.name}" atualizada com sucesso.`
          : `Loja "${payload.name}" criada e sincronizada com sucesso.`,
      );
      onClose();
    } catch (err) {
      setError(getFirestoreErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!isEditing) return;
    const targetName = stores.find((s) => s.id === selectedId)?.name || name || selectedId;
    const confirmed = await confirmAction({
      variant: 'danger',
      title: 'Excluir loja',
      message: `Você deseja mesmo excluir a loja "${targetName}"?`,
      confirmLabel: 'Sim, excluir',
    });
    if (!confirmed) return;
    setError('');
    setSaving(true);
    try {
      await deleteDocRecord('stores', selectedId, {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: sourceModule,
        action: 'LOJA_REMOVIDA',
        entityType: 'Loja',
        entityName: targetName,
        details: `Loja ${selectedId} excluída pelo modal de lojas`,
        storeId: selectedId,
      });
      setConfirmDelete(false);
      notifyAction(`Loja "${targetName}" excluída com sucesso.`);
      onClose();
    } catch (err) {
      setError(getFirestoreErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-xl rounded-2xl border border-[#E2E7E2] bg-white shadow-2xl dark:border-[#223125] dark:bg-[#121C14]">
        <div className="flex items-center justify-between border-b border-[#E2E7E2] px-5 py-4 dark:border-[#223125]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#EBF3EC] text-[#193920] dark:bg-emerald-950/60 dark:text-emerald-300">
              <Building2 className="h-4 w-4" />
            </div>
            <div>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                {isEditing ? 'Editar Loja da Rede' : 'Nova Loja da Rede'}
              </h3>
              <p className="text-[11px] text-slate-500">
                Sincroniza automaticamente com todas as abas e sistemas do Crepelocks 360
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-[#18261B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4 p-5">
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Ação (Criar Nova ou Editar Existente)
            </label>
            <select
              value={selectedId}
              onChange={(e) => handleSelectTarget(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-[#193920] dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-100"
            >
              <option value="__new__">+ Cadastrar Nova Loja</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  Editar: {s.name} ({s.tag})
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Nome da Loja *
              </label>
              <input
                type="text"
                required
                maxLength={100}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (!isEditing && !storeIdInput) {
                    // keep automatic preview placeholder via slugify
                  }
                }}
                placeholder="Ex: Loja Copacabana"
                className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs outline-none focus:border-[#193920] dark:border-[#223125] dark:bg-[#0B120D]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Sigla / Tag (máx. 12) *
              </label>
              <input
                type="text"
                required
                maxLength={12}
                value={tag}
                onChange={(e) => setTag(e.target.value.toUpperCase().slice(0, 12))}
                placeholder="Ex: COPA-01"
                className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-xs uppercase outline-none focus:border-[#193920] dark:border-[#223125] dark:bg-[#0B120D]"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                ID Técnico (Slug)
              </label>
              <input
                type="text"
                disabled={isEditing}
                value={isEditing ? selectedId : storeIdInput || slugifyStoreId(name)}
                onChange={(e) => setStoreIdInput(slugifyStoreId(e.target.value))}
                placeholder="copacabana"
                className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-slate-50 px-3 py-2 font-mono text-xs text-slate-600 outline-none focus:border-[#193920] disabled:opacity-70 dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-300"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Classificação
              </label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as StoreType)}
                className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs outline-none focus:border-[#193920] dark:border-[#223125] dark:bg-[#0B120D]"
              >
                <option value="matriz">Matriz</option>
                <option value="filial">Filial Própria</option>
                <option value="franquia">Franquia</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Cidade
              </label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Rio de Janeiro"
                className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs outline-none focus:border-[#193920] dark:border-[#223125] dark:bg-[#0B120D]"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Meta CMV (%)
              </label>
              <input
                type="number"
                step="0.5"
                min="1"
                max="100"
                value={cmvTargetPct}
                onChange={(e) => setCmvTargetPct(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-xs outline-none focus:border-[#193920] dark:border-[#223125] dark:bg-[#0B120D]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Status Operacional
              </label>
              <select
                value={active ? 'ativa' : 'encerrada'}
                onChange={(e) => setActive(e.target.value === 'ativa')}
                className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs outline-none focus:border-[#193920] dark:border-[#223125] dark:bg-[#0B120D]"
              >
                <option value="ativa">Ativa</option>
                <option value="encerrada">Encerrada / Inativa</option>
              </select>
            </div>

            {!active ? (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Ano Encerramento
                </label>
                <input
                  type="number"
                  min="2018"
                  max="2099"
                  value={closedYear}
                  onChange={(e) => setClosedYear(e.target.value)}
                  placeholder="2026"
                  className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-xs outline-none focus:border-[#193920] dark:border-[#223125] dark:bg-[#0B120D]"
                />
              </div>
            ) : (
              <div className="flex items-end pb-1">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={revenueIncluded}
                    onChange={(e) => setRevenueIncluded(e.target.checked)}
                    className="h-4 w-4 rounded accent-[#193920]"
                  />
                  Incluir no Faturamento Consolidado
                </label>
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Observação / Descrição (opcional)
            </label>
            <input
              type="text"
              maxLength={240}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ex: Unidade Shopping ou Quiosque"
              className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-xs outline-none focus:border-[#193920] dark:border-[#223125] dark:bg-[#0B120D]"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#E2E7E2] pt-4 dark:border-[#223125]">
            <div>
              {isEditing &&
                (!confirmDelete ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-60 dark:border-red-900/60 dark:text-red-400 dark:hover:bg-red-950/40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Excluir Loja
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleDelete}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {saving ? 'Excluindo...' : 'Confirmar Exclusão'}
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setConfirmDelete(false)}
                      className="rounded-lg border border-[#E2E7E2] px-2.5 py-2 text-xs text-slate-600 hover:bg-slate-50 dark:border-[#223125] dark:text-slate-300"
                    >
                      Voltar
                    </button>
                  </div>
                ))}
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#223125] dark:text-slate-300 dark:hover:bg-[#18261B]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white hover:bg-[#122B18] disabled:opacity-60"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {saving ? 'Salvando...' : isEditing ? 'Salvar Alterações' : 'Criar Loja em Todo Sistema'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
