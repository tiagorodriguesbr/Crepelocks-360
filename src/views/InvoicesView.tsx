import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import {
  AlertTriangle,
  ArrowUpDown,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileSpreadsheet,
  Filter,
  Keyboard,
  Pencil,
  Plus,
  QrCode,
  Search,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { formatBRL } from '../lib/cmvMath';
import { exportRowsToExcel, exportTableToPdf } from '../lib/exportService';
import {
  commitBatchDocs,
  deleteDocRecord,
  upsertDocRecord,
  writeAuditLog,
} from '../lib/unifiedStore';
import { parseInvoicesSpreadsheetPreview } from '../services/legacyMigration';
import type {
  InvoiceRecord,
  InvoiceStatus,
  StoreUnit,
  UserProfile,
} from '../types/unified';
import {
  normalizeBarcode,
  parseScannedBarcode,
  playBeep,
} from '../utils/barcode';

interface InvoicesViewProps {
  stores: StoreUnit[];
  selectedStoreId: string;
  invoices: InvoiceRecord[];
  currentUser: UserProfile;
  canEdit: boolean;
  canAdmin: boolean;
  isFullAdmin?: boolean;
  activeStoreTab?: string;
  onStoreTabChange?: (storeId: string) => void;
  onOpenStoreModal?: (store?: StoreUnit) => void;
}

type ExtendedStatusFilter = 'all' | InvoiceStatus | 'due_today';
type SortField = 'storeId' | 'invoiceCode' | 'supplierName' | 'entryDate' | 'dueDate' | 'amount' | 'status';
type ExcelColKey = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I';

const STATUS_LABELS: Record<InvoiceStatus, string> = {
  a_pagar: 'A PAGAR',
  pago: 'PAGO',
  vencido: 'VENCIDO',
};

function formatBrDate(iso: string): string {
  if (!iso || iso.length < 10) return iso || '-';
  const [y, m, d] = iso.slice(0, 10).split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

export const InvoicesView: React.FC<InvoicesViewProps> = ({
  stores,
  selectedStoreId,
  invoices,
  currentUser,
  canEdit,
  canAdmin,
  isFullAdmin = false,
  activeStoreTab,
  onStoreTabChange,
  onOpenStoreModal,
}) => {
  // Worksheet store tab (synced with sidebar per-store tab and global store selector)
  const [localStoreId, setLocalStoreId] = useState<string>(
    activeStoreTab || (selectedStoreId !== 'all' ? selectedStoreId : stores[0]?.id || 'all'),
  );
  useEffect(() => {
    if (activeStoreTab && activeStoreTab !== localStoreId) {
      setLocalStoreId(activeStoreTab);
    }
  }, [activeStoreTab, localStoreId]);
  useEffect(() => {
    if (selectedStoreId !== 'all') {
      setLocalStoreId(selectedStoreId);
    }
  }, [selectedStoreId]);

  const selectStoreTab = (storeId: string) => {
    setLocalStoreId(storeId);
    onStoreTabChange?.(storeId);
  };

  const [monthFilter, setMonthFilter] = useState<string>('');
  const [dateMode, setDateMode] = useState<'entryDate' | 'dueDate'>('entryDate');
  const [statusFilter, setStatusFilter] = useState<ExtendedStatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);

  // Sorting & Selection
  const [sortField, setSortField] = useState<SortField>('dueDate');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());

  // Excel active cell & inline editing
  const [activeCell, setActiveCell] = useState<{
    rowId: string;
    col: ExcelColKey;
    refLabel: string;
  } | null>(null);
  const [editingCell, setEditingCell] = useState<{
    rowId: string;
    col: ExcelColKey;
  } | null>(null);
  const [formulaText, setFormulaText] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Modals
  const [editingInvoice, setEditingInvoice] = useState<InvoiceRecord | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [showScanner, setShowScanner] = useState(false);
  const [scannerMode, setScannerMode] = useState<'camera' | 'usb'>('camera');
  const [usbScanInput, setUsbScanInput] = useState('');
  const [usbScanWarning, setUsbScanWarning] = useState<string | null>(null);
  const [scannerLaunchModal, setScannerLaunchModal] = useState(false);
  const [scannerError, setScannerError] = useState<string | null>(null);
  const [barcodeFeedback, setBarcodeFeedback] = useState<string | null>(null);
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const [previewRows, setPreviewRows] = useState<InvoiceRecord[] | null>(null);
  const [previewFilename, setPreviewFilename] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Invoice Modal Form
  const [fStoreId, setFStoreId] = useState<string>(stores[0]?.id || 'urca');
  const [fInvoiceCode, setFInvoiceCode] = useState('');
  const [fSupplier, setFSupplier] = useState('');
  const [fCategory, setFCategory] = useState('Insumos');
  const [fEntryDate, setFEntryDate] = useState(new Date().toISOString().slice(0, 10));
  const [fDueDate, setFDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [fAmount, setFAmount] = useState('');
  const [fPaidAmount, setFPaidAmount] = useState('');
  const [fPaidAt, setFPaidAt] = useState(new Date().toISOString().slice(0, 10));
  const [fBarcode, setFBarcode] = useState('');
  const [fStatus, setFStatus] = useState<InvoiceStatus>('a_pagar');
  const [fNotes, setFNotes] = useState('');

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const effectiveStoreFilter = useMemo(() => {
    if (selectedStoreId !== 'all') return selectedStoreId;
    return localStoreId || 'all';
  }, [selectedStoreId, localStoreId]);

  const visibleStores = useMemo(
    () =>
      effectiveStoreFilter === 'all'
        ? stores
        : stores.filter((s) => s.id === effectiveStoreFilter),
    [stores, effectiveStoreFilter],
  );

  const visibleStoreIds = useMemo(
    () => new Set(visibleStores.map((s) => s.id)),
    [visibleStores],
  );

  const storeNameMap = useMemo(
    () => new Map(stores.map((s) => [s.id, s.name])),
    [stores],
  );

  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const rows = invoices
      .filter((inv) => visibleStoreIds.has(inv.storeId))
      .filter((inv) => !monthFilter || (inv[dateMode] || '').startsWith(monthFilter))
      .filter((inv) => {
        if (statusFilter === 'all') return true;
        if (statusFilter === 'due_today') {
          return inv.status !== 'pago' && inv.dueDate === todayIso;
        }
        if (statusFilter === 'vencido') {
          return inv.status === 'vencido' || (inv.status !== 'pago' && inv.dueDate < todayIso);
        }
        return inv.status === statusFilter;
      })
      .filter(
        (inv) =>
          !q ||
          inv.supplierName.toLowerCase().includes(q) ||
          (inv.invoiceCode || '').toLowerCase().includes(q) ||
          (inv.barcode || '').toLowerCase().includes(q) ||
          (storeNameMap.get(inv.storeId) || '').toLowerCase().includes(q),
      );

    rows.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'amount') {
        cmp = (a.amount || 0) - (b.amount || 0);
      } else {
        const av = String(a[sortField] || '');
        const bv = String(b[sortField] || '');
        cmp = av.localeCompare(bv);
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return rows;
  }, [
    invoices,
    visibleStoreIds,
    monthFilter,
    dateMode,
    statusFilter,
    searchQuery,
    todayIso,
    sortField,
    sortDir,
    storeNameMap,
  ]);

  const summary = useMemo(() => {
    let total = 0;
    let open = 0;
    let paid = 0;
    let overdue = 0;
    let dueTodayCount = 0;
    let dueTodayAmount = 0;
    for (const inv of filteredInvoices) {
      total += inv.amount || 0;
      if (inv.status === 'pago') {
        paid += inv.paidAmount ?? inv.amount ?? 0;
      } else {
        if (inv.dueDate === todayIso) {
          dueTodayCount += 1;
          dueTodayAmount += inv.amount || 0;
        }
        if (inv.status === 'vencido' || inv.dueDate < todayIso) {
          overdue += inv.amount || 0;
        } else {
          open += inv.amount || 0;
        }
      }
    }
    const activeMonth = monthFilter || todayIso.slice(0, 7);
    const avgAmount = filteredInvoices.length > 0 ? total / filteredInvoices.length : 0;

    // Cross-Month Intelligence for activeMonth
    const activeMonthEnd = `${activeMonth}-31`;
    const activeMonthStart = `${activeMonth}-01`;
    const boughtBeforeDueThis = invoices
      .filter(
        (inv) =>
          visibleStoreIds.has(inv.storeId) &&
          inv.entryDate < activeMonthStart &&
          inv.dueDate.startsWith(activeMonth),
      )
      .reduce(
        (acc, i) => ({ count: acc.count + 1, amount: acc.amount + (i.amount || 0) }),
        { count: 0, amount: 0 },
      );
    const boughtThisDueLater = invoices
      .filter(
        (inv) =>
          visibleStoreIds.has(inv.storeId) &&
          inv.entryDate.startsWith(activeMonth) &&
          inv.dueDate > activeMonthEnd,
      )
      .reduce(
        (acc, i) => ({ count: acc.count + 1, amount: acc.amount + (i.amount || 0) }),
        { count: 0, amount: 0 },
      );

    return {
      total,
      open,
      paid,
      overdue,
      dueTodayCount,
      dueTodayAmount,
      avgAmount,
      activeMonth,
      boughtBeforeDueThis,
      boughtThisDueLater,
    };
  }, [filteredInvoices, invoices, monthFilter, visibleStoreIds, todayIso]);

  const duplicateMatch = useMemo(() => {
    const clean = normalizeBarcode(fBarcode);
    if (!clean || clean.length < 6) return null;
    return invoices.find(
      (i) => normalizeBarcode(i.barcode) === clean && i.id !== editingInvoice?.id,
    );
  }, [fBarcode, invoices, editingInvoice]);

  const applyBarcodeValue = (raw: string, withSound = false) => {
    const parsed = parseScannedBarcode(raw);
    setFBarcode(parsed.normalized);
    const notes: string[] = [];
    if (parsed.detectedType === 'nfe_key' && parsed.detectedInvoiceCode) {
      if (!fInvoiceCode) setFInvoiceCode(parsed.detectedInvoiceCode);
      notes.push(`NF-e detectada: ${parsed.detectedInvoiceCode}`);
    } else if (parsed.detectedType === 'boleto') {
      if (parsed.detectedAmount && !fAmount) {
        setFAmount(String(parsed.detectedAmount));
        notes.push(`Valor: ${formatBRL(parsed.detectedAmount)}`);
      }
      if (parsed.detectedDueDate) {
        setFDueDate(parsed.detectedDueDate);
        notes.push(`Vencimento: ${parsed.detectedDueDate}`);
      }
    }
    setBarcodeFeedback(notes.length > 0 ? notes.join(' · ') : null);
    const dup = invoices.find(
      (i) =>
        normalizeBarcode(i.barcode) === parsed.normalized &&
        i.id !== editingInvoice?.id,
    );
    if (withSound) {
      playBeep(dup ? 'warning' : 'success');
    }
    return dup || null;
  };

  useEffect(() => {
    if (!showScanner || scannerMode !== 'camera') return;
    const regionId = 'crepelocks-barcode-reader';
    let qr: Html5Qrcode | null = null;
    let active = true;

    const start = async () => {
      try {
        qr = new Html5Qrcode(regionId);
        await qr.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 280, height: 140 } },
          (decoded) => {
            if (!active) return;
            applyBarcodeValue(decoded, true);
            setShowScanner(false);
            if (scannerLaunchModal) {
              setScannerLaunchModal(false);
              setShowModal(true);
            }
          },
          () => {},
        );
      } catch (err) {
        if (active) {
          playBeep('error');
          setScannerError(
            err instanceof Error
              ? err.message
              : 'Câmera indisponível neste dispositivo. Use o Leitor USB/Óptico ou digite manualmente.',
          );
        }
      }
    };

    start();
    return () => {
      active = false;
      if (qr) {
        qr.stop()
          .catch(() => {})
          .finally(() => {
            try {
              qr?.clear();
            } catch {
              // ignore
            }
          });
      }
    };
  }, [showScanner, scannerMode]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir('asc');
    }
  };

  const getCellDisplayString = (inv: InvoiceRecord, col: ExcelColKey): string => {
    switch (col) {
      case 'A':
        return storeNameMap.get(inv.storeId) || inv.storeId;
      case 'B':
        return inv.invoiceCode || '0';
      case 'C':
        return inv.supplierName;
      case 'D':
        return inv.entryDate;
      case 'E':
        return inv.dueDate;
      case 'F':
        return String(inv.amount || 0);
      case 'G':
        return inv.paidAmount !== undefined ? String(inv.paidAmount) : '';
      case 'H':
        return inv.barcode || '';
      case 'I':
        return inv.status;
    }
  };

  const handleSelectCell = (inv: InvoiceRecord, rowIdx: number, col: ExcelColKey) => {
    const refLabel = `${col}${rowIdx + 1}`;
    setActiveCell({ rowId: inv.id, col, refLabel });
    setFormulaText(getCellDisplayString(inv, col));
  };

  const handleStartCellEdit = (inv: InvoiceRecord, rowIdx: number, col: ExcelColKey) => {
    if (!canEdit || col === 'A') return;
    handleSelectCell(inv, rowIdx, col);
    setEditingCell({ rowId: inv.id, col });
  };

  const commitInlineCellEdit = async (inv: InvoiceRecord, col: ExcelColKey, rawVal: string) => {
    setEditingCell(null);
    if (!canEdit || col === 'A') return;
    const val = rawVal.trim();
    const oldVal = getCellDisplayString(inv, col).trim();
    if (val === oldVal) return;

    const updated: InvoiceRecord = { ...inv, updatedAt: new Date().toISOString() };
    if (col === 'B') updated.invoiceCode = val;
    if (col === 'C') {
      if (!val) return;
      updated.supplierName = val;
    }
    if (col === 'D' && /^\d{4}-\d{2}-\d{2}$/.test(val)) updated.entryDate = val;
    if (col === 'E' && /^\d{4}-\d{2}-\d{2}$/.test(val)) updated.dueDate = val;
    if (col === 'F') {
      const parsed = Number(val.replace(',', '.'));
      if (Number.isNaN(parsed)) return;
      updated.amount = parsed;
    }
    if (col === 'G') {
      if (!val) {
        updated.paidAmount = undefined;
      } else {
        const parsed = Number(val.replace(',', '.'));
        if (Number.isNaN(parsed)) return;
        updated.paidAmount = parsed;
        updated.status = 'pago';
        updated.paidAt = updated.paidAt || todayIso;
      }
    }
    if (col === 'H') updated.barcode = normalizeBarcode(val);
    if (col === 'I') {
      const norm = val.toLowerCase();
      if (norm === 'pago') {
        updated.status = 'pago';
        updated.paidAmount = updated.paidAmount ?? updated.amount;
        updated.paidAt = updated.paidAt || todayIso;
      } else if (norm === 'vencido') {
        updated.status = 'vencido';
      } else {
        updated.status = 'a_pagar';
      }
    }

    await upsertDocRecord('invoices', updated, {
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'invoices',
      action: 'CELULA_PLANILHA_EDITADA',
      entityType: 'Nota Fiscal',
      entityName: `${updated.supplierName} (${updated.invoiceCode || 'S/N'})`,
      details: `Edição rápida Excel (${col}): ${oldVal} -> ${val}`,
      storeId: updated.storeId,
    });
  };

  const openNewInvoice = (openCameraFirst = false) => {
    setEditingInvoice(null);
    setFStoreId(
      effectiveStoreFilter === 'all' ? stores[0]?.id || 'urca' : effectiveStoreFilter,
    );
    setFInvoiceCode('');
    setFSupplier('');
    setFCategory('Insumos');
    setFEntryDate(todayIso);
    setFDueDate(todayIso);
    setFAmount('');
    setFPaidAmount('');
    setFPaidAt(todayIso);
    setFBarcode('');
    setFStatus('a_pagar');
    setFNotes('');
    setBarcodeFeedback(null);
    if (openCameraFirst) {
      setScannerError(null);
      setScannerLaunchModal(true);
      setShowScanner(true);
    } else {
      setShowModal(true);
    }
  };

  const openEditInvoice = (inv: InvoiceRecord) => {
    setEditingInvoice(inv);
    setFStoreId(inv.storeId);
    setFInvoiceCode(inv.invoiceCode);
    setFSupplier(inv.supplierName);
    setFCategory(inv.category || 'Insumos');
    setFEntryDate(inv.entryDate);
    setFDueDate(inv.dueDate);
    setFAmount(String(inv.amount));
    setFPaidAmount(
      inv.paidAmount !== undefined ? String(inv.paidAmount) : String(inv.amount),
    );
    setFPaidAt(inv.paidAt || todayIso);
    setFBarcode(inv.barcode || '');
    setFStatus(inv.status);
    setFNotes(inv.notes || '');
    setBarcodeFeedback(null);
    setShowModal(true);
  };

  const handleSaveInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    const now = new Date().toISOString();
    const id =
      editingInvoice?.id ||
      `nf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const amount = Number(fAmount) || 0;
    const paidAmountNum =
      fStatus === 'pago' ? Number(fPaidAmount || fAmount) || amount : undefined;

    const record: InvoiceRecord = {
      id,
      storeId: fStoreId,
      invoiceCode: fInvoiceCode.trim(),
      supplierName: fSupplier.trim(),
      category: fCategory,
      entryDate: fEntryDate,
      dueDate: fDueDate,
      amount,
      paidAmount: paidAmountNum,
      paidAt: fStatus === 'pago' ? fPaidAt || todayIso : undefined,
      barcode: normalizeBarcode(fBarcode),
      status: fStatus,
      notes: fNotes.trim() || undefined,
      createdAt: editingInvoice?.createdAt || now,
      updatedAt: now,
      createdBy: editingInvoice?.createdBy || currentUser.email,
    };

    await upsertDocRecord('invoices', record, {
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'invoices',
      action: editingInvoice ? 'NOTA_EDITADA' : 'NOTA_LANCADA',
      entityType: 'Nota Fiscal',
      entityName: `${record.supplierName} (${record.invoiceCode || 'S/N'})`,
      details: `Valor: ${formatBRL(record.amount)} | Status: ${STATUS_LABELS[record.status]}`,
      storeId: record.storeId,
    });
    setShowModal(false);
  };

  const handleQuickPay = async (inv: InvoiceRecord) => {
    const now = new Date().toISOString();
    await upsertDocRecord(
      'invoices',
      {
        ...inv,
        status: 'pago',
        paidAmount: inv.amount,
        paidAt: todayIso,
        updatedAt: now,
      },
      {
        actorEmail: currentUser.email,
        actorName: currentUser.name,
        module: 'invoices',
        action: 'NOTA_PAGA',
        entityType: 'Nota Fiscal',
        entityName: `${inv.supplierName} (${inv.invoiceCode || 'S/N'})`,
        details: `Baixa de pagamento: ${formatBRL(inv.amount)}`,
        storeId: inv.storeId,
      },
    );
  };

  const handleBulkPayChecked = async () => {
    if (!canEdit || checkedIds.size === 0) return;
    const now = new Date().toISOString();
    const toUpdate = filteredInvoices
      .filter((inv) => checkedIds.has(inv.id) && inv.status !== 'pago')
      .map((inv) => ({
        ...inv,
        status: 'pago' as const,
        paidAmount: inv.amount,
        paidAt: todayIso,
        updatedAt: now,
      }));
    if (toUpdate.length === 0) return;
    await commitBatchDocs(
      'invoices',
      toUpdate as unknown as Array<{ id: string } & Record<string, unknown>>,
    );
    await writeAuditLog({
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'invoices',
      action: 'BAIXA_LOTE_NOTAS',
      entityType: 'Notas Fiscais',
      entityName: `${toUpdate.length} notas`,
      details: `Baixa em lote de ${toUpdate.length} notas fiscais.`,
    });
    setCheckedIds(new Set());
    setImportFeedback(`${toUpdate.length} nota(s) marcada(s) como PAGO em lote.`);
  };

  const handleDelete = async (inv: InvoiceRecord) => {
    await deleteDocRecord('invoices', inv.id, {
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'invoices',
      action: 'NOTA_EXCLUIDA',
      entityType: 'Nota Fiscal',
      entityName: `${inv.supplierName} (${inv.invoiceCode || 'S/N'})`,
      details: `Exclusão de nota no valor de ${formatBRL(inv.amount)}`,
      storeId: inv.storeId,
    });
  };

  const handleCopyBarcode = async (inv: InvoiceRecord) => {
    if (!inv.barcode) return;
    try {
      await navigator.clipboard.writeText(inv.barcode);
      setCopiedId(inv.id);
      setTimeout(() => setCopiedId((prev) => (prev === inv.id ? null : prev)), 1800);
    } catch {
      // ignore clipboard restriction
    }
  };

  const handleFileSelectedForPreview = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf);
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
    const defaultStore =
      effectiveStoreFilter === 'all' ? stores[0]?.id || 'urca' : effectiveStoreFilter;
    const parsed = parseInvoicesSpreadsheetPreview(
      rawRows,
      defaultStore,
      currentUser.email,
    );
    setPreviewRows(parsed);
    setPreviewFilename(file.name);
    e.target.value = '';
  };

  const handleConfirmExcelImport = async () => {
    if (!previewRows || previewRows.length === 0) return;
    const count = await commitBatchDocs(
      'invoices',
      previewRows as unknown as Array<{ id: string } & Record<string, unknown>>,
    );
    await writeAuditLog({
      actorEmail: currentUser.email,
      actorName: currentUser.name,
      module: 'invoices',
      action: 'IMPORTACAO_PLANILHA_NOTAS',
      entityType: 'Notas Fiscais',
      entityName: previewFilename,
      details: `${count} notas importadas via pré-visualização Excel.`,
    });
    setImportFeedback(`${count} notas fiscais importadas de "${previewFilename}".`);
    setPreviewRows(null);
    setPreviewFilename('');
  };

  const shiftYearMonth = (ym: string, delta: number): string => {
    const base = ym || new Date().toISOString().slice(0, 7);
    const [y, m] = base.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };

  const handleUsbBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!usbScanInput.trim()) return;
    const dup = applyBarcodeValue(usbScanInput, true);
    if (dup) {
      setUsbScanWarning(
        `Atenção: Código já lançado em ${storeNameMap.get(dup.storeId) || dup.storeId} (${dup.supplierName} · ${formatBRL(dup.amount)}).`,
      );
    } else {
      setUsbScanWarning(null);
      setShowScanner(false);
      if (scannerLaunchModal) {
        setScannerLaunchModal(false);
        setShowModal(true);
      }
    }
    setUsbScanInput('');
  };

  const activeRowObj = useMemo(
    () => (activeCell ? filteredInvoices.find((i) => i.id === activeCell.rowId) : null),
    [activeCell, filteredInvoices],
  );

  const allChecked =
    filteredInvoices.length > 0 &&
    filteredInvoices.every((inv) => checkedIds.has(inv.id));

  return (
    <div className="space-y-4">
      {/* Top Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
            Contas a Pagar · Planilha Fiscal &amp; Boletos
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Planilha estilo Excel separada por loja com Dual Scanner, vencimentos, cross-month e prevenção de duplicatas
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isFullAdmin && onOpenStoreModal && (
            <>
              {effectiveStoreFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => {
                    const current = stores.find((s) => s.id === effectiveStoreFilter);
                    onOpenStoreModal(current);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#223125] dark:bg-[#121C14] dark:text-slate-200 whitespace-nowrap shrink-0"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Editar Loja
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenStoreModal()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#122B18] whitespace-nowrap shrink-0"
              >
                <Building2 className="h-3.5 w-3.5" />
                + Nova Loja
              </button>
            </>
          )}
        </div>
      </div>

      {importFeedback && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">
          <span>{importFeedback}</span>
          <button type="button" onClick={() => setImportFeedback(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* ===================== PLANILHA FISCAL EXCEL MODE ===================== */}
      <div className="space-y-3">
        {/* Top Store Switcher Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#1E3B25] bg-[#122618] px-3.5 py-2 text-xs text-white">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 font-semibold uppercase tracking-wider text-emerald-200/80">
              ALTERNAR LOJA:
            </span>
            {stores.map((s) => {
              const active = effectiveStoreFilter === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  disabled={selectedStoreId !== 'all'}
                  onClick={() => selectStoreTab(s.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition whitespace-nowrap ${
                    active
                      ? 'bg-[#1F6F3D] text-white ring-1 ring-emerald-400/50'
                      : 'bg-white/10 text-slate-200 hover:bg-white/20 disabled:opacity-60'
                  }`}
                >
                  {s.name}
                </button>
              );
            })}
            <button
              type="button"
              disabled={selectedStoreId !== 'all'}
              onClick={() => selectStoreTab('all')}
              className={`rounded-lg px-3 py-1 text-xs font-medium transition whitespace-nowrap ${
                effectiveStoreFilter === 'all'
                  ? 'bg-[#1F6F3D] text-white ring-1 ring-emerald-400/50'
                  : 'bg-white/10 text-slate-200 hover:bg-white/20 disabled:opacity-60'
              }`}
            >
              Todas as Lojas ({filteredInvoices.length})
            </button>
            {isFullAdmin && onOpenStoreModal && (
              <button
                type="button"
                onClick={() => onOpenStoreModal()}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600/80 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-500 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Nova Loja
              </button>
            )}
          </div>
          <span className="text-[11px] text-emerald-200">
            Visualizando:{' '}
            <strong className="text-white">
              {effectiveStoreFilter === 'all'
                ? 'Todas as Lojas'
                : storeNameMap.get(effectiveStoreFilter) || effectiveStoreFilter}
            </strong>
          </span>
        </div>

          {/* Month Navigation + Dual-Month Mode + 5 Interactive KPI Cards (ExcelTopCards) */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E7E2] bg-white px-3.5 py-2.5 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setMonthFilter(shiftYearMonth(monthFilter, -1))}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E2E7E2] px-2.5 py-1 text-xs font-medium hover:bg-[#F6F8F6] dark:border-[#223125] dark:hover:bg-[#18261B]"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Mês Anterior
              </button>
              <input
                type="month"
                value={monthFilter}
                onChange={(e) => setMonthFilter(e.target.value)}
                className="rounded-lg border border-[#E2E7E2] bg-white px-2.5 py-1 font-mono text-xs dark:border-[#223125] dark:bg-[#0B120D]"
              />
              <button
                type="button"
                onClick={() => setMonthFilter(shiftYearMonth(monthFilter, 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E2E7E2] px-2.5 py-1 text-xs font-medium hover:bg-[#F6F8F6] dark:border-[#223125] dark:hover:bg-[#18261B]"
              >
                Próximo Mês
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              {monthFilter && (
                <button
                  type="button"
                  onClick={() => setMonthFilter('')}
                  className="rounded-lg bg-[#F6F8F6] px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 dark:bg-[#0B120D] dark:text-slate-300"
                >
                  Todos os Meses
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] p-0.5 text-xs dark:border-[#223125] dark:bg-[#0B120D]">
              <button
                type="button"
                onClick={() => setDateMode('entryDate')}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  dateMode === 'entryDate'
                    ? 'bg-[#193920] text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Mês de Entrada
              </button>
              <button
                type="button"
                onClick={() => setDateMode('dueDate')}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  dateMode === 'dueDate'
                    ? 'bg-[#193920] text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Mês de Vencimento
              </button>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`rounded-xl border p-3.5 text-left transition ${
                statusFilter === 'all'
                  ? 'border-[#193920] bg-[#EBF3EC]/60 dark:border-emerald-500 dark:bg-emerald-950/30'
                  : 'border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]'
              }`}
            >
              <p className="text-[11px] font-medium text-slate-500">
                Total ({dateMode === 'entryDate' ? 'Entrada' : 'Venc.'})
              </p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {formatBRL(summary.total)}
              </p>
              <p className="text-[11px] text-slate-500">{filteredInvoices.length} notas</p>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter('a_pagar')}
              className={`rounded-xl border p-3.5 text-left transition ${
                statusFilter === 'a_pagar'
                  ? 'border-amber-600 bg-amber-50/70 dark:border-amber-500 dark:bg-amber-950/30'
                  : 'border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]'
              }`}
            >
              <p className="text-[11px] font-medium text-slate-500">A Pagar (Em Aberto)</p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-amber-700 dark:text-amber-400">
                {formatBRL(summary.open)}
              </p>
              <p className="text-[11px] text-slate-500">
                Hoje: {summary.dueTodayCount} ({formatBRL(summary.dueTodayAmount)})
              </p>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter('vencido')}
              className={`rounded-xl border p-3.5 text-left transition ${
                statusFilter === 'vencido'
                  ? 'border-red-600 bg-red-50/70 dark:border-red-500 dark:bg-red-950/30'
                  : 'border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]'
              }`}
            >
              <p className="text-[11px] font-medium text-slate-500">Vencidos / Atraso</p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-red-600 dark:text-red-400">
                {formatBRL(summary.overdue)}
              </p>
              <p className="text-[11px] text-slate-500">Clique para filtrar</p>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter('pago')}
              className={`rounded-xl border p-3.5 text-left transition ${
                statusFilter === 'pago'
                  ? 'border-emerald-600 bg-emerald-50/70 dark:border-emerald-500 dark:bg-emerald-950/30'
                  : 'border-[#E2E7E2] bg-white dark:border-[#223125] dark:bg-[#121C14]'
              }`}
            >
              <p className="text-[11px] font-medium text-slate-500">Pagos / Quitados</p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatBRL(summary.paid)}
              </p>
              <p className="text-[11px] text-slate-500">Baixados na rede</p>
            </button>

            <div className="rounded-xl border border-[#E2E7E2] bg-white p-3.5 text-left dark:border-[#223125] dark:bg-[#121C14]">
              <p className="text-[11px] font-medium text-slate-500">
                Cross-Month ({summary.activeMonth})
              </p>
              <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300">
                Antes → vencem aqui:{' '}
                <strong className="font-mono">{formatBRL(summary.boughtBeforeDueThis.amount)}</strong>{' '}
                ({summary.boughtBeforeDueThis.count})
              </p>
              <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                Deste mês → próx.:{' '}
                <strong className="font-mono">{formatBRL(summary.boughtThisDueLater.amount)}</strong>{' '}
                ({summary.boughtThisDueLater.count})
              </p>
            </div>
          </div>

          {/* Excel Sheet Container */}
          <div className="overflow-hidden rounded-xl border border-[#D4DCD4] bg-white shadow-sm dark:border-[#223125] dark:bg-[#121C14]">
            {/* Dark Green Header Banner (PLANILHA FISCAL MULTILOJAS · EXCEL MODE) */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-[#193920] px-4 py-3 text-white">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/15">
                  <Table2 className="h-5 w-5 text-emerald-200" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-display text-sm font-bold tracking-wide uppercase">
                      PLANILHA FISCAL MULTILOJAS
                    </h3>
                    <span className="rounded bg-emerald-500/30 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-100">
                      EXCEL MODE
                    </span>
                  </div>
                  <p className="text-[11px] text-emerald-100/80">
                    Controle de Notas Fiscais e Boletos com Prevenção de Duplicatas ·{' '}
                    Em aberto: <strong className="font-mono">{formatBRL(summary.open + summary.overdue)}</strong> ·{' '}
                    Pago: <strong className="font-mono">{formatBRL(summary.paid)}</strong>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canEdit && (
                  <>
                    <button
                      type="button"
                      onClick={() => openNewInvoice(true)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/20 whitespace-nowrap"
                    >
                      <QrCode className="h-3.5 w-3.5" />
                      Leitora de Código
                    </button>
                    <button
                      type="button"
                      onClick={() => openNewInvoice(false)}
                      className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-600 whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Inserir Nota
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      onChange={handleFileSelectedForPreview}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#2E7D32] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#256628] whitespace-nowrap"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      Importar do Excel
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() =>
                    exportTableToPdf(
                      `Planilha Fiscal (${effectiveStoreFilter === 'all' ? 'Consolidado' : storeNameMap.get(effectiveStoreFilter)})`,
                      `Total: ${formatBRL(summary.total)} | ${filteredInvoices.length} registros`,
                      ['Loja', 'NF', 'Fornecedor', 'Entrada', 'Venc.', 'Valor', 'Status'],
                      filteredInvoices.map((i) => [
                        storeNameMap.get(i.storeId) || i.storeId,
                        i.invoiceCode || '0',
                        i.supplierName,
                        formatBrDate(i.entryDate),
                        formatBrDate(i.dueDate),
                        formatBRL(i.amount),
                        STATUS_LABELS[i.status],
                      ]),
                      `crepelocks-360-notas-${monthFilter || 'geral'}`,
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#C62828] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#B71C1C] whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  Exportar PDF
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToExcel(
                      'Planilha Fiscal',
                      `crepelocks-360-notas-${monthFilter || 'geral'}`,
                      filteredInvoices.map((i) => ({
                        Loja: storeNameMap.get(i.storeId) || i.storeId,
                        CodigoNF: i.invoiceCode || '0',
                        Fornecedor: i.supplierName,
                        Categoria: i.category,
                        DataEntrada: formatBrDate(i.entryDate),
                        Vencimento: formatBrDate(i.dueDate),
                        Valor: i.amount,
                        ValorPago: i.paidAmount ?? '',
                        CodigoBarras: i.barcode,
                        Status: STATUS_LABELS[i.status],
                      })),
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#14532D] px-3 py-1.5 text-xs font-semibold text-white ring-1 ring-white/25 hover:bg-[#0F3F22] whitespace-nowrap"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  CSV Excel
                </button>
              </div>
            </div>

            {/* Excel Formula Bar (fx) + Search + Filter Toggle */}
            <div className="flex flex-wrap items-center gap-2 border-b border-[#E2E7E2] bg-[#F8FAF8] px-3 py-2 dark:border-[#223125] dark:bg-[#0F1711]">
              <div className="flex items-center gap-1.5 rounded border border-[#D4DCD4] bg-white px-2.5 py-1 font-mono text-xs font-bold text-slate-600 dark:border-[#223125] dark:bg-[#121C14] dark:text-slate-300">
                {activeCell ? activeCell.refLabel : 'A1'}
              </div>
              <div className="flex flex-1 items-center gap-2 rounded border border-[#D4DCD4] bg-white px-2.5 py-1 dark:border-[#223125] dark:bg-[#121C14]">
                <span className="font-serif text-xs italic font-bold text-slate-400">
                  fx
                </span>
                <input
                  type="text"
                  value={formulaText}
                  disabled={!canEdit || !activeRowObj || activeCell?.col === 'A'}
                  onChange={(e) => setFormulaText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && activeRowObj && activeCell) {
                      e.preventDefault();
                      commitInlineCellEdit(activeRowObj, activeCell.col, formulaText);
                    }
                  }}
                  onBlur={() => {
                    if (activeRowObj && activeCell) {
                      commitInlineCellEdit(activeRowObj, activeCell.col, formulaText);
                    }
                  }}
                  placeholder="Selecione ou edite uma célula com duplo-clique para alterar"
                  className="w-full bg-transparent text-xs text-slate-800 outline-none placeholder:text-slate-400 disabled:opacity-80 dark:text-slate-100"
                />
              </div>
              <div className="relative w-56">
                <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Pesquisar NF, fornecedor, boleto.."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full rounded border border-[#D4DCD4] bg-white py-1.5 pr-2.5 pl-8 text-xs dark:border-[#223125] dark:bg-[#121C14]"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowFilters((f) => !f)}
                className={`inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-medium ${
                  showFilters || monthFilter || statusFilter !== 'all'
                    ? 'border-[#193920] bg-[#193920]/10 text-[#193920] dark:border-emerald-500 dark:text-emerald-300'
                    : 'border-[#D4DCD4] bg-white text-slate-700 dark:border-[#223125] dark:bg-[#121C14] dark:text-slate-300'
                }`}
              >
                <Filter className="h-3.5 w-3.5" />
                Filtros
              </button>
              {canEdit && checkedIds.size > 0 && (
                <button
                  type="button"
                  onClick={handleBulkPayChecked}
                  className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Baixar ({checkedIds.size})
                </button>
              )}
            </div>

            {/* Expandable Filter Strip */}
            {showFilters && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E7E2] bg-[#F1F5F1] px-3 py-2 dark:border-[#223125] dark:bg-[#0B120D]">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={dateMode}
                    onChange={(e) => setDateMode(e.target.value as 'entryDate' | 'dueDate')}
                    className="rounded border border-[#D4DCD4] bg-white px-2.5 py-1 text-xs dark:border-[#223125] dark:bg-[#121C14]"
                  >
                    <option value="entryDate">Mês de Entrada</option>
                    <option value="dueDate">Mês de Vencimento</option>
                  </select>
                  <input
                    type="month"
                    value={monthFilter}
                    onChange={(e) => setMonthFilter(e.target.value)}
                    className="rounded border border-[#D4DCD4] bg-white px-2.5 py-1 font-mono text-xs dark:border-[#223125] dark:bg-[#121C14]"
                  />
                  {monthFilter && (
                    <button
                      type="button"
                      onClick={() => setMonthFilter('')}
                      className="text-xs font-medium text-[#193920] hover:underline dark:text-emerald-400"
                    >
                      Limpar mês
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['all', 'Todas'],
                      ['a_pagar', 'A Pagar'],
                      ['due_today', `Venc. Hoje (${summary.dueTodayCount})`],
                      ['vencido', 'Vencidas'],
                      ['pago', 'Pagas'],
                    ] as const
                  ).map(([st, label]) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={`rounded border px-2.5 py-1 text-xs font-medium ${
                        statusFilter === st
                          ? 'border-[#193920] bg-[#193920] text-white'
                          : 'border-[#D4DCD4] bg-white text-slate-600 dark:border-[#223125] dark:bg-[#121C14] dark:text-slate-300'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Worksheet LOJAS Tab Strip */}
            <div className="flex items-center gap-1.5 overflow-x-auto border-b border-[#E2E7E2] bg-[#EFF3EF] px-3 py-1.5 text-xs dark:border-[#223125] dark:bg-[#0D150F]">
              <span className="mr-1 font-mono text-[10px] font-bold uppercase text-slate-500">
                LOJAS:
              </span>
              {stores.map((s) => {
                const active = effectiveStoreFilter === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    disabled={selectedStoreId !== 'all'}
                    onClick={() => selectStoreTab(s.id)}
                    className={`inline-flex items-center gap-1.5 rounded-t border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition ${
                      active
                        ? 'border-[#D4DCD4] border-b-white bg-white font-semibold text-[#193920] dark:border-[#223125] dark:bg-[#121C14] dark:text-emerald-300'
                        : 'border-transparent text-slate-600 hover:bg-white/60 dark:text-slate-400'
                    }`}
                  >
                    {s.name}
                  </button>
                );
              })}
              <button
                type="button"
                disabled={selectedStoreId !== 'all'}
                onClick={() => selectStoreTab('all')}
                className={`rounded-t border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition ${
                  effectiveStoreFilter === 'all'
                    ? 'border-[#D4DCD4] border-b-white bg-white font-semibold text-[#193920] dark:border-[#223125] dark:bg-[#121C14] dark:text-emerald-300'
                    : 'border-transparent text-slate-600 hover:bg-white/60 dark:text-slate-400'
                }`}
              >
                Todas as Lojas (Consolidado)
              </button>
            </div>

            {/* Excel Data Grid (Columns A..I) */}
            <div className="max-h-[600px] overflow-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 bg-[#F4F6F4] text-[11px] font-bold text-slate-600 dark:bg-[#0B120D] dark:text-slate-300">
                  <tr>
                    <th className="w-10 border-b border-r border-[#D4DCD4] px-2 py-2 text-center font-mono dark:border-[#223125]">
                      #
                    </th>
                    <th className="w-8 border-b border-r border-[#D4DCD4] px-2 py-2 text-center dark:border-[#223125]">
                      <input
                        type="checkbox"
                        checked={allChecked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setCheckedIds(new Set(filteredInvoices.map((i) => i.id)));
                          } else {
                            setCheckedIds(new Set());
                          }
                        }}
                      />
                    </th>
                    {(
                      [
                        ['A', 'Loja', 'storeId', 'left'],
                        ['B', 'Código NF', 'invoiceCode', 'left'],
                        ['C', 'Fornecedor', 'supplierName', 'left'],
                        ['D', 'Data Entrada', 'entryDate', 'center'],
                        ['E', 'Vencimento', 'dueDate', 'center'],
                        ['F', 'Valor (R$)', 'amount', 'right'],
                      ] as Array<[ExcelColKey, string, SortField, 'left' | 'center' | 'right']>
                    ).map(([col, label, sf, align]) => (
                      <th
                        key={col}
                        onClick={() => toggleSort(sf)}
                        className={`cursor-pointer border-b border-r border-[#D4DCD4] px-3 py-1.5 select-none hover:bg-slate-200/60 dark:border-[#223125] dark:hover:bg-[#18261B] text-${align}`}
                      >
                        <div className="text-[10px] font-normal text-slate-400 text-center">
                          {col}
                        </div>
                        <div className="inline-flex items-center gap-1">
                          <span>{label}</span>
                          <ArrowUpDown className="h-3 w-3 opacity-50" />
                        </div>
                      </th>
                    ))}
                    <th className="border-b border-r border-[#D4DCD4] px-3 py-1.5 text-right dark:border-[#223125]">
                      <div className="text-[10px] font-normal text-slate-400 text-center">
                        G
                      </div>
                      Valor Pago/Juros (R$)
                    </th>
                    <th className="border-b border-r border-[#D4DCD4] px-3 py-1.5 dark:border-[#223125]">
                      <div className="text-[10px] font-normal text-slate-400 text-center">
                        H
                      </div>
                      Código de Barras / Boleto
                    </th>
                    <th
                      onClick={() => toggleSort('status')}
                      className="cursor-pointer border-b border-r border-[#D4DCD4] px-3 py-1.5 text-center dark:border-[#223125]"
                    >
                      <div className="text-[10px] font-normal text-slate-400">I</div>
                      Status
                    </th>
                    {canEdit && (
                      <th className="border-b border-[#D4DCD4] px-2.5 py-1.5 text-right dark:border-[#223125]">
                        Ações
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                  {filteredInvoices.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canEdit ? 12 : 11}
                        className="px-6 py-12 text-center text-sm text-slate-500"
                      >
                        Nenhuma nota fiscal encontrada para este filtro.
                      </td>
                    </tr>
                  ) : (
                    filteredInvoices.map((inv, idx) => {
                      const isOverdue =
                        inv.status === 'vencido' ||
                        (inv.status !== 'pago' && inv.dueDate < todayIso);
                      const isDueToday = inv.status !== 'pago' && inv.dueDate === todayIso;
                      const isSelectedRow = activeCell?.rowId === inv.id;

                      const renderEditable = (
                        col: ExcelColKey,
                        displayNode: React.ReactNode,
                        alignClass = '',
                      ) => {
                        const isEditing =
                          editingCell?.rowId === inv.id && editingCell.col === col;
                        const isSelectedCell =
                          activeCell?.rowId === inv.id && activeCell.col === col;
                        return (
                          <td
                            onClick={() => handleSelectCell(inv, idx, col)}
                            onDoubleClick={() => handleStartCellEdit(inv, idx, col)}
                            className={`border-r border-[#E2E7E2] px-3 py-2 dark:border-[#223125] ${alignClass} ${
                              isSelectedCell
                                ? 'outline-2 -outline-offset-2 outline-[#193920] bg-emerald-50/40 dark:outline-emerald-400 dark:bg-emerald-950/30'
                                : ''
                            }`}
                          >
                            {isEditing ? (
                              <input
                                autoFocus
                                type="text"
                                defaultValue={getCellDisplayString(inv, col)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    commitInlineCellEdit(
                                      inv,
                                      col,
                                      (e.target as HTMLInputElement).value,
                                    );
                                  } else if (e.key === 'Escape') {
                                    setEditingCell(null);
                                  }
                                }}
                                onBlur={(e) =>
                                  commitInlineCellEdit(inv, col, e.target.value)
                                }
                                className="w-full rounded border border-[#193920] bg-white px-1.5 py-0.5 font-mono text-xs text-slate-900 dark:bg-[#0B120D] dark:text-slate-100"
                              />
                            ) : (
                              displayNode
                            )}
                          </td>
                        );
                      };

                      return (
                        <tr
                          key={inv.id}
                          className={`hover:bg-[#F6F8F6] dark:hover:bg-[#18261B]/40 ${
                            isSelectedRow ? 'bg-[#F1F7F2]/60 dark:bg-[#17281B]/40' : ''
                          }`}
                        >
                          <td className="border-r border-[#E2E7E2] bg-[#F8FAF8] px-2 py-2 text-center font-mono text-[11px] text-slate-500 dark:border-[#223125] dark:bg-[#0B120D]">
                            {idx + 1}
                          </td>
                          <td className="border-r border-[#E2E7E2] px-2 py-2 text-center dark:border-[#223125]">
                            <input
                              type="checkbox"
                              checked={checkedIds.has(inv.id)}
                              onChange={(e) => {
                                setCheckedIds((prev) => {
                                  const next = new Set(prev);
                                  if (e.target.checked) next.add(inv.id);
                                  else next.delete(inv.id);
                                  return next;
                                });
                              }}
                            />
                          </td>
                          <td
                            onClick={() => handleSelectCell(inv, idx, 'A')}
                            className="border-r border-[#E2E7E2] px-3 py-2 dark:border-[#223125]"
                          >
                            <span className="inline-block rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-[#193920] dark:bg-emerald-950/60 dark:text-emerald-300">
                              {storeNameMap.get(inv.storeId) || inv.storeId}
                            </span>
                          </td>
                          {renderEditable(
                            'B',
                            <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                              {inv.invoiceCode || '0'}
                            </span>,
                          )}
                          {renderEditable(
                            'C',
                            <span className="font-semibold uppercase text-slate-900 dark:text-slate-100">
                              {inv.supplierName}
                            </span>,
                          )}
                          {renderEditable(
                            'D',
                            <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {formatBrDate(inv.entryDate)}
                            </span>,
                            'text-center',
                          )}
                          {renderEditable(
                            'E',
                            <span
                              className={`font-mono font-semibold tabular-nums ${
                                isOverdue
                                  ? 'text-red-600 dark:text-red-400'
                                  : isDueToday
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : 'text-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {formatBrDate(inv.dueDate)}
                            </span>,
                            'text-center',
                          )}
                          {renderEditable(
                            'F',
                            <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                              {formatBRL(inv.amount)}
                            </span>,
                            'text-right',
                          )}
                          {renderEditable(
                            'G',
                            <span className="font-mono tabular-nums text-slate-500">
                              {inv.status === 'pago' && inv.paidAmount !== undefined
                                ? formatBRL(inv.paidAmount)
                                : '-'}
                            </span>,
                            'text-right',
                          )}
                          {renderEditable(
                            'H',
                            <div className="flex items-center justify-between gap-2">
                              <span className="max-w-[180px] truncate font-mono text-[11px] text-slate-500">
                                {inv.barcode || '—'}
                              </span>
                              {inv.barcode && (
                                <button
                                  type="button"
                                  title="Copiar código de barras"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleCopyBarcode(inv);
                                  }}
                                  className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-800"
                                >
                                  {copiedId === inv.id ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              )}
                            </div>,
                          )}
                          {renderEditable(
                            'I',
                            <span
                              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                                inv.status === 'pago'
                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : isOverdue
                                    ? 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                    : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                              }`}
                            >
                              {inv.status === 'pago'
                                ? 'PAGO'
                                : isOverdue
                                  ? 'VENCIDO'
                                  : 'A PAGAR'}
                            </span>,
                            'text-center',
                          )}
                          {canEdit && (
                            <td className="px-2.5 py-2 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                {inv.status !== 'pago' && (
                                  <button
                                    type="button"
                                    onClick={() => handleQuickPay(inv)}
                                    title="Baixar como Pago"
                                    className="rounded p-1 text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openEditInvoice(inv)}
                                  title="Editar Nota"
                                  className="rounded p-1 text-slate-600 hover:bg-slate-100 dark:text-slate-300"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                {canAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => handleDelete(inv)}
                                    title="Excluir Nota"
                                    className="rounded p-1 text-red-600 hover:bg-red-50 dark:text-red-400"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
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

            {/* Excel Bottom Status Bar matching Screenshot */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#D4DCD4] bg-[#F4F6F4] px-4 py-2 text-xs text-slate-600 dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-400">
              <div className="flex items-center gap-3">
                <span className="font-bold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                  PRONTO
                </span>
                <span>
                  Total de Registros:{' '}
                  <strong className="font-mono text-slate-900 dark:text-slate-100">
                    {filteredInvoices.length}
                  </strong>
                </span>
                <span className="hidden sm:inline text-slate-400">|</span>
                <span className="hidden sm:inline text-[11px] text-slate-500">
                  Duplo-clique na célula para editar rápido
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums">
                <span>MÉDIA: {formatBRL(summary.avgAmount)}</span>
                <span>CONTAGEM: {filteredInvoices.length}</span>
                <span className="rounded border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 font-bold text-[#193920] dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                  SOMA: {formatBRL(summary.total)}
                </span>
              </div>
            </div>
          </div>
        </div>

      {/* Create / Edit Invoice Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleSaveInvoice}
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">
                {editingInvoice ? 'Editar Nota Fiscal' : 'Inserir Nova Nota Fiscal'}
              </h3>
              <button type="button" onClick={() => setShowModal(false)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>

            <div className="mt-5 space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium">Unidade</label>
                  <select
                    value={fStoreId}
                    onChange={(e) => setFStoreId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium">
                    Número da Nota / NF-e
                  </label>
                  <input
                    type="text"
                    value={fInvoiceCode}
                    onChange={(e) => setFInvoiceCode(e.target.value)}
                    placeholder="Ex: NF-004910"
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium">Fornecedor</label>
                  <input
                    type="text"
                    required
                    value={fSupplier}
                    onChange={(e) => setFSupplier(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium">Categoria</label>
                  <input
                    type="text"
                    value={fCategory}
                    onChange={(e) => setFCategory(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium">Entrada</label>
                  <input
                    type="date"
                    required
                    value={fEntryDate}
                    onChange={(e) => setFEntryDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium">Vencimento</label>
                  <input
                    type="date"
                    required
                    value={fDueDate}
                    onChange={(e) => setFDueDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium">Valor (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={fAmount}
                    onChange={(e) => setFAmount(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium">
                  Código de Barras / Chave NF-e / Boleto (44 ou 47 dígitos)
                </label>
                <div className="mt-1 flex gap-2">
                  <input
                    type="text"
                    value={fBarcode}
                    onChange={(e) => applyBarcodeValue(e.target.value, false)}
                    placeholder="Escaneie ou cole para auto-preencher valor/vencimento/NF"
                    className="flex-1 rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setScannerError(null);
                      setScannerLaunchModal(false);
                      setShowScanner(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#193920]/30 bg-[#EBF3EC] px-3 py-2 text-xs font-semibold text-[#193920] hover:bg-[#DCEBDD] whitespace-nowrap shrink-0 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                  >
                    <QrCode className="h-4 w-4" />
                    Ler Câmera
                  </button>
                </div>
                {barcodeFeedback && (
                  <p className="mt-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    {barcodeFeedback}
                  </p>
                )}
                {duplicateMatch && (
                  <p className="mt-2 flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    Código já cadastrado em{' '}
                    {storeNameMap.get(duplicateMatch.storeId) || duplicateMatch.storeId} (
                    {duplicateMatch.supplierName}).
                  </p>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium">Status</label>
                  <select
                    value={fStatus}
                    onChange={(e) => setFStatus(e.target.value as InvoiceStatus)}
                    className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                  >
                    <option value="a_pagar">A Pagar</option>
                    <option value="pago">Pago</option>
                    <option value="vencido">Vencido</option>
                  </select>
                </div>
                {fStatus === 'pago' && (
                  <>
                    <div>
                      <label className="block text-xs font-medium">
                        Valor Pago (R$)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={fPaidAmount}
                        onChange={(e) => setFPaidAmount(e.target.value)}
                        placeholder={fAmount}
                        className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium">
                        Data Pagamento
                      </label>
                      <input
                        type="date"
                        value={fPaidAt}
                        onChange={(e) => setFPaidAt(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 font-mono text-sm dark:border-[#223125] dark:bg-[#0B120D]"
                      />
                    </div>
                  </>
                )}
              </div>

              <input
                type="text"
                value={fNotes}
                onChange={(e) => setFNotes(e.target.value)}
                placeholder="Observações (opcional)"
                className="w-full rounded-lg border border-[#E2E7E2] bg-white px-3 py-2 text-sm dark:border-[#223125] dark:bg-[#0B120D]"
              />
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white hover:bg-[#122B18]"
              >
                Salvar Nota Fiscal
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Excel Import Preview Modal */}
      {previewRows && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-xl border border-[#E2E7E2] bg-white p-6 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-lg font-bold">
                  Pré-visualização de Importação ({previewRows.length} notas)
                </h3>
                <p className="text-xs text-slate-500">
                  Arquivo: {previewFilename} · Total:{' '}
                  {formatBRL(previewRows.reduce((a, b) => a + b.amount, 0))}
                </p>
              </div>
              <button type="button" onClick={() => setPreviewRows(null)}>
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 flex-1 overflow-y-auto rounded-lg border border-[#E2E7E2] dark:border-[#223125]">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F6F8F6] dark:bg-[#0B120D]">
                  <tr>
                    <th className="px-3 py-2">Loja</th>
                    <th className="px-3 py-2">Fornecedor</th>
                    <th className="px-3 py-2">Entrada</th>
                    <th className="px-3 py-2">Vencimento</th>
                    <th className="px-3 py-2 text-right">Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E7E2] dark:divide-[#223125]">
                  {previewRows.slice(0, 80).map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2">{r.storeId}</td>
                      <td className="px-3 py-2">{r.supplierName}</td>
                      <td className="px-3 py-2 font-mono">{r.entryDate}</td>
                      <td className="px-3 py-2 font-mono">{r.dueDate}</td>
                      <td className="px-3 py-2 text-right font-mono">
                        {formatBRL(r.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPreviewRows(null)}
                className="rounded-lg border border-[#E2E7E2] px-4 py-2 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmExcelImport}
                className="rounded-lg bg-[#193920] px-4 py-2 text-xs font-semibold text-white"
              >
                Confirmar Importação ({previewRows.length})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dual Barcode Scanner Modal (Câmera + Leitor USB/Óptico) */}
      {showScanner && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-xl border border-[#E2E7E2] bg-white p-5 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                Dual Scanner · Código de Barras / NF-e / Boleto
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowScanner(false);
                  if (scannerLaunchModal) {
                    setScannerLaunchModal(false);
                    setShowModal(true);
                  }
                }}
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] p-1 dark:border-[#223125] dark:bg-[#0B120D]">
              <button
                type="button"
                onClick={() => setScannerMode('camera')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-semibold ${
                  scannerMode === 'camera'
                    ? 'bg-[#193920] text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Camera className="h-3.5 w-3.5" />
                Câmera
              </button>
              <button
                type="button"
                onClick={() => {
                  setScannerMode('usb');
                  setUsbScanWarning(null);
                }}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-semibold ${
                  scannerMode === 'usb'
                    ? 'bg-[#193920] text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Keyboard className="h-3.5 w-3.5" />
                Leitor USB / Óptico
              </button>
            </div>

            {scannerMode === 'camera' ? (
              <>
                <div
                  id="crepelocks-barcode-reader"
                  className="mt-4 min-h-[240px] overflow-hidden rounded-lg bg-black"
                />
                {scannerError && (
                  <p className="mt-3 text-xs text-red-600 dark:text-red-400">
                    {scannerError}
                  </p>
                )}
              </>
            ) : (
              <form onSubmit={handleUsbBarcodeSubmit} className="mt-4 space-y-3">
                <p className="text-xs text-slate-500">
                  Com este campo focado, bipe o código de barras com seu leitor USB/óptico (ele envia Enter automaticamente) ou cole a linha digitável (44 ou 47 dígitos).
                </p>
                <input
                  type="text"
                  autoFocus
                  value={usbScanInput}
                  onChange={(e) => setUsbScanInput(e.target.value)}
                  placeholder="Aguardando leitura do código de barras..."
                  className="w-full rounded-lg border-2 border-[#193920] bg-white px-3 py-2.5 font-mono text-xs dark:bg-[#0B120D]"
                />
                {usbScanWarning && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                    {usbScanWarning}
                  </div>
                )}
                <button
                  type="submit"
                  className="w-full rounded-lg bg-[#193920] py-2 text-xs font-semibold text-white"
                >
                  Processar Código Lido
                </button>
              </form>
            )}

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowScanner(false);
                  if (scannerLaunchModal) {
                    setScannerLaunchModal(false);
                    setShowModal(true);
                  }
                }}
                className="rounded-lg border border-[#E2E7E2] px-3 py-1.5 text-xs font-medium"
              >
                Abrir Formulário Manual
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
