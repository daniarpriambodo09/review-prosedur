// components/documents/DocumentModal.tsx
'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { Printer, Download, Upload, Maximize2, Minimize2 } from 'lucide-react';
import AnnotatablePDFViewer from './AnnotatablePDFViewer';
import FileUploader from './FileUploader';
import VersionToggleBar, { type VersionOption } from './VersionToggleBar';
import { markReviewAsSeen } from '@/data/procedures/all-procedures';
import { isInRevisionWorkflow } from '@/lib/revisionStatuses';

interface FileInfo {
  id: number;
  nomorDokumen: string;
  fileName: string;
  filePath: string;
  fileSize: number;
  mimeType: string;
  version: number;
  uploadedBy: string;
  uploadedAt: string;
  isActive?: boolean;
}

interface DocumentModalProps {
  isOpen: boolean;
  onClose: () => void;
  nomorDokumen: string;
  namaDokumen: string;
  /** Jika true, tombol "Upload Versi Baru" disembunyikan (untuk halaman PIC) */
  hideUpload?: boolean;
  /**
   * Jika true, modal ini dibuka dari halaman admin dan perlu menandai
   * review sebagai sudah dilihat (review_seen_at = NOW()).
   * Default: false — halaman PIC tidak perlu menandai.
   */
  markSeenOnOpen?: boolean;
  /**
   * Callback opsional setelah review berhasil ditandai sudah dilihat.
   * Gunakan ini untuk refresh state di parent component
   * (misalnya update badge di tabel tanpa full reload).
   */
  onReviewSeen?: (nomorDokumen: string) => void;
  /**
   * 🆕 Status dokumen SAAT INI (mis. 'Revisi', 'Menunggu ACC Prepared',
   * 'Relevan'). Dipakai untuk menentukan apakah fitur "Bandingkan Dokumen"
   * (lihat versi lama vs baru) perlu ditampilkan — hanya muncul selama
   * dokumen ada di salah satu status siklus revisi/approval, hilang lagi
   * begitu sudah 'Relevan'. Opsional — kalau tidak diisi, fitur bandingkan
   * tidak pernah tampil (perilaku lama, tetap aman untuk caller yang belum
   * diupdate).
   */
  documentStatus?: string;
  /**
   * 🆕 Identitas PIC yang sedang login — WAJIB diisi kalau modal ini dibuka
   * dari halaman PIC (hideUpload=true) supaya fitur coret/kotak-teks bisa
   * dipakai (butuh email untuk disimpan sebagai pembuat anotasi). Kalau
   * tidak diisi di konteks PIC, fitur anotasi tetap tersembunyi (aman).
   * Di konteks admin (hideUpload=false), prop ini diabaikan — admin selalu
   * dapat mode lihat-saja + toggle bersih/coretan.
   */
  annotatorIdentity?: { nama: string | null; email: string };
}

function formatFileSize(bytes: number): string {
  if (!bytes || bytes === 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function formatDate(iso: string): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('id-ID', {
      day: '2-digit', month: 'short', year: 'numeric',
    });
  } catch { return iso; }
}

