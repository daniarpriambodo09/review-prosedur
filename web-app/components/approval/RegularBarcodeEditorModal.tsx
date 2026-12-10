// components/approval/RegularBarcodeEditorModal.tsx
//
// Modal interaktif untuk mengedit metadata (Nama & Jabatan) serta posisi/koordinat
// barcode yang sudah ter-generate pada halaman pertama dokumen PDF reguler
// (Approval Biasa), termasuk backward-compatibility untuk dokumen lama.
//
// Fitur:
// 1. Edit Nama & Jabatan setiap barcode approver (Approved / Checked / Prepared).
// 2. Drag & resize barcode langsung di atas Halaman 1 PDF, atau ubah angka koordinat X/Y & ukuran QR.
// 3. Preview Hasil PDF Halaman 1 asli (dirender server via generateFirstPage) sebelum menyimpan.
// 4. Simpan ke database + Re-generate & perbarui HANYA halaman 1 PDF tanpa merusak halaman 2..N.

'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  X,
  QrCode,
  Maximize2,
  Minimize2,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Eye,
  ArrowLeft,
  Check,
  CheckCircle2,
  AlertCircle,
  Move,
  ShieldCheck,
  FileSearch,
  FileEdit,
  FileText,
  User,
  Briefcase,
  Sliders,
} from 'lucide-react';
import type { RegularBarcodeItem, RegularBarcodeRole } from '@/lib/regularBarcode';

// Dimensi halaman A4 template halaman pertama (harus sinkron dengan lib/pdfFirstPage.ts)
const FIRST_PAGE_WIDTH = 595.5;
const FIRST_PAGE_HEIGHT = 842.25;

interface RegularBarcodeEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  nomorDokumen: string;
  namaDokumen?: string;
  onSaved?: () => void;
}

const ROLE_META: Record<
  RegularBarcodeRole,
  {
    label: string;
    short: string;
    border: string;
    bg: string;
    badgeBg: string;
    ring: string;
    dot: string;
  }
> = {
  approved: {
    label: 'Approved',
    short: 'APPR',
    border: 'border-emerald-600',
    bg: 'bg-emerald-500/15',
    badgeBg: 'bg-emerald-600',
    ring: 'ring-emerald-500',
    dot: 'bg-emerald-600',
  },
  checked: {
    label: 'Checked',
    short: 'CHK',
    border: 'border-amber-600',
    bg: 'bg-amber-500/15',
    badgeBg: 'bg-amber-600',
    ring: 'ring-amber-500',
    dot: 'bg-amber-600',
  },
  prepared: {
    label: 'Prepared',
    short: 'PREP',
    border: 'border-blue-600',
    bg: 'bg-blue-500/15',
    badgeBg: 'bg-blue-600',
    ring: 'ring-blue-500',
    dot: 'bg-blue-600',
  },
};

type ResizeHandle = 'nw' | 'ne' | 'sw' | 'se';

