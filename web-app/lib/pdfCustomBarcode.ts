// lib/pdfCustomBarcode.ts
//
// Helper untuk fitur "Approval Khusus":
// - TIDAK mengganti halaman pertama dengan template cover sistem (template sudah dari admin).
// - Membubuhkan QR code verifikasi (1 barcode = 1 approver) langsung ke halaman PDF asli
//   berdasarkan posisi & ukuran kotak (xRatio, yRatio, widthRatio, heightRatio) yang diatur admin.
// - Digunakan baik untuk:
//   1. Review Barcode Dummy (preview sebelum admin konfirmasi posisi)
//   2. Finalisasi PDF asli setelah seluruh tahap Prepared -> Checked -> Approved selesai ACC.

import { PDFDocument } from 'pdf-lib';
import QRCode from 'qrcode';
import { ensureDecryptedPdf } from './pdfDecrypt';
import type { ApprovalRole } from './approvalCycle';

export type ApprovalMode = 'normal' | 'custom';

export interface CustomBarcodeSlot {
  id: string;
  role: ApprovalRole;
  approverIndex: number;
  approverId?: number | null;
  nama: string;
  email: string;
  pageNumber: number; // 1-indexed
  /** Rasio posisi kiri terhadap lebar halaman PDF (0..1) */
  xRatio: number;
  /** Rasio posisi atas terhadap tinggi halaman PDF (0..1) */
  yRatio: number;
  /** Rasio lebar kotak terhadap lebar halaman PDF (0..1) */
  widthRatio: number;
  /** Rasio tinggi kotak terhadap tinggi halaman PDF (0..1) */
  heightRatio: number;
}

export interface CustomBarcodeConfig {
  confirmed: boolean;
  confirmedAt?: string | null;
  updatedAt?: string | null;
  fileId?: number | null;
  slots: CustomBarcodeSlot[];
}

export interface StampedBarcodeInput {
  pageNumber: number; // 1-indexed
  xRatio: number;
  yRatio: number;
  widthRatio: number;
  heightRatio: number;
  qrContent: string;
}

/**
 * Validasi apakah konfigurasi custom barcode lengkap & sudah dikonfirmasi
 * untuk semua approver terdaftar (Prepared, Checked, Approved).
 */
export function validateCustomBarcodeConfig(
  config: CustomBarcodeConfig | null | undefined,
  registeredApprovers: Array<{ id?: number | null; role: ApprovalRole; email: string; nama?: string | null }>
): { valid: boolean; reason?: string; missingCount: number } {
  if (!registeredApprovers || registeredApprovers.length === 0) {
    return {
      valid: false,
      reason: 'Approver (Prepared, Checked, Approved) belum diatur.',
      missingCount: 0,
    };
  }

  if (!config || !Array.isArray(config.slots) || config.slots.length === 0) {
    return {
      valid: false,
      reason: 'Posisi barcode approver belum diatur. Silakan atur posisi barcode terlebih dahulu.',
      missingCount: registeredApprovers.length,
    };
  }

  const validSlots = config.slots.filter(
    s =>
      s &&
      typeof s.pageNumber === 'number' &&
      s.pageNumber >= 1 &&
      typeof s.xRatio === 'number' &&
      typeof s.yRatio === 'number' &&
      typeof s.widthRatio === 'number' &&
      s.widthRatio > 0 &&
      typeof s.heightRatio === 'number' &&
      s.heightRatio > 0
  );

  // Cocokkan setiap approver terdaftar ke minimal 1 slot barcode unik
  const usedSlotIndices = new Set<number>();
  let missingCount = 0;

  // Hitung urutan per role
  const roleCounter: Record<ApprovalRole, number> = { prepared: 0, checked: 0, approved: 0 };

  for (const appr of registeredApprovers) {
    const idxInRole = roleCounter[appr.role]++;
    const emailLow = (appr.email || '').trim().toLowerCase();

    let matchIdx = -1;

    // 1. Cocokkan berdasarkan approverId
    if (appr.id) {
      matchIdx = validSlots.findIndex(
        (s, i) => !usedSlotIndices.has(i) && s.role === appr.role && s.approverId === appr.id
      );
    }

    // 2. Cocokkan berdasarkan role + email
    if (matchIdx === -1 && emailLow) {
      matchIdx = validSlots.findIndex(
        (s, i) =>
          !usedSlotIndices.has(i) &&
          s.role === appr.role &&
          (s.email || '').trim().toLowerCase() === emailLow
      );
    }

    // 3. Fallback berdasarkan role + approverIndex
    if (matchIdx === -1) {
      matchIdx = validSlots.findIndex(
        (s, i) => !usedSlotIndices.has(i) && s.role === appr.role && s.approverIndex === idxInRole
      );
    }

    if (matchIdx !== -1) {
      usedSlotIndices.add(matchIdx);
    } else {
      missingCount++;
    }
  }

  if (missingCount > 0) {
    return {
      valid: false,
      reason: `Masih ada ${missingCount} approver yang belum memiliki posisi barcode. Silakan lengkapi posisi barcode semua approver.`,
      missingCount,
    };
  }

  if (!config.confirmed) {
    return {
      valid: false,
      reason: 'Posisi barcode sudah disimpan tetapi belum dikonfirmasi melalui Review Barcode Dummy. Silakan review & konfirmasi terlebih dahulu.',
      missingCount: 0,
    };
  }

  return { valid: true, missingCount: 0 };
}

/**
 * Membubuhkan QR code (baik dummy maupun verifikasi asli) ke PDF asli secara in-place
 * pada halaman & posisi tepat sesuai kotak yang diatur admin.
 * Halaman pertama dan seluruh halaman dokumen tetap UTUH (tanpa generate cover template).
 */
export async function stampCustomBarcodesOnPdf(
  originalPdfBytes: Uint8Array,
  items: StampedBarcodeInput[]
): Promise<Uint8Array> {
  const cleanBytes = await ensureDecryptedPdf(originalPdfBytes);
  const pdfDoc = await PDFDocument.load(cleanBytes);
  const totalPages = pdfDoc.getPageCount();

  for (const item of items) {
    const pageIdx = item.pageNumber - 1;
    if (pageIdx < 0 || pageIdx >= totalPages) continue;

    const page = pdfDoc.getPage(pageIdx);
    const pdfPageWidth = page.getWidth();
    const pdfPageHeight = page.getHeight();

    const boxX = item.xRatio * pdfPageWidth;
    const boxW = item.widthRatio * pdfPageWidth;
    const boxH = item.heightRatio * pdfPageHeight;
    // PDF origin di kiri-bawah; browser origin di kiri-atas
    const boxY = pdfPageHeight - (item.yRatio + item.heightRatio) * pdfPageHeight;

    // QR Code wajib 1:1 persegi agar selalu mudah di-scan — pusatkan di dalam kotak admin
    const qrSize = Math.max(12, Math.min(boxW, boxH));
    const drawX = boxX + (boxW - qrSize) / 2;
    const drawY = boxY + (boxH - qrSize) / 2;

    const qrPngBuffer = await QRCode.toBuffer(item.qrContent, {
      margin: 0,
      width: 240,
      errorCorrectionLevel: 'M',
    });
    const qrImage = await pdfDoc.embedPng(qrPngBuffer);

    page.drawImage(qrImage, {
      x: drawX,
      y: drawY,
      width: qrSize,
      height: qrSize,
    });
  }

  return pdfDoc.save();
}
