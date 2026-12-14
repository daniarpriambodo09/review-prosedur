// lib/regularBarcode.ts
//
// Helper terpusat untuk membaca & menyusun metadata serta posisi barcode
// pada halaman pertama dokumen PDF reguler (Approval Biasa), termasuk
// backward-compatibility untuk dokumen lama yang ter-generate sebelum fitur ini ada.

import type { PoolClient } from 'pg';
import crypto from 'crypto';
import path from 'path';
import { existsSync } from 'fs';
import { readFile, writeFile, mkdir } from 'fs/promises';
import {
  computeDefaultFirstPageBarcodePosition,
  formatJabatanUnit,
  generateFirstPage,
  type ApprovalPerson,
  type BarcodePositionRatio,
} from './pdfFirstPage';
import { replaceFirstPage } from './pdfMerge';
import { getActiveSmtpSettings } from './mailer';

const UPLOAD_DIR = path.join(process.cwd(), 'public', 'uploads', 'documents');

export function buildSafeDownloadFileName(nomorDokumen: string, namaDokumen: string): string {
  const sanitize = (val: string) =>
    val
      .replace(/[\\/:*?"<>|]+/g, '-')
      .replace(/\s+/g, ' ')
      .trim();
  const safeNomor = sanitize(nomorDokumen);
  const safeTitle = sanitize(namaDokumen);
  const base = safeTitle ? `${safeNomor} - ${safeTitle}` : safeNomor;
  return `${base.slice(0, 180)}.pdf`;
}

export type RegularBarcodeRole = 'approved' | 'checked' | 'prepared';

export interface RegularBarcodeItem {
  id: string;
  actionId: number | null;
  approverId: number | null;
  role: RegularBarcodeRole;
  indexInRole: number;
  nama: string;
  jabatan: string;
  email: string;
  verificationCode: string;
  position: BarcodePositionRatio;
  defaultPosition: BarcodePositionRatio;
  isCustomPosition: boolean;
}

export interface RegularBarcodeOverrideRecord {
  id: string;
  actionId?: number | null;
  approverId?: number | null;
  role: RegularBarcodeRole;
  indexInRole: number;
  nama: string;
  jabatan: string;
  email: string;
  verificationCode?: string;
  position: BarcodePositionRatio;
  isCustomPosition: boolean;
}

export interface RegularBarcodeOverridesPayload {
  updatedAt: string;
  cycleId?: number | null;
  items: RegularBarcodeOverrideRecord[];
}

export interface LoadedRegularBarcodeData {
  document: {
    nomorDokumen: string;
    namaDokumen: string;
    levelDokumen: string;
    revisi: string;
    status: string;
    approvalMode: 'normal' | 'custom';
  };
  activeFile: {
    id: number;
    fileName: string;
    filePath: string;
    version: number;
  } | null;
  cycleId: number | null;
  hasCompletedCycle: boolean;
  items: RegularBarcodeItem[];
}

function generateStableFallbackCode(nomorDokumen: string, role: string, email: string, idx: number): string {
  return crypto
    .createHash('sha256')
    .update(`${nomorDokumen}:${role}:${email.toLowerCase()}:${idx}`)
    .digest('hex')
    .slice(0, 16);
}

export async function loadRegularBarcodeData(
  client: PoolClient,
  nomorDokumen: string
): Promise<LoadedRegularBarcodeData | null> {
  const docRes = await client.query(
    `SELECT nomor_dokumen, nama_dokumen, level_dokumen, revisi, status,
            COALESCE(approval_mode, 'normal') AS approval_mode,
            regular_barcode_overrides
     FROM procedure_documents
     WHERE nomor_dokumen = $1`,
    [nomorDokumen]
  );

  if (docRes.rows.length === 0) return null;
  const doc = docRes.rows[0];

  // Ambil file PDF aktif terbaru
  const activeFileRes = await client.query(
    `SELECT id, file_name, file_path, version
     FROM active_procedure_files
     WHERE nomor_dokumen = $1
     LIMIT 1`,
    [nomorDokumen]
  );
  const activeFileRow = activeFileRes.rows[0] || null;

  // Cari siklus approval completed terbaru (jika ada)
  const completedCycleRes = await client.query(
    `SELECT id, final_file_id
     FROM procedure_approval_cycles
     WHERE nomor_dokumen = $1 AND status = 'completed'
     ORDER BY id DESC
     LIMIT 1`,
    [nomorDokumen]
  );
  const completedCycle = completedCycleRes.rows[0] || null;

  interface RawPerson {
    id: string;
    actionId: number | null;
    approverId: number | null;
    role: RegularBarcodeRole;
    nama: string;
    jabatan: string;
    email: string;
    verificationCode: string;
  }

  const rawByRole: Record<RegularBarcodeRole, RawPerson[]> = {
    approved: [],
    checked: [],
    prepared: [],
  };

  if (completedCycle) {
    // Prioritas 1: Ambil data persetujuan asli dari procedure_approval_actions pada cycle completed
    const actionsRes = await client.query(
      `SELECT
         a.id AS action_id,
         a.approver_id,
         a.role,
         COALESCE(NULLIF(TRIM(a.nama), ''), NULLIF(TRIM(st.nama), ''), a.email) AS nama,
         a.email,
         a.verification_code,
         a.jabatan_override,
         st.jabatan,
         st.unit
       FROM procedure_approval_actions a
       LEFT JOIN LATERAL (
         SELECT
           s.nama,
           COALESCE(NULLIF(TRIM(s.jabatan), ''), NULLIF(TRIM(s.jabatan_raw), '')) AS jabatan,
           COALESCE(
             (
               SELECT sc.nama
               FROM staff_sections ss
               JOIN sections sc ON sc.id = ss.section_id
               WHERE ss.staff_kode = s.kode
               ORDER BY sc.nama
               LIMIT 1
             ),
             sec.nama,
             d1.nama,
             d2.nama
           ) AS unit
         FROM staff_directory s
         LEFT JOIN sections sec ON s.unit_type = 'section' AND s.unit_id = sec.id
         LEFT JOIN departments d1 ON s.unit_type = 'department' AND d1.id = s.unit_id
         LEFT JOIN departments d2 ON sec.department_id = d2.id
         WHERE (s.email IS NOT NULL AND a.email IS NOT NULL AND LOWER(TRIM(s.email)) = LOWER(TRIM(a.email)))
            OR (s.nama IS NOT NULL AND a.nama IS NOT NULL AND LOWER(TRIM(s.nama)) = LOWER(TRIM(a.nama)))
         ORDER BY
           CASE WHEN LOWER(TRIM(s.email)) = LOWER(TRIM(a.email)) THEN 0 ELSE 1 END,
           s.updated_at DESC
         LIMIT 1
       ) st ON true
       WHERE a.cycle_id = $1 AND a.acc_status = 'acc'
       ORDER BY a.role, a.id`,
      [completedCycle.id]
    );

    for (const row of actionsRes.rows) {
      const role = row.role as RegularBarcodeRole;
      if (!rawByRole[role]) continue;
      const defaultJab = formatJabatanUnit(row.jabatan, row.unit);
      const effectiveJab =
        row.jabatan_override !== null && row.jabatan_override !== undefined
          ? String(row.jabatan_override).trim()
          : defaultJab;

      rawByRole[role].push({
        id: `action-${row.action_id}`,
        actionId: Number(row.action_id),
        approverId: row.approver_id ? Number(row.approver_id) : null,
        role,
        nama: String(row.nama || row.email || '').trim(),
        jabatan: effectiveJab,
        email: String(row.email || '').trim(),
        verificationCode:
          row.verification_code ||
          generateStableFallbackCode(nomorDokumen, role, row.email || '', rawByRole[role].length),
      });
    }
  } else {
    // Prioritas 2 (Backward-compatibility dokumen lama tanpa record cycle completed):
    // Ambil dari procedure_approvers + join staff_directory
    const approversRes = await client.query(
      `SELECT
         pa.id AS approver_id,
         pa.role,
         COALESCE(NULLIF(TRIM(pa.nama), ''), NULLIF(TRIM(st.nama), ''), pa.email) AS nama,
         pa.email,
         st.jabatan,
         st.unit
       FROM procedure_approvers pa
       LEFT JOIN LATERAL (
         SELECT
           s.nama,
           COALESCE(NULLIF(TRIM(s.jabatan), ''), NULLIF(TRIM(s.jabatan_raw), '')) AS jabatan,
           COALESCE(
             (
               SELECT sc.nama
               FROM staff_sections ss
               JOIN sections sc ON sc.id = ss.section_id
               WHERE ss.staff_kode = s.kode
               ORDER BY sc.nama
               LIMIT 1
             ),
             sec.nama,
             d1.nama,
             d2.nama
           ) AS unit
         FROM staff_directory s
         LEFT JOIN sections sec ON s.unit_type = 'section' AND s.unit_id = sec.id
         LEFT JOIN departments d1 ON s.unit_type = 'department' AND d1.id = s.unit_id
         LEFT JOIN departments d2 ON sec.department_id = d2.id
         WHERE (s.email IS NOT NULL AND pa.email IS NOT NULL AND LOWER(TRIM(s.email)) = LOWER(TRIM(pa.email)))
            OR (s.nama IS NOT NULL AND pa.nama IS NOT NULL AND LOWER(TRIM(s.nama)) = LOWER(TRIM(pa.nama)))
         ORDER BY
           CASE WHEN LOWER(TRIM(s.email)) = LOWER(TRIM(pa.email)) THEN 0 ELSE 1 END,
           s.updated_at DESC
         LIMIT 1
       ) st ON true
       WHERE pa.nomor_dokumen = $1
       ORDER BY pa.role, pa.grup, pa.urutan, pa.id`,
      [nomorDokumen]
    );

    for (const row of approversRes.rows) {
      const role = row.role as RegularBarcodeRole;
      if (!rawByRole[role]) continue;
      rawByRole[role].push({
        id: `approver-${row.approver_id}`,
        actionId: null,
        approverId: Number(row.approver_id),
        role,
        nama: String(row.nama || row.email || '').trim(),
        jabatan: formatJabatanUnit(row.jabatan, row.unit),
        email: String(row.email || '').trim(),
        verificationCode: generateStableFallbackCode(
          nomorDokumen,
          role,
          row.email || '',
          rawByRole[role].length
        ),
      });
    }
  }

  // Overlay override tersimpan di procedure_documents.regular_barcode_overrides (jika ada)
  const savedOverrides: RegularBarcodeOverridesPayload | null = doc.regular_barcode_overrides || null;
  const savedItems: RegularBarcodeOverrideRecord[] = Array.isArray(savedOverrides?.items)
    ? savedOverrides!.items
    : [];

  const counts = {
    approved: rawByRole.approved.length,
    checked: rawByRole.checked.length,
    prepared: rawByRole.prepared.length,
  };

  const orderedRoles: RegularBarcodeRole[] = ['approved', 'checked', 'prepared'];
  const items: RegularBarcodeItem[] = [];

  for (const role of orderedRoles) {
    rawByRole[role].forEach((person, idx) => {
      const defaultPos = computeDefaultFirstPageBarcodePosition(role, idx, counts);

      // Cocokkan override tersimpan (by id -> actionId -> role+email -> role+indexInRole)
      const matched =
        savedItems.find(s => s.id === person.id) ||
        (person.actionId ? savedItems.find(s => s.actionId === person.actionId) : undefined) ||
        savedItems.find(
          s =>
            s.role === role &&
            (s.email || '').trim().toLowerCase() === person.email.toLowerCase()
        ) ||
        savedItems.find(s => s.role === role && s.indexInRole === idx);

      const hasValidSavedPos =
        matched?.isCustomPosition &&
        matched.position &&
        typeof matched.position.xRatio === 'number' &&
        typeof matched.position.yRatio === 'number' &&
        matched.position.widthRatio > 0 &&
        matched.position.heightRatio > 0;

      items.push({
        id: person.id,
        actionId: person.actionId,
        approverId: person.approverId,
        role,
        indexInRole: idx,
        nama: matched?.nama?.trim() ? matched.nama.trim() : person.nama,
        jabatan:
          matched?.jabatan !== undefined && matched?.jabatan !== null
            ? String(matched.jabatan).trim()
            : person.jabatan,
        email: person.email,
        verificationCode: person.verificationCode,
        position: hasValidSavedPos ? matched!.position : defaultPos,
        defaultPosition: defaultPos,
        isCustomPosition: Boolean(hasValidSavedPos),
      });
    });
  }

  return {
    document: {
      nomorDokumen: doc.nomor_dokumen,
      namaDokumen: doc.nama_dokumen,
      levelDokumen: doc.level_dokumen,
      revisi: doc.revisi || '0',
      status: doc.status,
      approvalMode: doc.approval_mode === 'custom' ? 'custom' : 'normal',
    },
    activeFile: activeFileRow
      ? {
          id: Number(activeFileRow.id),
          fileName: activeFileRow.file_name,
          filePath: activeFileRow.file_path,
          version: Number(activeFileRow.version),
        }
      : null,
    cycleId: completedCycle ? Number(completedCycle.id) : null,
    hasCompletedCycle: Boolean(completedCycle),
    items,
  };
}

const DRAFT_APPROVAL_STATUSES = new Set([
  'Menunggu Setting Approver',
  'Menunggu Approval',
  'Menunggu ACC Prepared',
  'Menunggu ACC Checked',
  'Menunggu ACC Approved',
  'Revisi',
  'Ditolak',
]);

/**
 * Sinkronkan perubahan Judul / Nomor / Level dokumen dari "Edit Data" ke
 * halaman pertama PDF reguler (jika sudah ter-generate) serta `procedure_files.file_name`.
 * Untuk dokumen Approval Khusus ('custom') atau masih tahap draft approval, hanya
 * `file_name` unduhan yang disinkronkan agar template/draft PDF tidak tertimpa.
 */
export async function syncRegularPdfTitleAfterEdit(
  client: PoolClient,
  params: {
    nomorDokumen: string;
    namaDokumen: string;
    levelDokumen: string;
    status: string;
  }
): Promise<{ synced: boolean; regeneratedPdf: boolean; version?: number }> {
  const { nomorDokumen, namaDokumen, levelDokumen, status } = params;
  const data = await loadRegularBarcodeData(client, nomorDokumen);
  if (!data || !data.activeFile) {
    return { synced: false, regeneratedPdf: false };
  }

  const downloadFileName = buildSafeDownloadFileName(nomorDokumen, namaDokumen);

  const relativePath = data.activeFile.filePath.startsWith('/')
    ? data.activeFile.filePath.slice(1)
    : data.activeFile.filePath;
  const absolutePath = path.join(process.cwd(), 'public', relativePath);

  const canRegeneratePage1 =
    data.document.approvalMode === 'normal' &&
    data.items.length > 0 &&
    !DRAFT_APPROVAL_STATUSES.has(status) &&
    existsSync(absolutePath);

  if (!canRegeneratePage1) {
    // Tetap perbarui file_name unduhan agar konsisten dengan judul baru
    await client.query(
      `UPDATE procedure_files SET file_name = $1 WHERE id = $2`,
      [downloadFileName, data.activeFile.id]
    );
    return { synced: true, regeneratedPdf: false };
  }

  const byRole: Record<RegularBarcodeRole, ApprovalPerson[]> = {
    approved: [],
    checked: [],
    prepared: [],
  };

  for (const role of ['approved', 'checked', 'prepared'] as RegularBarcodeRole[]) {
    const roleItems = data.items
      .filter(i => i.role === role)
      .sort((a, b) => a.indexInRole - b.indexInRole);
    for (const item of roleItems) {
      byRole[role].push({
        nama: item.nama,
        email: item.email,
        verificationCode: item.verificationCode,
        jabatan: item.jabatan || null,
        unit: null,
        customPosition: item.isCustomPosition ? item.position : null,
      });
    }
  }

  const smtpSettings = await getActiveSmtpSettings(client);
  const appUrl = smtpSettings?.appUrl || '';

  const newFirstPageBytes = await generateFirstPage({
    nomorDokumen,
    namaDokumen,
    levelDokumen,
    approved: byRole.approved,
    checked: byRole.checked,
    prepared: byRole.prepared,
    appUrl,
  });

  const originalBytes = await readFile(absolutePath);
  const updatedPdfBytes = await replaceFirstPage(originalBytes, newFirstPageBytes, namaDokumen);

  await client.query('BEGIN');
  try {
    const versionRes = await client.query(
      `SELECT COALESCE(MAX(version), 0) + 1 AS next_version
       FROM procedure_files WHERE nomor_dokumen = $1`,
      [nomorDokumen]
    );
    const nextVersion = Number(versionRes.rows[0].next_version);

    await client.query(
      `UPDATE procedure_files SET is_active = false WHERE nomor_dokumen = $1`,
      [nomorDokumen]
    );

    const timestamp = new Date().toISOString().split('T')[0].replace(/-/g, '');
    const sanitizedName = downloadFileName
      .replace(/[^a-zA-Z0-9.-]/g, '-')
      .replace(/\.pdf$/i, '')
      .slice(0, 80);
    const diskFileName = `v${nextVersion}_${nomorDokumen}_${sanitizedName}_${timestamp}_title.pdf`;

    const docDir = path.join(UPLOAD_DIR, nomorDokumen);
    if (!existsSync(docDir)) {
      await mkdir(docDir, { recursive: true });
    }
    const newFilePath = path.join(docDir, diskFileName);
    await writeFile(newFilePath, updatedPdfBytes);

    const dbPath = `/uploads/documents/${nomorDokumen}/${diskFileName}`;

    const insertFileRes = await client.query(
      `INSERT INTO procedure_files
         (nomor_dokumen, file_name, file_path, file_size, mime_type, version, uploaded_by)
       VALUES ($1, $2, $3, $4, 'application/pdf', $5, 'admin')
       RETURNING id`,
      [nomorDokumen, downloadFileName, dbPath, updatedPdfBytes.length, nextVersion]
    );
    const newFileId = insertFileRes.rows[0].id;

    if (data.cycleId && !String(data.activeFile.filePath || '').includes('_stamped.pdf')) {
      await client.query(
        `UPDATE procedure_approval_cycles SET final_file_id = $1 WHERE id = $2`,
        [newFileId, data.cycleId]
      );
    }

    await client.query('COMMIT');
    return { synced: true, regeneratedPdf: true, version: nextVersion };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  }
}
