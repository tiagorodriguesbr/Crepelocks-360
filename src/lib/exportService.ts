import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { emailToInviteId, normalizeEmail } from './rbac';
import type { UnifiedCollectionsSnapshot } from './unifiedStore';
import type { UserInvite } from '../types/unified';

export function exportRowsToExcel(
  sheetName: string,
  fileName: string,
  rows: Array<Record<string, string | number | boolean | undefined>>,
) {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, `${fileName}.xlsx`);
}

export function exportTableToPdf(
  title: string,
  subtitle: string,
  headers: string[],
  rows: Array<Array<string | number>>,
  fileName: string,
) {
  const doc = new jsPDF({ orientation: headers.length > 6 ? 'landscape' : 'portrait' });
  doc.setFillColor(25, 57, 32); // #193920
  doc.rect(0, 0, doc.internal.pageSize.getWidth(), 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text(`Crepelocks 360 — ${title}`, 14, 14);

  doc.setTextColor(60, 70, 60);
  doc.setFontSize(9);
  doc.text(subtitle, 14, 30);

  autoTable(doc, {
    startY: 36,
    head: [headers],
    body: rows,
    headStyles: {
      fillColor: [25, 57, 32],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    styles: {
      fontSize: 8,
      cellPadding: 3,
    },
    alternateRowStyles: {
      fillColor: [246, 248, 246],
    },
  });

  doc.save(`${fileName}.pdf`);
}

export function downloadUnifiedBackupJson(snapshot: UnifiedCollectionsSnapshot) {
  const mergedInvitesMap = new Map<string, UserInvite>();
  for (const inv of snapshot.invites) {
    const email = normalizeEmail(inv.email);
    if (!email) continue;
    mergedInvitesMap.set(email, {
      ...inv,
      id: inv.id || emailToInviteId(email),
      email,
    });
  }
  for (const u of snapshot.users) {
    const email = normalizeEmail(u.email);
    if (!email || mergedInvitesMap.has(email)) continue;
    mergedInvitesMap.set(email, {
      id: emailToInviteId(email),
      email,
      name: u.name,
      role: u.role,
      active: u.active,
      fullAccessEnabled: u.fullAccessEnabled,
      allStores: u.allStores,
      allowedStoreIds: u.allowedStoreIds || [],
      modulePermissions: u.modulePermissions,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
      updatedBy: u.updatedBy,
    });
  }

  const payload = {
    exportedAt: new Date().toISOString(),
    platform: 'Crepelocks 360',
    ...snapshot,
    invites: Array.from(mergedInvitesMap.values()),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `crepelocks-360-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
