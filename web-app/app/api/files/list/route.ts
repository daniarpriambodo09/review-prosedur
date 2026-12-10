// app/api/files/list/route.ts

import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const client = await pool.connect();

  try {
    const { searchParams } = new URL(request.url);
    const nomorDokumen = searchParams.get('nomorDokumen');

    if (!nomorDokumen) {
      return NextResponse.json(
        { error: 'Nomor dokumen is required' },
        { status: 400 }
      );
    }

    // 1. Ambil seluruh versi file dokumen (urut terbaru -> terlama)
    const filesRes = await client.query(
      `SELECT * FROM procedure_files
       WHERE nomor_dokumen = $1
       ORDER BY version DESC, id DESC`,
      [nomorDokumen]
    );

    const files = filesRes.rows.map(file => ({
      id: file.id,
      nomorDokumen: file.nomor_dokumen,
      fileName: file.file_name,
      filePath: file.file_path,
      fileSize: file.file_size,
      mimeType: file.mime_type,
      version: file.version,
      isActive: file.is_active,
      uploadedBy: file.uploaded_by,
      uploadedAt: file.uploaded_at,
    }));

    // 2. Tentukan "Dokumen Lama" (`previousApprovedFile`):
    //    HANYA dokumen yang SUDAH selesai approval pada revisi sebelumnya.
    //    - Jika dokumen BARU sedang proses approval pertama lalu sempat ditolak & diupload ulang,
    //      draft yang ditolak tersebut BUKAN "Dokumen Lama" (hasilnya null -> toggle bandingkan tidak tampil).
    //    - Jika dokumen REVISI pernah selesai approval lalu draft revisinya ditolak & diupload ulang,
    //      "Dokumen Lama" tetap menunjuk ke versi terakhir yang SUDAH APPROVED (bukan draft yang ditolak).
    let previousApprovedFile: (typeof files)[number] | null = null;

    if (files.length >= 2) {
      const currentFile = files.find(f => f.isActive) ?? files[0];

      const [docRes, cyclesRes, reqRes] = await Promise.all([
        client.query(
          `SELECT tanggal_selesai_approval, status
           FROM procedure_documents
           WHERE nomor_dokumen = $1`,
          [nomorDokumen]
        ),
        client.query(
          `SELECT id, status, triggered_by_file_id, final_file_id, started_at, completed_at
           FROM procedure_approval_cycles
           WHERE nomor_dokumen = $1
           ORDER BY id DESC`,
          [nomorDokumen]
        ),
        client.query(
          `SELECT MIN(created_at) AS first_rev_req_at
           FROM pic_review_requests
           WHERE nomor_dokumen = $1`,
          [nomorDokumen]
        ),
      ]);

      const docRow = docRes.rows[0] || null;
      const cycles = cyclesRes.rows;

      // Kumpulan file ID yang pernah dipakai sebagai draft pemicu siklus yang BELUM selesai (rejected/cancelled/in_progress)
      const nonCompletedTriggeredIds = new Set<number>(
        cycles
          .filter(c => c.status !== 'completed' && c.triggered_by_file_id)
          .map(c => Number(c.triggered_by_file_id))
      );

      // A. Prioritas utama: Siklus approval terakhir yang berstatus 'completed'
      const completedCycles = cycles.filter(c => c.status === 'completed' && c.final_file_id);
      const lastCompleted = completedCycles.find(c => Number(c.final_file_id) !== currentFile.id) ?? null;

      if (lastCompleted) {
        const finalFile = files.find(f => f.id === Number(lastCompleted.final_file_id)) ?? null;

        if (finalFile) {
          // Cek apakah ada versi _stamped.pdf (hasil cap tanggal admin) dari siklus completed tersebut
          // sebelum masuk ke siklus revisi berikutnya
          const nextCycleAfterCompleted = [...cycles]
            .reverse()
            .find(c => Number(c.id) > Number(lastCompleted.id));
          const nextCycleTime = nextCycleAfterCompleted?.started_at
            ? new Date(nextCycleAfterCompleted.started_at).getTime()
            : null;

          const stampedAfterFinal = files.find(f => {
            if (f.id === currentFile.id) return false;
            if (f.id <= finalFile.id) return false;
            if (nonCompletedTriggeredIds.has(f.id)) return false;
            if (!String(f.filePath || '').includes('_stamped.pdf')) return false;
            if (nextCycleTime !== null) {
              const upTime = new Date(f.uploadedAt).getTime();
              if (!isNaN(upTime) && upTime >= nextCycleTime) return false;
            }
            return true;
          });

          previousApprovedFile = stampedAfterFinal ?? finalFile;
        }
      } else if (completedCycles.length === 0 && docRow?.tanggal_selesai_approval) {
        // B. Belum ada siklus completed di database, NAMUN dokumen sudah memiliki
        //    tanggal_selesai_approval (dokumen existing/legacy yang sudah disetujui sebelum masuk
        //    siklus revisi pertama di sistem).
        //    Ambil file asli SEBELUM siklus revisi / penolakan pertama dimulai,
        //    dan pastikan BUKAN file draft yang ditolak/dibatalkan/sedang berjalan.
        const cutoffCandidates: number[] = [];

        const firstCycle = cycles.length > 0 ? cycles[cycles.length - 1] : null;
        if (firstCycle?.started_at) {
          const t = new Date(firstCycle.started_at).getTime();
          if (!isNaN(t)) cutoffCandidates.push(t);
        }

        const firstRevReqAt = reqRes.rows[0]?.first_rev_req_at;
        if (firstRevReqAt) {
          const t = new Date(firstRevReqAt).getTime();
          if (!isNaN(t)) cutoffCandidates.push(t);
        }

        const cutoffTime = cutoffCandidates.length > 0 ? Math.min(...cutoffCandidates) : null;

        const legacyApproved = files.find(f => {
          if (f.id === currentFile.id) return false;
          if (nonCompletedTriggeredIds.has(f.id)) return false;
          if (cutoffTime !== null) {
            const upTime = new Date(f.uploadedAt).getTime();
            if (!isNaN(upTime) && upTime >= cutoffTime) return false;
          }
          return true;
        });

        previousApprovedFile = legacyApproved ?? null;
      }
      // Jika completedCycles.length === 0 DAN tanggal_selesai_approval IS NULL:
      // Dokumen ini adalah dokumen BARU yang belum pernah selesai approval sama sekali
      // (termasuk jika sempat ditolak & diupload ulang) -> previousApprovedFile tetap null.
    }

    return NextResponse.json({ files, previousApprovedFile });
  } catch (error) {
    console.error('Error listing files:', error);
    return NextResponse.json(
      { error: 'Failed to list files' },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}
