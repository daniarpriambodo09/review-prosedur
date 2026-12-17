// app/api/procedures/route.ts
//
// ============================================================================
// PERUBAHAN BESAR — Eskalasi 2 tahap + fix "abaikan tahun"
// ============================================================================
// Alur lama: 1x reminder ke PIC di (tanggalApproval - 2 bulan), auto-expire ke
//            'Relevan' di (tanggalApproval + 2 bulan). Perhitungan tanggal
//            SALAH karena memakai tahun asli dari tanggal_selesai_approval,
//            bukan tahun berjalan -> begitu tahun dokumen sudah lewat,
//            reminder langsung terpicu instan & auto-expire tidak pernah
//            reset lagi di tahun berikutnya.
//
// Alur baru (SEMUA perhitungan tanggal SEKARANG abaikan tahun asli dokumen —
// yang dipakai cuma hari & bulannya, dicocokkan ke kemunculan terdekat dari
// "sekarang"):
//   T-2 bulan  -> email ke PIC (tahap 1)
//   T-1 bulan  -> KALAU PIC belum kasih status (Relevan/Revisi/Obsolete),
//                 email ke MANAGER departemen PIC tsb (tahap 2)
//   T-0        -> KALAU masih belum ada status sama sekali, dokumen otomatis
//                 jadi 'Relevan'
//   Sepanjang T-2bulan s/d T-0, dokumen tetap muncul & tetap bisa diubah
//   statusnya oleh PIC di halaman review-page-owner (tidak berubah dari
//   sebelumnya — window kelayakan tampil diatur di file itu, bukan di sini).
//
// Manager dicari dari tabel staff_directory: departemen PIC (kode pertama di
// kolom procedure_documents.pic) dicocokkan ke staff dengan is_manager=true
// di departemen yang sama (termasuk manager gabungan departemen, mis.
// 'FATP-EXIM').
//
// ============================================================================
// 🆕 FIX — cycle_deadline_at eksplisit (bug jadwal manual langsung ter-cancel)
// ============================================================================
// SEBELUMNYA, autoExpireAtDeadline() menghitung ulang T-0 dari hari-bulan
// tanggalSelesaiApproval dicocokkan ke TAHUN BERJALAN setiap kali endpoint ini
// diakses. Untuk dokumen yang hari-bulan approvalnya sudah lewat di tahun ini
// (kasus umum untuk dokumen lama), itu membuat fungsi tsb SELALU menganggap
// "sudah lewat deadline" sepanjang sisa tahun — termasuk untuk jadwal yang
// BARU SAJA dibuat admin lewat "Atur Jadwal" di /status-review, sehingga
// status & jadwal langsung dibatalkan lagi di request berikutnya.
//
// SEKARANG deadline (T-0) disimpan eksplisit di kolom email_schedules.
// cycle_deadline_at setiap kali sebuah siklus (baik otomatis tahunan maupun
// manual dari admin) dibuat/di-reset — autoExpireAtDeadline() tinggal
// membaca kolom ini, tidak menebak-nebak lagi.
//
// 🆕 FIX — is_manual (tanggal approval ikut pindah kalau direview di bawah
// jadwal manual)
// ============================================================================
// Kalau admin mengatur jadwal manual (Atur Jadwal) untuk dokumen yang
// tanggal_selesai_approval aslinya sudah sangat lampau, dan PIC benar-benar
// mereview dokumen itu, maka tanggal_selesai_approval di-reset ke TANGGAL
// REVIEW tsb (lihat app/api/reviews/route.ts) — supaya siklus tahunan
// berikutnya berpatokan ke tanggal yang relevan, bukan tanggal lampau yang
// sudah tidak berarti. Flag is_manual di email_schedules menandai jadwal mana
// yang "manual" (di-set oleh app/api/email-schedules/route.ts PUT), berbeda
// dari jadwal siklus tahunan otomatis (createOrResetSchedule di bawah, yang
// SELALU set is_manual = FALSE).
// ============================================================================

import { NextRequest, NextResponse } from 'next/server';
import pool, { formatTimestampLocal } from '@/lib/db';
import { logActivity } from '@/lib/activityLogger';
import { extractDateYYYYMMDD, parseDateParts } from '@/lib/dateUtils';

// Status yang TIDAK PERNAH disentuh chain auto-status di bawah ini.
// CATATAN: 'Relevan' & 'Telah dibaca' SENGAJA tidak dimasukkan ke sini —
// keduanya tetap perlu dicek ulang tiap load (Relevan -> kemungkinan
// reaktivasi tahunan; Telah dibaca -> kemungkinan auto-expire di T-0 kalau
// PIC buka dokumennya tapi tidak pernah kasih status).
const PROTECTED_STATUSES = [
  'Revisi', 'Obsolete',
  'Menunggu ACC Prepared', 'Menunggu ACC Checked', 'Menunggu ACC Approved',
  'Ditolak',
];

// Toleransi maintenance server — HARUS SAMA dengan GRACE_DAYS di
// send_email.py. Kalau tanggal target (T-2bulan/T-1bulan) sudah lewat lebih
// dari ini SEBELUM sempat ada yang membuka aplikasi (mis. server mati
// beberapa hari), dokumen TIDAK direaktivasi cycle ini — tetap 'Relevan',
// menunggu siklus tahun depan. Ini mencegah status 'Belum dikirim' muncul
// tiba-tiba di UI untuk jadwal yang sudah pasti bakal di-skip oleh
// send_email.py, sekaligus mencegah data email_schedules yang stale.
const GRACE_DAYS = 1;

