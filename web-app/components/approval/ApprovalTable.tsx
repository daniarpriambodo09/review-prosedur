// components/approval/ApprovalTable.tsx
'use client';

import React from 'react';
import {
  CheckCircle2,
  Clock,
  Circle,
  XCircle,
  Eye,
  Pencil,
  FileText,
  Upload,
  RotateCcw,
  AlertCircle,
  UserCheck,
  Play,
  Calendar,
  QrCode,
  Lock,
} from 'lucide-react';
import type { ApprovalMode, CustomBarcodeConfig } from '@/lib/pdfCustomBarcode';

export interface ApproverDetail {
  id?: number | null;
  approverId?: number;
  nama: string | null;
  email: string;
  token?: string | null;
  accStatus: 'acc' | 'pending' | 'rejected' | 'waiting';
  accAt: string | null;
  emailSentAt: string | null;
  rejectReason: string | null;
}

function formatCompletedDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

function isRecentlyCompleted(dateStr: string | null | undefined): boolean {
  if (!dateStr) return false;
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return false;
    const diffDays = (Date.now() - d.getTime()) / (1000 * 60 * 60 * 24);
    return diffDays >= 0 && diffDays <= 7;
  } catch {
    return false;
  }
}

export interface StageInfo {
  role: 'prepared' | 'checked' | 'approved';
  roleLabel: string;
  status: 'completed' | 'in_progress' | 'pending' | 'rejected';
  approvedCount: number;
  totalCount: number;
  approvers: ApproverDetail[];
}

export interface ApprovalDocumentItem {
  cycleId: number;
  nomorDokumen: string;
  namaDokumen: string;
  levelDokumen: string;
  revisi: string;
  owner: string;
  pic: string;
  email: string;
  documentStatus: string;
  cycleStatus: 'in_progress' | 'completed' | 'rejected' | 'cancelled' | 'revisi' | 'setting_approver';
  currentStage: 'prepared' | 'checked' | 'approved' | 'completed' | 'revisi';
  startedAt: string;
  completedAt: string | null;
  tanggalSelesaiApproval?: string | null;
  isDateStamped?: boolean;
  dateStampMeta?: {
    pageNumber: number;
    box: { x: number; y: number; width: number; height: number };
    canvasSize?: { width: number; height: number };
    text: string;
    isEdit?: boolean;
    stampedAt?: string;
  } | null;
  approvalMode?: ApprovalMode;
  customBarcodePositions?: CustomBarcodeConfig | null;
  customBarcodeStatus?: {
    valid: boolean;
    confirmed: boolean;
    placedCount: number;
    totalApprovers: number;
    missingCount: number;
    reason?: string | null;
  };
  cleanFilePath?: string | null;
  fileName: string | null;
  filePath: string | null;
  stages: {
    prepared: StageInfo;
    checked: StageInfo;
    approved: StageInfo;
  };
  rejection: {
    role: string;
    roleLabel: string;
    nama: string | null;
    email: string;
    reason: string;
    rejectedAt: string;
  } | null;
}

interface ApprovalTableProps {
  documents: ApprovalDocumentItem[];
  loading: boolean;
  onOpenDetail: (doc: ApprovalDocumentItem) => void;
  onOpenEdit: (doc: ApprovalDocumentItem) => void;
  onOpenUpload: (doc: ApprovalDocumentItem) => void;
  onOpenRejection: (doc: ApprovalDocumentItem) => void;
  onOpenStartApproval: (doc: ApprovalDocumentItem) => void;
  onOpenStampDate?: (doc: ApprovalDocumentItem) => void;
  onOpenCancelApproval?: (doc: ApprovalDocumentItem) => void;
  onOpenCustomBarcode?: (doc: ApprovalDocumentItem) => void;
  onSwitchApprovalMode?: (doc: ApprovalDocumentItem, mode: ApprovalMode) => void;
  onOpenEditRegularBarcode?: (doc: ApprovalDocumentItem) => void;
}

