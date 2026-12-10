// app/acc/[token]/page.tsx
//
// Halaman publik persetujuan dokumen (TANPA login) dari tautan email ACC.
// Tata letak 2 kolom modern (Split-Screen):
// - Bagian Kiri: Pratinjau dokumen PDF interaktif dengan anotasi & fitur bandingkan versi
// - Bagian Kanan: Panel persetujuan terstruktur (Info Dokumen, Identitas, Stepper Alur, & Tombol Aksi)
// - Pojok Kanan Bawah: Floating Chat Widget untuk diskusi real-time dengan tim

'use client';

import React, { useEffect, useState, Suspense } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import PDFViewer from '@/components/documents/PDFViewer';
import VersionToggleBar from '@/components/documents/VersionToggleBar';
import DocumentChat from '@/components/chat/DocumentChat';
import { useAuth } from '@/contexts/AuthContext';
import { checkUserApproverMatch } from '@/lib/approvalAuth';
import {
  FileText,
  CheckCircle2,
  XCircle,
  Clock,
  ShieldCheck,
  User,
  Mail,
  Download,
  ExternalLink,
  AlertCircle,
  Check,
  Calendar,
  Layers,
  Info,
  ChevronRight,
  FileCheck2,
  Lock,
  LayoutDashboard,
  LogOut,
  Maximize2,
  Minimize2,
} from 'lucide-react';

interface RejectionInfo {
  role: 'prepared' | 'checked' | 'approved';
  roleLabel: string;
  nama: string | null;
  email: string;
  reason: string;
  rejectedAt: string;
}

interface TimelineItem {
  role: string;
  roleLabel: string;
  nama: string | null;
  email: string;
  accStatus: 'acc' | 'pending' | 'rejected' | 'waiting';
  accAt: string | null;
  isCurrentUser?: boolean;
}

interface AccInfo {
  role: 'prepared' | 'checked' | 'approved';
  roleLabel: string;
  nama: string | null;
  email: string;
  accStatus: 'pending' | 'acc' | 'rejected';
  accAt: string | null;
  rejectReason: string | null;
  nomorDokumen: string;
  namaDokumen: string;
  levelDokumen?: string | null;
  revisi?: string | null;
  owner?: string | null;
  pic?: string | null;
  cycleStatus: 'in_progress' | 'completed' | 'cancelled' | 'rejected';
  currentStage?: string;
  fileName: string | null;
  filePath: string | null;
  rejection: RejectionInfo | null;
  previousRejection?: RejectionInfo | null;
  timeline?: TimelineItem[];
  picUser?: any;
}

interface AccSubmitResult {
  rejected: boolean;
  cycleCompleted: boolean;
  nextRole: string | null;
  emailWarning: string | null;
}

const ROLE_COLOR: Record<string, string> = {
  prepared: 'bg-blue-50 text-blue-700 border-blue-200',
  checked:  'bg-amber-50 text-amber-700 border-amber-200',
  approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
};

const ROLE_BADGE_COLOR: Record<string, string> = {
  prepared: 'bg-blue-600 text-white',
  checked:  'bg-amber-600 text-white',
  approved: 'bg-emerald-600 text-white',
};

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('id-ID', {
      day: '2-digit', month: 'long', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  } catch { return iso; }
}

function getInitials(name: string | null, email: string): string {
  if (name && name.trim()) {
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return parts[0].slice(0, 2).toUpperCase();
  }
  return email.slice(0, 2).toUpperCase();
}

function LoadingState() {
  return (
    <div className="min-h-screen bg-slate-50/60 flex flex-col antialiased text-slate-800 animate-pulse">
      {/* Header Skeleton */}
      <header className="bg-white/95 border-b border-slate-200/80 px-4 sm:px-6 py-2.5 flex items-center justify-between">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-2xl bg-slate-200" />
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <div className="h-5 w-24 bg-slate-200 rounded-lg" />
              <div className="h-5 w-48 bg-slate-200 rounded-md" />
            </div>
            <div className="h-3 w-36 bg-slate-100 rounded" />
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="h-7 w-28 bg-slate-200 rounded-full" />
          <div className="w-8 h-8 rounded-xl bg-slate-200 hidden md:block" />
        </div>
      </header>

      {/* Main Skeleton */}
      <main className="flex-1 flex flex-col lg:flex-row p-3 sm:p-5 gap-5 max-w-[1840px] w-full mx-auto">
        {/* Left PDF Canvas Skeleton */}
        <section className="flex-1 flex flex-col bg-white rounded-3xl border border-slate-200/90 shadow-xs overflow-hidden min-h-[620px]">
          <div className="px-5 py-3 border-b border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-slate-200" />
              <div className="space-y-1">
                <div className="h-4 w-36 bg-slate-200 rounded" />
                <div className="h-3 w-28 bg-slate-100 rounded" />
              </div>
            </div>
            <div className="flex gap-2">
              <div className="h-7 w-24 bg-slate-100 rounded-xl" />
              <div className="h-7 w-28 bg-slate-100 rounded-xl" />
            </div>
          </div>
          <div className="flex-1 bg-slate-100/70 flex flex-col items-center justify-center p-8 space-y-4">
            <div className="w-16 h-16 rounded-2xl bg-slate-200" />
            <div className="h-4 w-48 bg-slate-200 rounded" />
            <div className="h-3 w-64 bg-slate-200/60 rounded" />
          </div>
        </section>

        {/* Right Aside Skeleton */}
        <aside className="w-full lg:w-[400px] xl:w-[430px] flex flex-col space-y-4">
          <div className="bg-white rounded-3xl border border-slate-200/90 p-5 space-y-4">
            <div className="flex justify-between">
              <div className="h-6 w-24 bg-slate-200 rounded-full" />
              <div className="h-6 w-20 bg-slate-200 rounded-md" />
            </div>
            <div className="h-6 w-3/4 bg-slate-200 rounded-lg" />
            <div className="flex gap-2">
              <div className="h-5 w-16 bg-slate-100 rounded-md" />
              <div className="h-5 w-16 bg-slate-100 rounded-md" />
            </div>
            <div className="h-px bg-slate-100" />
            <div className="space-y-2">
              <div className="h-4 w-32 bg-slate-200 rounded" />
              <div className="h-12 bg-slate-100 rounded-xl" />
            </div>
            <div className="h-px bg-slate-100" />
            <div className="space-y-2 pt-2">
              <div className="h-10 bg-slate-200 rounded-xl" />
              <div className="h-10 bg-slate-100 rounded-xl" />
            </div>
          </div>
        </aside>
      </main>
    </div>
  );
}