export default function DocumentModal({
  isOpen,
  onClose,
  nomorDokumen,
  namaDokumen,
  hideUpload = false,
  markSeenOnOpen = false,
  onReviewSeen,
  documentStatus,
  annotatorIdentity,
}: DocumentModalProps) {
  const [fileInfo, setFileInfo] = useState<FileInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [showUploader, setShowUploader] = useState(false);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [isPrinting, setIsPrinting] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const blobRef = useRef<string | null>(null);

  // 🆕 State untuk fitur Bandingkan Dokumen (versi lama yang sudah approved vs baru)
  const [previousApprovedFile, setPreviousApprovedFile] = useState<FileInfo | null>(null);
  const [viewing, setViewing] = useState<'current' | 'previous'>('current');
  const [localStatusOverride, setLocalStatusOverride] = useState<string | null>(null);

  // ── Fetch metadata file aktif ─────────────────────────────────────────────
  const fetchFileInfo = useCallback(async () => {
    if (!nomorDokumen) return;
    try {
      setLoading(true);
      const res = await fetch(
        `/review-prosedur/api/files/get?nomorDokumen=${encodeURIComponent(nomorDokumen)}`
      );
      if (!res.ok) throw new Error('Gagal mengambil metadata');
      const data = await res.json();
      setFileInfo(data.file || null);
    } catch (err) {
      console.error('DocumentModal: gagal fetch metadata', err);
      setFileInfo(null);
    } finally {
      setLoading(false);
    }
  }, [nomorDokumen]);

  // 🆕 Fetch versi dokumen lama yang sudah selesai approval sebelumnya (untuk fitur Bandingkan Dokumen)
  const fetchVersions = useCallback(async () => {
    if (!nomorDokumen) return;
    try {
      const res = await fetch(
        `/review-prosedur/api/files/list?nomorDokumen=${encodeURIComponent(nomorDokumen)}`
      );
      if (!res.ok) return;
      const data = await res.json();
      setPreviousApprovedFile(data.previousApprovedFile || null);
    } catch (err) {
      console.error('DocumentModal: gagal fetch riwayat versi', err);
      setPreviousApprovedFile(null);
    }
  }, [nomorDokumen]);

  // ── Buat blob URL untuk tombol Download PDF ───────────────────────────────
  const fetchBlobForDownload = useCallback(async (filePath: string) => {
    try {
      const cleanPath = filePath.startsWith('/') ? filePath.slice(1) : filePath;
      const res = await fetch(
        `/review-prosedur/api/files/serve?path=${encodeURIComponent(cleanPath)}`
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
      if (blobRef.current) URL.revokeObjectURL(blobRef.current);
      blobRef.current = url;
      setBlobUrl(url);
    } catch (err) {
      console.error('DocumentModal: gagal fetch blob untuk download', err);
    }
  }, []);

  // ── Effect saat modal dibuka ──────────────────────────────────────────────
  useEffect(() => {
    if (isOpen && nomorDokumen) {
      setShowUploader(false);
      setIsFullscreen(false);
      setBlobUrl(null);
      setViewing('current');
      setLocalStatusOverride(null);
      fetchFileInfo();
      fetchVersions();

      if (markSeenOnOpen) {
        markReviewAsSeen(nomorDokumen).then(() => {
          onReviewSeen?.(nomorDokumen);
        });
      }
    } else if (!isOpen) {
      setIsFullscreen(false);
    }

    return () => {
      if (blobRef.current) {
        URL.revokeObjectURL(blobRef.current);
        blobRef.current = null;
        setBlobUrl(null);
      }
    };
  }, [isOpen, nomorDokumen, fetchFileInfo, fetchVersions, markSeenOnOpen, onReviewSeen]);

  // 🆕 Versi "Dokumen Lama" HANYA dokumen yang sudah selesai approval revisi sebelumnya
  // (bukan draft upload sebelumnya yang ditolak pada approval dokumen baru/revisi)
  const previousVersion =
    previousApprovedFile && previousApprovedFile.id !== fileInfo?.id
      ? previousApprovedFile
      : null;

  const effectiveStatus = localStatusOverride ?? documentStatus;
  const canCompare = isInRevisionWorkflow(effectiveStatus) && !!fileInfo && !!previousVersion;

  // File yang sedang ditampilkan di viewer (current = fileInfo aktif, previous = versi lama)
  const displayFile: FileInfo | null =
    canCompare && viewing === 'previous' && previousVersion ? previousVersion : fileInfo;

  // ── Siapkan blob URL untuk tombol download, ikut berubah saat toggle ──────
  useEffect(() => {
    if (displayFile?.filePath) {
      fetchBlobForDownload(displayFile.filePath);
    }
  }, [displayFile?.filePath, fetchBlobForDownload]);

  // ── Tutup dengan Escape (keluar Full Screen dulu jika aktif) ───────────────
  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isFullscreen) {
          setIsFullscreen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isOpen, isFullscreen, onClose]);

  const handleDownload = () => {
    if (!blobUrl || !displayFile) return;
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = displayFile.fileName || `${nomorDokumen}.pdf`;
    a.click();
  };

  const handlePrint = () => {
    if (!blobUrl) return;
    setIsPrinting(true);

    try {
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.top = '-9999px';
      iframe.style.left = '-9999px';
      iframe.style.width = '1px';
      iframe.style.height = '1px';
      iframe.style.opacity = '0';
      iframe.style.border = '0';
      iframe.src = blobUrl;
      document.body.appendChild(iframe);

      const cleanup = () => {
        setIsPrinting(false);
        setTimeout(() => {
          if (document.body.contains(iframe)) {
            document.body.removeChild(iframe);
          }
        }, 1500);
      };

      iframe.onload = () => {
        setTimeout(() => {
          try {
            iframe.contentWindow?.focus();
            iframe.contentWindow?.print();
          } catch (err) {
            console.warn('Iframe print failed, fallback to window.open print', err);
            const printWin = window.open(blobUrl, '_blank');
            printWin?.focus();
            printWin?.print();
          }
          cleanup();
        }, 400);
      };

      setTimeout(() => {
        if (isPrinting) cleanup();
      }, 6000);
    } catch (err) {
      console.error('Print error:', err);
      setIsPrinting(false);
      window.open(blobUrl, '_blank');
    }
  };

  const handleUploadSuccess = (status?: string) => {
    setShowUploader(false);
    if (blobRef.current) {
      URL.revokeObjectURL(blobRef.current);
      blobRef.current = null;
      setBlobUrl(null);
    }
    // 🆕 Simpan status terbaru hasil upload secara lokal, supaya fitur
    // Bandingkan Dokumen langsung akurat tanpa perlu tutup-buka modal.
    if (status) setLocalStatusOverride(status);
    setViewing('current');
    fetchFileInfo();
    fetchVersions();
  };

  if (!isOpen) return null;

  return (
    <div
      className={`fixed inset-0 flex items-center justify-center transition-all duration-200 ${isFullscreen ? 'z-[70] p-0' : 'z-50 p-4'
        }`}
      style={{ backgroundColor: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(4px)' }}
      onClick={e => { if (e.target === e.currentTarget && !isFullscreen) onClose(); }}
    >
      <div
        className={`bg-white shadow-2xl flex flex-col overflow-hidden transition-all duration-200 ${isFullscreen
            ? 'w-full h-full max-w-none max-h-none rounded-none'
            : 'rounded-2xl w-full max-w-5xl h-[92vh] max-h-[92vh]'
          }`}
      >
        {/* ── Header ── */}
        <div
          className={`flex items-start justify-between gap-3 bg-gradient-to-r from-blue-50 to-slate-50 border-b border-slate-200 flex-shrink-0 ${isFullscreen ? 'px-5 py-2.5' : 'px-6 py-4'
            }`}
        >
          <div className="min-w-0 flex-1 pr-2">
            <h2 className={`${isFullscreen ? 'text-base' : 'text-lg'} font-bold text-slate-900 truncate`}>
              {namaDokumen}
            </h2>
            <div className="flex items-center gap-3 mt-1 flex-wrap">
              <span className="text-xs text-slate-500">
                Nomor Dokumen:{' '}
                <span className="font-mono font-semibold text-slate-700">{nomorDokumen}</span>
              </span>
              {displayFile && (
                <>
                  {displayFile.version > 0 && (
                    <span className="text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full font-medium">
                      Versi {displayFile.version}
                    </span>
                  )}
                  {displayFile.fileSize > 0 && (
                    <span className="text-xs text-slate-500">{formatFileSize(displayFile.fileSize)}</span>
                  )}
                  {displayFile.uploadedAt && (
                    <span className="text-xs text-slate-500">
                      Uploaded {formatDate(displayFile.uploadedAt)}
                    </span>
                  )}
                </>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            {!showUploader && (
              <button
                type="button"
                onClick={() => setIsFullscreen(prev => !prev)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-all active:scale-95 cursor-pointer ${isFullscreen
                    ? 'border-blue-600 bg-blue-600 hover:bg-blue-700 text-white shadow-xs'
                    : 'border-slate-200 bg-white hover:bg-slate-100 text-slate-700 shadow-2xs'
                  }`}
                title={isFullscreen ? 'Keluar dari mode Full Screen (Esc)' : 'Tampilkan PDF layar penuh'}
              >
                {isFullscreen ? (
                  <>
                    <Minimize2 size={14} />
                    <span className="hidden sm:inline">Keluar Full Screen</span>
                  </>
                ) : (
                  <>
                    <Maximize2 size={14} />
                    <span className="hidden sm:inline">Full Screen</span>
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex-shrink-0 w-8 h-8 flex items-center justify-center rounded-full hover:bg-slate-200 text-slate-500 hover:text-slate-700 transition-all cursor-pointer"
              title="Tutup"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* 🆕 Toggle Bandingkan Dokumen — hanya muncul selama status masih
            dalam siklus revisi/approval DAN ada versi sebelumnya untuk
            dibandingkan. */}
        {canCompare && fileInfo && previousVersion && !showUploader && (
          <div className="px-6 py-2.5 border-b border-slate-100 bg-amber-50/50 flex-shrink-0">
            <VersionToggleBar
              current={{ version: fileInfo.version, uploadedAt: fileInfo.uploadedAt }}
              previous={{ version: previousVersion.version, uploadedAt: previousVersion.uploadedAt }}
              viewing={viewing}
              onChange={setViewing}
            />
          </div>
        )}

        {/* ── Body ── */}
        <div className="flex-1 min-h-0 overflow-hidden bg-slate-100 relative flex flex-col">
          {loading && (
            <div className="absolute inset-0 flex items-center justify-center bg-slate-50">
              <div className="text-center">
                <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-blue-600 mx-auto mb-3"></div>
                <p className="text-slate-500 text-sm">Memuat dokumen...</p>
              </div>
            </div>
          )}

          {!loading && !displayFile && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-8 bg-slate-50">
              <div className="w-16 h-16 rounded-full bg-slate-200 flex items-center justify-center">
                <svg className="w-8 h-8 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                    d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
              </div>
              <div className="text-center">
                <p className="text-slate-700 font-medium mb-1">Belum ada dokumen</p>
                <p className="text-slate-500 text-sm">File PDF belum diunggah untuk prosedur ini</p>
              </div>
            </div>
          )}

          {!loading && displayFile && !showUploader && (
            <AnnotatablePDFViewer
              filePath={displayFile.filePath}
              fileId={displayFile.id}
              nomorDokumen={nomorDokumen}
              canEdit={hideUpload === true && !!annotatorIdentity}
              myRole={hideUpload === true ? 'pic' : undefined}
              myNama={annotatorIdentity?.nama}
              myEmail={annotatorIdentity?.email}
              showCleanToggle={hideUpload !== true}
            />
          )}

          {showUploader && (
            <div className="absolute inset-0 overflow-y-auto bg-white p-6">
              <FileUploader
                nomorDokumen={nomorDokumen}
                namaDokumen={namaDokumen}
                documentStatus={documentStatus || localStatusOverride || undefined}
                onSuccess={handleUploadSuccess}
                onCancel={() => setShowUploader(false)}
              />
            </div>
          )}
        </div>

        {/* ── Footer ── */}
        <div
          className={`flex items-center justify-between border-t border-slate-200 bg-slate-50 flex-shrink-0 ${isFullscreen ? 'px-5 py-2' : 'px-6 py-3'
            }`}
        >
          <p className="text-xs text-slate-500">
            {loading
              ? 'Memuat...'
              : displayFile
                ? (canCompare && viewing === 'previous' ? 'Menampilkan dokumen versi lama' : 'Dokumen tersedia untuk diunduh')
                : 'Belum ada dokumen yang diupload'}
          </p>
          <div className="flex gap-3">
            {displayFile && blobUrl && !showUploader && (
              <>
                <button
                  type="button"
                  onClick={handlePrint}
                  disabled={isPrinting}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white rounded-lg text-sm font-semibold transition-all flex items-center gap-2 shadow-xs cursor-pointer disabled:opacity-50"
                  title="Cetak langsung dokumen PDF tanpa perlu download"
                >
                  <Printer size={16} className={isPrinting ? 'animate-pulse' : ''} />
                  <span>{isPrinting ? 'Menyiapkan Print...' : 'Cetak / Print'}</span>
                </button>
                <button
                  onClick={handleDownload}
                  className="px-4 py-2 bg-slate-700 hover:bg-slate-800 text-white rounded-lg text-sm font-semibold transition-all flex items-center gap-2"
                >
                  <Download size={16} />
                  Download PDF
                </button>
              </>
            )}

            {!hideUpload && !showUploader && (
              <button
                onClick={() => { setIsFullscreen(false); setShowUploader(true); }}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-semibold transition-all flex items-center gap-2"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                    d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4-4m0 0l-4-4m4 4V4" />
                </svg>
                Upload Versi Baru
              </button>
            )}

            {showUploader && (
              <button
                onClick={() => setShowUploader(false)}
                className="px-4 py-2 border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg text-sm font-semibold transition-all"
              >
                ← Kembali ke PDF
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}