export default function ApprovalTable({
  documents,
  loading,
  onOpenDetail,
  onOpenEdit,
  onOpenUpload,
  onOpenRejection,
  onOpenStartApproval,
  onOpenStampDate,
  onOpenCancelApproval,
  onOpenCustomBarcode,
  onSwitchApprovalMode,
  onOpenEditRegularBarcode,
}: ApprovalTableProps) {
  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden animate-pulse">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm table-auto">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/90 text-[11px] font-bold text-slate-500 uppercase tracking-wider select-none">
                <th className="py-3 px-2 text-center w-10">No</th>
                <th className="py-3 px-3 min-w-0">Nama Dokumen</th>
                <th className="py-3 px-2 text-center w-28 whitespace-nowrap">No. Dokumen</th>
                <th className="py-3 px-2.5 w-44 whitespace-nowrap">Status Approval</th>
                <th className="py-3 px-2 text-center w-[250px] whitespace-nowrap">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {[1, 2, 3, 4, 5].map(i => (
                <tr key={i} className="hover:bg-slate-50/50">
                  <td className="py-3 px-2 text-center">
                    <div className="h-4 w-4 bg-slate-200 rounded mx-auto" />
                  </td>
                  <td className="py-3 px-3">
                    <div className="space-y-1.5">
                      <div className="h-4 w-3/4 bg-slate-200 rounded" />
                      <div className="flex gap-1.5">
                        <div className="h-3 w-16 bg-slate-100 rounded" />
                        <div className="h-3 w-12 bg-slate-100 rounded" />
                        <div className="h-3 w-20 bg-slate-100 rounded" />
                      </div>
                    </div>
                  </td>
                  <td className="py-3 px-2 text-center">
                    <div className="h-5 w-24 bg-slate-200 rounded-lg mx-auto" />
                  </td>
                  <td className="py-2.5 px-2.5">
                    <div className="space-y-1 w-full max-w-[175px]">
                      <div className="h-5 w-full bg-slate-100 rounded" />
                      <div className="h-5 w-full bg-slate-100 rounded" />
                      <div className="h-5 w-full bg-slate-100 rounded" />
                    </div>
                  </td>
                  <td className="py-3 px-2">
                    <div className="flex items-center justify-center gap-1.5">
                      <div className="h-7 w-20 bg-slate-200 rounded-lg" />
                      <div className="h-7 w-16 bg-slate-100 rounded-lg" />
                      <div className="h-7 w-14 bg-slate-100 rounded-lg" />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (documents.length === 0) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center shadow-xs">
        <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mx-auto mb-3 text-slate-400">
          <FileText size={22} />
        </div>
        <h3 className="text-sm font-bold text-slate-800">Tidak Ada Dokumen Approval Ditemukan</h3>
        <p className="text-xs text-slate-500 max-w-md mx-auto mt-1">
          Tidak ada dokumen yang sesuai dengan filter atau kata kunci pencarian yang dipilih saat ini.
        </p>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs sm:text-sm table-auto">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/90 text-[11px] font-bold text-slate-500 uppercase tracking-wider select-none">
              <th className="py-3 px-2 text-center w-10">No</th>
              <th className="py-3 px-3 min-w-0">Nama Dokumen</th>
              <th className="py-3 px-2 text-center w-28 whitespace-nowrap">No. Dokumen</th>
              <th className="py-3 px-2.5 w-44 whitespace-nowrap">Status Approval</th>
              <th className="py-3 px-2 text-center w-[250px] whitespace-nowrap">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {documents.map((doc, idx) => {
              const isCompleted =
                doc.documentStatus === 'Relevan' &&
                (doc.cycleStatus === 'completed' || doc.currentStage === 'completed');

              const stages = [
                { key: 'prepared' as const, label: 'Prepared', stage: doc.stages.prepared },
                { key: 'checked' as const, label: 'Checked', stage: doc.stages.checked },
                { key: 'approved' as const, label: 'Approved', stage: doc.stages.approved },
              ];

              return (
                <tr
                  key={`${doc.cycleId}-${doc.nomorDokumen}`}
                  className="hover:bg-slate-50/70 transition-colors"
                >
                  {/* Kolom 1: No */}
                  <td className="py-3 px-2 text-center font-medium text-xs text-slate-400">
                    {idx + 1}
                  </td>

                  {/* Kolom 2: Nama Dokumen */}
                  <td className="py-3 px-3 min-w-0">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 text-xs sm:text-sm leading-snug break-words">
                        {doc.namaDokumen}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1 text-xs">
                        {isCompleted && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              isRecentlyCompleted(doc.completedAt)
                                ? 'bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-2xs'
                                : 'bg-teal-50 text-teal-700 border border-teal-200'
                            }`}
                            title={doc.completedAt ? `Selesai approval: ${formatCompletedDate(doc.completedAt)}` : 'Selesai Approval'}
                          >
                            {isRecentlyCompleted(doc.completedAt) ? 'Baru Selesai ✨' : 'Selesai Approval'}
                          </span>
                        )}
                        {doc.levelDokumen && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold text-[10px]">
                            {doc.levelDokumen}
                          </span>
                        )}
                        {doc.revisi && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[10px]">
                            Rev: <strong className="text-slate-700">{doc.revisi}</strong>
                          </span>
                        )}
                        {doc.owner && (
                          <span className="text-[11px] text-slate-400">
                            Owner: <span className="text-slate-600 font-medium">{doc.owner}</span>
                          </span>
                        )}

                        {/* Pilihan / Badge Mode Approval: Approval Biasa vs Approval Khusus */}
                        {!isCompleted &&
                        (doc.documentStatus === 'Menunggu Setting Approver' ||
                          doc.documentStatus === 'Menunggu Approval' ||
                          doc.cycleStatus === 'setting_approver') &&
                        onSwitchApprovalMode ? (
                          <div
                            className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 border border-slate-200/90 text-[10px] font-bold ml-0.5"
                            title="Pilih jenis alur approval untuk dokumen ini"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                if ((doc.approvalMode || 'normal') !== 'normal') {
                                  onSwitchApprovalMode(doc, 'normal');
                                }
                              }}
                              className={`px-2 py-0.5 rounded-md transition-all cursor-pointer ${
                                (doc.approvalMode || 'normal') === 'normal'
                                  ? 'bg-blue-600 text-white shadow-2xs'
                                  : 'text-slate-500 hover:text-slate-800'
                              }`}
                            >
                              Approval Biasa
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if ((doc.approvalMode || 'normal') !== 'custom') {
                                  onSwitchApprovalMode(doc, 'custom');
                                }
                              }}
                              className={`px-2 py-0.5 rounded-md transition-all cursor-pointer flex items-center gap-1 ${
                                doc.approvalMode === 'custom'
                                  ? 'bg-violet-600 text-white shadow-2xs'
                                  : 'text-slate-500 hover:text-slate-800'
                              }`}
                            >
                              <QrCode size={10} />
                              <span>Approval Khusus</span>
                            </button>
                          </div>
                        ) : doc.approvalMode === 'custom' ? (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-200 font-bold text-[10px]">
                            <QrCode size={10} />
                            <span>Approval Khusus</span>
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-blue-50/70 text-blue-700 border border-blue-100 font-semibold text-[10px]">
                            Approval Biasa
                          </span>
                        )}
                      </div>
                    </div>
                  </td>

                  {/* Kolom 3: Nomor Dokumen */}
                  <td className="py-3 px-2 text-center whitespace-nowrap">
                    <span className="inline-block px-2 py-0.5 rounded-lg bg-slate-100 border border-slate-200/90 font-mono text-xs font-bold text-slate-800 tracking-wide">
                      {doc.nomorDokumen}
                    </span>
                  </td>

                  {/* Kolom 4: Status (Daftar 3 ke bawah: Prepared, Checked, Approved) */}
                  <td className="py-2.5 px-2.5">
                    <div className="space-y-1 w-full max-w-[175px]">
                      {/* Highlight Badge jika dokumen telah SELESAI seluruh tahap approval */}
                      {isCompleted && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-1 px-2 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] font-bold shadow-2xs">
                            <div className="flex items-center gap-1 min-w-0">
                              <CheckCircle2 size={12} className="text-emerald-600 flex-shrink-0" />
                              <span className="truncate">Selesai (ACC)</span>
                            </div>
                            {doc.completedAt && (
                              <span className="text-[10px] text-emerald-700/90 font-mono font-medium flex-shrink-0" title="Waktu selesai approval">
                                {formatCompletedDate(doc.completedAt)}
                              </span>
                            )}
                          </div>
                          {doc.isDateStamped ? (
                            <div className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] bg-slate-100 text-slate-600 border border-slate-200/80 font-medium">
                              <Calendar size={10} className="text-emerald-600 flex-shrink-0" />
                              <span className="truncate">Tanggal dicap</span>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] bg-amber-50 text-amber-800 border border-amber-200 font-medium">
                              <AlertCircle size={10} className="text-amber-600 flex-shrink-0" />
                              <span className="truncate">Belum isi tanggal</span>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Highlight Badge jika dokumen butuh approval */}
                      {(doc.documentStatus === 'Menunggu Setting Approver' || doc.documentStatus === 'Menunggu Approval' || doc.cycleStatus === 'setting_approver') && !isCompleted && (
                        (() => {
                          const hasApprovers =
                            (doc.stages?.prepared?.totalCount > 0) &&
                            (doc.stages?.checked?.totalCount > 0) &&
                            (doc.stages?.approved?.totalCount > 0);
                          const isCustom = doc.approvalMode === 'custom';
                          const isBarcodeReady = Boolean(doc.customBarcodeStatus?.valid);

                          if (!hasApprovers) {
                            return (
                              <div className="flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-bold shadow-2xs border bg-amber-50 border-amber-300 text-amber-900">
                                <AlertCircle size={12} className="text-amber-600 flex-shrink-0" />
                                <span className="truncate">Perlu Setting Approver</span>
                              </div>
                            );
                          }

                          if (isCustom && !isBarcodeReady) {
                            return (
                              <div className="flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-bold shadow-2xs border bg-violet-50 border-violet-300 text-violet-900">
                                <QrCode size={12} className="text-violet-600 flex-shrink-0" />
                                <span className="truncate">
                                  {doc.customBarcodeStatus?.placedCount && doc.customBarcodeStatus.placedCount >= (doc.customBarcodeStatus.totalApprovers || 1)
                                    ? 'Belum Konfirmasi Barcode'
                                    : 'Belum Atur Barcode'}
                                </span>
                              </div>
                            );
                          }

                          return (
                            <div className="flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-bold shadow-2xs border bg-emerald-50 border-emerald-300 text-emerald-900">
                              <Play size={10} className="text-emerald-600 fill-current ml-0.5 flex-shrink-0" />
                              <span className="truncate">
                                {isCustom ? 'Siap Approval Khusus' : 'Siap Mulai Approval'}
                              </span>
                            </div>
                          );
                        })()
                      )}

                      {/* Highlight Badge jika dokumen berstatus Revisi atau Ditolak */}
                      {(doc.documentStatus === 'Revisi' || doc.cycleStatus === 'revisi') && !isCompleted && (
                        <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-bold">
                          <RotateCcw size={12} className="text-rose-600 flex-shrink-0" />
                          <span className="truncate">Perlu Upload Revisi</span>
                        </div>
                      )}
                      {/* Highlight Badge jika dokumen saat ini sedang berstatus Ditolak */}
                      {(doc.documentStatus === 'Ditolak' || doc.cycleStatus === 'rejected') && !isCompleted && (
                        <button
                          type="button"
                          onClick={() => onOpenRejection(doc)}
                          className="w-full flex items-center justify-between gap-1 px-2 py-1 rounded-md bg-red-50 hover:bg-red-100/90 border border-red-300 text-red-900 text-[11px] font-bold shadow-2xs transition-all active:scale-98 group cursor-pointer text-left"
                          title="Klik untuk melihat keterangan & alasan penolakan dokumen ini"
                        >
                          <div className="flex items-center gap-1 min-w-0">
                            <XCircle size={12} className="text-red-600 flex-shrink-0 group-hover:scale-110 transition-transform" />
                            <span className="truncate">
                              Ditolak {doc.rejection ? `(${doc.rejection.roleLabel})` : ''}
                            </span>
                          </div>
                          <span className="text-[10px] bg-red-200/90 text-red-800 px-1 py-0.2 rounded font-semibold flex-shrink-0 group-hover:bg-red-300 transition-colors">
                            Alasan &rarr;
                          </span>
                        </button>
                      )}

                      {stages.map(({ key, label, stage }) => {
                        const status = stage.status;

                        // Peraturan Warna & Icon:
                        // 1. Selesai -> Hijau dengan icon centang
                        // 2. Dalam proses -> Kuning dengan icon jam
                        // 3. Belum di tahap -> Tidak ada warna (abu-abu netral)
                        // 4. Ditolak -> Merah dengan icon silang
                        let styleClass = '';
                        let IconComponent = Circle;
                        let statusBadge = '';

                        if (status === 'completed') {
                          styleClass = 'bg-emerald-50 text-emerald-800 border-emerald-200/90 font-medium';
                          IconComponent = CheckCircle2;
                          statusBadge = `✓ ${stage.approvedCount}/${stage.totalCount || 1}`;
                        } else if (status === 'in_progress') {
                          styleClass = 'bg-amber-50 text-amber-800 border-amber-200 font-semibold shadow-2xs';
                          IconComponent = Clock;
                          statusBadge = `⏳ ${stage.approvedCount}/${stage.totalCount || 1}`;
                        } else if (status === 'rejected') {
                          styleClass = 'bg-rose-50 text-rose-800 border-rose-200 font-semibold';
                          IconComponent = XCircle;
                          statusBadge = '✕ Ditolak';
                        } else {
                          // Belum di tahap (tidak ada warna)
                          styleClass = 'text-slate-400 bg-slate-50/40 border-slate-100';
                          IconComponent = Circle;
                          statusBadge = '-';
                        }

                        const isRejectedStage = status === 'rejected';

                        if (isRejectedStage) {
                          return (
                            <button
                              type="button"
                              key={key}
                              onClick={() => onOpenRejection(doc)}
                              className={`w-full flex items-center justify-between px-2 py-0.5 rounded-md border text-[11px] transition-all cursor-pointer hover:bg-rose-100/90 active:scale-98 group ${styleClass}`}
                              title={`Tahap ${label} ditolak — Klik untuk melihat alasan penolakan`}
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                <IconComponent
                                  size={11}
                                  className="flex-shrink-0 text-rose-600 group-hover:scale-110 transition-transform"
                                />
                                <span className="truncate">{label}</span>
                              </div>
                              <span className="text-[10px] font-mono ml-1.5 opacity-90 flex-shrink-0 group-hover:underline">
                                {statusBadge}
                              </span>
                            </button>
                          );
                        }

                        return (
                          <div
                            key={key}
                            className={`flex items-center justify-between px-2 py-0.5 rounded-md border text-[11px] transition-colors ${styleClass}`}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <IconComponent
                                size={11}
                                className={`flex-shrink-0 ${
                                  status === 'completed'
                                    ? 'text-emerald-600'
                                    : status === 'in_progress'
                                    ? 'text-amber-600'
                                    : 'text-slate-300'
                                }`}
                              />
                              <span className="truncate">{label}</span>
                            </div>
                            <span className="text-[10px] font-mono ml-1.5 opacity-90 flex-shrink-0">
                              {statusBadge}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </td>

                  {/* Kolom 5: Tombol Aksi (Upload Ulang, Detail, dan Edit) */}
                  <td className="py-2.5 px-2 text-center">
                    <div className="flex items-center justify-center flex-wrap gap-1 max-w-[250px] mx-auto">
                      {doc.documentStatus === 'Menunggu Setting Approver' || doc.documentStatus === 'Menunggu Approval' || doc.cycleStatus === 'setting_approver' ? (
                        (() => {
                          const hasPrepared = doc.stages?.prepared?.totalCount > 0;
                          const hasAllApprovers =
                            hasPrepared &&
                            doc.stages?.checked?.totalCount > 0 &&
                            doc.stages?.approved?.totalCount > 0;
                          const isCustom = doc.approvalMode === 'custom';
                          const isBarcodeReady = Boolean(doc.customBarcodeStatus?.valid);
                          const canStart = isCustom ? hasAllApprovers && isBarcodeReady : hasPrepared;

                          return (
                            <>
                              {!hasPrepared ? (
                                /* Jika dokumen BELUM ada approver sama sekali */
                                <button
                                  onClick={() => onOpenEdit(doc)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold
                                             bg-amber-500 hover:bg-amber-600 text-white shadow-2xs
                                             transition-all active:scale-95 cursor-pointer"
                                  title="Atur approver (Prepared, Checked, Approved) untuk memulai alur approval"
                                >
                                  <UserCheck size={12} />
                                  <span>Atur Approver</span>
                                </button>
                              ) : isCustom && !isBarcodeReady ? (
                                <>
                                  {/* Approval Khusus: wajib atur & konfirmasi barcode dulu */}
                                  {onOpenCustomBarcode && (
                                    <button
                                      onClick={() => onOpenCustomBarcode(doc)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold
                                                 bg-violet-600 hover:bg-violet-700 text-white shadow-2xs
                                                 transition-all active:scale-95 cursor-pointer"
                                      title="Atur letak & ukuran barcode approver pada template PDF (wajib sebelum Start Approval)"
                                    >
                                      <QrCode size={12} />
                                      <span>Atur Barcode</span>
                                    </button>
                                  )}

                                  <button
                                    onClick={() => onOpenStartApproval(doc)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold
                                               bg-slate-100 text-slate-400 border border-slate-200 hover:bg-slate-200/70
                                               transition-all cursor-pointer"
                                    title="Posisi barcode belum dikonfirmasi — klik untuk melihat detail persyaratan"
                                  >
                                    <Lock size={11} />
                                    <span>Start</span>
                                  </button>

                                  <button
                                    onClick={() => onOpenEdit(doc)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold
                                               bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100
                                               transition-all active:scale-95 shadow-2xs cursor-pointer"
                                    title="Ubah susunan approver dokumen sebelum memulai approval"
                                  >
                                    <Pencil size={11} />
                                    <span>Atur</span>
                                  </button>
                                </>
                              ) : (
                                <>
                                  {/* Tombol Utama: Start Approval */}
                                  <button
                                    onClick={() => onOpenStartApproval(doc)}
                                    disabled={!canStart}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold
                                               bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs
                                               transition-all active:scale-95 cursor-pointer disabled:opacity-50"
                                    title={isCustom ? 'Mulai alur Approval Khusus untuk dokumen ini' : 'Mulai alur approval untuk dokumen ini'}
                                  >
                                    <Play size={11} className="fill-current ml-0.5" />
                                    <span>Start Approval</span>
                                  </button>

                                  {/* Jika Approval Khusus & sudah terkonfirmasi, tetap beri akses Edit Barcode */}
                                  {isCustom && onOpenCustomBarcode && (
                                    <button
                                      onClick={() => onOpenCustomBarcode(doc)}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold
                                                 bg-violet-50 text-violet-700 border border-violet-200 hover:bg-violet-100
                                                 transition-all active:scale-95 shadow-2xs cursor-pointer"
                                      title="Lihat atau ubah posisi barcode Approval Khusus"
                                    >
                                      <QrCode size={11} />
                                      <span>Barcode</span>
                                    </button>
                                  )}

                                  {/* Tombol Sekunder: Atur Approver */}
                                  <button
                                    onClick={() => onOpenEdit(doc)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold
                                               bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100
                                               transition-all active:scale-95 shadow-2xs cursor-pointer"
                                    title="Ubah susunan approver dokumen sebelum memulai approval"
                                  >
                                    <Pencil size={11} />
                                    <span>Atur</span>
                                  </button>
                                </>
                              )}

                              {/* Tombol Detail */}
                              <button
                                onClick={() => onOpenDetail(doc)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold
                                           bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100
                                           transition-all active:scale-95 shadow-2xs"
                                title="Lihat detail dokumen"
                              >
                                <Eye size={12} />
                                <span>Detail</span>
                              </button>

                              {/* Tombol Batalkan (Kembalikan ke Relevan tanpa menambah revisi) */}
                              {onOpenCancelApproval && (
                                <button
                                  onClick={() => onOpenCancelApproval(doc)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold
                                             bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 hover:text-rose-800
                                             transition-all active:scale-95 shadow-2xs"
                                  title="Batalkan tahap approval dokumen ini dan kembalikan status menjadi Relevan (tanpa menambah revisi)"
                                >
                                  <XCircle size={12} className="text-rose-600" />
                                  <span>Batalkan</span>
                                </button>
                              )}
                            </>
                          );
                        })()
                      ) : isCompleted ? (
                        <>
                          {/* Tombol Khusus Dokumen Selesai: Isi Tanggal (belum dicap) */}
                          {onOpenStampDate && !doc.isDateStamped && (
                            <button
                              onClick={() => onOpenStampDate(doc)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold
                                         bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs
                                         transition-all active:scale-95"
                              title="Tarik kotak pada halaman Catatan Perubahan untuk menempatkan tanggal selesai approval"
                            >
                              <Calendar size={12} />
                              <span>Isi Tanggal</span>
                            </button>
                          )}

                          {/* Tombol Khusus Dokumen Selesai: Edit Tanggal (sudah pernah dicap) */}
                          {onOpenStampDate && doc.isDateStamped && (
                            <button
                              onClick={() => onOpenStampDate(doc)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold
                                         bg-amber-500 hover:bg-amber-600 text-white shadow-2xs
                                         transition-all active:scale-95"
                              title="Edit atau ubah posisi tanggal selesai approval yang telah dibubuhkan pada dokumen"
                            >
                              <Pencil size={11} />
                              <span>Edit Tanggal</span>
                            </button>
                          )}

                          {/* Tombol Edit Barcode PDF Reguler (ubah Nama, Jabatan & posisi barcode halaman 1) */}
                          {onOpenEditRegularBarcode && doc.approvalMode !== 'custom' && (
                            <button
                              onClick={() => onOpenEditRegularBarcode(doc)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold
                                         bg-indigo-600 hover:bg-indigo-700 text-white shadow-2xs
                                         transition-all active:scale-95 cursor-pointer"
                              title="Edit Nama, Jabatan, dan posisi/koordinat barcode halaman pertama PDF reguler"
                            >
                              <QrCode size={12} />
                              <span>Edit Barcode</span>
                            </button>
                          )}

                          {/* Tombol Detail */}
                          <button
                            onClick={() => onOpenDetail(doc)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold
                                       bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 hover:text-blue-800
                                       transition-all active:scale-95 shadow-2xs"
                            title="Lihat detail dokumen dan riwayat approval"
                          >
                            <Eye size={12} />
                            <span>Detail</span>
                          </button>
                        </>
                      ) : (
                        <>
                          {/* Tombol Detail */}
                          <button
                            onClick={() => onOpenDetail(doc)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold
                                       bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 hover:text-blue-800
                                       transition-all active:scale-95 shadow-2xs"
                            title="Lihat detail dokumen dan siapa yang sudah approve"
                          >
                            <Eye size={12} />
                            <span>Detail</span>
                          </button>

                          {/* Tombol Edit */}
                          <button
                            onClick={() => onOpenEdit(doc)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold
                                       bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 hover:text-amber-800
                                       transition-all active:scale-95 shadow-2xs"
                            title="Edit nama dokumen dan ketiga approver (Prepared, Checked, Approved)"
                          >
                            <Pencil size={11} />
                            <span>Edit</span>
                          </button>

                          {/* Tombol Upload Ulang (jika status dokumen adalah revisi atau ditolak) */}
                          {(doc.documentStatus === 'Revisi' || doc.documentStatus === 'Ditolak') && (
                            <button
                              onClick={() => onOpenUpload(doc)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold
                                         bg-blue-600 hover:bg-blue-700 text-white shadow-2xs
                                         transition-all active:scale-95"
                              title="Upload ulang dokumen untuk memulai / mengulang alur approval"
                            >
                              <Upload size={11} />
                              <span>Upload</span>
                            </button>
                          )}

                          {/* Tombol Batalkan Approval (tampil di tab Sedang Berjalan & dokumen yang berjalan) */}
                          {onOpenCancelApproval && (
                            <button
                              onClick={() => onOpenCancelApproval(doc)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold
                                         bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 hover:text-rose-800
                                         transition-all active:scale-95 shadow-2xs"
                              title="Batalkan tahap approval dokumen ini dan kembalikan status menjadi Relevan (tanpa menambah revisi)"
                            >
                              <XCircle size={12} className="text-rose-600" />
                              <span>Batalkan</span>
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