function ErrorState({ message }: { message: string }) {
  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl shadow-xl border border-slate-200 max-w-md w-full p-8 text-center">
        <div className="w-16 h-16 bg-rose-100 text-rose-600 rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-sm">
          <AlertCircle size={32} />
        </div>
        <h1 className="text-lg font-extrabold text-slate-900 mb-2">Akses Tidak Valid</h1>
        <p className="text-xs text-slate-500 leading-relaxed mb-6">{message}</p>
        <div className="flex gap-2.5 justify-center mb-6">
          <Link
            href="/pic-dashboard"
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl shadow-xs transition-all"
          >
            <LayoutDashboard size={14} />
            <span>Dashboard PIC</span>
          </Link>
          <Link
            href="/login-page"
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-all"
          >
            <LogOut size={14} />
            <span>Login Page</span>
          </Link>
        </div>
        <p className="text-[11px] text-slate-400">
          Silakan hubungi administrator jika Anda merasa ini adalah sebuah kesalahan.
        </p>
      </div>
    </div>
  );
}

function RedirectingState({ targetName }: { targetName?: string }) {
  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl shadow-xl border border-slate-200 max-w-sm w-full p-8 text-center space-y-4">
        <div className="w-16 h-16 bg-indigo-50 text-indigo-600 rounded-2xl flex items-center justify-center mx-auto shadow-sm animate-pulse">
          <ShieldCheck size={32} />
        </div>
        <div>
          <h1 className="text-base font-bold text-slate-900 mb-1">Mengautentikasi Akun PIC...</h1>
          <p className="text-xs text-slate-500">Mengarahkan ke {targetName || 'halaman PIC Approval'}...</p>
        </div>
        <div className="w-7 h-7 border-3 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mt-2" />
      </div>
    </div>
  );
}

