// components/approval/CustomBarcodePositionModal.tsx
//
// Modal interaktif untuk fitur "Approval Khusus":
// - Langkah 1: Admin mengatur posisi & ukuran kotak barcode (1 barcode = 1 approver)
//   untuk seluruh approver (Prepared, Checked, Approved) langsung di atas PDF template
//   admin dengan drag & resize (menjaga rasio 1:1 persegi agar QR selalu scannable).
// - Langkah 2: Review Barcode Dummy — sistem men-generate PDF preview asli berisi
//   barcode dummy tepat di posisi kotak yang diatur admin, lengkap dengan tombol
//   "Ubah Posisi" dan "Konfirmasi Posisi Barcode".

'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  QrCode,
  Check,
  CheckCircle2,
  AlertCircle,
  Trash2,
  Plus,
  Move,
  Eye,
  ArrowLeft,
  Sparkles,
  FileEdit,
  FileSearch,
  ShieldCheck,
  Layers,
  Tag,
} from 'lucide-react';
import type { ApprovalDocumentItem } from './ApprovalTable';
import type { CustomBarcodeSlot } from '@/lib/pdfCustomBarcode';

type RoleKey = 'prepared' | 'checked' | 'approved';

interface ApproverEntry {
  slotId: string;
  role: RoleKey;
  approverIndex: number;
  approverId?: number | null;
  nama: string;
  email: string;
}

interface CustomBarcodePositionModalProps {
  isOpen: boolean;
  onClose: () => void;
  document: ApprovalDocumentItem | null;
  onConfirmed: () => void;
}

const ROLE_META: Record<
  RoleKey,
  {
    label: string;
    shortLabel: string;
    border: string;
    bg: string;
    badgeBg: string;
    badgeText: string;
    ring: string;
    dot: string;
  }
> = {
  prepared: {
    label: 'Prepared',
    shortLabel: 'PREP',
    border: 'border-blue-600',
    bg: 'bg-blue-500/15',
    badgeBg: 'bg-blue-600',
    badgeText: 'text-white',
    ring: 'ring-blue-500',
    dot: 'bg-blue-600',
  },
  checked: {
    label: 'Checked',
    shortLabel: 'CHK',
    border: 'border-amber-600',
    bg: 'bg-amber-500/15',
    badgeBg: 'bg-amber-600',
    badgeText: 'text-white',
    ring: 'ring-amber-500',
    dot: 'bg-amber-600',
  },
  approved: {
    label: 'Approved',
    shortLabel: 'APPR',
    border: 'border-emerald-600',
    bg: 'bg-emerald-500/15',
    badgeBg: 'bg-emerald-600',
    badgeText: 'text-white',
    ring: 'ring-emerald-500',
    dot: 'bg-emerald-600',
  },
};

type ResizeHandle = 'nw' | 'ne' | 'sw' | 'se';

