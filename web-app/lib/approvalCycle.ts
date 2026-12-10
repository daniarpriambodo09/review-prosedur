// lib/approvalCycle.ts
//
// Logika inti alur approval berjenjang: Prepared -> Checked -> Approved.
// Dipicu saat admin mengupload ulang dokumen yang statusnya 'Revisi'
// (lihat app/api/files/upload/route.ts). Setiap kali satu role SELESAI
// (semua orang di role itu sudah ACC), sistem otomatis maju ke role
// berikutnya dan mengirim email baru. Ketika role terakhir (approved)
// selesai, cycle ditandai 'completed' — caller (upload route atau
// acc route) bertanggung jawab men-generate PDF final & set status
// dokumen menjadi 'Relevan' pada titik itu.

import crypto from 'crypto';
import type { PoolClient } from 'pg';
import { ensurePicUserExists } from './picUserHelper';
import {
  validateCustomBarcodeConfig,
  type ApprovalMode,
  type CustomBarcodeConfig,
} from './pdfCustomBarcode';

export type ApprovalRole = 'prepared' | 'checked' | 'approved';

export function generateToken(): string {
  return crypto.randomBytes(24).toString('hex'); // 48 karakter hex, dipakai di link email
}

export function generateVerificationCode(): string {
  return crypto.randomBytes(8).toString('hex'); // 16 karakter hex, dipakai di QR code hasil akhir
}

export const NEXT_STAGE: Record<ApprovalRole, ApprovalRole | 'completed'> = {
  prepared: 'checked',
  checked:  'approved',
  approved: 'completed',
};

// Status yang tampil di kolom Status halaman status-review selama cycle berjalan.
// Ditambahkan ke StatusType di data/procedures/all-procedures.ts.
export const STAGE_STATUS_LABEL: Record<ApprovalRole, string> = {
  prepared: 'Menunggu ACC Prepared',
  checked:  'Menunggu ACC Checked',
  approved: 'Menunggu ACC Approved',
};

export const STAGE_DISPLAY: Record<ApprovalRole, string> = {
  prepared: 'Prepared',
  checked:  'Checked',
  approved: 'Approved',
};

export interface PendingAction {
  actionId:   number;
  approverId: number;
  nama:       string | null;
  email:      string;
  token:      string;
}

interface ApproverRow {
  id: number;
  nama: string | null;
  email: string;
}

async function fetchApprovers(
  client: PoolClient,
  nomorDokumen: string,
  role: ApprovalRole
): Promise<ApproverRow[]> {
  const result = await client.query(
    `SELECT id, nama, email FROM procedure_approvers
     WHERE nomor_dokumen = $1 AND role = $2
     ORDER BY grup, urutan, id`,
    [nomorDokumen, role]
  );
  return result.rows;
}