// ── Helper tanggal: abaikan tahun, cari kemunculan hari-bulan berikutnya ────

function dateOnly(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function dayMonthOf(tanggal: string): { month: number; day: number } | null {
  const parts = parseDateParts(tanggal);
  if (!parts) return null;
  return { month: parts.month, day: parts.day };
}

// Kemunculan hari-bulan (abaikan tahun asli) yang PALING DEKAT dan >= reference.
// Kalau hari-bulan itu sudah lewat tahun ini (relatif ke reference), pakai tahun depan.
function nextOccurrence(month: number, day: number, reference: Date): Date {
  const ref = dateOnly(reference);
  let occ = new Date(ref.getFullYear(), month, day);
  if (occ < ref) occ = new Date(ref.getFullYear() + 1, month, day);
  return occ;
}

function addMonths(date: Date, delta: number, hour = 8): Date {
  return new Date(date.getFullYear(), date.getMonth() + delta, date.getDate(), hour, 0, 0);
}

// Tanggal 1 pada bulan (date.month + delta) — dipakai utk reminder PIC/Manager.
// Contoh: deadline 3 Desember, delta -2 -> 1 Oktober (BUKAN 3 Oktober).
// Kita cuma lihat BULAN dari deadline, bukan tanggal persisnya, sesuai
// keputusan bisnis: reminder selalu jatuh di awal bulan.
function addMonthsFirstDay(date: Date, delta: number, hour = 8): Date {
  return new Date(date.getFullYear(), date.getMonth() + delta, 1, hour, 0, 0);
}

// Apakah "reference" (biasanya now) masih dalam window [target, target + GRACE_DAYS]?
// Dipakai sebagai gate: kalau target sudah lewat lebih dari GRACE_DAYS
// sebelum aplikasi sempat mengecek, JANGAN reaktivasi cycle ini — biar
// konsisten dengan send_email.py yang juga akan menolak kirim susulan
// setelah toleransi ini lewat.
function isWithinGraceWindow(target: Date, reference: Date): boolean {
  if (reference < target) return false; // belum sampai tanggalnya sama sekali
  const graceEnd = new Date(
    target.getFullYear(), target.getMonth(), target.getDate() + GRACE_DAYS,
    23, 59, 59, 999
  );
  return reference <= graceEnd;
}

// Deadline (T-0) siklus AKTIF SEKARANG untuk sebuah tanggalApproval, dihitung
// dari "reference" (biasanya "now"). Ini basis semua perhitungan T-2bulan/T-1bulan
// UNTUK SIKLUS OTOMATIS TAHUNAN. Untuk siklus manual (Atur Jadwal), deadline
// TIDAK dihitung dari sini — lihat cycle_deadline_at di email_schedules.
function currentCycleDeadline(tanggalApproval: string, reference: Date = new Date()): Date | null {
  const dm = dayMonthOf(tanggalApproval);
  if (!dm) return null;
  return nextOccurrence(dm.month, dm.day, reference);
}

// Sudah lewat deadline (T-0) siklus saat ini? HANYA dipakai sebagai fallback
// di autoExpireAtDeadline() untuk baris email_schedules lama yang belum
// punya cycle_deadline_at terisi.
function isPastDeadline(tanggalApproval: string, reference: Date = new Date()): boolean {
  const dm = dayMonthOf(tanggalApproval);
  if (!dm) return false;
  const ref = dateOnly(reference);
  let deadlineThisYear = new Date(ref.getFullYear(), dm.month, dm.day);
  return ref >= deadlineThisYear;
}

// NOTE: resolusi email manager (departemen PIC -> department_managers ->
// staff_directory) dilakukan di send_email.py (fungsi resolve_manager),
// bukan di sini — Node cuma menyimpan manager_email_scheduled_at, Python
// yang benar-benar mengeksekusi pengiriman & lookup manager-nya.

async function getEmailScheduleConfig(client: any) {
  try {
    const res = await client.query(`
      SELECT pic_reminder_months_before, pic_send_day_of_month, pic_send_hour, pic_send_minute,
             manager_reminder_months_before, manager_send_day_of_month, manager_send_hour, manager_send_minute
      FROM email_schedule_settings
      ORDER BY id ASC LIMIT 1;
    `);
    if (res.rows.length > 0) return res.rows[0];
  } catch { }
  return {
    pic_reminder_months_before: 2,
    pic_send_day_of_month: 1,
    pic_send_hour: 8,
    pic_send_minute: 0,
    manager_reminder_months_before: 1,
    manager_send_day_of_month: 1,
    manager_send_hour: 8,
    manager_send_minute: 0,
  };
}

// ── Buat/reset jadwal email 2-tahap untuk sebuah dokumen ────────────────────
// Dipanggil saat dokumen masuk 'Menunggu' (baru dibuat / reaktivasi tahunan).
// is_manual SELALU FALSE di sini — jalur ini khusus SIKLUS OTOMATIS TAHUNAN.
// Jadwal MANUAL (Atur Jadwal oleh admin) dibuat lewat
// app/api/email-schedules/route.ts (PUT), bukan lewat fungsi ini.
async function createOrResetSchedule(
  client: any,
  nomorDokumen: string,
  tanggalApproval: string,
  needsReview: boolean | null
): Promise<Date> {
  const now = new Date();
  const deadline = currentCycleDeadline(tanggalApproval, now) as Date; // sudah divalidasi non-null sebelum dipanggil

  // Baca konfigurasi tanggal dan jam default yang diatur admin di menu Pengaturan Jadwal
  const cfg = await getEmailScheduleConfig(client);
  const picMonths = cfg.pic_reminder_months_before ?? 2;
  const picDay = Math.max(1, Math.min(28, cfg.pic_send_day_of_month ?? 1));
  const picHour = cfg.pic_send_hour ?? 8;
  const picMin = cfg.pic_send_minute ?? 0;

  const mgrMonths = cfg.manager_reminder_months_before ?? 1;
  const mgrDay = Math.max(1, Math.min(28, cfg.manager_send_day_of_month ?? 1));
  const mgrHour = cfg.manager_send_hour ?? 8;
  const mgrMin = cfg.manager_send_minute ?? 0;

  const picScheduledAt = needsReview === true
    ? now
    : new Date(deadline.getFullYear(), deadline.getMonth() - picMonths, picDay, picHour, picMin, 0);

  const managerScheduledAt = new Date(
    deadline.getFullYear(),
    deadline.getMonth() - mgrMonths,
    mgrDay,
    mgrHour,
    mgrMin,
    0
  );

  // 🆕 cycleDeadline disimpan EKSPLISIT — inilah yang dipakai
  // autoExpireAtDeadline() untuk menentukan T-0, BUKAN dihitung ulang dari
  // tanggalApproval setiap kali endpoint ini diakses.
  const cycleDeadline = deadline;

  const picScheduledAtStr = formatTimestampLocal(picScheduledAt);
  const managerScheduledAtStr = formatTimestampLocal(managerScheduledAt);
  const cycleDeadlineStr = formatTimestampLocal(cycleDeadline);

  // Resolusi nama manager untuk disimpan di email_schedules
  let managerName: string | null = null;
  try {
    const mgrRes = await client.query(`
      SELECT string_agg(DISTINCT m.nama, ', ') as mgr_name
      FROM procedure_documents pd
      LEFT JOIN (
        SELECT 
          s.kode,
          s.unit_type,
          s.unit_id,
          CASE 
            WHEN s.unit_type = 'department' THEN s.unit_id
            WHEN s.unit_type = 'section' THEN sec.department_id
          END AS dept_id
        FROM staff_directory s
        LEFT JOIN sections sec ON s.unit_type = 'section' AND sec.id = s.unit_id
      ) pinfo ON pinfo.kode = UPPER(SPLIT_PART(REPLACE(pd.pic, ' ', ''), ',', 1))
      LEFT JOIN staff_directory m ON m.is_manager = true
      LEFT JOIN sections msec ON m.unit_type = 'section' AND msec.id = m.unit_id
      LEFT JOIN department_managers dm ON dm.manager_kode = m.kode
      WHERE pd.nomor_dokumen = $1
        AND (
          (pinfo.dept_id IS NOT NULL AND dm.department_id = pinfo.dept_id)
          OR (pinfo.dept_id IS NOT NULL AND (
              (m.unit_type = 'department' AND m.unit_id = pinfo.dept_id)
              OR (m.unit_type = 'section' AND msec.department_id = pinfo.dept_id)
          ))
          OR (pinfo.unit_type = 'section' AND m.unit_type = 'section' AND m.unit_id = pinfo.unit_id)
          OR (m.unit_type = 'department' AND EXISTS (
              SELECT 1 FROM departments d WHERE d.id = m.unit_id AND UPPER(d.nama) = UPPER(pd.owner)
          ))
          OR (m.unit_type = 'section' AND EXISTS (
              SELECT 1 FROM sections s2 WHERE s2.id = m.unit_id AND UPPER(s2.nama) = UPPER(pd.owner)
          ))
        )
    `, [nomorDokumen]);
    managerName = mgrRes.rows[0]?.mgr_name || null;
  } catch {}

  const existing = await client.query(
    `SELECT id FROM email_schedules WHERE nomor_dokumen = $1 LIMIT 1`,
    [nomorDokumen]
  );

  if (existing.rows.length > 0) {
    await client.query(
      `UPDATE email_schedules
       SET scheduled_email_at          = $2,
           email_status                = 'pending',
           last_sent_at                = NULL,
           manager_email_scheduled_at  = $3,
           manager_email_status        = 'not_applicable',
           manager_email_sent_at       = NULL,
           manager_email_error         = NULL,
           manager_name                = COALESCE($5, manager_name),
           cycle_deadline_at           = $4,
           is_manual                   = FALSE,
           retry_count                 = 0,
           error_message               = NULL,
           updated_at                  = CURRENT_TIMESTAMP
       WHERE nomor_dokumen = $1`,
      [nomorDokumen, picScheduledAtStr, managerScheduledAtStr, cycleDeadlineStr, managerName]
    );
  } else {
    await client.query(
      `INSERT INTO email_schedules
         (nomor_dokumen, scheduled_email_at, email_status,
          manager_email_scheduled_at, manager_email_status, cycle_deadline_at, manager_name, is_manual)
       VALUES ($1, $2, 'pending', $3, 'not_applicable', $4, $5, FALSE)`,
      [nomorDokumen, picScheduledAtStr, managerScheduledAtStr, cycleDeadlineStr, managerName]
    );
  }

  return picScheduledAt;
}

// ─── Langkah 1: auto-set 'Relevan' TEPAT DI T-0 kalau belum ada status ──────
// 🐛 FIX: deadline (T-0) SEKARANG dibaca dari cycle_deadline_at milik jadwal
// yang sedang aktif — BUKAN dihitung ulang dari hari-bulan tanggalSelesai-
// Approval yang dicocokkan ke "tahun ini". Cara lama itu bug: begitu hari-
// bulan tsb sudah lewat DI TAHUN INI (hampir selalu true untuk dokumen yang
// sudah lama ada di sistem), isPastDeadline() akan SELALU bernilai true
// sepanjang sisa tahun — termasuk untuk jadwal yang BARU SAJA dibuat admin
// lewat "Atur Jadwal" di /status-review, sehingga langsung dibatalkan lagi
// di request berikutnya.
async function autoExpireAtDeadline(
  client: any,
  nomorDokumen: string,
  tanggal: string,
  status: string
): Promise<string> {
  const isWorkflowStatus =
    status === '-' ||
    status === 'Telah dibaca' ||
    status.startsWith('Belum dikirim') ||
    status.startsWith('Telah terkirim');

  if (!isWorkflowStatus) {
    return status;
  }

  const scheduleResult = await client.query(
    `SELECT cycle_deadline_at FROM email_schedules WHERE nomor_dokumen = $1 LIMIT 1`,
    [nomorDokumen]
  );

  let pastDeadline: boolean;
  let effectiveDeadlineTs: string | null = null;
  if (scheduleResult.rows.length > 0 && scheduleResult.rows[0].cycle_deadline_at) {
    pastDeadline = new Date() >= new Date(scheduleResult.rows[0].cycle_deadline_at);
    effectiveDeadlineTs = scheduleResult.rows[0].cycle_deadline_at;
  } else {
    // Fallback — jadwal lama yang dibuat sebelum kolom cycle_deadline_at ada.
    // Akan otomatis terisi begitu jadwal ini di-reset (reaktivasi tahunan
    // atau Atur Jadwal manual), setelah itu tidak lagi lewat jalur ini.
    pastDeadline = isPastDeadline(tanggal);
    const ymd = extractDateYYYYMMDD(tanggal);
    if (ymd) effectiveDeadlineTs = `${ymd} 00:00:00`;
  }

  if (!pastDeadline) return status;

  await client.query(
    `UPDATE procedure_documents
     SET status = 'Relevan', updated_at = COALESCE($3::timestamp, CURRENT_TIMESTAMP)
     WHERE nomor_dokumen = $1 AND status = $2`,
    [nomorDokumen, status, effectiveDeadlineTs]
  );
  // Tandai schedule lama selesai (biar tidak terus dicoba kirim kalau masih pending)
  await client.query(
    `UPDATE email_schedules
     SET email_status = CASE WHEN email_status = 'pending' THEN 'cancelled' ELSE email_status END,
         manager_email_status = CASE WHEN manager_email_status IN ('pending') THEN 'skipped' ELSE manager_email_status END,
         updated_at = CURRENT_TIMESTAMP
     WHERE nomor_dokumen = $1`,
    [nomorDokumen]
  );
  return 'Relevan';
}

// ─── Langkah 2: reaktivasi tahunan → 'Menunggu' + jadwal baru ──────────────
// Dokumen yang sudah 'Relevan' dari siklus tahun lalu, dicek apakah siklus
// TAHUN INI sudah masuk window (T-2bulan sudah tercapai).
async function autoReactivate(
  client: any,
  nomorDokumen: string,
  tanggal: string,
  status: string
): Promise<string> {
  if (status !== 'Relevan') return status;

  const deadline = currentCycleDeadline(tanggal);
  if (!deadline) return status;

  const picScheduleStart = addMonthsFirstDay(deadline, -2);
  const now = new Date();

  if (now < picScheduleStart) return status; // belum masuk window siklus baru

  if (!isWithinGraceWindow(picScheduleStart, now)) {
    // Tanggal target (T-2bulan) sudah lewat lebih dari GRACE_DAYS SEBELUM
    // sempat ada yang membuka aplikasi (mis. server mati beberapa hari).
    // JANGAN reaktivasi cycle ini — biarkan tetap 'Relevan', tunggu siklus
    // TAHUN DEPAN. Mencegah status 'Belum dikirim' muncul di UI utk jadwal
    // yang toh akan ditolak send_email.py juga.
    return status;
  }

  // Kalau sudah pernah masuk siklus baru (ada email_schedules yang masih
  // relevan utk deadline ini), jangan dobel-reset — cek lewat scheduled_email_at
  // apakah sudah "mendekati" deadline sekarang (dalam 3 bulan ke depan).
  const existing = await client.query(
    `SELECT scheduled_email_at FROM email_schedules WHERE nomor_dokumen = $1`,
    [nomorDokumen]
  );
  if (existing.rows.length > 0) {
    const sched = new Date(existing.rows[0].scheduled_email_at);
    const monthsDiff = (deadline.getFullYear() - sched.getFullYear()) * 12 + (deadline.getMonth() - sched.getMonth());
    if (monthsDiff <= 2 && monthsDiff >= 0) {
      // schedule yang ada masih untuk siklus deadline yang sama -> jangan reset
      return status;
    }
  }

  await client.query(
    `UPDATE procedure_documents
     SET status = 'Menunggu', updated_at = CURRENT_TIMESTAMP
     WHERE nomor_dokumen = $1 AND status = 'Relevan'`,
    [nomorDokumen]
  );
  await createOrResetSchedule(client, nomorDokumen, tanggal, null);
  return 'Menunggu';
}

// ─── Langkah 3: dari 'Menunggu' → 'Belum dikirim ke PIC' (siap dikirim scheduler) ──
async function autoScheduleAndActivate(
  client: any,
  nomorDokumen: string,
  tanggal: string,
  status: string
): Promise<string> {
  if (status !== 'Menunggu') return status;

  const check = await client.query(
    `SELECT id FROM email_schedules WHERE nomor_dokumen = $1 LIMIT 1`,
    [nomorDokumen]
  );
  if (check.rows.length === 0) {
    await createOrResetSchedule(client, nomorDokumen, tanggal, null);
  }

  await client.query(
    `UPDATE procedure_documents
     SET status = 'Belum dikirim ke PIC', updated_at = CURRENT_TIMESTAMP
     WHERE nomor_dokumen = $1 AND status = 'Menunggu'`,
    [nomorDokumen]
  );
  return 'Belum dikirim ke PIC';
}

// ─── Master chain ────────────────────────────────────────────────────────────
async function runAutoStatusChain(
  client: any,
  nomorDokumen: string,
  tanggal: string,
  dbStatus: string,
  scheduleRow?: any
): Promise<string> {
  // 'Relevan' -> satu-satunya jalur yang perlu dicek reaktivasi tahunan.
  if (dbStatus === 'Relevan') {
    const afterReactivate = await autoReactivate(client, nomorDokumen, tanggal, dbStatus);
    if (afterReactivate !== dbStatus) {
      return await autoScheduleAndActivate(client, nomorDokumen, tanggal, afterReactivate);
    }
    return afterReactivate;
  }

  // Revisi/Obsolete/status alur ACC -> diamkan sepenuhnya, menunggu admin / proses ACC.
  if (PROTECTED_STATUSES.includes(dbStatus)) return dbStatus;

  // Cek apakah sudah menyentuh deadline (T-0) tanpa PIC memberi status.
  const afterDeadline = await autoExpireAtDeadline(client, nomorDokumen, tanggal, dbStatus);
  if (afterDeadline === 'Relevan') return 'Relevan';

  // Jika dokumen masih dalam alur review workflow (Belum dikirim*, Telah terkirim*, Telah dibaca, '-', dsb)
  let sched = scheduleRow;
  if (!sched) {
    const sRes = await client.query(
      `SELECT scheduled_email_at, email_status, last_sent_at, manager_email_scheduled_at, manager_email_status, manager_email_sent_at, manager_name
       FROM email_schedules WHERE nomor_dokumen = $1 LIMIT 1`,
      [nomorDokumen]
    );
    sched = sRes.rows[0];
  }

  if (sched) {
    const now = new Date();
    const mgrSchedAt = sched.manager_email_scheduled_at ? new Date(sched.manager_email_scheduled_at) : null;
    const mgrSent = sched.manager_email_status === 'sent' || !!sched.manager_email_sent_at;
    const picSent = sched.email_status === 'sent' || !!sched.last_sent_at;
    const mgrName = sched.manager_name ? String(sched.manager_name).trim() : '';

    // Cek apakah sudah masuk tahap 2 (Eskalasi Manager di Bulan ke-2)
    const isManagerStage = mgrSchedAt && now >= mgrSchedAt;

    let targetStatus = dbStatus;
    if (isManagerStage) {
      if (mgrSent || dbStatus.startsWith('Telah terkirim ke MGR')) {
        targetStatus = mgrName ? `Telah terkirim ke MGR (${mgrName})` : 'Telah terkirim ke MGR';
      } else {
        targetStatus = mgrName ? `Belum dikirim ke MGR (${mgrName})` : 'Belum dikirim ke MGR';
      }
    } else {
      // Tahap 1: PIC di Bulan ke-1
      if (dbStatus === 'Telah dibaca') {
        targetStatus = 'Telah dibaca'; // pertahankan jika PIC sudah membuka dokumen
      } else if (picSent || dbStatus === 'Telah terkirim' || dbStatus === 'Telah terkirim ke PIC') {
        targetStatus = 'Telah terkirim ke PIC';
      } else {
        targetStatus = 'Belum dikirim ke PIC';
      }
    }

    if (targetStatus !== dbStatus) {
      await client.query(
        `UPDATE procedure_documents
         SET status = $1, updated_at = CURRENT_TIMESTAMP
         WHERE nomor_dokumen = $2 AND status = $3`,
        [targetStatus, nomorDokumen, dbStatus]
      );
      return targetStatus;
    }
  }

  return dbStatus;
}

// ─── Resolve status awal saat dokumen baru ditambahkan ───────────────────────
async function resolveInitialStatus(
  client: any,
  nomorDokumen: string,
  tanggal: string | null,
  needsReview: boolean | null = null
): Promise<string> {
  if (needsReview === false) return 'Relevan';
  if (!tanggal) return 'Relevan';

  const deadline = currentCycleDeadline(tanggal);
  if (!deadline) return 'Relevan';

  const picScheduleStart = addMonthsFirstDay(deadline, -2);
  const now = new Date();

  if (needsReview === true) {
    await createOrResetSchedule(client, nomorDokumen, tanggal, true);
    return 'Belum dikirim ke PIC';
  }

  if (now < picScheduleStart) return 'Relevan'; // belum masuk window, tunggu siklus berjalan alami

  if (!isWithinGraceWindow(picScheduleStart, now)) {
    // Sama seperti autoReactivate: window T-2bulan sudah lewat lebih dari
    // GRACE_DAYS sebelum dokumen ini ditambahkan -> jangan langsung 'Belum
    // dikirim', tunggu siklus tahun depan.
    return 'Relevan';
  }

  await createOrResetSchedule(client, nomorDokumen, tanggal, null);
  return 'Belum dikirim ke PIC';
}

// ── GET ───────────────────────────────────────────────────────────────────────
export async function GET(request: NextRequest) {
  const client = await pool.connect();
  try {
    const { searchParams } = new URL(request.url);
    const picParam = searchParams.get('pic');

    let query: string;
    let values: any[] = [];

    if (picParam) {
      if (picParam.includes('@')) {
        const emailLocalPart = picParam.split('@')[0].trim().toUpperCase();
        const picCodes = emailLocalPart
          .split(',')
          .map((c: string) => c.trim())
          .filter((c: string) => c.length > 0);

        const conditions: string[] = [];
        values = [];
        let idx = 1;

        for (const code of picCodes) {
          conditions.push(
            `$${idx} = ANY(string_to_array(REPLACE(UPPER(pd.pic), ' ', ''), ','))`
          );
          values.push(code);
          idx++;
        }

        conditions.push(`pd.email ILIKE $${idx}`);
        values.push(`%${picParam}%`);
        idx++;

        query = `
          SELECT pd.*,
                 es.last_sent_at,
                 es.scheduled_email_at,
                 es.email_status,
                 es.cycle_deadline_at,
                 es.manager_email_scheduled_at,
                 es.manager_email_status,
                 es.manager_email_sent_at,
                 COALESCE(NULLIF(pd.manager_name, ''), es.manager_name, mgr.mgr_names) AS manager_name,
                 COALESCE(NULLIF(pd.manager_email, ''), mgr.mgr_emails) AS manager_email,
                 mgr.mgr_names AS default_manager_name,
                 mgr.mgr_emails AS default_manager_email,
                 pdept.dept_nama AS pic_department_nama,
                 prr.latest_revision_requested_at,
                 pac.current_stage AS active_approval_stage,
                 pac.status AS active_approval_status
          FROM procedure_documents pd
          LEFT JOIN email_schedules es ON pd.nomor_dokumen = es.nomor_dokumen
          LEFT JOIN (
            SELECT nomor_dokumen, MAX(created_at) AS latest_revision_requested_at
            FROM pic_review_requests
            GROUP BY nomor_dokumen
          ) prr ON pd.nomor_dokumen = prr.nomor_dokumen
          LEFT JOIN (
            SELECT DISTINCT ON (nomor_dokumen)
              nomor_dokumen, current_stage, status
            FROM procedure_approval_cycles
            ORDER BY nomor_dokumen, id DESC
          ) pac ON pd.nomor_dokumen = pac.nomor_dokumen
          LEFT JOIN LATERAL (
            SELECT 
              COALESCE(d1.nama, d2.nama) AS dept_nama,
              COALESCE(d1.id, d2.id) AS dept_id
            FROM staff_directory s
            LEFT JOIN departments d1 ON s.unit_type = 'department' AND d1.id = s.unit_id
            LEFT JOIN sections sec ON s.unit_type = 'section' AND sec.id = s.unit_id
            LEFT JOIN departments d2 ON sec.department_id = d2.id
            WHERE s.kode = UPPER(SPLIT_PART(REPLACE(pd.pic, ' ', ''), ',', 1))
            LIMIT 1
          ) pdept ON true
          LEFT JOIN LATERAL (
            SELECT 
              string_agg(DISTINCT m.nama, ', ') AS mgr_names,
              string_agg(DISTINCT m.email, ', ') AS mgr_emails
            FROM staff_directory m
            LEFT JOIN sections msec ON m.unit_type = 'section' AND msec.id = m.unit_id
            LEFT JOIN department_managers dm ON dm.manager_kode = m.kode
            WHERE m.is_manager = true
              AND (
                (pdept.dept_id IS NOT NULL AND dm.department_id = pdept.dept_id)
                OR (pdept.dept_id IS NOT NULL AND (
                    (m.unit_type = 'department' AND m.unit_id = pdept.dept_id)
                    OR (m.unit_type = 'section' AND msec.department_id = pdept.dept_id)
                ))
                OR (pdept.dept_id IS NULL AND (
                    (m.unit_type = 'department' AND EXISTS (
                        SELECT 1 FROM departments d WHERE d.id = m.unit_id AND UPPER(d.nama) = UPPER(pd.owner)
                    ))
                    OR (m.unit_type = 'section' AND EXISTS (
                        SELECT 1 FROM sections s2 WHERE s2.id = m.unit_id AND UPPER(s2.nama) = UPPER(pd.owner)
                    ))
                ))
              )
          ) mgr ON true
          WHERE ${conditions.join(' OR ')}
          ORDER BY pd.created_at DESC
        `;
      } else {
        query = `
          SELECT pd.*,
                 es.last_sent_at,
                 es.scheduled_email_at,
                 es.email_status,
                 es.cycle_deadline_at,
                 es.manager_email_scheduled_at,
                 es.manager_email_status,
                 es.manager_email_sent_at,
                 COALESCE(NULLIF(pd.manager_name, ''), es.manager_name, mgr.mgr_names) AS manager_name,
                 COALESCE(NULLIF(pd.manager_email, ''), mgr.mgr_emails) AS manager_email,
                 mgr.mgr_names AS default_manager_name,
                 mgr.mgr_emails AS default_manager_email,
                 pdept.dept_nama AS pic_department_nama,
                 prr.latest_revision_requested_at,
                 pac.current_stage AS active_approval_stage,
                 pac.status AS active_approval_status
          FROM procedure_documents pd
          LEFT JOIN email_schedules es ON pd.nomor_dokumen = es.nomor_dokumen
          LEFT JOIN (
            SELECT nomor_dokumen, MAX(created_at) AS latest_revision_requested_at
            FROM pic_review_requests
            GROUP BY nomor_dokumen
          ) prr ON pd.nomor_dokumen = prr.nomor_dokumen
          LEFT JOIN (
            SELECT DISTINCT ON (nomor_dokumen)
              nomor_dokumen, current_stage, status
            FROM procedure_approval_cycles
            ORDER BY nomor_dokumen, id DESC
          ) pac ON pd.nomor_dokumen = pac.nomor_dokumen
          LEFT JOIN LATERAL (
            SELECT 
              COALESCE(d1.nama, d2.nama) AS dept_nama,
              COALESCE(d1.id, d2.id) AS dept_id
            FROM staff_directory s
            LEFT JOIN departments d1 ON s.unit_type = 'department' AND d1.id = s.unit_id
            LEFT JOIN sections sec ON s.unit_type = 'section' AND sec.id = s.unit_id
            LEFT JOIN departments d2 ON sec.department_id = d2.id
            WHERE s.kode = UPPER(SPLIT_PART(REPLACE(pd.pic, ' ', ''), ',', 1))
            LIMIT 1
          ) pdept ON true
          LEFT JOIN LATERAL (
            SELECT 
              string_agg(DISTINCT m.nama, ', ') AS mgr_names,
              string_agg(DISTINCT m.email, ', ') AS mgr_emails
            FROM staff_directory m
            LEFT JOIN sections msec ON m.unit_type = 'section' AND msec.id = m.unit_id
            LEFT JOIN department_managers dm ON dm.manager_kode = m.kode
            WHERE m.is_manager = true
              AND (
                (pdept.dept_id IS NOT NULL AND dm.department_id = pdept.dept_id)
                OR (pdept.dept_id IS NOT NULL AND (
                    (m.unit_type = 'department' AND m.unit_id = pdept.dept_id)
                    OR (m.unit_type = 'section' AND msec.department_id = pdept.dept_id)
                ))
                OR (pdept.dept_id IS NULL AND (
                    (m.unit_type = 'department' AND EXISTS (
                        SELECT 1 FROM departments d WHERE d.id = m.unit_id AND UPPER(d.nama) = UPPER(pd.owner)
                    ))
                    OR (m.unit_type = 'section' AND EXISTS (
                        SELECT 1 FROM sections s2 WHERE s2.id = m.unit_id AND UPPER(s2.nama) = UPPER(pd.owner)
                    ))
                ))
              )
          ) mgr ON true
          WHERE $1 = ANY(string_to_array(REPLACE(pd.pic, ' ', ''), ','))
          ORDER BY pd.created_at DESC
        `;
        values = [picParam];
      }
    } else {
      query = `
        SELECT pd.*,
               es.last_sent_at,
               es.scheduled_email_at,
               es.email_status,
               es.cycle_deadline_at,
               es.manager_email_scheduled_at,
               es.manager_email_status,
               es.manager_email_sent_at,
               COALESCE(NULLIF(pd.manager_name, ''), es.manager_name, mgr.mgr_names) AS manager_name,
               COALESCE(NULLIF(pd.manager_email, ''), mgr.mgr_emails) AS manager_email,
               mgr.mgr_names AS default_manager_name,
               mgr.mgr_emails AS default_manager_email,
               pdept.dept_nama AS pic_department_nama,
               prr.latest_revision_requested_at,
               pac.current_stage AS active_approval_stage,
               pac.status AS active_approval_status
        FROM procedure_documents pd
        LEFT JOIN email_schedules es ON pd.nomor_dokumen = es.nomor_dokumen
        LEFT JOIN (
          SELECT nomor_dokumen, MAX(created_at) AS latest_revision_requested_at
          FROM pic_review_requests
          GROUP BY nomor_dokumen
        ) prr ON pd.nomor_dokumen = prr.nomor_dokumen
        LEFT JOIN (
          SELECT DISTINCT ON (nomor_dokumen)
            nomor_dokumen, current_stage, status
          FROM procedure_approval_cycles
          ORDER BY nomor_dokumen, id DESC
        ) pac ON pd.nomor_dokumen = pac.nomor_dokumen
        LEFT JOIN LATERAL (
          SELECT 
            COALESCE(d1.nama, d2.nama) AS dept_nama,
            COALESCE(d1.id, d2.id) AS dept_id
          FROM staff_directory s
          LEFT JOIN departments d1 ON s.unit_type = 'department' AND d1.id = s.unit_id
          LEFT JOIN sections sec ON s.unit_type = 'section' AND sec.id = s.unit_id
          LEFT JOIN departments d2 ON sec.department_id = d2.id
          WHERE s.kode = UPPER(SPLIT_PART(REPLACE(pd.pic, ' ', ''), ',', 1))
          LIMIT 1
        ) pdept ON true
        LEFT JOIN LATERAL (
          SELECT 
            string_agg(DISTINCT m.nama, ', ') AS mgr_names,
            string_agg(DISTINCT m.email, ', ') AS mgr_emails
          FROM staff_directory m
          LEFT JOIN sections msec ON m.unit_type = 'section' AND msec.id = m.unit_id
          LEFT JOIN department_managers dm ON dm.manager_kode = m.kode
          WHERE m.is_manager = true
            AND (
              (pdept.dept_id IS NOT NULL AND dm.department_id = pdept.dept_id)
              OR (pdept.dept_id IS NOT NULL AND (
                  (m.unit_type = 'department' AND m.unit_id = pdept.dept_id)
                  OR (m.unit_type = 'section' AND msec.department_id = pdept.dept_id)
              ))
              OR (pdept.dept_id IS NULL AND (
                  (m.unit_type = 'department' AND EXISTS (
                      SELECT 1 FROM departments d WHERE d.id = m.unit_id AND UPPER(d.nama) = UPPER(pd.owner)
                  ))
                  OR (m.unit_type = 'section' AND EXISTS (
                      SELECT 1 FROM sections s2 WHERE s2.id = m.unit_id AND UPPER(s2.nama) = UPPER(pd.owner)
                  ))
              ))
            )
        ) mgr ON true
        ORDER BY pd.created_at DESC
      `;
      values = [];
    }

    const result = await client.query(query, values);

    const procedures = await Promise.all(
      result.rows.map(async (row: any) => {
        let effectiveStatus = row.status;
        if (row.active_approval_status === 'in_progress' && row.active_approval_stage) {
          const stageMap: Record<string, string> = {
            prepared: 'Menunggu ACC Prepared',
            checked: 'Menunggu ACC Checked',
            approved: 'Menunggu ACC Approved',
          };
          if (stageMap[row.active_approval_stage]) {
            effectiveStatus = stageMap[row.active_approval_stage];
          }
        }

        const resolvedStatus = await runAutoStatusChain(
          client,
          row.nomor_dokumen,
          row.tanggal_selesai_approval,
          effectiveStatus,
          row
        );

        return {
          id: row.id,
          namaDokumen: row.nama_dokumen,
          nomorDokumen: row.nomor_dokumen,
          levelDokumen: row.level_dokumen,
          tanggalSelesaiApproval: row.tanggal_selesai_approval,
          revisi: row.revisi,
          owner: row.owner,
          pic: row.pic,
          email: row.email,
          blockActivity: row.block_activity ?? null,
          status: resolvedStatus,
          isCustom: row.is_custom,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          lastSentAt: row.last_sent_at ?? null,
          scheduledEmailAt: row.scheduled_email_at ?? null,
          managerEmailScheduledAt: row.manager_email_scheduled_at ?? null,
          managerEmailStatus: row.manager_email_status ?? 'not_applicable',
          managerEmailSentAt: row.manager_email_sent_at ?? null,
          managerName: row.manager_name ?? null,
          managerEmail: row.manager_email ?? null,
          defaultManagerName: row.default_manager_name ?? null,
          defaultManagerEmail: row.default_manager_email ?? null,
          picDepartmentNama: row.pic_department_nama ?? null,
          lastReviewedAt: row.last_reviewed_at ?? null,
          reviewSeenAt: row.review_seen_at ?? null,
          revisionRequestedAt: row.latest_revision_requested_at ?? (row.status === 'Revisi' ? row.last_reviewed_at : null),
        };
      })
    );

    return NextResponse.json(procedures);
  } catch (error) {
    console.error('Error fetching procedures:', error);
    return NextResponse.json({ error: 'Failed to fetch procedures' }, { status: 500 });
  } finally {
    client.release();
  }
}

// ── POST — Tambah dokumen baru ────────────────────────────────────────────────
export async function POST(request: NextRequest) {
  const client = await pool.connect();
  try {
    const body = await request.json();
    const needsReview: boolean | null = body.needsReview ?? null;

    await client.query('BEGIN');

    const finalTanggal = (body.tanggalSelesaiApproval && String(body.tanggalSelesaiApproval).trim())
      ? String(body.tanggalSelesaiApproval).trim()
      : null;

    let status = 'Menunggu Setting Approver';
    if (!body.requestId && body.needsApproval === false) {
      status = await resolveInitialStatus(
        client,
        body.nomorDokumen,
        finalTanggal,
        needsReview
      );
    }

    const result = await client.query(
      `INSERT INTO procedure_documents
         (nama_dokumen, nomor_dokumen, level_dokumen, tanggal_selesai_approval,
          revisi, owner, pic, email, block_activity, status, is_custom)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING *`,
      [
        body.namaDokumen,
        body.nomorDokumen,
        body.levelDokumen,
        finalTanggal,
        body.revisi || '0',
        body.owner,
        body.pic,
        body.email || '',
        body.blockActivity || null,
        status,
        true,
      ]
    );

    // 🆕 Selesaikan permintaan dokumen baru dari PIC (jika ada requestId atau judul cocok)
    if (body.requestId) {
      await client.query(
        `UPDATE pic_document_requests
         SET status = 'completed', document_number = $1, updated_at = CURRENT_TIMESTAMP
         WHERE id = $2 AND status = 'pending'`,
        [body.nomorDokumen, body.requestId]
      );
    }
    await client.query(
      `UPDATE pic_document_requests
       SET status = 'completed', document_number = $1, updated_at = CURRENT_TIMESTAMP
       WHERE status = 'pending' AND LOWER(TRIM(title)) = LOWER(TRIM($2))`,
      [body.nomorDokumen, body.namaDokumen]
    );

    await client.query('COMMIT');

    const row = result.rows[0];

    await logActivity({
      username: 'admin',
      activityType: 'create',
      activityDescription: `Tambah prosedur baru ${body.namaDokumen}`,
      targetType: 'procedure',
      targetId: body.nomorDokumen,
    });

    return NextResponse.json(
      {
        id: row.id,
        namaDokumen: row.nama_dokumen,
        nomorDokumen: row.nomor_dokumen,
        levelDokumen: row.level_dokumen,
        tanggalSelesaiApproval: row.tanggal_selesai_approval,
        revisi: row.revisi,
        owner: row.owner,
        pic: row.pic,
        email: row.email,
        blockActivity: row.block_activity,
        status: row.status,
        isCustom: row.is_custom,
        lastReviewedAt: null,
        reviewSeenAt: null,
      },
      { status: 201 }
    );
  } catch (error: any) {
    await client.query('ROLLBACK');
    console.error('Error creating procedure:', error);
    if (error.code === '23505') {
      return NextResponse.json({ error: 'Nomor dokumen sudah ada' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Failed to create procedure' }, { status: 500 });
  } finally {
    client.release();
  }
}