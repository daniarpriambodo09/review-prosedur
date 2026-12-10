// app/api/approval-dokumen/custom-barcode/route.ts
//
// Endpoint API untuk fitur "Approval Khusus":
// - PATCH: Mengubah mode approval dokumen ('normal' = Approval Biasa | 'custom' = Approval Khusus)
// - POST : Menyimpan posisi kotak barcode hasil drag & resize (draft atau konfirmasi final)

import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { logActivity } from '@/lib/activityLogger';
import {
  validateCustomBarcodeConfig,
  type CustomBarcodeConfig,
  type CustomBarcodeSlot,
} from '@/lib/pdfCustomBarcode';

export const dynamic = 'force-dynamic';

// ─────────────────────────────────────────────────────────────────────────────
// PATCH: Switch mode approval dokumen ('normal' | 'custom')
// ─────────────────────────────────────────────────────────────────────────────
export async function PATCH(request: NextRequest) {
  const client = await pool.connect();
  try {
    const body = await request.json();
    const { nomorDokumen, approvalMode } = body;

    if (!nomorDokumen || typeof nomorDokumen !== 'string') {
      return NextResponse.json({ error: 'Nomor dokumen wajib diisi.' }, { status: 400 });
    }

    if (approvalMode !== 'normal' && approvalMode !== 'custom') {
      return NextResponse.json(
        { error: 'Mode approval tidak valid. Gunakan "normal" atau "custom".' },
        { status: 400 }
      );
    }

    // Pastikan tidak mengubah mode ketika siklus approval sedang in_progress
    const activeCheck = await client.query(
      `SELECT id FROM procedure_approval_cycles
       WHERE nomor_dokumen = $1 AND status = 'in_progress'
       LIMIT 1`,
      [nomorDokumen]
    );
    if (activeCheck.rows.length > 0) {
      return NextResponse.json(
        { error: 'Tidak dapat mengubah jenis approval saat proses approval sedang berjalan.' },
        { status: 409 }
      );
    }

    const res = await client.query(
      `UPDATE procedure_documents
       SET approval_mode = $1, updated_at = CURRENT_TIMESTAMP
       WHERE nomor_dokumen = $2
       RETURNING nomor_dokumen, nama_dokumen, approval_mode, custom_barcode_positions`,
      [approvalMode, nomorDokumen]
    );

    if (res.rows.length === 0) {
      return NextResponse.json({ error: 'Dokumen tidak ditemukan.' }, { status: 404 });
    }

    const row = res.rows[0];
    await logActivity({
      username: 'admin',
      activityType: 'update',
      activityDescription: `Mengubah mode approval dokumen ${row.nomor_dokumen} (${row.nama_dokumen}) menjadi ${
        approvalMode === 'custom' ? 'Approval Khusus (Barcode Custom)' : 'Approval Biasa'
      }`,
      targetType: 'procedure',
      targetId: row.nomor_dokumen,
    });

    return NextResponse.json({
      success: true,
      approvalMode: row.approval_mode,
      customBarcodePositions: row.custom_barcode_positions || null,
      message:
        approvalMode === 'custom'
          ? 'Mode diubah ke Approval Khusus. Silakan atur posisi barcode approver sebelum memulai approval.'
          : 'Mode diubah ke Approval Biasa.',
    });
  } catch (err: any) {
    console.error('Error switching approval mode:', err);
    return NextResponse.json(
      { error: err?.message || 'Gagal mengubah mode approval.' },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// POST: Simpan atau konfirmasi posisi barcode custom untuk Approval Khusus
// ─────────────────────────────────────────────────────────────────────────────
export async function POST(request: NextRequest) {
  const client = await pool.connect();
  try {
    const body = await request.json();
    const { nomorDokumen, slots, confirmed } = body as {
      nomorDokumen: string;
      slots: CustomBarcodeSlot[];
      confirmed: boolean;
    };

    if (!nomorDokumen || typeof nomorDokumen !== 'string') {
      return NextResponse.json({ error: 'Nomor dokumen wajib diisi.' }, { status: 400 });
    }

    if (!Array.isArray(slots)) {
      return NextResponse.json({ error: 'Daftar posisi barcode tidak valid.' }, { status: 400 });
    }

    // Sanitasi setiap slot agar rasio tetap valid dalam [0..1]
    const sanitizedSlots: CustomBarcodeSlot[] = slots.map(s => ({
      id: String(s.id || `${s.role}-${s.approverIndex}`),
      role: s.role,
      approverIndex: Number(s.approverIndex) || 0,
      approverId: s.approverId ?? null,
      nama: String(s.nama || ''),
      email: String(s.email || ''),
      pageNumber: Math.max(1, Math.round(Number(s.pageNumber) || 1)),
      xRatio: Math.max(0, Math.min(1, Number(s.xRatio) || 0)),
      yRatio: Math.max(0, Math.min(1, Number(s.yRatio) || 0)),
      widthRatio: Math.max(0.01, Math.min(1, Number(s.widthRatio) || 0.1)),
      heightRatio: Math.max(0.01, Math.min(1, Number(s.heightRatio) || 0.1)),
    }));

    // Ambil active file id & approvers untuk validasi
    const fileRes = await client.query(
      `SELECT id FROM active_procedure_files WHERE nomor_dokumen = $1 LIMIT 1`,
      [nomorDokumen]
    );
    const activeFileId = fileRes.rows[0]?.id ?? null;

    const approversRes = await client.query(
      `SELECT id, role, nama, email
       FROM procedure_approvers
       WHERE nomor_dokumen = $1
       ORDER BY role, grup, urutan, id`,
      [nomorDokumen]
    );

    const nowIso = new Date().toISOString();
    const config: CustomBarcodeConfig = {
      confirmed: Boolean(confirmed),
      confirmedAt: confirmed ? nowIso : null,
      updatedAt: nowIso,
      fileId: activeFileId,
      slots: sanitizedSlots,
    };

    // Jika admin mengkonfirmasi, pastikan SEMUA approver sudah punya posisi barcode valid
    if (confirmed) {
      const check = validateCustomBarcodeConfig(config, approversRes.rows);
      if (!check.valid) {
        return NextResponse.json(
          { error: check.reason || 'Posisi barcode belum lengkap untuk semua approver.' },
          { status: 400 }
        );
      }
    }

    const updateRes = await client.query(
      `UPDATE procedure_documents
       SET approval_mode = 'custom',
           custom_barcode_positions = $1,
           updated_at = CURRENT_TIMESTAMP
       WHERE nomor_dokumen = $2
       RETURNING nomor_dokumen, nama_dokumen`,
      [JSON.stringify(config), nomorDokumen]
    );

    if (updateRes.rows.length === 0) {
      return NextResponse.json({ error: 'Dokumen tidak ditemukan.' }, { status: 404 });
    }

    const doc = updateRes.rows[0];

    await logActivity({
      username: 'admin',
      activityType: 'update',
      activityDescription: confirmed
        ? `Mengonfirmasi posisi ${sanitizedSlots.length} barcode Approval Khusus untuk dokumen ${doc.nomor_dokumen} (${doc.nama_dokumen})`
        : `Menyimpan draft posisi ${sanitizedSlots.length} barcode Approval Khusus untuk dokumen ${doc.nomor_dokumen} (${doc.nama_dokumen})`,
      targetType: 'procedure',
      targetId: doc.nomor_dokumen,
    });

    return NextResponse.json({
      success: true,
      customBarcodePositions: config,
      message: confirmed
        ? 'Posisi barcode berhasil dikonfirmasi! Dokumen sekarang siap masuk ke tahap Approval Khusus.'
        : 'Draft posisi barcode disimpan. Silakan review barcode dummy dan klik Konfirmasi.',
    });
  } catch (err: any) {
    console.error('Error saving custom barcode positions:', err);
    return NextResponse.json(
      { error: err?.message || 'Gagal menyimpan posisi barcode.' },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}
