// app/api/procedures/[nomorDokumen]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { logActivity } from '@/lib/activityLogger';
import { syncRegularPdfTitleAfterEdit } from '@/lib/regularBarcode';

// PATCH — Update data prosedur (edit inline dari tabel)
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ nomorDokumen: string }> }
) {
  const client = await pool.connect();
  try {
    // Next.js 15+ App Router: params adalah Promise, harus di-await
    const { nomorDokumen: rawParam } = await params;
    const nomorDokumen = decodeURIComponent(rawParam);

    const body = await request.json();

    const {
      namaDokumen,
      nomorDokumenBaru,
      levelDokumen,
      tanggalSelesaiApproval,
      revisi,
      owner,
      pic,
      email,
      blockActivity, // 🆕
      managerName,   // 🆕
      managerEmail,  // 🆕
      syncPdfTitle = true,
    } = body;

    if (!namaDokumen || !levelDokumen || !owner || !pic) {
      return NextResponse.json(
        { error: 'Field wajib (Nama, Level Dokumen, Owner, PIC) tidak boleh kosong' },
        { status: 400 }
      );
    }

    const prevDocRes = await client.query(
      'SELECT nama_dokumen, level_dokumen FROM procedure_documents WHERE nomor_dokumen = $1',
      [nomorDokumen]
    );
    const prevDoc = prevDocRes.rows[0] || null;

    await client.query('BEGIN');

    // Cek duplikat HANYA jika nomor dokumen memang berubah
    if (nomorDokumenBaru && nomorDokumenBaru.trim() !== nomorDokumen.trim()) {
      const dupCheck = await client.query(
        'SELECT nomor_dokumen FROM procedure_documents WHERE nomor_dokumen = $1',
        [nomorDokumenBaru.trim()]
      );
      if (dupCheck.rows.length > 0) {
        await client.query('ROLLBACK');
        return NextResponse.json(
          { error: 'Nomor dokumen sudah digunakan' },
          { status: 409 }
        );
      }
    }

    const finalNomor = nomorDokumenBaru?.trim() || nomorDokumen;
    const finalManagerName = (managerName !== undefined && managerName !== null && String(managerName).trim()) ? String(managerName).trim() : null;
    const finalManagerEmail = (managerEmail !== undefined && managerEmail !== null && String(managerEmail).trim()) ? String(managerEmail).trim() : null;

    const result = await client.query(
      `UPDATE procedure_documents
       SET
         nama_dokumen              = $1,
         nomor_dokumen             = $2,
         level_dokumen             = $3,
         tanggal_selesai_approval  = $4,
         revisi                    = $5,
         owner                     = $6,
         pic                       = $7,
         email                     = $8,
         block_activity            = $9,
         manager_name              = $10,
         manager_email             = $11,
         updated_at                = CURRENT_TIMESTAMP
       WHERE nomor_dokumen = $12
       RETURNING *`,
      [
        namaDokumen,
        finalNomor,
        levelDokumen,
        (tanggalSelesaiApproval && String(tanggalSelesaiApproval).trim()) ? String(tanggalSelesaiApproval).trim() : null,
        revisi || '0',
        owner,
        pic,
        email || '',
        blockActivity ?? null, // 🆕
        finalManagerName,
        finalManagerEmail,
        nomorDokumen,
      ]
    );

    if (result.rows.length === 0) {
      await client.query('ROLLBACK');
      return NextResponse.json({ error: 'Dokumen tidak ditemukan' }, { status: 404 });
    }

    // Sinkronkan manager_name ke email_schedules jika ada
    await client.query(
      `UPDATE email_schedules
       SET manager_name = $1, updated_at = CURRENT_TIMESTAMP
       WHERE nomor_dokumen = $2 OR nomor_dokumen = $3`,
      [finalManagerName, finalNomor, nomorDokumen]
    );

    // Jika status saat ini terkait pengiriman ke MGR, perbarui nama manager pada label status
    const curStatus = result.rows[0].status;
    let newDocStatus = curStatus;
    if (curStatus.startsWith('Belum dikirim ke MGR')) {
      newDocStatus = finalManagerName ? `Belum dikirim ke MGR (${finalManagerName})` : 'Belum dikirim ke MGR';
    } else if (curStatus.startsWith('Telah terkirim ke MGR')) {
      newDocStatus = finalManagerName ? `Telah terkirim ke MGR (${finalManagerName})` : 'Telah terkirim ke MGR';
    }
    if (newDocStatus !== curStatus) {
      await client.query(
        `UPDATE procedure_documents SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE nomor_dokumen = $2`,
        [newDocStatus, finalNomor]
      );
      result.rows[0].status = newDocStatus;
    }

    // Update referensi di tabel lain jika nomor berubah
    if (nomorDokumenBaru && finalNomor !== nomorDokumen) {
      await client.query(
        `UPDATE email_schedules SET nomor_dokumen = $1 WHERE nomor_dokumen = $2`,
        [finalNomor, nomorDokumen]
      );
      await client.query(
        `UPDATE document_reviews SET nomor_dokumen = $1 WHERE nomor_dokumen = $2`,
        [finalNomor, nomorDokumen]
      );
      // 🆕 procedure_revision_notes ikut mengikuti kalau nomor dokumen berubah
      await client.query(
        `UPDATE procedure_revision_notes SET nomor_dokumen = $1 WHERE nomor_dokumen = $2`,
        [finalNomor, nomorDokumen]
      );

      await client.query(
        `UPDATE document_chat_messages SET nomor_dokumen = $1 WHERE nomor_dokumen = $2`,
        [finalNomor, nomorDokumen]
      );
    }

    // Sinkronkan revisi terbaru ke document_reviews
    await client.query(
      `UPDATE document_reviews SET revisi = $1, updated_at = CURRENT_TIMESTAMP WHERE nomor_dokumen = $2`,
      [revisi || '0', finalNomor]
    );

    await client.query('COMMIT');

    const row = result.rows[0];

    // Sinkronkan perubahan Judul / Nomor / Level ke halaman 1 PDF reguler & file_name unduhan
    let pdfSyncResult: { synced: boolean; regeneratedPdf: boolean; version?: number } = {
      synced: false,
      regeneratedPdf: false,
    };
    const titleOrMetaChanged =
      !prevDoc ||
      prevDoc.nama_dokumen !== row.nama_dokumen ||
      prevDoc.level_dokumen !== row.level_dokumen ||
      finalNomor !== nomorDokumen;

    if (syncPdfTitle && titleOrMetaChanged) {
      try {
        pdfSyncResult = await syncRegularPdfTitleAfterEdit(client, {
          nomorDokumen: row.nomor_dokumen,
          namaDokumen: row.nama_dokumen,
          levelDokumen: row.level_dokumen,
          status: row.status,
        });
      } catch (syncErr) {
        console.error('Warning: gagal sinkronisasi PDF setelah Edit Data:', syncErr);
      }
    }

    await logActivity({
      username: 'admin',
      activityType: 'update',
      activityDescription: pdfSyncResult.regeneratedPdf
        ? `Update prosedur ${namaDokumen} (${nomorDokumen}) & perbarui halaman 1 PDF (versi ${pdfSyncResult.version})`
        : `Update prosedur ${namaDokumen} (${nomorDokumen})`,
      targetType: 'procedure',
      targetId: finalNomor,
    });

    return NextResponse.json({
      id: row.id,
      namaDokumen: row.nama_dokumen,
      nomorDokumen: row.nomor_dokumen,
      levelDokumen: row.level_dokumen,
      tanggalSelesaiApproval: row.tanggal_selesai_approval,
      revisi: row.revisi,
      owner: row.owner,
      pic: row.pic,
      email: row.email,
      blockActivity: row.block_activity, // 🆕
      managerName: row.manager_name,
      managerEmail: row.manager_email,
      status: row.status,
      pdfSynced: pdfSyncResult.synced,
      pdfRegenerated: pdfSyncResult.regeneratedPdf,
    });
  } catch (error: any) {
    await client.query('ROLLBACK');
    console.error('Error updating procedure:', error);
    if (error.code === '23505') {
      return NextResponse.json({ error: 'Nomor dokumen sudah digunakan' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Gagal mengupdate prosedur' }, { status: 500 });
  } finally {
    client.release();
  }
}