async function insertStageActions(
  client: PoolClient,
  cycleId: number,
  role: ApprovalRole,
  approverRows: ApproverRow[]
): Promise<PendingAction[]> {
  const actions: PendingAction[] = [];
  for (const approver of approverRows) {
    // Otomatis daftarkan approver ke pic_users dengan password default 'jai1234' jika belum ada
    await ensurePicUserExists(client, approver.email, approver.nama);

    const token = generateToken();
    const verificationCode = generateVerificationCode();
    const result = await client.query(
      `INSERT INTO procedure_approval_actions
         (cycle_id, approver_id, role, nama, email, token, verification_code)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [cycleId, approver.id, role, approver.nama, approver.email, token, verificationCode]
    );
    actions.push({
      actionId:   result.rows[0].id,
      approverId: approver.id,
      nama:       approver.nama,
      email:      approver.email,
      token,
    });
  }
  return actions;
}

export type StartCycleResult =
  | { started: true; cycleId: number; actions: PendingAction[] }
  | { started: false; reason: 'no_prepared_approvers' | 'custom_barcode_not_configured'; message?: string };

/**
 * Mulai siklus approval baru untuk sebuah dokumen. Dipanggil dari upload
 * route atau approval-dokumen route. Fungsi ini HANYA menulis ke database
 * (insert cycle + actions, update status dokumen) — pengiriman email dilakukan
 * oleh caller di luar transaksi DB, menggunakan `actions` yang dikembalikan.
 *
 * Untuk mode Approval Khusus (`approval_mode = 'custom'`), sistem wajib memeriksa
 * apakah posisi barcode sudah diatur & dikonfirmasi untuk seluruh approver.
 * Jika belum, siklus TIDAK dimulai (`reason: 'custom_barcode_not_configured'`).
 */
export async function startApprovalCycle(
  client: PoolClient,
  nomorDokumen: string,
  triggeredByFileId: number | null
): Promise<StartCycleResult> {
  const preparedApprovers = await fetchApprovers(client, nomorDokumen, 'prepared');

  if (preparedApprovers.length === 0) {
    return { started: false, reason: 'no_prepared_approvers' };
  }

  // Ambil mode approval & konfigurasi posisi barcode (jika Approval Khusus)
  const docModeRes = await client.query(
    `SELECT COALESCE(approval_mode, 'normal') AS approval_mode, custom_barcode_positions
     FROM procedure_documents
     WHERE nomor_dokumen = $1`,
    [nomorDokumen]
  );
  const approvalMode: ApprovalMode =
    docModeRes.rows[0]?.approval_mode === 'custom' ? 'custom' : 'normal';
  const customBarcodePositions: CustomBarcodeConfig | null =
    docModeRes.rows[0]?.custom_barcode_positions || null;

  if (approvalMode === 'custom') {
    const allApproversRes = await client.query(
      `SELECT id, role, nama, email FROM procedure_approvers
       WHERE nomor_dokumen = $1
       ORDER BY role, grup, urutan, id`,
      [nomorDokumen]
    );
    const validation = validateCustomBarcodeConfig(customBarcodePositions, allApproversRes.rows);
    if (!validation.valid) {
      return {
        started: false,
        reason: 'custom_barcode_not_configured',
        message:
          validation.reason ||
          'Posisi barcode belum diatur dan dikonfirmasi. Silakan atur posisi barcode terlebih dahulu.',
      };
    }
  }

  // Batalkan siklus aktif sebelumnya jika ada, agar tidak ada siklus tumpang-tindih/orphan
  await client.query(
    `UPDATE procedure_approval_cycles
     SET status = 'cancelled'
     WHERE nomor_dokumen = $1 AND status = 'in_progress'`,
    [nomorDokumen]
  );

  const cycleResult = await client.query(
    `INSERT INTO procedure_approval_cycles
       (nomor_dokumen, triggered_by_file_id, current_stage, status, approval_mode, custom_barcode_positions)
     VALUES ($1, $2, 'prepared', 'in_progress', $3, $4)
     RETURNING id`,
    [
      nomorDokumen,
      triggeredByFileId,
      approvalMode,
      approvalMode === 'custom' && customBarcodePositions
        ? JSON.stringify(customBarcodePositions)
        : null,
    ]
  );
  const cycleId = cycleResult.rows[0].id;

  const actions = await insertStageActions(client, cycleId, 'prepared', preparedApprovers);

  await client.query(
    `UPDATE procedure_documents
     SET status = $1, is_date_stamped = FALSE, updated_at = CURRENT_TIMESTAMP
     WHERE nomor_dokumen = $2`,
    [STAGE_STATUS_LABEL.prepared, nomorDokumen]
  );

  return { started: true, cycleId, actions };
}

export type AdvanceResult =
  | { advanced: false } // masih ada approver di stage sekarang yang belum ACC
  | { advanced: true; completed: true; nomorDokumen: string; cycleId: number }
  | {
      advanced: true;
      completed: false;
      nextRole: ApprovalRole;
      nomorDokumen: string;
      cycleId: number;
      actions: PendingAction[];
    };

/**
 * Dipanggil setelah seseorang ACC (dari acc route). Mengecek apakah SEMUA
 * approver di role yang sama untuk cycle ini sudah ACC:
 *  - Belum semua       -> { advanced: false }, tidak ada yang perlu dilakukan lagi.
 *  - Sudah semua       -> majukan current_stage ke role berikutnya, insert
 *                          action baru untuk role tsb (caller mengirim email
 *                          memakai `actions` yang dikembalikan).
 *  - Approved selesai  -> cycle ditandai 'completed'. Caller bertanggung
 *                          jawab men-generate PDF final & set status dokumen
 *                          'Relevan' setelah ini.
 *
 * Jika role berikutnya kebetulan tidak punya approver terdaftar sama sekali
 * (mis. dokumen tidak punya 'checked'), stage tsb otomatis dilewati
 * (rekursif) supaya cycle tidak macet.
 */
export async function checkAndAdvanceStage(
  client: PoolClient,
  cycleId: number
): Promise<AdvanceResult> {
  const cycleResult = await client.query(
    `SELECT nomor_dokumen, current_stage FROM procedure_approval_cycles WHERE id = $1`,
    [cycleId]
  );
  if (cycleResult.rows.length === 0) return { advanced: false };

  const nomorDokumen = cycleResult.rows[0].nomor_dokumen;
  const currentStage: ApprovalRole = cycleResult.rows[0].current_stage;

  const pendingCountResult = await client.query(
    `SELECT COUNT(*)::int AS count FROM procedure_approval_actions
     WHERE cycle_id = $1 AND role = $2 AND acc_status = 'pending'`,
    [cycleId, currentStage]
  );
  if (pendingCountResult.rows[0].count > 0) {
    return { advanced: false };
  }

  const next = NEXT_STAGE[currentStage];

  if (next === 'completed') {
    await client.query(
      `UPDATE procedure_approval_cycles
       SET current_stage = 'completed', status = 'completed', completed_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [cycleId]
    );
    return { advanced: true, completed: true, nomorDokumen, cycleId };
  }

  const nextApprovers = await fetchApprovers(client, nomorDokumen, next);

  if (nextApprovers.length === 0) {
    // Role berikutnya tidak punya approver terdaftar — lewati, coba maju lagi.
    await client.query(
      `UPDATE procedure_approval_cycles SET current_stage = $1 WHERE id = $2`,
      [next, cycleId]
    );
    return checkAndAdvanceStage(client, cycleId);
  }

  const actions = await insertStageActions(client, cycleId, next, nextApprovers);

  await client.query(
    `UPDATE procedure_approval_cycles SET current_stage = $1 WHERE id = $2`,
    [next, cycleId]
  );
  await client.query(
    `UPDATE procedure_documents
     SET status = $1, updated_at = CURRENT_TIMESTAMP
     WHERE nomor_dokumen = $2`,
    [STAGE_STATUS_LABEL[next], nomorDokumen]
  );

  return { advanced: true, completed: false, nextRole: next, nomorDokumen, cycleId, actions };
}

