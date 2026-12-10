// lib/regularBarcode.ts
//
// Helper terpusat untuk membaca & menyusun metadata serta posisi barcode
// pada halaman pertama dokumen PDF reguler (Approval Biasa), termasuk
// backward-compatibility untuk dokumen lama yang ter-generate sebelum fitur ini ada.

import type { PoolClient } from 'pg';
import crypto from 'crypto';
import {
  computeDefaultFirstPageBarcodePosition,
  formatJabatanUnit,
  type BarcodePositionRatio,
} from './pdfFirstPage';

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