function AccPageContent() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectParam = searchParams?.get('redirect');
  const token  = params?.token ?? '';

  const { user, isAuthenticated, setAuthUser, logout } = useAuth();

  const [info,       setInfo]       = useState<AccInfo | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [loadError,  setLoadError]  = useState('');
  const [submitError, setSubmitError] = useState('');
  const [result,     setResult]     = useState<AccSubmitResult | null>(null);

  // Cek apakah akun yang sedang login adalah PIC dan BUKAN pejabat approver dokumen ini
  const isPicUser = isAuthenticated && !!user && user.role === 'pic';
  const isMatchingApprover = !isPicUser || !info || checkUserApproverMatch(user, { email: info.email, nama: info.nama });

  // Form tolak dokumen
  const [showRejectForm, setShowRejectForm] = useState(false);
  const [rejectReason,   setRejectReason]   = useState('');
  const [submittingAction, setSubmittingAction] = useState<'approve' | 'reject' | null>(null);
  const [closingStatus, setClosingStatus] = useState<'idle' | 'closing' | 'blocked'>('idle');

  // Fitur Bandingkan Dokumen (versi lama yang sudah approved vs baru)
  type FileVersionItem = { id: number; fileName: string; filePath: string; version: number; uploadedAt: string; isActive: boolean };
  const [versions, setVersions] = useState<FileVersionItem[]>([]);
  const [previousApprovedFile, setPreviousApprovedFile] = useState<FileVersionItem | null>(null);
  const [viewing,  setViewing]  = useState<'current' | 'previous'>('current');

  // Mobile Tab Switcher: 'pdf' (Lihat PDF) atau 'approval' (Form ACC)
  const [mobileTab, setMobileTab] = useState<'pdf' | 'approval'>('pdf');

  // Mode Full Screen untuk pratinjau PDF di halaman ini
  const [isPdfFullscreen, setIsPdfFullscreen] = useState(false);

  // Kunci scroll halaman & dukung tombol Escape untuk keluar dari Full Screen PDF
  useEffect(() => {
    if (!isPdfFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsPdfFullscreen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isPdfFullscreen]);

  // Fetch data approval dari token
  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    fetch(`/review-prosedur/api/acc/${encodeURIComponent(token)}`)
      .then(async res => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Link tidak ditemukan atau tidak valid.');
        return data as AccInfo;
      })
      .then(data => {
        if (!cancelled) {
          setInfo(data);
          // 🆕 Otomatis login akun PIC berdasarkan email approver dari link email ini
          if (data.picUser && typeof setAuthUser === 'function') {
            setAuthUser(data.picUser);
          }
          // 🆕 Jika ada query redirect (misal dari tombol email: Halaman PIC Approval)
          if (redirectParam) {
            const cleanTarget = redirectParam.startsWith('/review-prosedur')
              ? redirectParam.replace(/^\/review-prosedur/, '')
              : redirectParam;
            router.replace(cleanTarget || '/pic-approval');
          }
        }
      })
      .catch(err => { if (!cancelled) setLoadError(err.message); })
      .finally(() => { if (!cancelled) setLoading(false); });

    return () => { cancelled = true; };
  }, [token, setAuthUser, redirectParam, router]);

  // Fetch riwayat versi file untuk nomor dokumen ini
  useEffect(() => {
    if (!info?.nomorDokumen) return;
    let cancelled = false;

    fetch(`/review-prosedur/api/files/list?nomorDokumen=${encodeURIComponent(info.nomorDokumen)}`)
      .then(res => res.ok ? res.json() : { files: [], previousApprovedFile: null })
      .then(data => {
        if (!cancelled) {
          setVersions(data.files || []);
          setPreviousApprovedFile(data.previousApprovedFile || null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setVersions([]);
          setPreviousApprovedFile(null);
        }
      });

    return () => { cancelled = true; };
  }, [info?.nomorDokumen]);

  const handleSubmit = async (action: 'approve' | 'reject') => {
    if (action === 'reject' && rejectReason.trim().length < 5) {
      setSubmitError('Alasan penolakan wajib diisi (minimal 5 karakter).');
      return;
    }
    setSubmittingAction(action);
    setSubmitError('');
    try {
      const res = await fetch(`/review-prosedur/api/acc/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          action === 'reject'
            ? { action: 'reject', reason: rejectReason.trim() }
            : { action: 'approve' }
        ),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memproses permintaan.');

      if (action === 'reject') {
        setResult({ rejected: true, cycleCompleted: false, nextRole: null, emailWarning: null });
        setInfo(prev => prev ? {
          ...prev,
          accStatus: 'rejected',
          accAt: new Date().toISOString(),
          rejectReason: rejectReason.trim(),
        } : prev);
      } else {
        setResult({
          rejected: false,
          cycleCompleted: data.cycleCompleted,
          nextRole:       data.nextRole,
          emailWarning:   data.emailWarning,
        });
        setInfo(prev => prev ? { ...prev, accStatus: 'acc', accAt: new Date().toISOString() } : prev);
      }

      // Beri tahu tab PIC Approval (jika terbuka) agar otomatis refresh daftar dokumen
      try {
        if (typeof BroadcastChannel !== 'undefined') {
          const ch = new BroadcastChannel('review_prosedur_approval_sync');
          ch.postMessage({ type: 'approval_completed', action, token, timestamp: Date.now() });
          ch.close();
        }
        localStorage.setItem('review_prosedur_acc_done', String(Date.now()));
      } catch {
        // Abaikan jika browser membatasi storage/channel
      }

      // Otomatis tutup tab setelah konfirmasi singkat agar tidak menumpuk tab browser
      setClosingStatus('closing');
      setTimeout(() => {
        try {
          if (window.opener && !window.opener.closed) {
            window.opener.focus();
          }
        } catch {
          // Abaikan cross-origin opener error
        }
        window.close();

        // Fallback jika tab masih belum tertutup (mis. dibuka dari aplikasi email eksternal)
        setTimeout(() => {
          try {
            window.open('', '_self');
            window.close();
          } catch {
            // Abaikan
          }
          setTimeout(() => {
            if (!window.closed) {
              setClosingStatus('blocked');
            }
          }, 250);
        }, 250);
      }, 900);
    } catch (err: any) {
      setSubmitError(err.message || 'Gagal memproses permintaan. Silakan coba lagi.');
    } finally {
      setSubmittingAction(null);
    }
  };

  if (redirectParam && !loadError) {
    return <RedirectingState targetName="Halaman PIC Approval" />;
  }

  if (loading) return <LoadingState />;
  if (loadError || !info) return <ErrorState message={loadError || 'Data persetujuan tidak ditemukan.'} />;

  const alreadyAcc = info.accStatus === 'acc';
  const cycleRejected = info.cycleStatus === 'rejected';
  const roleColorCls = ROLE_COLOR[info.role] ?? ROLE_COLOR.prepared;
  const roleBadgeCls = ROLE_BADGE_COLOR[info.role] ?? ROLE_BADGE_COLOR.prepared;

  // File resolution untuk viewing
  const currentFile  = versions.find(v => v.isActive) ?? versions[0] ?? null;
  // Dokumen Lama HANYA versi yang sudah selesai approval revisi sebelumnya (bukan draft yg ditolak)
  const previousFile =
    previousApprovedFile && previousApprovedFile.id !== currentFile?.id
      ? previousApprovedFile
      : null;
  const canCompare = info.cycleStatus !== 'completed' && !!currentFile && !!previousFile;
  const displayFilePath = canCompare && viewing === 'previous' && previousFile ? previousFile.filePath : (currentFile?.filePath || info.filePath);
  const displayFileId   = canCompare && viewing === 'previous' && previousFile ? previousFile.id : (currentFile?.id ?? 0);

  const handleDownload = () => {
    if (!displayFilePath) return;
    const downloadUrl = displayFilePath.startsWith('http') ? displayFilePath : `/review-prosedur${displayFilePath}`;
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = currentFile?.fileName || `${info.nomorDokumen}.pdf`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleOpenNewTab = () => {
    if (!displayFilePath) return;
    const url = displayFilePath.startsWith('http') ? displayFilePath : `/review-prosedur${displayFilePath}`;
    window.open(url, '_blank');
  };

  // Susun 3 tahap workflow untuk visual progress stepper
  const rolesList: Array<{ key: 'prepared' | 'checked' | 'approved'; label: string; stepNo: number }> = [
    { key: 'prepared', label: 'Prepared', stepNo: 1 },
    { key: 'checked',  label: 'Checked',  stepNo: 2 },
    { key: 'approved', label: 'Approved', stepNo: 3 },
  ];

  return (
    <div className="min-h-screen bg-slate-50/60 flex flex-col antialiased text-slate-800">
      {/* ── Top Navigation Bar (Glassmorphic) ── */}
      <header className="bg-white/95 backdrop-blur-md border-b border-slate-200/80 px-4 sm:px-6 py-2.5 flex items-center justify-between sticky top-0 z-30 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-700 text-white flex items-center justify-center shadow-md shadow-blue-500/20 ring-4 ring-blue-50 flex-shrink-0">
            <ShieldCheck size={22} className="stroke-[2.2]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-xs font-bold text-blue-700 bg-blue-50 border border-blue-200/80 px-2 py-0.5 rounded-lg flex-shrink-0">
                {info.nomorDokumen}
              </span>
              <h1 className="text-sm font-bold text-slate-900 truncate">
                {info.namaDokumen}
              </h1>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5 hidden sm:flex items-center gap-1.5">
              <span>Portal Persetujuan Dokumen</span>
              <span className="text-slate-300">•</span>
              <span className="text-slate-400">Sistem Manajemen Mutu (QMS) PT JAI</span>
            </p>
          </div>
        </div>

        {/* Right Info: Role Badge, Approver Identity, and Action Buttons */}
        <div className="flex items-center gap-2 sm:gap-3 flex-shrink-0">
          <div className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border shadow-xs ${roleColorCls}`}>
            <span className="w-2 h-2 rounded-full bg-current animate-pulse" />
            <span>Tahap: {info.roleLabel}</span>
          </div>

          <div className="hidden lg:flex items-center gap-2.5 pl-3 border-l border-slate-200/80">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center font-bold text-xs shadow-xs ring-2 ring-slate-100">
              {getInitials(info.nama, info.email)}
            </div>
            <div className="text-left">
              <p className="font-bold text-slate-800 text-[11px] leading-tight">
                {info.nama || 'Approver'}
              </p>
              <p className="text-[10px] text-slate-500 leading-tight truncate max-w-[140px]">
                {info.email}
              </p>
            </div>
          </div>

          {/* Action Navigation: PIC Approval, PIC Dashboard & Logout */}
          <div className="flex items-center gap-1.5 sm:gap-2 pl-2 sm:pl-3 border-l border-slate-200/80">
            <Link
              href="/pic-approval"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-50 text-indigo-700 hover:bg-indigo-100/90 hover:text-indigo-800 border border-indigo-200/80 transition-all shadow-2xs active:scale-[0.98]"
              title="Buka Halaman Persetujuan Dokumen PIC"
            >
              <FileCheck2 size={14} className="text-indigo-600" />
              <span className="hidden sm:inline">PIC Approval</span>
            </Link>

            <Link
              href="/pic-dashboard"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-blue-50 text-blue-700 hover:bg-blue-100/90 hover:text-blue-800 border border-blue-200/80 transition-all shadow-2xs active:scale-[0.98]"
              title="Kembali ke Halaman PIC Dashboard"
            >
              <LayoutDashboard size={14} className="text-blue-600" />
              <span className="hidden sm:inline">Dashboard PIC</span>
            </Link>

            <button
              type="button"
              onClick={() => {
                if (confirm('Apakah Anda yakin ingin logout dari akun PIC?')) {
                  logout();
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-50 text-slate-600 hover:text-rose-600 hover:bg-rose-50 border border-slate-200/80 hover:border-rose-200/80 transition-all shadow-2xs active:scale-[0.98] cursor-pointer"
              title="Keluar dari akun PIC"
            >
              <LogOut size={14} className="text-slate-400" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </div>
      </header>

      {/* ── Main Layout: Split Screen ── */}
      <main className="flex-1 flex flex-col lg:flex-row p-3 sm:p-5 gap-5 max-w-[1840px] w-full mx-auto">
        {/* ── Segmented Control Mobile Switcher (< lg) ── */}
        <div className="lg:hidden flex items-center p-1 bg-slate-200/80 rounded-2xl gap-1">
          <button
            type="button"
            onClick={() => setMobileTab('pdf')}
            className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
              mobileTab === 'pdf'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileText size={14} className={mobileTab === 'pdf' ? 'text-blue-600' : 'text-slate-500'} />
            <span>Dokumen PDF</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('approval')}
            className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
              mobileTab === 'approval'
                ? 'bg-white text-blue-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ShieldCheck size={14} className={mobileTab === 'approval' ? 'text-blue-600' : 'text-slate-500'} />
            <span>Form Persetujuan</span>
            {!alreadyAcc && !cycleRejected && isMatchingApprover && (
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse ml-0.5" />
            )}
          </button>
        </div>

        {/* ── BAGIAN KIRI: Area Pratinjau Dokumen PDF (~68% width) ── */}
        <section className={
          isPdfFullscreen
            ? 'fixed inset-0 z-[70] flex flex-col bg-white w-full h-full rounded-none border-0 shadow-none overflow-hidden'
            : `flex-1 flex-col bg-white rounded-3xl border border-slate-200/90 shadow-xs overflow-hidden min-h-[580px] lg:min-h-[calc(100vh-5.8rem)] ${
                mobileTab === 'pdf' ? 'flex' : 'hidden lg:flex'
              }`
        }>
          {/* Header Toolbar Pratinjau PDF */}
          <div className={`border-b border-slate-100 bg-gradient-to-r from-slate-50/90 via-white to-slate-50/90 flex flex-wrap items-center justify-between gap-3 flex-shrink-0 ${
            isPdfFullscreen ? 'px-5 py-2.5' : 'px-5 py-3'
          }`}>
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center flex-shrink-0 border border-rose-100 shadow-2xs">
                <FileText size={18} className="stroke-[2.2]" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-xs font-bold text-slate-800 tracking-wide uppercase">
                    Lembar Dokumen Prosedur
                  </h2>
                  {currentFile && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                      Versi {currentFile.version}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 truncate max-w-sm sm:max-w-md font-mono" title={currentFile?.fileName || info.fileName || ''}>
                  {currentFile?.fileName || info.fileName || 'Pratinjau PDF'}
                </p>
              </div>
            </div>

            {/* Versi Compare, Download, New Tab & Full Screen Controls */}
            <div className="flex items-center gap-2 flex-wrap">
              {canCompare && currentFile && previousFile && (
                <div className="scale-95 origin-right">
                  <VersionToggleBar
                    current={{ version: currentFile.version, uploadedAt: currentFile.uploadedAt }}
                    previous={{ version: previousFile.version, uploadedAt: previousFile.uploadedAt }}
                    viewing={viewing}
                    onChange={setViewing}
                  />
                </div>
              )}

              {displayFilePath && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleDownload}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-all active:scale-95 shadow-2xs cursor-pointer"
                    title="Unduh file PDF ini ke komputer"
                  >
                    <Download size={13} className="text-slate-500" />
                    <span className="hidden sm:inline">Download PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenNewTab}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-all active:scale-95 shadow-2xs cursor-pointer"
                    title="Buka PDF di tab baru browser"
                  >
                    <ExternalLink size={13} className="text-slate-500" />
                    <span className="hidden md:inline">Buka di Tab Baru</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsPdfFullscreen(prev => !prev)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all active:scale-95 shadow-2xs cursor-pointer ${
                      isPdfFullscreen
                        ? 'border-blue-600 bg-blue-600 hover:bg-blue-700 text-white'
                        : 'border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700'
                    }`}
                    title={isPdfFullscreen ? 'Keluar dari mode Full Screen (Esc)' : 'Tampilkan PDF layar penuh di halaman ini'}
                  >
                    {isPdfFullscreen ? (
                      <>
                        <Minimize2 size={13} />
                        <span>Keluar Full Screen</span>
                      </>
                    ) : (
                      <>
                        <Maximize2 size={13} />
                        <span className="hidden sm:inline">Full Screen</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Area Render PDF Asli (Native Browser Viewer) */}
          <div className="flex-1 min-h-0 bg-slate-100/60 overflow-hidden relative flex flex-col">
            {displayFilePath ? (
              <div className="w-full h-full flex-1 flex flex-col min-h-0">
                <PDFViewer
                  filePath={displayFilePath}
                  fileName={currentFile?.fileName || `${info.nomorDokumen}.pdf`}
                />
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-slate-400 p-8 text-center min-h-[450px]">
                <div className="w-16 h-16 rounded-3xl bg-slate-100 flex items-center justify-center mb-4 text-slate-300">
                  <FileText size={36} />
                </div>
                <p className="text-sm font-bold text-slate-700">Dokumen Belum Tersedia</p>
                <p className="text-xs text-slate-400 max-w-sm mt-1 leading-relaxed">
                  File dokumen PDF belum diunggah untuk alur persetujuan ini. Silakan hubungi admin pengelola prosedur.
                </p>
              </div>
            )}
          </div>

          {/* Sticky Mobile Floating Pill to jump to Approval form */}
          {!isPdfFullscreen && (
            <div className="lg:hidden p-3 bg-white/95 border-t border-slate-200 flex items-center justify-between gap-3 shadow-lg flex-shrink-0">
              <span className="text-[11px] text-slate-500 truncate">
                Selesai membaca dokumen?
              </span>
              <button
                type="button"
                onClick={() => setMobileTab('approval')}
                className="px-4 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-md active:scale-95 flex-shrink-0"
              >
                <span>Buka Form ACC</span>
                <ChevronRight size={14} />
              </button>
            </div>
          )}
        </section>

        {/* ── BAGIAN KANAN: Panel Persetujuan & Alur (~32% width, max 430px) ── */}
        <aside className={`w-full lg:w-[400px] xl:w-[430px] flex-col flex-shrink-0 space-y-4 ${
          mobileTab === 'approval' ? 'flex' : 'hidden lg:flex'
        }`}>
          {/* Card Utama: Informasi Dokumen & Tindakan Persetujuan */}
          <div className="bg-white rounded-3xl border border-slate-200/90 shadow-xs overflow-hidden">
            {/* Top Header Card */}
            <div className="p-5 border-b border-slate-100 bg-gradient-to-b from-slate-50/50 to-white">
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${roleColorCls}`}>
                  Tahap: {info.roleLabel}
                </span>
                <span className="font-mono text-xs font-bold text-slate-700 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md">
                  {info.nomorDokumen}
                </span>
              </div>
              <h3 className="text-base font-extrabold text-slate-900 leading-snug">
                {info.namaDokumen}
              </h3>

              {/* Metadata Pills */}
              <div className="flex flex-wrap items-center gap-1.5 mt-3">
                {info.levelDokumen && (
                  <span className="px-2.5 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-semibold border border-slate-200/60">
                    Level {info.levelDokumen}
                  </span>
                )}
                {info.revisi && (
                  <span className="px-2.5 py-0.5 rounded-lg bg-blue-50 text-blue-700 text-[11px] font-semibold border border-blue-100">
                    Rev. {info.revisi}
                  </span>
                )}
                {info.owner && (
                  <span className="px-2.5 py-0.5 rounded-lg bg-slate-100 text-slate-600 text-[11px] border border-slate-200/60">
                    Owner: <strong className="text-slate-800">{info.owner}</strong>
                  </span>
                )}
              </div>
            </div>

            {/* Body Card */}
            <div className="p-5 space-y-4">
              {/* Executive Approver Identity */}
              <div className="bg-gradient-to-br from-slate-50 via-blue-50/30 to-indigo-50/30 border border-blue-100/80 rounded-2xl p-3.5 flex items-center gap-3 shadow-2xs">
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white flex items-center justify-center font-bold text-sm shadow-sm shadow-blue-500/25 flex-shrink-0">
                  {getInitials(info.nama, info.email)}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold text-blue-600 uppercase tracking-wider">
                    Menyetujui Sebagai
                  </p>
                  <p className="text-xs font-bold text-slate-900 truncate mt-0.5">
                    {info.nama || 'Approver Terdaftar'}
                  </p>
                  <p className="text-[11px] text-slate-500 truncate flex items-center gap-1 mt-0.5">
                    <Mail size={12} className="text-slate-400 flex-shrink-0" />
                    <span className="truncate">{info.email}</span>
                  </p>
                </div>
              </div>

              {/* Visual Progress Stepper Alur Persetujuan (Prepared -> Checked -> Approved) */}
              <div className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200/70">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Alur Persetujuan Dokumen
                  </span>
                  <span className="text-[10px] font-semibold text-slate-400">
                    3 Tahap Berjenjang
                  </span>
                </div>
                <div className="space-y-3">
                  {rolesList.map(({ key, label, stepNo }) => {
                    const stageApprovers = (info.timeline || []).filter(t => t.role === key);
                    const isCurrentRole = info.role === key;
                    const isPast =
                      (info.role === 'checked' && key === 'prepared') ||
                      (info.role === 'approved' && (key === 'prepared' || key === 'checked'));
                    
                    const hasRejected =
                      stageApprovers.some(a => a.accStatus === 'rejected') ||
                      (isCurrentRole && (info.accStatus === 'rejected' || result?.rejected === true));

                    const allApproved =
                      stageApprovers.length > 0 &&
                      stageApprovers.every(a => {
                        const isThisUser = a.isCurrentUser || (a.email?.toLowerCase() === info.email?.toLowerCase() && a.role === info.role);
                        if (isThisUser && (alreadyAcc || result?.rejected === false)) return true;
                        return a.accStatus === 'acc';
                      });

                    const isDone = allApproved || (isPast && !cycleRejected) || info.cycleStatus === 'completed';

                    let statusText = 'Menunggu';
                    let badgeBg = 'bg-slate-100 text-slate-500 border border-slate-200/60';
                    let StatusIcon = Clock;
                    let iconColor = 'text-slate-400';

                    if (hasRejected) {
                      statusText = 'Ditolak';
                      badgeBg = 'bg-rose-50 text-rose-700 border border-rose-200 font-bold';
                      StatusIcon = XCircle;
                      iconColor = 'text-rose-600';
                    } else if (isDone) {
                      statusText = 'Selesai';
                      badgeBg = 'bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold';
                      StatusIcon = CheckCircle2;
                      iconColor = 'text-emerald-600';
                    } else if (isCurrentRole) {
                      statusText = 'Tahap Anda';
                      badgeBg = 'bg-blue-600 text-white font-bold shadow-xs';
                      StatusIcon = Clock;
                      iconColor = 'text-blue-600';
                    }

                    return (
                      <div
                        key={key}
                        className={`p-3 rounded-xl border text-xs transition-all ${
                          isCurrentRole
                            ? 'bg-white border-blue-300 shadow-xs ring-1 ring-blue-100'
                            : 'bg-white/80 border-slate-200/70'
                        }`}
                      >
                        {/* Header Tahap */}
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2 min-w-0">
                            <StatusIcon size={16} className={`flex-shrink-0 ${iconColor}`} />
                            <p className="font-bold text-slate-800 leading-tight">
                              {stepNo}. {label}
                            </p>
                          </div>
                          <span className={`text-[10px] px-2 py-0.5 rounded-md flex-shrink-0 ${badgeBg}`}>
                            {statusText}
                          </span>
                        </div>

                        {/* Daftar Semua Approver di Tahap Ini */}
                        <div className="mt-2.5 pt-2 border-t border-slate-100 space-y-1.5">
                          {stageApprovers.length === 0 ? (
                            <p className="text-[11px] text-slate-400 italic">
                              Belum ada approver ditentukan
                            </p>
                          ) : (
                            stageApprovers.map((app, idx) => {
                              const isThisCurrentUser =
                                Boolean(app.isCurrentUser) ||
                                (app.email?.toLowerCase() === info.email?.toLowerCase() && app.role === info.role);

                              const isAppDone =
                                app.accStatus === 'acc' ||
                                (isThisCurrentUser && (alreadyAcc || result?.rejected === false)) ||
                                (isPast && !cycleRejected) ||
                                info.cycleStatus === 'completed';

                              const isAppRejected =
                                app.accStatus === 'rejected' ||
                                (isThisCurrentUser && (info.accStatus === 'rejected' || result?.rejected === true));

                              return (
                                <div
                                  key={`${app.email}-${idx}`}
                                  className={`flex items-center justify-between p-1.5 px-2 rounded-lg text-[11px] transition-colors ${
                                    isThisCurrentUser
                                      ? 'bg-blue-50/80 border border-blue-200 font-medium'
                                      : 'bg-slate-50/70 border border-slate-100'
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5 min-w-0 pr-2">
                                    {isAppDone ? (
                                      <CheckCircle2 size={13} className="text-emerald-600 flex-shrink-0" />
                                    ) : isAppRejected ? (
                                      <XCircle size={13} className="text-rose-600 flex-shrink-0" />
                                    ) : isThisCurrentUser ? (
                                      <Clock size={13} className="text-blue-600 flex-shrink-0" />
                                    ) : (
                                      <Clock size={13} className="text-slate-400 flex-shrink-0" />
                                    )}

                                    <span className="truncate text-slate-800">
                                      {app.nama || app.email}
                                    </span>

                                    {isThisCurrentUser && (
                                      <span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-blue-600 text-white flex-shrink-0">
                                        Anda
                                      </span>
                                    )}
                                  </div>

                                  <span
                                    className={`text-[10px] flex-shrink-0 font-medium ${
                                      isAppDone
                                        ? 'text-emerald-700'
                                        : isAppRejected
                                        ? 'text-rose-700'
                                        : isThisCurrentUser
                                        ? 'text-blue-700 font-semibold'
                                        : 'text-slate-400'
                                    }`}
                                  >
                                    {isAppDone
                                      ? 'Disetujui'
                                      : isAppRejected
                                      ? 'Ditolak'
                                      : isThisCurrentUser
                                      ? 'Perlu ACC'
                                      : app.accStatus === 'pending'
                                      ? 'Menunggu'
                                      : 'Menunggu Giliran'}
                                  </span>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* ── Status Hasil Aksi ── */}
              {/* 1. Baru selesai submit aksi */}
              {result && (
                result.rejected ? (
                  <div className="p-4 rounded-2xl bg-rose-50/80 border border-rose-200 space-y-2 animate-in fade-in">
                    <div className="flex items-center gap-2 text-rose-800 font-bold text-xs">
                      <XCircle size={16} className="text-rose-600" />
                      <span>Dokumen Ditolak</span>
                    </div>
                    <p className="text-xs text-rose-700 leading-relaxed">
                      Penolakan Anda telah dicatat. Admin pengelola prosedur akan menerima notifikasi untuk merevisi dokumen ini.
                    </p>
                    {info.rejectReason && (
                      <div className="p-2.5 rounded-xl bg-white/90 border border-rose-200 text-xs text-rose-900 italic">
                        &ldquo;{info.rejectReason}&rdquo;
                      </div>
                    )}
                    {closingStatus === 'closing' && (
                      <p className="text-[11px] font-semibold text-rose-700 flex items-center gap-1.5 pt-1">
                        <span className="inline-block w-3 h-3 border-2 border-rose-500/30 border-t-rose-600 rounded-full animate-spin" />
                        <span>Menutup tab ini secara otomatis...</span>
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="p-4 rounded-2xl bg-emerald-50/80 border border-emerald-200 space-y-2 animate-in fade-in">
                    <div className="flex items-center gap-2 text-emerald-800 font-bold text-xs">
                      <CheckCircle2 size={16} className="text-emerald-600" />
                      <span>Persetujuan Berhasil Dicatat</span>
                    </div>
                    <p className="text-xs text-emerald-700 leading-relaxed">
                      {result.cycleCompleted
                        ? 'Seluruh tahapan persetujuan telah selesai! Dokumen ini sekarang resmi berstatus Relevan.'
                        : 'Terima kasih. Persetujuan Anda telah dicatat dan sistem secara otomatis meneruskan dokumen ke tahap berikutnya.'}
                    </p>
                    {result.emailWarning && (
                      <p className="text-[11px] text-amber-700 mt-1">{result.emailWarning}</p>
                    )}
                    {closingStatus === 'closing' && (
                      <p className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1.5 pt-1">
                        <span className="inline-block w-3 h-3 border-2 border-emerald-500/30 border-t-emerald-600 rounded-full animate-spin" />
                        <span>Menutup tab ini secara otomatis...</span>
                      </p>
                    )}
                    {closingStatus === 'blocked' && (
                      <p className="text-[11px] text-slate-600 pt-1">
                        Browser mencegah penutupan tab otomatis. Silakan klik tombol tutup tab atau tekan <kbd className="px-1 py-0.5 bg-white border border-slate-300 rounded text-[10px] font-mono">Ctrl+W</kbd>.
                      </p>
                    )}
                  </div>
                )
              )}

              {/* 2. Sebelumnya sudah ditolak */}
              {!result && cycleRejected && (
                info.accStatus === 'rejected' ? (
                  <div className="p-4 rounded-2xl bg-rose-50/80 border border-rose-200 space-y-2">
                    <div className="flex items-center gap-2 text-rose-800 font-bold text-xs">
                      <XCircle size={16} className="text-rose-600" />
                      <span>Anda Menolak Dokumen Ini</span>
                    </div>
                    <p className="text-xs text-rose-700">
                      {info.accAt ? `Tercatat pada ${formatDate(info.accAt)}.` : ''} Tidak ada tindakan lanjutan yang diperlukan dari Anda.
                    </p>
                    {info.rejectReason && (
                      <div className="p-2.5 rounded-xl bg-white/90 border border-rose-200 text-xs text-rose-900 italic">
                        &ldquo;{info.rejectReason}&rdquo;
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="p-4 rounded-2xl bg-rose-50/80 border border-rose-200 space-y-2">
                    <div className="flex items-center gap-2 text-rose-800 font-bold text-xs">
                      <XCircle size={16} className="text-rose-600" />
                      <span>Dokumen Telah Ditolak</span>
                    </div>
                    <p className="text-xs text-rose-700 leading-relaxed">
                      Dokumen ditolak oleh <strong>{info.rejection?.nama || info.rejection?.email}</strong> ({info.rejection?.roleLabel})
                      {info.rejection?.rejectedAt ? ` pada ${formatDate(info.rejection.rejectedAt)}` : ''}.
                    </p>
                    {info.rejection?.reason && (
                      <div className="p-2.5 rounded-xl bg-white/90 border border-rose-200 text-xs text-rose-900 italic">
                        &ldquo;{info.rejection.reason}&rdquo;
                      </div>
                    )}
                  </div>
                )
              )}

              {/* 3. Sebelumnya sudah pernah ACC */}
              {!result && !cycleRejected && alreadyAcc && (
                <div className="p-4 rounded-2xl bg-emerald-50/80 border border-emerald-200 space-y-2">
                  <div className="flex items-center gap-2 text-emerald-800 font-bold text-xs">
                    <CheckCircle2 size={16} className="text-emerald-600" />
                    <span>Sudah Disetujui</span>
                  </div>
                  <p className="text-xs text-emerald-700 leading-relaxed">
                    Anda telah menyetujui dokumen ini{info.accAt ? ` pada ${formatDate(info.accAt)}` : ''}. Menunggu persetujuan dari approver lainnya.
                  </p>
                </div>
              )}

              {/* Tombol Cepat Menuju Halaman PIC Approval & Dashboard PIC */}
              {(result || cycleRejected || alreadyAcc) && (
                <div className="pt-2 space-y-2 animate-in fade-in">
                  {result && (
                    <button
                      type="button"
                      onClick={() => {
                        window.close();
                        try {
                          window.open('', '_self');
                          window.close();
                        } catch {}
                      }}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-2xl transition-all shadow-sm active:scale-[0.99] cursor-pointer"
                    >
                      <XCircle size={15} />
                      <span>Tutup Tab Ini</span>
                    </button>
                  )}
                  <Link
                    href="/pic-approval"
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white text-xs font-bold rounded-2xl transition-all shadow-md shadow-indigo-500/20 active:scale-[0.99]"
                  >
                    <FileCheck2 size={15} />
                    <span>Buka Halaman PIC Approval</span>
                  </Link>
                  <Link
                    href="/pic-dashboard"
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-2xl transition-all active:scale-[0.99]"
                  >
                    <LayoutDashboard size={15} />
                    <span>Kembali ke Halaman PIC Dashboard</span>
                  </Link>
                </div>
              )}

              {/* ⚠️ Catatan Penolakan Siklus Sebelumnya jika dokumen ini adalah hasil revisi */}
              {!result && !cycleRejected && !alreadyAcc && info.previousRejection && (
                <div className="p-4 rounded-2xl bg-amber-50/90 border border-amber-300 space-y-2 animate-in fade-in">
                  <div className="flex items-center gap-2 text-amber-900 font-bold text-xs">
                    <AlertCircle size={16} className="text-amber-600 flex-shrink-0" />
                    <span>Dokumen Hasil Revisi (Siklus Sebelumnya Ditolak)</span>
                  </div>
                  <p className="text-xs text-amber-800 leading-relaxed">
                    Dokumen ini diajukan kembali setelah sebelumnya mendapatkan penolakan pada tahap <strong>{info.previousRejection.roleLabel}</strong> oleh <strong>{info.previousRejection.nama || info.previousRejection.email}</strong>.
                  </p>
                  {info.previousRejection.reason && (
                    <div className="p-3 rounded-xl bg-white/90 border border-amber-200 text-xs text-slate-800 italic shadow-2xs">
                      <p className="not-italic text-[10px] font-bold text-amber-900 uppercase tracking-wide mb-1">
                        Catatan / Alasan Penolakan:
                      </p>
                      &ldquo;{info.previousRejection.reason}&rdquo;
                    </div>
                  )}
                  <p className="text-[11px] text-amber-700">
                    Harap periksa lembar dokumen hasil revisi ini dengan teliti sebelum memberikan keputusan Anda.
                  </p>
                </div>
              )}

              {/* 4. FORM TINDAKAN: Validasi Kesesuaian Pejabat Approver */}
              {!result && !cycleRejected && !alreadyAcc && (
                !isMatchingApprover ? (
                  <div className="space-y-3 pt-3 border-t border-slate-100 animate-in fade-in">
                    <div className="p-4 rounded-2xl bg-amber-50/90 border border-amber-300 space-y-2">
                      <div className="flex items-center gap-2 text-amber-900 font-bold text-xs">
                        <Lock size={16} className="text-amber-700 flex-shrink-0" />
                        <span>Akses Persetujuan Dibatasi (Hanya Lihat)</span>
                      </div>
                      <p className="text-xs text-amber-800 leading-relaxed">
                        Anda sedang login sebagai <strong>{user?.fullName || user?.email}</strong> ({user?.email}).
                        Dokumen ini memerlukan persetujuan dari pejabat <strong>{info.nama || info.email}</strong> ({info.email}).
                      </p>
                      <p className="text-[11px] text-amber-700 leading-relaxed">
                        Karena akun Anda tidak cocok dengan pejabat approver yang disetting oleh admin, tombol persetujuan dinonaktifkan. Anda hanya dapat melihat dokumen ini.
                      </p>
                    </div>

                    <div className="flex gap-2">
                      <Link
                        href="/pic-approval"
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-xs transition-all"
                      >
                        <FileCheck2 size={14} />
                        <span>PIC Approval</span>
                      </Link>
                      <Link
                        href="/pic-dashboard"
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl shadow-xs transition-all"
                      >
                        <LayoutDashboard size={14} />
                        <span className="hidden sm:inline">Dashboard</span>
                      </Link>
                      <button
                        type="button"
                        onClick={() => logout()}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl transition-all cursor-pointer"
                      >
                        <LogOut size={14} />
                        <span>Logout</span>
                      </button>
                    </div>

                    <button
                      disabled
                      className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 bg-slate-100 text-slate-400 border border-slate-200 text-xs font-bold rounded-2xl cursor-not-allowed opacity-75 shadow-2xs"
                    >
                      <Lock size={15} />
                      <span>Persetujuan Dinonaktifkan (Bukan Pejabat Terdaftar)</span>
                    </button>
                  </div>
                ) : !showRejectForm ? (
                  <div className="space-y-3 pt-3 border-t border-slate-100">
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Harap teliti lembar dokumen di sebelah kiri, kemudian tentukan keputusan Anda:
                    </p>

                    {submitError && (
                      <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2 font-medium">
                        <AlertCircle size={14} className="text-rose-600 flex-shrink-0" />
                        <span>{submitError}</span>
                      </div>
                    )}

                    <div className="space-y-2 pt-1">
                      {/* Tombol Setujui Dokumen (Emerald Gradient dengan Glow) */}
                      <button
                        onClick={() => handleSubmit('approve')}
                        disabled={submittingAction !== null}
                        className="w-full inline-flex items-center justify-center gap-2 px-5 py-3.5 bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-600 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-extrabold rounded-2xl transition-all shadow-md shadow-emerald-500/25 active:scale-[0.99] disabled:opacity-50 cursor-pointer"
                      >
                        {submittingAction === 'approve' ? (
                          <>
                            <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                            <span>Memproses Persetujuan...</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 size={16} className="stroke-[2.5]" />
                            <span>Setujui Dokumen</span>
                          </>
                        )}
                      </button>

                      {/* Tombol Tolak Dokumen */}
                      <button
                        onClick={() => {
                          setShowRejectForm(true);
                          setSubmitError('');
                        }}
                        disabled={submittingAction !== null}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 hover:border-rose-300 text-xs font-bold rounded-2xl transition-all active:scale-[0.99] disabled:opacity-50 cursor-pointer"
                      >
                        <XCircle size={15} className="text-rose-600" />
                        <span>Tolak Dokumen</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  /* Form Input Alasan Penolakan */
                  <div className="space-y-3 pt-3 border-t border-slate-100 animate-in fade-in">
                    <div>
                      <label className="block text-xs font-bold text-slate-800 mb-1.5">
                        Alasan Penolakan <span className="text-rose-600">*</span>
                      </label>
                      <textarea
                        value={rejectReason}
                        onChange={e => setRejectReason(e.target.value)}
                        placeholder="Jelaskan alasan atau bagian yang perlu direvisi oleh tim..."
                        rows={4}
                        disabled={submittingAction !== null}
                        className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500 focus:border-rose-500 transition-all resize-none disabled:opacity-50"
                      />
                    </div>

                    {submitError && (
                      <p className="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-lg p-2.5 font-medium">
                        {submitError}
                      </p>
                    )}

                    <div className="flex gap-2">
                      <button
                        onClick={() => {
                          setShowRejectForm(false);
                          setRejectReason('');
                          setSubmitError('');
                        }}
                        disabled={submittingAction !== null}
                        className="flex-1 px-3 py-2.5 border border-slate-200 text-slate-600 hover:bg-slate-50 rounded-xl text-xs font-semibold transition-all disabled:opacity-50 cursor-pointer"
                      >
                        Batal
                      </button>
                      <button
                        onClick={() => handleSubmit('reject')}
                        disabled={submittingAction !== null}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl transition-all active:scale-[0.99] shadow-sm shadow-rose-500/25 disabled:opacity-50 cursor-pointer"
                      >
                        {submittingAction === 'reject' ? (
                          <>
                            <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                            <span>Mengirim...</span>
                          </>
                        ) : (
                          <>
                            <XCircle size={14} />
                            <span>Kirim Penolakan</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )
              )}
            </div>
          </div>

          {/* Catatan Keamanan Privat */}
          <div className="p-3 text-center text-[11px] text-slate-400 flex items-center justify-center gap-1.5">
            <ShieldCheck size={13} className="text-slate-400" />
            <span>Link persetujuan ini bersifat privat dan dikhususkan untuk akun Anda.</span>
          </div>
        </aside>
      </main>

      {/* ── Floating Chat Widget (Pojok Kanan Bawah) ── */}
      <DocumentChat
        accToken={token}
        myEmail={info.email}
        subtitle={info.namaDokumen}
        inline={false}
      />
    </div>
  );
}

export default function AccPage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <AccPageContent />
    </Suspense>
  );
}