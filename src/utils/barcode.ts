/**
 * Normalizes barcode input by trimming and removing whitespace/non-printable chars.
 */
export function normalizeBarcode(raw: string): string {
  return raw.replace(/[\s\r\n\-./]/g, '').trim();
}

/**
 * Plays a short confirmation beep using the Web Audio API (no external audio assets).
 */
export function playBeep(type: 'success' | 'warning' | 'error' = 'success'): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (type === 'success') {
      osc.frequency.setValueAtTime(1200, ctx.currentTime);
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.12);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.12);
    } else if (type === 'warning') {
      osc.frequency.setValueAtTime(440, ctx.currentTime);
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.25);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.25);
    } else {
      osc.frequency.setValueAtTime(220, ctx.currentTime);
      gain.gain.setValueAtTime(0.3, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.35);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.35);
    }
  } catch {
    // Ignore audio failures if browser blocks autoplay
  }
}

/**
 * Parses NF-e 44-digit access key or Brazilian Boleto 47-digit line:
 * - NF-e (44 digits): extracts invoice number (digits 25..34)
 * - Boleto Bancário (47 digits): extracts amount & due date (FEBRABAN factor)
 */
export function parseScannedBarcode(raw: string): {
  normalized: string;
  detectedInvoiceCode?: string;
  detectedAmount?: number;
  detectedDueDate?: string;
  detectedType: 'nfe_key' | 'boleto' | 'generic';
} {
  const clean = normalizeBarcode(raw);

  if (clean.length === 44 && !clean.startsWith('8')) {
    const nfNumberRaw = clean.substring(25, 34);
    const nfNum = parseInt(nfNumberRaw, 10).toString();
    return {
      normalized: clean,
      detectedInvoiceCode: nfNum === 'NaN' ? undefined : nfNum,
      detectedType: 'nfe_key',
    };
  }

  if (clean.length === 47) {
    const factorStr = clean.substring(33, 37);
    const amountStr = clean.substring(37, 47);
    let detectedAmount: number | undefined;
    let detectedDueDate: string | undefined;

    const amountInt = parseInt(amountStr, 10);
    if (!isNaN(amountInt) && amountInt > 0) {
      detectedAmount = amountInt / 100;
    }

    const factor = parseInt(factorStr, 10);
    if (!isNaN(factor) && factor > 1000) {
      const baseDate = new Date(1997, 9, 7);
      baseDate.setDate(baseDate.getDate() + factor);
      if (baseDate.getFullYear() < 2022) {
        baseDate.setDate(baseDate.getDate() + 9000);
      }
      detectedDueDate = baseDate.toISOString().slice(0, 10);
    }

    return {
      normalized: clean,
      detectedAmount,
      detectedDueDate,
      detectedType: 'boleto',
    };
  }

  return {
    normalized: clean,
    detectedType: 'generic',
  };
}
