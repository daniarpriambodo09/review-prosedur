// app/api/approval-dokumen/regular-barcode/route.ts
//
// Endpoint API untuk mengelola & mengedit barcode halaman pertama pada dokumen PDF reguler
// (termasuk dokumen lama yang sudah ter-generate sebelum fitur approval khusus ada):
// - GET : Memuat metadata barcode eksisting (Nama, Jabatan, Kode Verifikasi, & Koordinat Default/Custom).
// - POST: Menyimpan perubahan Nama, Jabatan, dan Posisi/Koordinat ke database +
//         me-render ulang halaman 1 PDF tanpa merusak halaman 2..N (in-place replaceFirstPage).

import { NextRequest, NextResponse } from 'next/server';
import { readFile, writeFile, mkdir } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import pool from '@/lib/db';
import { logActivity } from '@/lib/activityLogger';
import { getActiveSmtpSettings } from '@/lib/mailer';
import { generateFirstPage, type ApprovalPerson } from '@/lib/pdfFirstPage';
import { replaceFirstPage } from '@/lib/pdfMerge';
import {
  loadRegularBarcodeData,
  type RegularBarcodeItem,
  type RegularBarcodeOverridesPayload,
  type RegularBarcodeRole,
} from '@/lib/regularBarcode';

export const dynamic = 'force-dynamic';

const UPLOAD_DIR = path.join(process.cwd(), 'public', 'uploads', 'documents');