// ─────────────────────────────────────────────────────────────────────────────
// 🆕 Penolakan (reject) — dipanggil dari POST /api/acc/[token] saat approver
// klik "Tolak Dokumen". Satu penolakan dari SIAPAPUN di stage yang sedang
// berjalan langsung MENGHENTIKAN seluruh cycle (bukan cuma stage itu) — admin
// harus perbaiki dokumen & upload ulang untuk memulai cycle baru dari awal.
// ─────────────────────────────────────────────────────────────────────────────
export interface RejectResult {
  cycleId: number;
  nomorDokumen: string;
  role: ApprovalRole;
  nama: string | null;
  email: string;
}

export async function rejectApprovalAction(
  client: PoolClient,
  actionId: number,
  reason: string
): Promise<RejectResult> {
  const actionResult = await client.query(
    `SELECT cycle_id, role, nama, email FROM procedure_approval_actions WHERE id = $1`,
    [actionId]
  );
  const row = actionResult.rows[0];
  const cycleId: number = row.cycle_id;
  const role: ApprovalRole = row.role;

  await client.query(
    `UPDATE procedure_approval_actions
     SET acc_status = 'rejected', acc_at = NOW(), reject_reason = $2
     WHERE id = $1`,
    [actionId, reason]
  );

  const cycleResult = await client.query(
    `UPDATE procedure_approval_cycles
     SET status = 'rejected'
     WHERE id = $1
     RETURNING nomor_dokumen`,
    [cycleId]
  );
  const nomorDokumen: string = cycleResult.rows[0].nomor_dokumen;

  await client.query(
    `UPDATE procedure_documents
     SET status = 'Ditolak', updated_at = CURRENT_TIMESTAMP
     WHERE nomor_dokumen = $1`,
    [nomorDokumen]
  );

  return { cycleId, nomorDokumen, role, nama: row.nama, email: row.email };
}

export interface RejectionDetail {
  role: ApprovalRole;
  roleLabel: string;
  nama: string | null;
  email: string;
  reason: string;
  rejectedAt: string | null;
}

/**
 * Mengambil catatan penolakan terakhir untuk dokumen prosedur.
 * Hanya mengembalikan data jika penolakan tersebut terjadi pada siklus sebelum
 * currentCycleId (atau siklus terakhir) dan BELUM ADA siklus 'completed' setelahnya.
 */
export async function getLatestRejectionForDocument(
  client: PoolClient,
  nomorDokumen: string,
  currentCycleId?: number | null
): Promise<RejectionDetail | null> {
  const query = `
    SELECT a.role, a.nama, a.email, a.reject_reason, a.acc_at, c.id AS cycle_id
    FROM procedure_approval_actions a
    JOIN procedure_approval_cycles c ON c.id = a.cycle_id
    WHERE c.nomor_dokumen = $1
      AND a.acc_status = 'rejected'
      AND a.reject_reason IS NOT NULL
      AND TRIM(a.reject_reason) != ''
      ${currentCycleId ? 'AND c.id < $2' : ''}
    ORDER BY c.id DESC, a.id DESC
    LIMIT 1
  `;
  const params = currentCycleId ? [nomorDokumen, currentCycleId] : [nomorDokumen];
  const res = await client.query(query, params);
  if (res.rows.length === 0) return null;

  const row = res.rows[0];

  // Pastikan tidak ada siklus 'completed' setelah siklus penolakan ini
  const completedCheck = await client.query(
    `SELECT id FROM procedure_approval_cycles
     WHERE nomor_dokumen = $1
       AND status = 'completed'
       AND id > $2
     LIMIT 1`,
    [nomorDokumen, row.cycle_id]
  );
  if (completedCheck.rows.length > 0) {
    return null;
  }

  return {
    role: row.role as ApprovalRole,
    roleLabel: STAGE_DISPLAY[row.role as ApprovalRole] || row.role,
    nama: row.nama,
    email: row.email,
    reason: row.reject_reason,
    rejectedAt: row.acc_at ? new Date(row.acc_at).toISOString() : null,
  };
}