// components/approval/ApprovalCancelModal.tsx
'use client';

import React, { useState, useEffect } from 'react';
import { X, AlertTriangle, XCircle, RotateCcw, Loader2, ArrowLeftCircle } from 'lucide-react';
import { ApprovalDocumentItem } from './ApprovalTable';

type CancelMode = 'to_setting_approver' | 'to_relevan';

interface ApprovalCancelModalProps {
  isOpen: boolean;
  onClose: () => void;
  document: ApprovalDocumentItem | null;
  onSuccess: () => void;
}

export default function ApprovalCancelModal({
  isOpen,
  onClose,
  document: doc,
  onSuccess,
}: ApprovalCancelModalProps) {
  const isAlreadySettingApprover =
    doc?.documentStatus === 'Menunggu Setting Approver' ||
    doc?.documentStatus === 'Menunggu Approval' ||
    doc?.cycleStatus === 'setting_approver';

  const [mode, setMode] = useState<CancelMode>('to_setting_approver');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && doc) {
      setMode(isAlreadySettingApprover ? 'to_relevan' : 'to_setting_approver');
      setError(null);
    }
  }, [isOpen, doc, isAlreadySettingApprover]);

  if (!isOpen || !doc) return null;

  const currentStageLabel =
    doc.documentStatus === 'Menunggu Setting Approver' || doc.cycleStatus === 'setting_approver'
      ? 'Perlu Approval (Setting Approver)'
      : doc.documentStatus === 'Revisi' || doc.cycleStatus === 'revisi'
      ? 'Revisi (Perlu Upload Ulang)'
      : doc.documentStatus === 'Ditolak' || doc.cycleStatus === 'rejected'
      ? 'Ditolak'
      : doc.currentStage
      ? doc.currentStage.charAt(0).toUpperCase() + doc.currentStage.slice(1)
      : doc.documentStatus;

  const handleConfirmCancel = async () => {
    try {
      setSubmitting(true);
      setError(null);

      const params = new URLSearchParams();
      if (doc.cycleId) {
        params.set('cycleId', String(doc.cycleId));
      }
      params.set('nomorDokumen', doc.nomorDokumen);
      params.set('mode', mode);

      const res = await fetch(`/review-prosedur/api/approval-dokumen?${params.toString()}`, {
        method: 'DELETE',
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Gagal membatalkan alur approval.');
      }

      onSuccess();
      onClose();
    } catch (err: any) {
      console.error('Error cancelling approval:', err);
      setError(err?.message || 'Terjadi kesalahan saat membatalkan approval.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="relative w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-gradient-to-r from-rose-50/80 via-white to-white">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-rose-100/80 text-rose-600 border border-rose-200 shadow-2xs">
              <XCircle size={22} className="stroke-[2.2]" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                Batalkan Tahap Approval
              </h2>
              <p className="text-[11px] text-slate-500">
                Konfirmasi pembatalan persetujuan dokumen
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={submitting}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors disabled:opacity-50"
            title="Tutup modal"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body Content */}
        <div className="p-5 space-y-4">
          {error && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
              <AlertTriangle size={15} className="shrink-0 mt-0.5 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          {/* Kartu Detail Dokumen */}
          <div className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500 font-medium">Nomor Dokumen</span>
              <span className="font-mono font-bold text-slate-900 px-2 py-0.5 rounded-md bg-white border border-slate-200 shadow-2xs">
                {doc.nomorDokumen}
              </span>
            </div>

            <div className="flex items-start justify-between gap-2 pt-1 border-t border-slate-200/60">
              <span className="text-slate-500 font-medium shrink-0">Nama Dokumen</span>
              <span className="font-semibold text-slate-800 text-right line-clamp-2">
                {doc.namaDokumen}
              </span>
            </div>

            <div className="flex items-center justify-between pt-1 border-t border-slate-200/60">
              <span className="text-slate-500 font-medium">Nomor Revisi</span>
              <span className="inline-flex items-center gap-1 font-semibold text-slate-700 bg-slate-200/70 px-2 py-0.5 rounded-md text-[11px]">
                Rev. {doc.revisi || '0'}
                <span className="text-emerald-700 font-bold text-[10px]">(Tetap)</span>
              </span>
            </div>

            <div className="flex items-center justify-between pt-1 border-t border-slate-200/60">
              <span className="text-slate-500 font-medium">Tahap Berjalan</span>
              <span className="font-semibold text-amber-700 bg-amber-50 border border-amber-200/80 px-2 py-0.5 rounded-md text-[11px]">
                {currentStageLabel}
              </span>
            </div>
          </div>

          {/* Pilihan Aksi Pengembalian */}
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Pilih Tujuan Pengembalian Dokumen
            </p>

            {!isAlreadySettingApprover && (
              <label
                onClick={() => !submitting && setMode('to_setting_approver')}
                className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs cursor-pointer transition-all ${
                  mode === 'to_setting_approver'
                    ? 'bg-indigo-50/80 border-indigo-400 ring-2 ring-indigo-500/15'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <input
                  type="radio"
                  name="cancelMode"
                  checked={mode === 'to_setting_approver'}
                  onChange={() => setMode('to_setting_approver')}
                  disabled={submitting}
                  className="mt-0.5 accent-indigo-600"
                />
                <div className="flex-1">
                  <div className="flex items-center gap-1.5 font-bold text-slate-900">
                    <ArrowLeftCircle size={14} className="text-indigo-600 shrink-0" />
                    <span>Kembalikan ke Tab &quot;Perlu Approval&quot;</span>
                  </div>
                  <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                    Dokumen <strong>tetap tampil di menu Approval Dokumen</strong> (tab Perlu Approval) agar Anda dapat mengatur ulang approver atau mode Approval Biasa/Khusus.
                  </p>
                </div>
              </label>
            )}

            <label
              onClick={() => !submitting && setMode('to_relevan')}
              className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs cursor-pointer transition-all ${
                mode === 'to_relevan'
                  ? 'bg-rose-50/80 border-rose-400 ring-2 ring-rose-500/15'
                  : 'bg-white border-slate-200 hover:border-slate-300'
              }`}
            >
              <input
                type="radio"
                name="cancelMode"
                checked={mode === 'to_relevan'}
                onChange={() => setMode('to_relevan')}
                disabled={submitting}
                className="mt-0.5 accent-rose-600"
              />
              <div className="flex-1">
                <div className="flex items-center gap-1.5 font-bold text-rose-900">
                  <AlertTriangle size={14} className="text-rose-600 shrink-0" />
                  <span>Batalkan &amp; Kembalikan ke Status &quot;RELEVAN&quot;</span>
                </div>
                <p className="text-[11px] text-rose-800/90 mt-0.5 leading-relaxed">
                  Alur approval dihentikan penuh. Dokumen akan <strong>keluar dari antrean Approval Dokumen</strong> dan kembali menjadi dokumen aktif (<strong className="underline decoration-rose-400">RELEVAN</strong>) di menu <strong>Status Prosedur</strong> (tanpa menambah revisi).
                </p>
              </div>
            </label>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-100 bg-slate-50/60">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition-all disabled:opacity-50"
          >
            Tutup
          </button>
          <button
            type="button"
            onClick={handleConfirmCancel}
            disabled={submitting}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white transition-all shadow-md active:scale-95 disabled:opacity-50 ${
              mode === 'to_setting_approver'
                ? 'bg-indigo-600 hover:bg-indigo-700 shadow-indigo-500/25'
                : 'bg-rose-600 hover:bg-rose-700 shadow-rose-500/25'
            }`}
          >
            {submitting ? (
              <>
                <Loader2 size={13} className="animate-spin" />
                <span>Memproses...</span>
              </>
            ) : mode === 'to_setting_approver' ? (
              <>
                <ArrowLeftCircle size={13} />
                <span>Kembalikan ke Perlu Approval</span>
              </>
            ) : (
              <>
                <RotateCcw size={13} />
                <span>Ya, Batalkan ke Relevan</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
