// app/api/approval-dokumen/custom-barcode/preview/route.ts
//
// Endpoint API untuk men-generate PDF Review Barcode Dummy secara in-memory
// menggunakan engine yang SAMA PERSIS dengan finalisasi Approval Khusus (stampCustomBarcodesOnPdf).
// Admin dapat melihat hasil penempatan barcode dummy yang presisi 100% sebelum mengonfirmasi.

import { NextRequest, NextResponse } from 'next/server';
import { readFile } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import pool from '@/lib/db';
import { getActiveSmtpSettings } from '@/lib/mailer';
import {
  stampCustomBarcodesOnPdf,
  type CustomBarcodeSlot,
  type StampedBarcodeInput,
} from '@/lib/pdfCustomBarcode';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const client = await pool.connect();
  try {
    const body = await request.json();
    const { nomorDokumen, slots } = body as {
      nomorDokumen: string;
      slots: CustomBarcodeSlot[];
    };

    if (!nomorDokumen || typeof nomorDokumen !== 'string') {
      return NextResponse.json({ error: 'Nomor dokumen wajib diisi.' }, { status: 400 });
    }

    if (!Array.isArray(slots) || slots.length === 0) {
      return NextResponse.json({ error: 'Minimal 1 posisi barcode diperlukan untuk preview.' }, { status: 400 });
    }

    // Ambil file PDF aktif (utamakan file bersih non-stamped jika ada, lalu fallback ke active file)
    const activeRes = await client.query(
      `SELECT id, file_name, file_path
       FROM active_procedure_files
       WHERE nomor_dokumen = $1
       LIMIT 1`,
      [nomorDokumen]
    );

    if (activeRes.rows.length === 0) {
      return NextResponse.json(
        { error: 'Dokumen belum memiliki file PDF aktif. Silakan unggah PDF terlebih dahulu.' },
        { status: 404 }
      );
    }

    const activeFile = activeRes.rows[0];
    const relativePath = activeFile.file_path.startsWith('/')
      ? activeFile.file_path.slice(1)
      : activeFile.file_path;
    const absolutePath = path.join(process.cwd(), 'public', relativePath);

    if (!existsSync(absolutePath)) {
      return NextResponse.json({ error: 'File PDF fisik tidak ditemukan di server.' }, { status: 404 });
    }

    const smtpSettings = await getActiveSmtpSettings(client);
    const appUrl = smtpSettings?.appUrl || 'http://localhost:3090';

    const originalBytes = await readFile(absolutePath);

    const dummyItems: StampedBarcodeInput[] = slots.map((s, idx) => ({
      pageNumber: Math.max(1, Math.round(Number(s.pageNumber) || 1)),
      xRatio: Math.max(0, Math.min(1, Number(s.xRatio) || 0)),
      yRatio: Math.max(0, Math.min(1, Number(s.yRatio) || 0)),
      widthRatio: Math.max(0.01, Math.min(1, Number(s.widthRatio) || 0.1)),
      heightRatio: Math.max(0.01, Math.min(1, Number(s.heightRatio) || 0.1)),
      qrContent: `${appUrl}/review-prosedur/verify/DUMMY-${String(s.role || 'APPROVER').toUpperCase()}-${idx + 1}`,
    }));

    const previewBytes = await stampCustomBarcodesOnPdf(originalBytes, dummyItems);

    return new NextResponse(Buffer.from(previewBytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="preview_barcode_${encodeURIComponent(nomorDokumen)}.pdf"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err: any) {
    console.error('Error generating custom barcode preview PDF:', err);
    return NextResponse.json(
      { error: err?.message || 'Gagal membuat preview barcode dummy.' },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}
