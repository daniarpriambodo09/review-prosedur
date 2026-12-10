// app/api/approval-dokumen/regular-barcode/preview/route.ts
//
// Endpoint API untuk preview in-memory halaman 1 PDF reguler hasil edit Nama, Jabatan,
// dan posisi barcode sebelum admin klik "Simpan & Perbarui PDF".

import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { getActiveSmtpSettings } from '@/lib/mailer';
import { generateFirstPage, type ApprovalPerson } from '@/lib/pdfFirstPage';
import {
  loadRegularBarcodeData,
  type RegularBarcodeItem,
  type RegularBarcodeRole,
} from '@/lib/regularBarcode';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const client = await pool.connect();
  try {
    const body = await request.json();
    const { nomorDokumen, namaDokumen, items } = body as {
      nomorDokumen: string;
      namaDokumen?: string;
      items: RegularBarcodeItem[];
    };

    if (!nomorDokumen || !Array.isArray(items)) {
      return NextResponse.json({ error: 'Data preview tidak lengkap.' }, { status: 400 });
    }

    const existingData = await loadRegularBarcodeData(client, nomorDokumen);
    if (!existingData) {
      return NextResponse.json({ error: 'Dokumen tidak ditemukan.' }, { status: 404 });
    }

    const existingById = new Map(existingData.items.map(i => [i.id, i]));
    const byRole: Record<RegularBarcodeRole, ApprovalPerson[]> = {
      approved: [],
      checked: [],
      prepared: [],
    };

    for (const role of ['approved', 'checked', 'prepared'] as RegularBarcodeRole[]) {
      const roleItems = items
        .filter(i => i.role === role)
        .sort((a, b) => (Number(a.indexInRole) || 0) - (Number(b.indexInRole) || 0));

      for (const item of roleItems) {
        const orig = existingById.get(item.id);
        byRole[role].push({
          nama: String(item.nama || orig?.nama || item.email || '').trim(),
          email: String(orig?.email || item.email || '').trim(),
          verificationCode: orig?.verificationCode || item.verificationCode || 'PREVIEW',
          jabatan: String(item.jabatan ?? '').trim() || null,
          unit: null,
          customPosition: item.isCustomPosition ? item.position : null,
        });
      }
    }

    const smtpSettings = await getActiveSmtpSettings(client);
    const appUrl = smtpSettings?.appUrl || 'http://localhost:3090';

    const effectiveNamaDokumen =
      typeof namaDokumen === 'string' && namaDokumen.trim()
        ? namaDokumen.trim()
        : existingData.document.namaDokumen;

    const previewBytes = await generateFirstPage({
      nomorDokumen: existingData.document.nomorDokumen,
      namaDokumen: effectiveNamaDokumen,
      levelDokumen: existingData.document.levelDokumen,
      approved: byRole.approved,
      checked: byRole.checked,
      prepared: byRole.prepared,
      appUrl,
    });

    return new NextResponse(Buffer.from(previewBytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="preview_halaman1_${encodeURIComponent(nomorDokumen)}.pdf"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err: any) {
    console.error('Error generating regular barcode preview:', err);
    return NextResponse.json(
      { error: err?.message || 'Gagal membuat preview halaman pertama PDF.' },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}