function buildSafeDownloadFileName(nomorDokumen: string, namaDokumen: string): string {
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

// ─────────────────────────────────────────────────────────────────────────────
// GET: Ambil daftar barcode halaman 1 + koordinat default/custom dokumen reguler
// ─────────────────────────────────────────────────────────────────────────────
export async function GET(request: NextRequest) {
  const client = await pool.connect();
  try {
    const { searchParams } = new URL(request.url);
    const nomorDokumen = searchParams.get('nomorDokumen');

    if (!nomorDokumen) {
      return NextResponse.json({ error: 'Parameter nomorDokumen wajib diisi.' }, { status: 400 });
    }

    const data = await loadRegularBarcodeData(client, nomorDokumen);
    if (!data) {
      return NextResponse.json({ error: 'Dokumen tidak ditemukan.' }, { status: 404 });
    }

    return NextResponse.json(data);
  } catch (err: any) {
    console.error('Error fetching regular barcode data:', err);
    return NextResponse.json(
      { error: err?.message || 'Gagal memuat data barcode dokumen.' },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// POST: Simpan perubahan Nama, Jabatan, & Koordinat Barcode + Re-generate PDF Halaman 1
// ─────────────────────────────────────────────────────────────────────────────
export async function POST(request: NextRequest) {
  const client = await pool.connect();
  try {
    const body = await request.json();
    const { nomorDokumen, namaDokumen, items } = body as {
      nomorDokumen: string;
      namaDokumen?: string;
      items: RegularBarcodeItem[];
    };

    if (!nomorDokumen || typeof nomorDokumen !== 'string') {
      return NextResponse.json({ error: 'Nomor dokumen wajib diisi.' }, { status: 400 });
    }

    if (namaDokumen !== undefined && (typeof namaDokumen !== 'string' || !namaDokumen.trim())) {
      return NextResponse.json({ error: 'Judul dokumen tidak boleh kosong.' }, { status: 400 });
    }

    if (!Array.isArray(items) || items.length === 0) {
      return NextResponse.json(
        { error: 'Daftar barcode tidak boleh kosong.' },
        { status: 400 }
      );
    }

    const existingData = await loadRegularBarcodeData(client, nomorDokumen);
    if (!existingData) {
      return NextResponse.json({ error: 'Dokumen tidak ditemukan.' }, { status: 404 });
    }

    if (existingData.document.approvalMode === 'custom') {
      return NextResponse.json(
        {
          error:
            'Dokumen ini menggunakan mode Approval Khusus (template kustom). Pengeditan barcode reguler tidak berlaku untuk dokumen ini agar template kustom tidak tertimpa.',
        },
        { status: 400 }
      );
    }

    if (!existingData.activeFile) {
      return NextResponse.json(
        { error: 'Dokumen ini belum memiliki file PDF aktif di server.' },
        { status: 404 }
      );
    }

    const relativePath = existingData.activeFile.filePath.startsWith('/')
      ? existingData.activeFile.filePath.slice(1)
      : existingData.activeFile.filePath;
    const absolutePath = path.join(process.cwd(), 'public', relativePath);

    if (!existsSync(absolutePath)) {
      return NextResponse.json(
        { error: 'File PDF fisik tidak ditemukan di server.' },
        { status: 404 }
      );
    }

    // Sanitasi & kelompokkan item per role (preserving verificationCode dari server)
    const existingById = new Map(existingData.items.map(i => [i.id, i]));
    const sanitizedItems: RegularBarcodeItem[] = items.map(item => {
      const orig = existingById.get(item.id);
      const role: RegularBarcodeRole =
        item.role === 'approved' || item.role === 'checked' || item.role === 'prepared'
          ? item.role
          : (orig?.role || 'prepared');

      return {
        id: item.id,
        actionId: orig?.actionId ?? item.actionId ?? null,
        approverId: orig?.approverId ?? item.approverId ?? null,
        role,
        indexInRole: Number(item.indexInRole) || 0,
        nama: String(item.nama || orig?.nama || item.email || '').trim(),
        jabatan: String(item.jabatan ?? '').trim(),
        email: String(orig?.email || item.email || '').trim(),
        verificationCode: orig?.verificationCode || item.verificationCode,
        position: {
          xRatio: Math.max(0, Math.min(0.95, Number(item.position?.xRatio) || 0)),
          yRatio: Math.max(0, Math.min(0.95, Number(item.position?.yRatio) || 0)),
          widthRatio: Math.max(0.025, Math.min(0.45, Number(item.position?.widthRatio) || 0.067)),
          heightRatio: Math.max(0.02, Math.min(0.45, Number(item.position?.heightRatio) || 0.047)),
        },
        defaultPosition: orig?.defaultPosition || item.defaultPosition || item.position,
        isCustomPosition: Boolean(item.isCustomPosition),
      };
    });

    const byRole: Record<RegularBarcodeRole, ApprovalPerson[]> = {
      approved: [],
      checked: [],
      prepared: [],
    };

    for (const role of ['approved', 'checked', 'prepared'] as RegularBarcodeRole[]) {
      const roleItems = sanitizedItems
        .filter(i => i.role === role)
        .sort((a, b) => a.indexInRole - b.indexInRole);

      for (const item of roleItems) {
        byRole[role].push({
          nama: item.nama,
          email: item.email,
          verificationCode: item.verificationCode,
          jabatan: item.jabatan || null,
          unit: null, // Jabatan sudah dalam bentuk final yang diedit admin
          customPosition: item.isCustomPosition ? item.position : null,
        });
      }
    }

    const effectiveNamaDokumen =
      typeof namaDokumen === 'string' && namaDokumen.trim()
        ? namaDokumen.trim()
        : existingData.document.namaDokumen;
    const titleChanged = effectiveNamaDokumen !== existingData.document.namaDokumen;

    // 1. Re-generate Halaman 1 PDF (Cover approval reguler dengan Judul, Nama, Jabatan & Posisi baru)
    const smtpSettings = await getActiveSmtpSettings(client);
    const appUrl = smtpSettings?.appUrl || '';

    const newFirstPageBytes = await generateFirstPage({
      nomorDokumen: existingData.document.nomorDokumen,
      namaDokumen: effectiveNamaDokumen,
      levelDokumen: existingData.document.levelDokumen,
      approved: byRole.approved,
      checked: byRole.checked,
      prepared: byRole.prepared,
      appUrl,
    });

    // 2. Ganti HANYA halaman 1 pada PDF aktif secara in-place — halaman 2..N tetap 100% utuh!
    const originalBytes = await readFile(absolutePath);
    const updatedPdfBytes = await replaceFirstPage(
      originalBytes,
      newFirstPageBytes,
      effectiveNamaDokumen
    );

    // 3. Simpan perubahan ke DB & tulis versi baru file PDF di disk secara atomik
    await client.query('BEGIN');

    // 3a. Update procedure_approval_actions (agar /verify/[code] ikut sinkron Nama & Jabatan baru!)
    for (const item of sanitizedItems) {
      if (item.actionId) {
        await client.query(
          `UPDATE procedure_approval_actions
           SET nama = $1, jabatan_override = $2
           WHERE id = $3`,
          [item.nama || null, item.jabatan || null, item.actionId]
        );
      }
    }

    // 3b. Simpan override lengkap (termasuk posisi X/Y/size) ke procedure_documents.regular_barcode_overrides
    const overridePayload: RegularBarcodeOverridesPayload = {
      updatedAt: new Date().toISOString(),
      cycleId: existingData.cycleId,
      items: sanitizedItems.map(i => ({
        id: i.id,
        actionId: i.actionId,
        approverId: i.approverId,
        role: i.role,
        indexInRole: i.indexInRole,
        nama: i.nama,
        jabatan: i.jabatan,
        email: i.email,
        verificationCode: i.verificationCode,
        position: i.position,
        isCustomPosition: i.isCustomPosition,
      })),
    };

    await client.query(
      `UPDATE procedure_documents
       SET nama_dokumen = $1,
           regular_barcode_overrides = $2,
           updated_at = CURRENT_TIMESTAMP
       WHERE nomor_dokumen = $3`,
      [effectiveNamaDokumen, JSON.stringify(overridePayload), nomorDokumen]
    );

    // 3c. Simpan PDF hasil re-generate sebagai versi baru aktif di procedure_files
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

    const downloadFileName = titleChanged
      ? buildSafeDownloadFileName(nomorDokumen, effectiveNamaDokumen)
      : existingData.activeFile.fileName;

    const timestamp = new Date().toISOString().split('T')[0].replace(/-/g, '');
    const sanitizedName = downloadFileName
      .replace(/[^a-zA-Z0-9.-]/g, '-')
      .replace(/\.pdf$/i, '')
      .slice(0, 80);
    const diskFileName = `v${nextVersion}_${nomorDokumen}_${sanitizedName}_${timestamp}_barcode.pdf`;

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
       RETURNING id, file_name, file_path, version, uploaded_at`,
      [nomorDokumen, downloadFileName, dbPath, updatedPdfBytes.length, nextVersion]
    );
    const newFileId = insertFileRes.rows[0].id;

    // Jika dokumen memiliki cycle completed dan file aktif bukan hasil stamp tanggal,
    // perbarui final_file_id agar fitur Isi/Edit Tanggal di masa depan memakai cover barcode terbaru
    if (existingData.cycleId && !String(existingData.activeFile.filePath || '').includes('_stamped.pdf')) {
      await client.query(
        `UPDATE procedure_approval_cycles SET final_file_id = $1 WHERE id = $2`,
        [newFileId, existingData.cycleId]
      );
    }

    await client.query('COMMIT');

    await logActivity({
      username: 'admin',
      activityType: 'update',
      activityDescription: titleChanged
        ? `Memperbarui judul dokumen menjadi "${effectiveNamaDokumen}", metadata (Nama/Jabatan) & tata letak barcode halaman 1 untuk ${nomorDokumen} — versi ${nextVersion}`
        : `Memperbarui metadata (Nama/Jabatan) & tata letak barcode halaman 1 untuk dokumen reguler ${nomorDokumen} (${effectiveNamaDokumen}) — versi ${nextVersion}`,
      targetType: 'file',
      targetId: nomorDokumen,
    });

    return NextResponse.json({
      success: true,
      namaDokumen: effectiveNamaDokumen,
      message: titleChanged
        ? `Judul dokumen & barcode halaman pertama ${nomorDokumen} berhasil diperbarui (Versi ${nextVersion}) tanpa mengubah halaman lainnya.`
        : `Barcode halaman pertama dokumen ${nomorDokumen} berhasil diperbarui (Versi ${nextVersion}) tanpa mengubah halaman lainnya.`,
      file: insertFileRes.rows[0],
    });
  } catch (err: any) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Error updating regular PDF barcode:', err);
    return NextResponse.json(
      { error: err?.message || 'Gagal memperbarui barcode pada dokumen PDF.' },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}