export default function CustomBarcodePositionModal({
  isOpen,
  onClose,
  document: doc,
  onConfirmed,
}: CustomBarcodePositionModalProps) {
  const [step, setStep] = useState<'edit' | 'review'>('edit');
  const [isFullscreen, setIsFullscreen] = useState(false);

  // PDF Original state (Step 1)
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [scale, setScale] = useState(1.25);
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });

  // Preview Dummy PDF state (Step 2)
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewPdfBytes, setPreviewPdfBytes] = useState<ArrayBuffer | null>(null);
  const [previewPage, setPreviewPage] = useState(1);
  const [previewScale, setPreviewScale] = useState(1.25);
  const [previewCanvasSize, setPreviewCanvasSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [showReviewLabels, setShowReviewLabels] = useState(true);

  // Barcode slots state
  const [slots, setSlots] = useState<CustomBarcodeSlot[]>([]);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [placingApproverId, setPlacingApproverId] = useState<string | null>(null);

  // Save / Confirm status
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const pdfDocRef = useRef<any>(null);
  const previewPdfDocRef = useRef<any>(null);
  const editCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);

  // Refs untuk drag / resize agar smooth tanpa re-render lag
  const interactionRef = useRef<{
    type: 'drag' | 'resize';
    slotId: string;
    handle?: ResizeHandle;
    startClientX: number;
    startClientY: number;
    origSlot: CustomBarcodeSlot;
    rectWidth: number;
    rectHeight: number;
  } | null>(null);

  // Daftar seluruh approver terdaftar (1 orang = 1 barcode)
  const allApprovers = useMemo<ApproverEntry[]>(() => {
    if (!doc) return [];
    const roles: RoleKey[] = ['prepared', 'checked', 'approved'];
    const result: ApproverEntry[] = [];
    for (const role of roles) {
      const list = doc.stages?.[role]?.approvers || [];
      list.forEach((a, idx) => {
        if (!a.email?.trim()) return;
        result.push({
          slotId: `${role}-${idx}-${(a.email || '').trim().toLowerCase()}`,
          role,
          approverIndex: idx,
          approverId: a.approverId ?? null,
          nama: a.nama?.trim() || a.email.trim(),
          email: a.email.trim(),
        });
      });
    }
    return result;
  }, [doc]);

  // Inisialisasi saat modal dibuka
  useEffect(() => {
    if (!isOpen || !doc) {
      setStep('edit');
      setIsFullscreen(false);
      setErrorMsg(null);
      setSuccessMsg(null);
      setSelectedSlotId(null);
      setPlacingApproverId(null);
      setPreviewPdfBytes(null);
      return;
    }

    setStep('edit');
    setErrorMsg(null);
    setSuccessMsg(null);
    setCurrentPage(1);
    setPageInput('1');
    setSelectedSlotId(null);
    setPlacingApproverId(null);
    setPreviewPdfBytes(null);

    // Muat slot barcode tersimpan (jika pernah diatur sebelumnya) & cocokkan dengan daftar approver saat ini
    const savedSlots = doc.customBarcodePositions?.slots || [];
    const matchedSlots: CustomBarcodeSlot[] = [];
    const usedSaved = new Set<number>();

    for (const appr of allApprovers) {
      const emailLow = appr.email.toLowerCase();
      let idx = -1;

      if (appr.approverId) {
        idx = savedSlots.findIndex(
          (s, i) => !usedSaved.has(i) && s.role === appr.role && s.approverId === appr.approverId
        );
      }
      if (idx === -1) {
        idx = savedSlots.findIndex(
          (s, i) =>
            !usedSaved.has(i) &&
            s.role === appr.role &&
            (s.email || '').trim().toLowerCase() === emailLow
        );
      }
      if (idx === -1) {
        idx = savedSlots.findIndex(
          (s, i) => !usedSaved.has(i) && s.role === appr.role && s.approverIndex === appr.approverIndex
        );
      }

      if (idx !== -1) {
        usedSaved.add(idx);
        const s = savedSlots[idx];
        matchedSlots.push({
          ...s,
          id: appr.slotId,
          role: appr.role,
          approverIndex: appr.approverIndex,
          approverId: appr.approverId ?? null,
          nama: appr.nama,
          email: appr.email,
        });
      }
    }

    setSlots(matchedSlots);
    if (matchedSlots.length > 0) {
      setCurrentPage(matchedSlots[0].pageNumber || 1);
      setPageInput(String(matchedSlots[0].pageNumber || 1));
    }
  }, [isOpen, doc, allApprovers]);

  // Sinkronkan input halaman
  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  // Load file PDF aktif via pdfjs-dist untuk Step 1
  useEffect(() => {
    if (!isOpen || !doc) return;
    const rawPath = doc.filePath || doc.cleanFilePath;
    if (!rawPath) {
      setPdfError('Dokumen belum memiliki file PDF. Silakan unggah file PDF terlebih dahulu.');
      setNumPages(0);
      return;
    }

    let cancelled = false;
    setLoadingPdf(true);
    setPdfError(null);
    setNumPages(0);
    pdfDocRef.current = null;

    async function loadPdf() {
      try {
        const pdfjsLib: any = await import('pdfjs-dist');
        pdfjsLib.GlobalWorkerOptions.workerSrc = '/review-prosedur/pdf.worker.min.mjs';

        const cleanPath = rawPath!.startsWith('/') ? rawPath!.slice(1) : rawPath!;
        const res = await fetch(`/review-prosedur/api/files/serve?path=${encodeURIComponent(cleanPath)}`);
        if (!res.ok) throw new Error(`Gagal memuat file PDF (${res.status})`);
        const buf = await res.arrayBuffer();

        const pdf = await pdfjsLib.getDocument({
          data: buf,
          wasmUrl: '/review-prosedur/wasm/',
          cMapUrl: '/review-prosedur/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: '/review-prosedur/standard_fonts/',
        }).promise;

        if (cancelled) return;
        pdfDocRef.current = pdf;
        setNumPages(pdf.numPages);
      } catch (err: any) {
        console.error('CustomBarcodePositionModal: gagal load PDF:', err);
        if (!cancelled) setPdfError(err?.message || 'Gagal memuat file PDF.');
      } finally {
        if (!cancelled) setLoadingPdf(false);
      }
    }

    loadPdf();
    return () => {
      cancelled = true;
    };
  }, [isOpen, doc?.filePath, doc?.cleanFilePath]);

  // Render halaman aktif pada Step 1
  const renderEditPage = useCallback(async (pageNum: number) => {
    if (!pdfDocRef.current || !editCanvasRef.current) return;
    try {
      const page = await pdfDocRef.current.getPage(pageNum);
      const viewport = page.getViewport({ scale });
      const canvas = editCanvasRef.current;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      setCanvasSize({ width: viewport.width, height: viewport.height });

      const ctx = canvas.getContext('2d');
      if (ctx) {
        await page.render({ canvasContext: ctx, viewport, annotationMode: 1 }).promise;
      }
    } catch (err) {
      console.error('Error rendering PDF edit page:', err);
    }
  }, [scale]);

  useEffect(() => {
    if (step === 'edit' && numPages > 0 && currentPage >= 1 && currentPage <= numPages) {
      renderEditPage(currentPage);
    }
  }, [step, numPages, currentPage, renderEditPage]);

  // Load & Render Preview Dummy PDF pada Step 2
  useEffect(() => {
    if (step !== 'review' || !previewPdfBytes) return;
    let cancelled = false;

    async function loadAndRenderPreview() {
      try {
        const pdfjsLib: any = await import('pdfjs-dist');
        pdfjsLib.GlobalWorkerOptions.workerSrc = '/review-prosedur/pdf.worker.min.mjs';

        // Clone ArrayBuffer agar aman saat re-render
        const copy = previewPdfBytes!.slice(0);
        const pdf = await pdfjsLib.getDocument({
          data: copy,
          wasmUrl: '/review-prosedur/wasm/',
          cMapUrl: '/review-prosedur/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: '/review-prosedur/standard_fonts/',
        }).promise;

        if (cancelled) return;
        previewPdfDocRef.current = pdf;

        const targetPage = Math.min(Math.max(1, previewPage), pdf.numPages);
        const page = await pdf.getPage(targetPage);
        const viewport = page.getViewport({ scale: previewScale });
        const canvas = previewCanvasRef.current;
        if (!canvas || cancelled) return;

        canvas.width = viewport.width;
        canvas.height = viewport.height;
        setPreviewCanvasSize({ width: viewport.width, height: viewport.height });

        const ctx = canvas.getContext('2d');
        if (ctx) {
          await page.render({ canvasContext: ctx, viewport, annotationMode: 1 }).promise;
        }
      } catch (err) {
        console.error('Error rendering preview PDF:', err);
      }
    }

    loadAndRenderPreview();
    return () => {
      cancelled = true;
    };
  }, [step, previewPdfBytes, previewPage, previewScale]);

  // Keyboard shortcuts: Escape (keluar fullscreen / tutup), Arrow keys (nudge box), Delete
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      if (e.key === 'Escape') {
        if (isFullscreen) {
          setIsFullscreen(false);
        } else if (!saving) {
          onClose();
        }
        return;
      }

      if (step !== 'edit' || !selectedSlotId || activeTag === 'INPUT' || activeTag === 'TEXTAREA') {
        return;
      }

      const nudge = e.shiftKey ? 0.01 : 0.002;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        setSlots(prev =>
          prev.map(s => {
            if (s.id !== selectedSlotId) return s;
            let nx = s.xRatio;
            let ny = s.yRatio;
            if (e.key === 'ArrowLeft') nx = Math.max(0, nx - nudge);
            if (e.key === 'ArrowRight') nx = Math.min(1 - s.widthRatio, nx + nudge);
            if (e.key === 'ArrowUp') ny = Math.max(0, ny - nudge);
            if (e.key === 'ArrowDown') ny = Math.min(1 - s.heightRatio, ny + nudge);
            return { ...s, xRatio: nx, yRatio: ny };
          })
        );
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        setSlots(prev => prev.filter(s => s.id !== selectedSlotId));
        setSelectedSlotId(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isFullscreen, saving, onClose, step, selectedSlotId]);

  // Helper: hitung tinggi rasio agar kotak 1:1 persegi secara fisik di halaman PDF
  const getSquareHeightRatio = useCallback(
    (widthRatio: number) => {
      if (canvasSize.width > 0 && canvasSize.height > 0) {
        return widthRatio * (canvasSize.width / canvasSize.height);
      }
      // Default A4 portrait aspect ratio ~0.707
      return widthRatio * 0.707;
    },
    [canvasSize.width, canvasSize.height]
  );

  // Letakkan 1 approver ke halaman aktif
  const placeApproverOnPage = (appr: ApproverEntry, customXRatio?: number, customYRatio?: number) => {
    const defaultW = 0.095; // ~56pt di A4 portrait — proporsional untuk QR approval
    const defaultH = getSquareHeightRatio(defaultW);

    // Hitung offset agar tidak saling menumpuk bila klik "+ Letakkan" berkali-kali
    const existingOnPage = slots.filter(s => s.pageNumber === currentPage).length;
    const fallbackX = Math.min(0.85, 0.14 + (existingOnPage % 4) * 0.2);
    const fallbackY = Math.min(0.85, 0.72 + Math.floor(existingOnPage / 4) * 0.1);

    const targetX =
      customXRatio !== undefined
        ? Math.max(0, Math.min(1 - defaultW, customXRatio - defaultW / 2))
        : fallbackX;
    const targetY =
      customYRatio !== undefined
        ? Math.max(0, Math.min(1 - defaultH, customYRatio - defaultH / 2))
        : fallbackY;

    const newSlot: CustomBarcodeSlot = {
      id: appr.slotId,
      role: appr.role,
      approverIndex: appr.approverIndex,
      approverId: appr.approverId ?? null,
      nama: appr.nama,
      email: appr.email,
      pageNumber: currentPage,
      xRatio: targetX,
      yRatio: targetY,
      widthRatio: defaultW,
      heightRatio: defaultH,
    };

    setSlots(prev => [...prev.filter(s => s.id !== appr.slotId), newSlot]);
    setSelectedSlotId(appr.slotId);
    setPlacingApproverId(null);
    setErrorMsg(null);
  };

  // Letakkan SEMUA approver yang belum terpasang ke halaman aktif dalam 1 klik
  const placeAllUnplacedOnCurrentPage = () => {
    const placedSet = new Set(slots.map(s => s.id));
    const unplaced = allApprovers.filter(a => !placedSet.has(a.slotId));
    if (unplaced.length === 0) return;

    const defaultW = 0.095;
    const defaultH = getSquareHeightRatio(defaultW);
    const baseCount = slots.filter(s => s.pageNumber === currentPage).length;

    const added: CustomBarcodeSlot[] = unplaced.map((appr, i) => {
      const idx = baseCount + i;
      const col = idx % 4;
      const row = Math.floor(idx / 4);
      const x = Math.min(1 - defaultW, 0.12 + col * 0.22);
      const y = Math.min(1 - defaultH, 0.68 + row * (defaultH + 0.04));
      return {
        id: appr.slotId,
        role: appr.role,
        approverIndex: appr.approverIndex,
        approverId: appr.approverId ?? null,
        nama: appr.nama,
        email: appr.email,
        pageNumber: currentPage,
        xRatio: x,
        yRatio: y,
        widthRatio: defaultW,
        heightRatio: defaultH,
      };
    });

    setSlots(prev => [...prev, ...added]);
    setSelectedSlotId(added[0]?.id || null);
    setPlacingApproverId(null);
    setErrorMsg(null);
  };

  const removeSlot = (slotId: string) => {
    setSlots(prev => prev.filter(s => s.id !== slotId));
    if (selectedSlotId === slotId) setSelectedSlotId(null);
  };

  // Klik pada area overlay kosong (untuk menempatkan approver yang sedang dipilih, atau deselect)
  const handleOverlayClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (placingApproverId && overlayRef.current) {
      const appr = allApprovers.find(a => a.slotId === placingApproverId);
      if (appr) {
        const rect = overlayRef.current.getBoundingClientRect();
        const xRatio = (e.clientX - rect.left) / rect.width;
        const yRatio = (e.clientY - rect.top) / rect.height;
        placeApproverOnPage(appr, xRatio, yRatio);
        return;
      }
    }
    setSelectedSlotId(null);
  };

  // Pointer Down: mulai Drag kotak
  const handleBoxPointerDown = (e: React.PointerEvent<HTMLDivElement>, slot: CustomBarcodeSlot) => {
    e.stopPropagation();
    if (!overlayRef.current) return;
    const rect = overlayRef.current.getBoundingClientRect();
    setSelectedSlotId(slot.id);
    setPlacingApproverId(null);

    interactionRef.current = {
      type: 'drag',
      slotId: slot.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origSlot: { ...slot },
      rectWidth: rect.width,
      rectHeight: rect.height,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  // Pointer Down: mulai Resize dari salah satu sudut
  const handleResizePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    slot: CustomBarcodeSlot,
    handle: ResizeHandle
  ) => {
    e.stopPropagation();
    if (!overlayRef.current) return;
    const rect = overlayRef.current.getBoundingClientRect();
    setSelectedSlotId(slot.id);

    interactionRef.current = {
      type: 'resize',
      slotId: slot.id,
      handle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origSlot: { ...slot },
      rectWidth: rect.width,
      rectHeight: rect.height,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  // Global Pointer Move / Up untuk Drag & Resize halus
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const inter = interactionRef.current;
      if (!inter || inter.rectWidth <= 0 || inter.rectHeight <= 0) return;

      const dxRatio = (e.clientX - inter.startClientX) / inter.rectWidth;
      const dyRatio = (e.clientY - inter.startClientY) / inter.rectHeight;
      const orig = inter.origSlot;
      const aspect = inter.rectWidth / inter.rectHeight;

      setSlots(prev =>
        prev.map(s => {
          if (s.id !== inter.slotId) return s;

          if (inter.type === 'drag') {
            const nx = Math.max(0, Math.min(1 - orig.widthRatio, orig.xRatio + dxRatio));
            const ny = Math.max(0, Math.min(1 - orig.heightRatio, orig.yRatio + dyRatio));
            return { ...s, xRatio: nx, yRatio: ny };
          }

          // Resize menjaga rasio 1:1 persegi agar QR selalu scannable & rapi
          const minW = 0.04;
          const maxW = 0.4;
          let deltaW = 0;

          if (inter.handle === 'se') {
            deltaW = Math.abs(dxRatio) >= Math.abs(dyRatio / aspect) ? dxRatio : dyRatio / aspect;
          } else if (inter.handle === 'sw') {
            deltaW = Math.abs(dxRatio) >= Math.abs(dyRatio / aspect) ? -dxRatio : dyRatio / aspect;
          } else if (inter.handle === 'ne') {
            deltaW = Math.abs(dxRatio) >= Math.abs(dyRatio / aspect) ? dxRatio : -dyRatio / aspect;
          } else if (inter.handle === 'nw') {
            deltaW = Math.abs(dxRatio) >= Math.abs(dyRatio / aspect) ? -dxRatio : -dyRatio / aspect;
          }

          let newW = Math.max(minW, Math.min(maxW, orig.widthRatio + deltaW));
          let newH = newW * aspect;

          // Pastikan tidak melewati batas halaman
          let newX = orig.xRatio;
          let newY = orig.yRatio;

          if (inter.handle === 'sw' || inter.handle === 'nw') {
            newX = orig.xRatio + (orig.widthRatio - newW);
            if (newX < 0) {
              newX = 0;
              newW = orig.xRatio + orig.widthRatio;
              newH = newW * aspect;
            }
          } else if (newX + newW > 1) {
            newW = 1 - newX;
            newH = newW * aspect;
          }

          if (inter.handle === 'ne' || inter.handle === 'nw') {
            newY = orig.yRatio + (orig.heightRatio - newH);
            if (newY < 0) {
              newY = 0;
              newH = orig.yRatio + orig.heightRatio;
              newW = newH / aspect;
              if (inter.handle === 'nw') {
                newX = orig.xRatio + (orig.widthRatio - newW);
              }
            }
          } else if (newY + newH > 1) {
            newH = 1 - newY;
            newW = newH / aspect;
            if (inter.handle === 'sw') {
              newX = orig.xRatio + (orig.widthRatio - newW);
            }
          }

          return {
            ...s,
            xRatio: Math.max(0, newX),
            yRatio: Math.max(0, newY),
            widthRatio: Math.max(minW, newW),
            heightRatio: Math.max(minW * aspect, newH),
          };
        })
      );
    };

    const handlePointerUp = () => {
      interactionRef.current = null;
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  // Navigasi halaman form
  const handlePageSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const p = parseInt(pageInput, 10);
    if (!isNaN(p) && p >= 1 && p <= numPages) {
      setCurrentPage(p);
    } else {
      setPageInput(String(currentPage));
    }
  };

  // Simpan posisi sementara & generate PDF Review Barcode Dummy -> lanjut Step 2
  const handleSaveAndReview = async () => {
    if (!doc) return;
    if (allApprovers.length === 0) {
      setErrorMsg('Belum ada approver terdaftar. Silakan lengkapi approver terlebih dahulu.');
      return;
    }

    const placedIds = new Set(slots.map(s => s.id));
    const missing = allApprovers.filter(a => !placedIds.has(a.slotId));
    if (missing.length > 0) {
      setErrorMsg(
        `Masih ada ${missing.length} approver yang belum diletakkan barcodenya: ${missing
          .map(m => `${ROLE_META[m.role].label} (${m.nama})`)
          .join(', ')}.`
      );
      return;
    }

    try {
      setSaving(true);
      setLoadingPreview(true);
      setErrorMsg(null);

      // 1. Simpan draft posisi ke database (confirmed: false sampai admin klik Konfirmasi di Step 2)
      const saveRes = await fetch('/review-prosedur/api/approval-dokumen/custom-barcode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nomorDokumen: doc.nomorDokumen,
          slots,
          confirmed: false,
        }),
      });
      const saveData = await saveRes.json();
      if (!saveRes.ok) {
        throw new Error(saveData.error || 'Gagal menyimpan posisi barcode.');
      }

      // 2. Generate PDF Preview dengan Barcode Dummy di backend (engine yang sama persis dgn finalisasi)
      const previewRes = await fetch('/review-prosedur/api/approval-dokumen/custom-barcode/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nomorDokumen: doc.nomorDokumen,
          slots,
        }),
      });

      if (!previewRes.ok) {
        const errJson = await previewRes.json().catch(() => ({}));
        throw new Error(errJson.error || 'Gagal membuat preview barcode dummy.');
      }

      const buf = await previewRes.arrayBuffer();
      setPreviewPdfBytes(buf);

      // Buka halaman pertama yang memiliki barcode
      const firstPageWithBarcode = Math.min(...slots.map(s => s.pageNumber));
      setPreviewPage(firstPageWithBarcode || 1);
      setPreviewScale(scale);
      setStep('review');
    } catch (err: any) {
      console.error('Error saving & generating dummy barcode preview:', err);
      setErrorMsg(err?.message || 'Terjadi kesalahan saat menyiapkan preview barcode dummy.');
    } finally {
      setSaving(false);
      setLoadingPreview(false);
    }
  };

  // Konfirmasi final di Step 2
  const handleConfirmPositions = async () => {
    if (!doc) return;
    try {
      setSaving(true);
      setErrorMsg(null);

      const res = await fetch('/review-prosedur/api/approval-dokumen/custom-barcode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nomorDokumen: doc.nomorDokumen,
          slots,
          confirmed: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Gagal mengonfirmasi posisi barcode.');
      }

      setSuccessMsg(
        'Posisi barcode berhasil dikonfirmasi! Dokumen sekarang sudah siap untuk memulai Approval Khusus.'
      );
      setTimeout(() => {
        onConfirmed();
        onClose();
      }, 900);
    } catch (err: any) {
      console.error('Error confirming barcode positions:', err);
      setErrorMsg(err?.message || 'Gagal mengonfirmasi posisi barcode.');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen || !doc) return null;

  const placedMap = new Map(slots.map(s => [s.id, s]));
  const placedCount = allApprovers.filter(a => placedMap.has(a.slotId)).length;
  const allPlaced = allApprovers.length > 0 && placedCount === allApprovers.length;
  const slotsOnCurrentPage = slots.filter(s => s.pageNumber === currentPage);
  const slotsOnPreviewPage = slots.filter(s => s.pageNumber === previewPage);
  const pagesWithBarcodes = Array.from(new Set(slots.map(s => s.pageNumber))).sort((a, b) => a - b);

  const groupedApprovers: Array<{ role: RoleKey; icon: React.ReactNode; items: ApproverEntry[] }> = [
    {
      role: 'prepared',
      icon: <FileEdit size={13} className="text-blue-600" />,
      items: allApprovers.filter(a => a.role === 'prepared'),
    },
    {
      role: 'checked',
      icon: <FileSearch size={13} className="text-amber-600" />,
      items: allApprovers.filter(a => a.role === 'checked'),
    },
    {
      role: 'approved',
      icon: <ShieldCheck size={13} className="text-emerald-600" />,
      items: allApprovers.filter(a => a.role === 'approved'),
    },
  ];

  return (
    <div
      className={`fixed inset-0 flex items-center justify-center bg-slate-950/80 backdrop-blur-xs animate-in fade-in duration-200 ${
        isFullscreen ? 'z-[70] p-0' : 'z-50 p-2 sm:p-4'
      }`}
    >
      <div
        className={`bg-white shadow-2xl flex flex-col overflow-hidden transition-all duration-200 ${
          isFullscreen
            ? 'w-full h-full max-w-none rounded-none border-0'
            : 'w-full max-w-[96vw] xl:max-w-7xl h-[94vh] rounded-2xl border border-slate-200'
        }`}
      >
        {/* ── Header ── */}
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-slate-200 bg-gradient-to-r from-violet-50/70 via-white to-indigo-50/50 flex-shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-violet-600 text-white flex items-center justify-center shadow-sm shadow-violet-500/25 flex-shrink-0">
              <QrCode size={18} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-extrabold text-slate-900 truncate">
                  Atur Posisi Barcode — Approval Khusus
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-100 text-violet-800 border border-violet-200">
                  Tanpa Template Halaman Awal
                </span>
              </div>
              <p className="text-xs text-slate-500 truncate mt-0.5">
                <span className="font-mono font-bold text-slate-700">{doc.nomorDokumen}</span> — {doc.namaDokumen}
              </p>
            </div>
          </div>

          {/* Stepper Indicator + Fullscreen + Close */}
          <div className="flex items-center gap-2 flex-shrink-0">
            <div className="hidden md:flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200 text-[11px] font-bold mr-1">
              <span
                className={`px-2.5 py-1 rounded-lg transition-all ${
                  step === 'edit' ? 'bg-white text-violet-700 shadow-2xs' : 'text-emerald-700'
                }`}
              >
                {step === 'review' ? '✓ 1. Atur Posisi' : '1. Atur Posisi'}
              </span>
              <ChevronRight size={12} className="text-slate-400" />
              <span
                className={`px-2.5 py-1 rounded-lg transition-all ${
                  step === 'review' ? 'bg-white text-violet-700 shadow-2xs' : 'text-slate-400'
                }`}
              >
                2. Review Dummy & Konfirmasi
              </span>
            </div>

            <button
              type="button"
              onClick={() => setIsFullscreen(prev => !prev)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-all active:scale-95 cursor-pointer ${
                isFullscreen
                  ? 'border-violet-600 bg-violet-600 hover:bg-violet-700 text-white'
                  : 'border-slate-200 bg-white hover:bg-slate-100 text-slate-700'
              }`}
              title={isFullscreen ? 'Keluar Full Screen (Esc)' : 'Tampilkan layar penuh'}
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

            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-40"
              title="Tutup (Esc)"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* ── Alert Banner Error / Success ── */}
        {errorMsg && (
          <div className="px-5 py-2.5 bg-rose-50 border-b border-rose-200 flex items-center gap-2 text-xs text-rose-800 font-medium flex-shrink-0">
            <AlertCircle size={15} className="text-rose-600 flex-shrink-0" />
            <span className="flex-1">{errorMsg}</span>
            <button onClick={() => setErrorMsg(null)} className="text-rose-400 hover:text-rose-700">
              <X size={14} />
            </button>
          </div>
        )}
        {successMsg && (
          <div className="px-5 py-2.5 bg-emerald-50 border-b border-emerald-200 flex items-center gap-2 text-xs text-emerald-800 font-bold flex-shrink-0">
            <CheckCircle2 size={15} className="text-emerald-600 flex-shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════ */}
        {/* STEP 1: DRAG & RESIZE POSISI BARCODE APPROVER                     */}
        {/* ══════════════════════════════════════════════════════════════════ */}
        {step === 'edit' && (
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
            {/* Sidebar Kiri: Daftar Approver (1 Barcode per Orang) */}
            <aside className="w-full lg:w-80 xl:w-[340px] border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/70 flex flex-col flex-shrink-0 max-h-[34vh] lg:max-h-none">
              <div className="p-3.5 border-b border-slate-200 bg-white space-y-2.5 flex-shrink-0">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                    <Layers size={13} className="text-violet-600" />
                    <span>Daftar Barcode Approver</span>
                  </span>
                  <span
                    className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${
                      allPlaced
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {placedCount} / {allApprovers.length} Terpasang
                  </span>
                </div>

                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Setiap barcode mewakili <strong>1 approver</strong>. Klik <strong>Letakkan</strong> lalu <strong>drag</strong> untuk memindahkan dan tarik <strong>sudut kotak</strong> untuk mengubah ukuran.
                </p>

                {!allPlaced && allApprovers.length > 0 && numPages > 0 && (
                  <button
                    type="button"
                    onClick={placeAllUnplacedOnCurrentPage}
                    className="w-full py-1.5 px-3 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-all active:scale-98 shadow-xs cursor-pointer"
                  >
                    <Sparkles size={13} />
                    <span>Letakkan Semua di Halaman {currentPage}</span>
                  </button>
                )}
              </div>

              {/* Scrollable List Approver */}
              <div className="flex-1 overflow-y-auto p-3 space-y-3.5">
                {allApprovers.length === 0 ? (
                  <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                    Belum ada approver (Prepared / Checked / Approved) terdaftar. Tutup modal ini lalu atur approver terlebih dahulu.
                  </div>
                ) : (
                  groupedApprovers.map(group => {
                    const meta = ROLE_META[group.role];
                    return (
                      <div key={group.role} className="space-y-1.5">
                        <div className="flex items-center justify-between px-1">
                          <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                            {group.icon}
                            <span>{meta.label}</span>
                          </span>
                          <span className="text-[10px] text-slate-400 font-semibold">
                            {group.items.length} orang
                          </span>
                        </div>

                        {group.items.length === 0 ? (
                          <p className="text-[11px] text-slate-400 italic px-2 py-1">
                            Belum ada approver {meta.label}
                          </p>
                        ) : (
                          group.items.map(appr => {
                            const placed = placedMap.get(appr.slotId);
                            const isSelected = selectedSlotId === appr.slotId;
                            const isPlacing = placingApproverId === appr.slotId;

                            return (
                              <div
                                key={appr.slotId}
                                onClick={() => {
                                  if (placed) {
                                    setCurrentPage(placed.pageNumber);
                                    setSelectedSlotId(placed.id);
                                    setPlacingApproverId(null);
                                  }
                                }}
                                className={`p-2.5 rounded-xl border transition-all ${
                                  isSelected
                                    ? `bg-white ${meta.border} ring-2 ${meta.ring}/25 shadow-xs`
                                    : isPlacing
                                    ? 'bg-violet-50 border-violet-400 ring-2 ring-violet-300/40'
                                    : placed
                                    ? 'bg-white border-slate-200 hover:border-slate-300 cursor-pointer'
                                    : 'bg-white/80 border-dashed border-slate-300'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5">
                                      <span className={`w-2 h-2 rounded-full flex-shrink-0 ${meta.dot}`} />
                                      <p className="text-xs font-bold text-slate-800 truncate" title={appr.nama}>
                                        {appr.nama}
                                      </p>
                                    </div>
                                    <p className="text-[10px] text-slate-400 truncate pl-3.5 mt-0.5" title={appr.email}>
                                      {appr.email}
                                    </p>
                                  </div>

                                  {placed ? (
                                    <div className="flex items-center gap-1 flex-shrink-0">
                                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                        Hal. {placed.pageNumber}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={e => {
                                          e.stopPropagation();
                                          removeSlot(placed.id);
                                        }}
                                        className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                        title="Hapus posisi barcode ini"
                                      >
                                        <Trash2 size={12} />
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="flex items-center gap-1 flex-shrink-0">
                                      <button
                                        type="button"
                                        onClick={e => {
                                          e.stopPropagation();
                                          placeApproverOnPage(appr);
                                        }}
                                        disabled={numPages === 0}
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-40"
                                        title={`Langsung letakkan barcode di halaman ${currentPage}`}
                                      >
                                        <Plus size={11} />
                                        <span>Letakkan</span>
                                      </button>
                                    </div>
                                  )}
                                </div>

                                {!placed && numPages > 0 && (
                                  <div className="mt-1.5 pl-3.5">
                                    <button
                                      type="button"
                                      onClick={e => {
                                        e.stopPropagation();
                                        setPlacingApproverId(isPlacing ? null : appr.slotId);
                                      }}
                                      className={`text-[10px] font-semibold underline cursor-pointer ${
                                        isPlacing ? 'text-violet-700' : 'text-slate-400 hover:text-violet-600'
                                      }`}
                                    >
                                      {isPlacing
                                        ? 'Klik titik di PDF untuk menaruh (klik untuk batal)'
                                        : 'Atau klik langsung di area PDF'}
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </aside>

            {/* Area Kanan: Toolbar + PDF Canvas Interaktif */}
            <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-slate-200/80 overflow-hidden">
              {/* Toolbar Canvas */}
              <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs flex-shrink-0">
                <div className="flex items-center gap-2 flex-wrap">
                  {/* Navigasi Halaman */}
                  <div className="flex items-center bg-white rounded-lg border border-slate-300 p-0.5 shadow-2xs">
                    <button
                      type="button"
                      onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                      disabled={currentPage <= 1 || loadingPdf}
                      className="p-1 rounded-md text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                      title="Halaman Sebelumnya"
                    >
                      <ChevronLeft size={15} />
                    </button>
                    <form onSubmit={handlePageSubmit} className="flex items-center px-1 gap-1">
                      <span className="text-[11px] text-slate-400">Hal</span>
                      <input
                        type="text"
                        value={pageInput}
                        onChange={e => setPageInput(e.target.value)}
                        className="w-9 text-center font-bold text-xs py-0.5 rounded border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-violet-500"
                      />
                      <span className="text-[11px] text-slate-400">/ {numPages || '-'}</span>
                    </form>
                    <button
                      type="button"
                      onClick={() => setCurrentPage(p => Math.min(numPages, p + 1))}
                      disabled={currentPage >= numPages || loadingPdf}
                      className="p-1 rounded-md text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                      title="Halaman Selanjutnya"
                    >
                      <ChevronRight size={15} />
                    </button>
                  </div>

                  {/* Hint kontekstual */}
                  {placingApproverId ? (
                    <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-violet-100 border border-violet-300 text-violet-900 font-semibold text-[11px]">
                      <QrCode size={13} className="text-violet-700 animate-pulse" />
                      <span>
                        Klik pada PDF untuk meletakkan barcode:{' '}
                        <strong>{allApprovers.find(a => a.slotId === placingApproverId)?.nama}</strong>
                      </span>
                    </div>
                  ) : (
                    <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-600 text-[11px]">
                      <Move size={12} className="text-violet-600" />
                      <span>Drag kotak untuk geser • Tarik sudut untuk resize • Tombol panah untuk presisi</span>
                    </div>
                  )}
                </div>

                {/* Zoom Controls */}
                <div className="flex items-center bg-white rounded-lg border border-slate-300 p-0.5 shadow-2xs">
                  <button
                    type="button"
                    onClick={() => setScale(s => Math.max(0.7, +(s - 0.15).toFixed(2)))}
                    className="p-1 rounded text-slate-600 hover:bg-slate-100 cursor-pointer"
                    title="Perkecil"
                  >
                    <ZoomOut size={14} />
                  </button>
                  <span className="px-1.5 font-mono text-[11px] text-slate-600 min-w-[40px] text-center">
                    {Math.round(scale * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setScale(s => Math.min(2.2, +(s + 0.15).toFixed(2)))}
                    className="p-1 rounded text-slate-600 hover:bg-slate-100 cursor-pointer"
                    title="Perbesar"
                  >
                    <ZoomIn size={14} />
                  </button>
                </div>
              </div>

              {/* Scrollable Canvas Stage */}
              <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-6 pb-24 flex justify-center items-start select-none">
                {loadingPdf ? (
                  <div className="m-auto text-center py-20">
                    <div className="animate-spin rounded-full h-9 w-9 border-b-2 border-violet-600 mx-auto mb-3" />
                    <p className="text-sm font-semibold text-slate-700">Memuat halaman PDF...</p>
                  </div>
                ) : pdfError ? (
                  <div className="m-auto max-w-md text-center bg-white p-6 rounded-2xl border border-rose-200 shadow-sm">
                    <AlertCircle size={28} className="text-rose-500 mx-auto mb-2" />
                    <p className="text-sm font-bold text-slate-800">{pdfError}</p>
                  </div>
                ) : (
                  <div
                    className="relative shadow-xl bg-white border border-slate-300 ring-1 ring-black/5 my-2"
                    style={{
                      width: canvasSize.width || 'auto',
                      height: canvasSize.height || 'auto',
                    }}
                  >
                    <canvas ref={editCanvasRef} className="block" />

                    {/* Interactive Overlay Layer */}
                    <div
                      ref={overlayRef}
                      onClick={handleOverlayClick}
                      className={`absolute inset-0 z-10 ${placingApproverId ? 'cursor-crosshair' : 'cursor-default'}`}
                    >
                      {slotsOnCurrentPage.map(slot => {
                        const meta = ROLE_META[slot.role];
                        const isSelected = selectedSlotId === slot.id;

                        return (
                          <div
                            key={slot.id}
                            onPointerDown={e => handleBoxPointerDown(e, slot)}
                            style={{
                              left: `${slot.xRatio * 100}%`,
                              top: `${slot.yRatio * 100}%`,
                              width: `${slot.widthRatio * 100}%`,
                              height: `${slot.heightRatio * 100}%`,
                              touchAction: 'none',
                            }}
                            className={`absolute group cursor-move border-2 rounded-sm transition-shadow flex items-center justify-center ${meta.border} ${meta.bg} ${
                              isSelected ? `ring-2 ${meta.ring} shadow-lg z-30` : 'z-20 hover:shadow-md'
                            }`}
                          >
                            {/* Label Approver mengambang di atas kotak */}
                            <div
                              className={`absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap px-1.5 py-0.5 rounded text-[10px] font-bold shadow-sm flex items-center gap-1 pointer-events-none ${meta.badgeBg} ${meta.badgeText}`}
                            >
                              <span>{meta.shortLabel}:</span>
                              <span className="max-w-[110px] truncate">{slot.nama}</span>
                            </div>

                            {/* Visual QR Placeholder di dalam kotak */}
                            <div className="w-[82%] h-[82%] bg-white/90 border border-slate-300/80 rounded-[2px] flex flex-col items-center justify-center p-1 pointer-events-none">
                              <QrCode className="w-full h-full text-slate-800/85" strokeWidth={1.6} />
                            </div>

                            {/* 4 Corner Resize Handles */}
                            {(['nw', 'ne', 'sw', 'se'] as ResizeHandle[]).map(handle => {
                              const posClass =
                                handle === 'nw'
                                  ? '-top-1.5 -left-1.5 cursor-nwse-resize'
                                  : handle === 'ne'
                                  ? '-top-1.5 -right-1.5 cursor-nesw-resize'
                                  : handle === 'sw'
                                  ? '-bottom-1.5 -left-1.5 cursor-nesw-resize'
                                  : '-bottom-1.5 -right-1.5 cursor-nwse-resize';
                              return (
                                <div
                                  key={handle}
                                  onPointerDown={e => handleResizePointerDown(e, slot, handle)}
                                  style={{ touchAction: 'none' }}
                                  className={`absolute w-3 h-3 bg-white border-2 ${meta.border} rounded-full shadow-sm z-40 hover:scale-125 transition-transform ${posClass}`}
                                  title="Tarik untuk mengubah ukuran barcode"
                                />
                              );
                            })}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════ */}
        {/* STEP 2: REVIEW BARCODE DUMMY & KONFIRMASI                         */}
        {/* ══════════════════════════════════════════════════════════════════ */}
        {step === 'review' && (
          <div className="flex-1 min-h-0 flex flex-col bg-slate-200/80 overflow-hidden">
            {/* Banner Info Review */}
            <div className="px-5 py-2.5 bg-indigo-50 border-b border-indigo-200 flex flex-wrap items-center justify-between gap-3 text-xs flex-shrink-0">
              <div className="flex items-center gap-2 text-indigo-900">
                <Eye size={15} className="text-indigo-600 flex-shrink-0" />
                <span>
                  <strong>Review Barcode Dummy:</strong> Periksa letak & ukuran barcode dummy di bawah ini. Saat seluruh approver selesai ACC, barcode verifikasi asli akan ter-generate tepat di posisi ini.
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {/* Quick jump halaman yang punya barcode */}
                {pagesWithBarcodes.length > 0 && (
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] font-semibold text-indigo-700 mr-0.5">Halaman Barcode:</span>
                    {pagesWithBarcodes.map(p => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setPreviewPage(p)}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold border transition-colors cursor-pointer ${
                          previewPage === p
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                        }`}
                      >
                        Hal. {p} ({slots.filter(s => s.pageNumber === p).length})
                      </button>
                    ))}
                  </div>
                )}

                {/* Toggle Label Pemilik Barcode */}
                <button
                  type="button"
                  onClick={() => setShowReviewLabels(prev => !prev)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                    showReviewLabels
                      ? 'bg-white border-indigo-300 text-indigo-800'
                      : 'bg-slate-100 border-slate-300 text-slate-600'
                  }`}
                  title="Tampilkan/sembunyikan label nama approver di atas barcode dummy"
                >
                  <Tag size={12} />
                  <span>{showReviewLabels ? 'Label Nama: ON' : 'Label Nama: OFF'}</span>
                </button>

                {/* Zoom Preview */}
                <div className="flex items-center bg-white rounded-lg border border-slate-300 p-0.5">
                  <button
                    type="button"
                    onClick={() => setPreviewScale(s => Math.max(0.7, +(s - 0.15).toFixed(2)))}
                    className="p-1 rounded text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    <ZoomOut size={13} />
                  </button>
                  <span className="px-1.5 font-mono text-[11px] text-slate-600 min-w-[38px] text-center">
                    {Math.round(previewScale * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setPreviewScale(s => Math.min(2.2, +(s + 0.15).toFixed(2)))}
                    className="p-1 rounded text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    <ZoomIn size={13} />
                  </button>
                </div>

                {/* Page prev/next */}
                {numPages > 1 && (
                  <div className="flex items-center bg-white rounded-lg border border-slate-300 p-0.5">
                    <button
                      type="button"
                      onClick={() => setPreviewPage(p => Math.max(1, p - 1))}
                      disabled={previewPage <= 1}
                      className="p-1 rounded text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <span className="px-2 text-[11px] font-bold text-slate-700">
                      Hal {previewPage} / {numPages}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreviewPage(p => Math.min(numPages, p + 1))}
                      disabled={previewPage >= numPages}
                      className="p-1 rounded text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                    >
                      <ChevronRight size={14} />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Canvas Review Dummy PDF */}
            <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-6 pb-20 flex justify-center items-start">
              {loadingPreview ? (
                <div className="m-auto text-center py-20">
                  <div className="animate-spin rounded-full h-9 w-9 border-b-2 border-indigo-600 mx-auto mb-3" />
                  <p className="text-sm font-semibold text-slate-700">Menyiapkan Review Barcode Dummy...</p>
                </div>
              ) : (
                <div
                  className="relative shadow-2xl bg-white border border-slate-300 ring-1 ring-black/5 my-2"
                  style={{
                    width: previewCanvasSize.width || 'auto',
                    height: previewCanvasSize.height || 'auto',
                  }}
                >
                  <canvas ref={previewCanvasRef} className="block" />

                  {/* Opsional: label penanda pemilik tiap barcode dummy (bukan bagian dari PDF final) */}
                  {showReviewLabels &&
                    slotsOnPreviewPage.map(slot => {
                      const meta = ROLE_META[slot.role];
                      return (
                        <div
                          key={slot.id}
                          style={{
                            left: `${slot.xRatio * 100}%`,
                            top: `${slot.yRatio * 100}%`,
                            width: `${slot.widthRatio * 100}%`,
                            height: `${slot.heightRatio * 100}%`,
                          }}
                          className="absolute pointer-events-none"
                        >
                          <div
                            className={`absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap px-1.5 py-0.5 rounded text-[9px] font-bold shadow-sm opacity-90 ${meta.badgeBg} ${meta.badgeText}`}
                          >
                            {meta.shortLabel}: {slot.nama}
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Footer Actions ── */}
        <div className="px-5 py-3 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 flex-shrink-0">
          {step === 'edit' ? (
            <>
              <div className="text-xs text-slate-500">
                {allPlaced ? (
                  <span className="text-emerald-700 font-semibold flex items-center gap-1.5">
                    <CheckCircle2 size={14} className="text-emerald-600" />
                    Semua {allApprovers.length} approver sudah memiliki posisi barcode. Klik Simpan &amp; Review Dummy.
                  </span>
                ) : (
                  <span className="text-amber-700 font-medium flex items-center gap-1.5">
                    <AlertCircle size={14} className="text-amber-600" />
                    Letakkan barcode untuk seluruh approver ({placedCount}/{allApprovers.length}) agar dapat melanjutkan.
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={saving}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-40"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleSaveAndReview}
                  disabled={!allPlaced || saving || numPages === 0}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold shadow-md shadow-violet-500/25 transition-all active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  {saving ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>Menyiapkan Preview...</span>
                    </>
                  ) : (
                    <>
                      <Eye size={14} />
                      <span>Simpan &amp; Review Barcode Dummy</span>
                    </>
                  )}
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  setStep('edit');
                  setErrorMsg(null);
                }}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold transition-colors cursor-pointer disabled:opacity-40"
              >
                <ArrowLeft size={14} />
                <span>Ubah Posisi Barcode</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={saving}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-40"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  onClick={handleConfirmPositions}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md shadow-emerald-600/25 transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>Mengonfirmasi...</span>
                    </>
                  ) : (
                    <>
                      <Check size={15} />
                      <span>Konfirmasi Posisi Barcode</span>
                    </>
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