export default function RegularBarcodeEditorModal({
  isOpen,
  onClose,
  nomorDokumen,
  namaDokumen: propNamaDokumen,
  onSaved,
}: RegularBarcodeEditorModalProps) {
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [loadingData, setLoadingData] = useState(false);
  const [originalDocTitle, setOriginalDocTitle] = useState(propNamaDokumen || '');
  const [docTitle, setDocTitle] = useState(propNamaDokumen || '');
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [activeVersion, setActiveVersion] = useState<number>(0);
  const [items, setItems] = useState<RegularBarcodeItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Canvas PDF Page 1 (Edit mode)
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [scale, setScale] = useState(1.15);
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });

  // Preview PDF (Server re-generated Page 1)
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewBytes, setPreviewBytes] = useState<ArrayBuffer | null>(null);
  const [previewScale, setPreviewScale] = useState(1.15);

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const pdfDocRef = useRef<any>(null);
  const editCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);

  const interactionRef = useRef<{
    type: 'drag' | 'resize';
    itemId: string;
    handle?: ResizeHandle;
    startClientX: number;
    startClientY: number;
    origPos: { xRatio: number; yRatio: number; widthRatio: number; heightRatio: number };
    rectWidth: number;
    rectHeight: number;
  } | null>(null);

  // 1. Load metadata barcode eksisting dari API
  useEffect(() => {
    if (!isOpen || !nomorDokumen) {
      setMode('edit');
      setIsFullscreen(false);
      setErrorMsg(null);
      setSuccessMsg(null);
      setPreviewBytes(null);
      setSelectedId(null);
      return;
    }

    let cancelled = false;
    setLoadingData(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setMode('edit');
    setPreviewBytes(null);

    fetch(`/review-prosedur/api/approval-dokumen/regular-barcode?nomorDokumen=${encodeURIComponent(nomorDokumen)}`, {
      cache: 'no-store',
    })
      .then(async res => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Gagal memuat data barcode dokumen.');
        return data;
      })
      .then(data => {
        if (cancelled) return;
        const loadedTitle = data.document?.namaDokumen || propNamaDokumen || nomorDokumen;
        setOriginalDocTitle(loadedTitle);
        setDocTitle(loadedTitle);
        if (data.document?.approvalMode === 'custom') {
          setErrorMsg(
            'Dokumen ini menggunakan mode Approval Khusus (template kustom). Gunakan pengaturan posisi barcode Approval Khusus di halaman Approval Dokumen.'
          );
          setItems([]);
          setActiveFilePath(null);
          return;
        }
        setActiveFilePath(data.activeFile?.filePath || null);
        setActiveVersion(data.activeFile?.version || 0);
        const loaded: RegularBarcodeItem[] = data.items || [];
        setItems(loaded);
        if (loaded.length > 0) setSelectedId(loaded[0].id);
      })
      .catch(err => {
        if (!cancelled) setErrorMsg(err?.message || 'Gagal memuat data barcode.');
      })
      .finally(() => {
        if (!cancelled) setLoadingData(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, nomorDokumen, propNamaDokumen]);

  // 2. Load Halaman 1 PDF aktif via pdfjs-dist untuk latar editor
  useEffect(() => {
    if (!isOpen || !activeFilePath) return;
    let cancelled = false;
    setLoadingPdf(true);
    pdfDocRef.current = null;

    async function loadPdf() {
      try {
        const pdfjsLib: any = await import('pdfjs-dist');
        pdfjsLib.GlobalWorkerOptions.workerSrc = '/review-prosedur/pdf.worker.min.mjs';

        const cleanPath = activeFilePath!.startsWith('/') ? activeFilePath!.slice(1) : activeFilePath!;
        const res = await fetch(`/review-prosedur/api/files/serve?path=${encodeURIComponent(cleanPath)}`);
        if (!res.ok) throw new Error(`Gagal memuat PDF (${res.status})`);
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
      } catch (err: any) {
        console.error('RegularBarcodeEditorModal: gagal load PDF:', err);
        if (!cancelled) setErrorMsg(err?.message || 'Gagal memuat halaman pertama PDF.');
      } finally {
        if (!cancelled) setLoadingPdf(false);
      }
    }

    loadPdf();
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeFilePath]);

  const renderPage1 = useCallback(async (pdfDoc: any, targetScale: number) => {
    if (!pdfDoc || !editCanvasRef.current) return;
    try {
      const page = await pdfDoc.getPage(1);
      const viewport = page.getViewport({ scale: targetScale });
      const canvas = editCanvasRef.current;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      setCanvasSize({ width: viewport.width, height: viewport.height });

      const ctx = canvas.getContext('2d');
      if (ctx) {
        await page.render({ canvasContext: ctx, viewport, annotationMode: 1 }).promise;
      }
    } catch (err) {
      console.error('Error rendering page 1:', err);
    }
  }, []);

  useEffect(() => {
    if (isOpen && mode === 'edit' && !loadingPdf && pdfDocRef.current) {
      renderPage1(pdfDocRef.current, scale);
    }
  }, [isOpen, mode, loadingPdf, scale, renderPage1]);

  // 3. Render Preview PDF asli hasil re-generate server
  useEffect(() => {
    if (!isOpen || mode !== 'preview' || loadingPreview || !previewBytes) return;
    let cancelled = false;

    async function renderPreview() {
      try {
        const pdfjsLib: any = await import('pdfjs-dist');
        pdfjsLib.GlobalWorkerOptions.workerSrc = '/review-prosedur/pdf.worker.min.mjs';

        const copy = previewBytes!.slice(0);
        const pdf = await pdfjsLib.getDocument({
          data: copy,
          wasmUrl: '/review-prosedur/wasm/',
          cMapUrl: '/review-prosedur/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: '/review-prosedur/standard_fonts/',
        }).promise;

        if (cancelled || !previewCanvasRef.current) return;
        const page = await pdf.getPage(1);
        const viewport = page.getViewport({ scale: previewScale });
        const canvas = previewCanvasRef.current;
        canvas.width = viewport.width;
        canvas.height = viewport.height;

        const ctx = canvas.getContext('2d');
        if (ctx) {
          await page.render({ canvasContext: ctx, viewport, annotationMode: 1 }).promise;
        }
      } catch (err) {
        console.error('Error rendering preview page 1:', err);
      }
    }

    renderPreview();
    return () => {
      cancelled = true;
    };
  }, [isOpen, mode, loadingPreview, previewBytes, previewScale]);

  // Keyboard shortcuts: Escape + Arrow nudge
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      if (e.key === 'Escape') {
        if (isFullscreen) setIsFullscreen(false);
        else if (!saving) onClose();
        return;
      }
      if (mode !== 'edit' || !selectedId || tag === 'INPUT' || tag === 'TEXTAREA') return;

      const step = e.shiftKey ? 0.01 : 0.002;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        setItems(prev =>
          prev.map(item => {
            if (item.id !== selectedId) return item;
            let nx = item.position.xRatio;
            let ny = item.position.yRatio;
            if (e.key === 'ArrowLeft') nx = Math.max(0, nx - step);
            if (e.key === 'ArrowRight') nx = Math.min(1 - item.position.widthRatio, nx + step);
            if (e.key === 'ArrowUp') ny = Math.max(0, ny - step);
            if (e.key === 'ArrowDown') ny = Math.min(1 - item.position.heightRatio, ny + step);
            return {
              ...item,
              position: { ...item.position, xRatio: nx, yRatio: ny },
              isCustomPosition: true,
            };
          })
        );
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isFullscreen, saving, onClose, mode, selectedId]);

  // Global pointer move / up untuk Drag & Resize halus
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const inter = interactionRef.current;
      if (!inter || inter.rectWidth <= 0 || inter.rectHeight <= 0) return;

      const dxRatio = (e.clientX - inter.startClientX) / inter.rectWidth;
      const dyRatio = (e.clientY - inter.startClientY) / inter.rectHeight;
      const orig = inter.origPos;
      const aspect = inter.rectWidth / inter.rectHeight;

      setItems(prev =>
        prev.map(item => {
          if (item.id !== inter.itemId) return item;

          if (inter.type === 'drag') {
            const nx = Math.max(0, Math.min(1 - orig.widthRatio, orig.xRatio + dxRatio));
            const ny = Math.max(0, Math.min(1 - orig.heightRatio, orig.yRatio + dyRatio));
            return {
              ...item,
              position: { ...orig, xRatio: nx, yRatio: ny },
              isCustomPosition: true,
            };
          }

          // Resize 1:1 persegi agar QR tetap tajam & scannable
          const minW = 0.035;
          const maxW = 0.25;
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
          let newX = orig.xRatio;
          let newY = orig.yRatio;

          if (inter.handle === 'sw' || inter.handle === 'nw') {
            newX = Math.max(0, orig.xRatio + (orig.widthRatio - newW));
          } else if (newX + newW > 1) {
            newW = 1 - newX;
            newH = newW * aspect;
          }

          if (inter.handle === 'ne' || inter.handle === 'nw') {
            newY = Math.max(0, orig.yRatio + (orig.heightRatio - newH));
          } else if (newY + newH > 1) {
            newH = 1 - newY;
            newW = newH / aspect;
          }

          return {
            ...item,
            position: {
              xRatio: Math.max(0, newX),
              yRatio: Math.max(0, newY),
              widthRatio: Math.max(minW, newW),
              heightRatio: Math.max(minW * aspect, newH),
            },
            isCustomPosition: true,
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

  const updateItemField = (id: string, patch: Partial<RegularBarcodeItem>) => {
    setItems(prev => prev.map(item => (item.id === id ? { ...item, ...patch } : item)));
  };

  const updateItemCoord = (id: string, coord: 'x' | 'y' | 'sizePt', numVal: number) => {
    if (isNaN(numVal)) return;
    setItems(prev =>
      prev.map(item => {
        if (item.id !== id) return item;
        const pos = { ...item.position };
        if (coord === 'x') {
          pos.xRatio = Math.max(0, Math.min(1 - pos.widthRatio, numVal / 100));
        } else if (coord === 'y') {
          pos.yRatio = Math.max(0, Math.min(1 - pos.heightRatio, numVal / 100));
        } else if (coord === 'sizePt') {
          const clampedPt = Math.max(18, Math.min(140, numVal));
          pos.widthRatio = clampedPt / FIRST_PAGE_WIDTH;
          pos.heightRatio = clampedPt / FIRST_PAGE_HEIGHT;
        }
        return { ...item, position: pos, isCustomPosition: true };
      })
    );
  };

  const resetItemPosition = (id: string) => {
    setItems(prev =>
      prev.map(item =>
        item.id === id
          ? { ...item, position: { ...item.defaultPosition }, isCustomPosition: false }
          : item
      )
    );
  };

  const resetAllPositions = () => {
    setItems(prev =>
      prev.map(item => ({
        ...item,
        position: { ...item.defaultPosition },
        isCustomPosition: false,
      }))
    );
  };

  const handleBoxPointerDown = (e: React.PointerEvent<HTMLDivElement>, item: RegularBarcodeItem) => {
    e.stopPropagation();
    if (!overlayRef.current) return;
    const rect = overlayRef.current.getBoundingClientRect();
    setSelectedId(item.id);
    interactionRef.current = {
      type: 'drag',
      itemId: item.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origPos: { ...item.position },
      rectWidth: rect.width,
      rectHeight: rect.height,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handleResizePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    item: RegularBarcodeItem,
    handle: ResizeHandle
  ) => {
    e.stopPropagation();
    if (!overlayRef.current) return;
    const rect = overlayRef.current.getBoundingClientRect();
    setSelectedId(item.id);
    interactionRef.current = {
      type: 'resize',
      itemId: item.id,
      handle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origPos: { ...item.position },
      rectWidth: rect.width,
      rectHeight: rect.height,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  // Generate Live Server Preview PDF Halaman 1
  const handleOpenPreview = async () => {
    if (items.length === 0) return;
    const trimmedTitle = docTitle.trim();
    if (!trimmedTitle) {
      setErrorMsg('Judul dokumen tidak boleh kosong.');
      return;
    }
    try {
      setLoadingPreview(true);
      setErrorMsg(null);
      const res = await fetch('/review-prosedur/api/approval-dokumen/regular-barcode/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nomorDokumen, namaDokumen: trimmedTitle, items }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Gagal membuat preview halaman 1 PDF.');
      }
      const buf = await res.arrayBuffer();
      setPreviewBytes(buf);
      setPreviewScale(scale);
      setMode('preview');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal membuat preview PDF.');
    } finally {
      setLoadingPreview(false);
    }
  };

  // Simpan perubahan metadata & koordinat ke DB + Re-generate PDF Halaman 1
  const handleSaveAndRegenerate = async () => {
    const trimmedTitle = docTitle.trim();
    if (!trimmedTitle) {
      setErrorMsg('Judul dokumen tidak boleh kosong.');
      return;
    }
    if (items.length === 0) {
      setErrorMsg('Tidak ada data barcode untuk disimpan.');
      return;
    }

    try {
      setSaving(true);
      setErrorMsg(null);
      const res = await fetch('/review-prosedur/api/approval-dokumen/regular-barcode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nomorDokumen, namaDokumen: trimmedTitle, items }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Gagal memperbarui barcode pada dokumen PDF.');
      }

      setSuccessMsg(data.message || 'Metadata & posisi barcode halaman 1 berhasil diperbarui!');
      setTimeout(() => {
        onSaved?.();
        onClose();
      }, 1000);
    } catch (err: any) {
      console.error('Error saving regular barcode edits:', err);
      setErrorMsg(err?.message || 'Gagal menyimpan perubahan barcode.');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  const groupedRoles: Array<{ role: RegularBarcodeRole; icon: React.ReactNode; list: RegularBarcodeItem[] }> = [
    {
      role: 'approved',
      icon: <ShieldCheck size={13} className="text-emerald-600" />,
      list: items.filter(i => i.role === 'approved'),
    },
    {
      role: 'checked',
      icon: <FileSearch size={13} className="text-amber-600" />,
      list: items.filter(i => i.role === 'checked'),
    },
    {
      role: 'prepared',
      icon: <FileEdit size={13} className="text-blue-600" />,
      list: items.filter(i => i.role === 'prepared'),
    },
  ];

  const hasAnyCustomPos = items.some(i => i.isCustomPosition);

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
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-slate-200 bg-gradient-to-r from-indigo-50/70 via-white to-blue-50/50 flex-shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm shadow-indigo-500/25 flex-shrink-0">
              <QrCode size={18} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-extrabold text-slate-900 truncate">
                  Edit Judul, Metadata &amp; Barcode Halaman 1 (PDF Reguler)
                </h2>
                {activeVersion > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-200">
                    Versi Aktif: v{activeVersion}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 truncate mt-0.5">
                <span className="font-mono font-bold text-slate-700">{nomorDokumen}</span> — {docTitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            {/* Switch Mode Editor / Preview */}
            <div className="hidden md:flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setMode('edit')}
                className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                  mode === 'edit' ? 'bg-white text-indigo-700 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Editor &amp; Posisi
              </button>
              <button
                type="button"
                onClick={handleOpenPreview}
                disabled={loadingPreview || items.length === 0}
                className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer disabled:opacity-40 ${
                  mode === 'preview' ? 'bg-white text-indigo-700 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {loadingPreview ? 'Memuat Preview...' : 'Preview Hasil PDF'}
              </button>
            </div>

            <button
              type="button"
              onClick={() => setIsFullscreen(prev => !prev)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-all active:scale-95 cursor-pointer ${
                isFullscreen
                  ? 'border-indigo-600 bg-indigo-600 hover:bg-indigo-700 text-white'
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

        {/* ── Error / Success Banners ── */}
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

        {/* ── Body ── */}
        {loadingData ? (
          <div className="flex-1 flex flex-col items-center justify-center py-20 bg-slate-50">
            <div className="animate-spin rounded-full h-9 w-9 border-b-2 border-indigo-600 mb-3" />
            <p className="text-sm font-semibold text-slate-700">Memuat metadata barcode dokumen...</p>
          </div>
        ) : mode === 'edit' ? (
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
            {/* Sidebar Kiri: Edit Nama, Jabatan, & Koordinat X/Y */}
            <aside className="w-full lg:w-[360px] xl:w-[390px] border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/70 flex flex-col flex-shrink-0 max-h-[40vh] lg:max-h-none">
              <div className="p-3.5 border-b border-slate-200 bg-white flex items-center justify-between gap-2 flex-shrink-0">
                <div>
                  <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                    <Sliders size={13} className="text-indigo-600" />
                    <span>Metadata &amp; Koordinat ({items.length})</span>
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Ubah Nama/Jabatan atau drag &amp; resize kotak QR di kanan.
                  </p>
                </div>

                {hasAnyCustomPos && (
                  <button
                    type="button"
                    onClick={resetAllPositions}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-bold transition-colors cursor-pointer flex-shrink-0"
                    title="Kembalikan posisi semua barcode ke tata letak tabel default"
                  >
                    <RotateCcw size={11} />
                    <span>Reset Semua</span>
                  </button>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-4">
                {/* Kartu Edit Judul Dokumen */}
                <div className="p-3 rounded-xl bg-white border border-slate-200 shadow-2xs space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide text-slate-700">
                      <FileText size={12} className="text-indigo-600" />
                      <span>Judul Dokumen</span>
                      {docTitle.trim() !== originalDocTitle.trim() && (
                        <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 border border-amber-200 normal-case">
                          Diubah
                        </span>
                      )}
                    </label>
                    {docTitle.trim() !== originalDocTitle.trim() && (
                      <button
                        type="button"
                        onClick={() => setDocTitle(originalDocTitle)}
                        className="text-[10px] font-semibold text-slate-500 hover:text-indigo-700 inline-flex items-center gap-0.5 cursor-pointer"
                        title="Kembalikan judul dokumen ke nilai awal"
                      >
                        <RotateCcw size={10} />
                        <span>Reset</span>
                      </button>
                    )}
                  </div>
                  <textarea
                    rows={2}
                    value={docTitle}
                    onChange={e => setDocTitle(e.target.value)}
                    placeholder="Masukkan judul dokumen prosedur..."
                    className="w-full px-2.5 py-1.5 text-xs font-semibold text-slate-900 bg-slate-50 focus:bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/25 focus:border-indigo-500 resize-y"
                  />
                  <p className="text-[10px] text-slate-400 leading-snug">
                    Otomatis diperbarui di database, halaman 1 PDF, dan nama file saat diunduh.
                  </p>
                </div>

                {items.length === 0 ? (
                  <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                    Dokumen ini belum memiliki data approver / barcode yang tercatat. Silakan lengkapi approver terlebih dahulu.
                  </div>
                ) : (
                  groupedRoles.map(group => {
                    if (group.list.length === 0) return null;
                    const meta = ROLE_META[group.role];
                    return (
                      <div key={group.role} className="space-y-2">
                        <div className="flex items-center justify-between px-1">
                          <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                            {group.icon}
                            <span>Kolom {meta.label}</span>
                          </span>
                          <span className="text-[10px] text-slate-400 font-semibold">{group.list.length} barcode</span>
                        </div>

                        {group.list.map(item => {
                          const isSelected = selectedId === item.id;
                          const qrSizePt = Math.round(item.position.widthRatio * FIRST_PAGE_WIDTH);

                          return (
                            <div
                              key={item.id}
                              onClick={() => setSelectedId(item.id)}
                              className={`p-3 rounded-xl border transition-all space-y-2.5 ${
                                isSelected
                                  ? `bg-white ${meta.border} ring-2 ${meta.ring}/20 shadow-xs`
                                  : 'bg-white border-slate-200 hover:border-slate-300'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className={`w-2 h-2 rounded-full flex-shrink-0 ${meta.dot}`} />
                                  <span className="text-[11px] font-bold text-slate-700 truncate">
                                    {meta.label} #{item.indexInRole + 1}
                                  </span>
                                  {item.isCustomPosition && (
                                    <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                      Posisi Custom
                                    </span>
                                  )}
                                </div>
                                {item.isCustomPosition && (
                                  <button
                                    type="button"
                                    onClick={e => {
                                      e.stopPropagation();
                                      resetItemPosition(item.id);
                                    }}
                                    className="text-[10px] font-semibold text-slate-500 hover:text-indigo-700 inline-flex items-center gap-0.5 cursor-pointer"
                                    title="Kembalikan ke posisi default tabel"
                                  >
                                    <RotateCcw size={10} />
                                    <span>Reset</span>
                                  </button>
                                )}
                              </div>

                              {/* Input Nama */}
                              <div>
                                <label className="flex items-center gap-1 text-[10px] font-bold text-slate-500 uppercase mb-1">
                                  <User size={10} />
                                  <span>Nama pada Barcode</span>
                                </label>
                                <input
                                  type="text"
                                  value={item.nama}
                                  onChange={e => updateItemField(item.id, { nama: e.target.value })}
                                  placeholder="Nama pejabat..."
                                  className="w-full px-2.5 py-1.5 text-xs font-semibold text-slate-900 bg-slate-50 focus:bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/25 focus:border-indigo-500"
                                />
                              </div>

                              {/* Input Jabatan */}
                              <div>
                                <label className="flex items-center gap-1 text-[10px] font-bold text-slate-500 uppercase mb-1">
                                  <Briefcase size={10} />
                                  <span>Jabatan / Unit</span>
                                </label>
                                <input
                                  type="text"
                                  value={item.jabatan}
                                  onChange={e => updateItemField(item.id, { jabatan: e.target.value })}
                                  placeholder="Contoh: DFM, JMGR FATP-EXIM, JSPV FATP..."
                                  className="w-full px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-slate-50 focus:bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/25 focus:border-indigo-500"
                                />
                              </div>

                              {/* Input Koordinat X/Y (%) & Ukuran (pt) */}
                              <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-slate-100">
                                <div>
                                  <label className="block text-[9px] font-bold text-slate-400 uppercase mb-0.5">
                                    X (%)
                                  </label>
                                  <input
                                    type="number"
                                    step="0.5"
                                    min="0"
                                    max="95"
                                    value={Number((item.position.xRatio * 100).toFixed(1))}
                                    onChange={e => updateItemCoord(item.id, 'x', parseFloat(e.target.value))}
                                    className="w-full px-2 py-1 text-[11px] font-mono font-bold text-slate-700 bg-slate-50 focus:bg-white border border-slate-200 rounded-md focus:outline-none focus:border-indigo-500"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[9px] font-bold text-slate-400 uppercase mb-0.5">
                                    Y (%)
                                  </label>
                                  <input
                                    type="number"
                                    step="0.5"
                                    min="0"
                                    max="95"
                                    value={Number((item.position.yRatio * 100).toFixed(1))}
                                    onChange={e => updateItemCoord(item.id, 'y', parseFloat(e.target.value))}
                                    className="w-full px-2 py-1 text-[11px] font-mono font-bold text-slate-700 bg-slate-50 focus:bg-white border border-slate-200 rounded-md focus:outline-none focus:border-indigo-500"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[9px] font-bold text-slate-400 uppercase mb-0.5">
                                    QR (pt)
                                  </label>
                                  <input
                                    type="number"
                                    step="1"
                                    min="18"
                                    max="140"
                                    value={qrSizePt}
                                    onChange={e => updateItemCoord(item.id, 'sizePt', parseFloat(e.target.value))}
                                    className="w-full px-2 py-1 text-[11px] font-mono font-bold text-slate-700 bg-slate-50 focus:bg-white border border-slate-200 rounded-md focus:outline-none focus:border-indigo-500"
                                  />
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })
                )}
              </div>
            </aside>

            {/* Area Kanan: Canvas Halaman 1 PDF Interaktif (Drag & Resize) */}
            <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-slate-200/80 overflow-hidden">
              <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs flex-shrink-0">
                <div className="flex items-center gap-1.5 text-slate-600 text-[11px]">
                  <Move size={13} className="text-indigo-600" />
                  <span>
                    <strong>Halaman 1 PDF:</strong> Drag kotak QR untuk pindah posisi • Tarik sudut untuk resize • Panah keyboard untuk geser presisi
                  </span>
                </div>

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

              <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-6 pb-20 flex justify-center items-start select-none">
                {loadingPdf ? (
                  <div className="m-auto text-center py-20">
                    <div className="animate-spin rounded-full h-9 w-9 border-b-2 border-indigo-600 mx-auto mb-3" />
                    <p className="text-sm font-semibold text-slate-700">Memuat Halaman 1 PDF...</p>
                  </div>
                ) : !activeFilePath ? (
                  <div className="m-auto max-w-md text-center bg-white p-6 rounded-2xl border border-rose-200 shadow-sm">
                    <AlertCircle size={28} className="text-rose-500 mx-auto mb-2" />
                    <p className="text-sm font-bold text-slate-800">File PDF aktif tidak ditemukan untuk dokumen ini.</p>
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
                      onClick={e => {
                        if (e.target === e.currentTarget) setSelectedId(null);
                      }}
                      className="absolute inset-0 z-10"
                    >
                      {items.map(item => {
                        const meta = ROLE_META[item.role];
                        const isSelected = selectedId === item.id;
                        const labelPreview = item.jabatan ? `${item.nama} / ${item.jabatan}` : item.nama;

                        return (
                          <div
                            key={item.id}
                            onPointerDown={e => handleBoxPointerDown(e, item)}
                            style={{
                              left: `${item.position.xRatio * 100}%`,
                              top: `${item.position.yRatio * 100}%`,
                              width: `${item.position.widthRatio * 100}%`,
                              height: `${item.position.heightRatio * 100}%`,
                              touchAction: 'none',
                            }}
                            className={`absolute cursor-move border-2 rounded-sm flex items-center justify-center transition-shadow ${meta.border} ${meta.bg} ${
                              isSelected ? `ring-2 ${meta.ring} shadow-lg z-30` : 'z-20 hover:shadow-md'
                            }`}
                          >
                            {/* Badge Role di atas kotak */}
                            <div
                              className={`absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap px-1.5 py-0.5 rounded text-[9px] font-bold text-white shadow-sm pointer-events-none ${meta.badgeBg}`}
                            >
                              {meta.short} #{item.indexInRole + 1}
                            </div>

                            {/* QR visual indicator */}
                            <div className="w-[82%] h-[82%] bg-white/90 border border-slate-300 rounded-[2px] flex items-center justify-center p-0.5 pointer-events-none">
                              <QrCode className="w-full h-full text-slate-900/85" strokeWidth={1.6} />
                            </div>

                            {/* Live Preview Teks Nama / Jabatan tepat di bawah QR */}
                            <div className="absolute top-full left-1/2 -translate-x-1/2 mt-0.5 whitespace-nowrap px-1.5 py-0.2 bg-white/95 border border-slate-200 rounded text-[9px] font-bold text-slate-900 shadow-2xs pointer-events-none max-w-[170px] truncate">
                              {labelPreview}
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
                                  onPointerDown={e => handleResizePointerDown(e, item, handle)}
                                  style={{ touchAction: 'none' }}
                                  className={`absolute w-2.5 h-2.5 bg-white border-2 ${meta.border} rounded-full shadow-sm z-40 hover:scale-125 transition-transform ${posClass}`}
                                  title="Tarik untuk mengubah ukuran QR"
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
        ) : (
          /* ── Mode Preview Hasil PDF Halaman 1 Asli ── */
          <div className="flex-1 min-h-0 flex flex-col bg-slate-200/80 overflow-hidden">
            <div className="px-5 py-2.5 bg-indigo-50 border-b border-indigo-200 flex flex-wrap items-center justify-between gap-3 text-xs flex-shrink-0">
              <div className="flex items-center gap-2 text-indigo-900">
                <Eye size={15} className="text-indigo-600 flex-shrink-0" />
                <span>
                  <strong>Preview Hasil Render Halaman 1 PDF:</strong> Ini adalah tampilan persis halaman pertama setelah Nama, Jabatan, dan posisi barcode diperbarui. Halaman 2 dst tidak akan berubah.
                </span>
              </div>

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
            </div>

            <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-6 pb-20 flex justify-center items-start">
              {loadingPreview ? (
                <div className="m-auto text-center py-20">
                  <div className="animate-spin rounded-full h-9 w-9 border-b-2 border-indigo-600 mx-auto mb-3" />
                  <p className="text-sm font-semibold text-slate-700">Me-render ulang halaman 1 PDF...</p>
                </div>
              ) : (
                <div className="shadow-2xl bg-white border border-slate-300 ring-1 ring-black/5 my-2">
                  <canvas ref={previewCanvasRef} className="block" />
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Footer ── */}
        <div className="px-5 py-3 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 flex-shrink-0">
          <div className="text-xs text-slate-500">
            {mode === 'edit' ? (
              <span>
                Perubahan Nama/Jabatan juga otomatis disinkronkan ke halaman verifikasi QR (<code className="text-[11px]">/verify</code>).
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setMode('edit')}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
              >
                <ArrowLeft size={14} />
                <span>Kembali ke Editor</span>
              </button>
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

            {mode === 'edit' && (
              <button
                type="button"
                onClick={handleOpenPreview}
                disabled={saving || loadingPreview || items.length === 0 || !activeFilePath}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold transition-all active:scale-95 disabled:opacity-40 cursor-pointer"
              >
                <Eye size={14} />
                <span>{loadingPreview ? 'Memuat Preview...' : 'Preview Hasil PDF'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleSaveAndRegenerate}
              disabled={saving || items.length === 0 || !activeFilePath}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md shadow-emerald-600/25 transition-all active:scale-95 disabled:opacity-40 cursor-pointer"
            >
              {saving ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Memperbarui PDF...</span>
                </>
              ) : (
                <>
                  <Check size={14} />
                  <span>Simpan &amp; Perbarui PDF</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
