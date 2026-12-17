// components/status-review/EditProcedureModal.tsx
'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { ProcedureDocument } from '@/data/procedures/all-procedures';
import { extractDateYYYYMMDD } from '@/lib/dateUtils';
import { ShieldCheck, RotateCcw, Plus, Trash2, Users } from 'lucide-react';

interface EditProcedureModalProps {
  isOpen: boolean;
  onClose: () => void;
  procedure: ProcedureDocument | null;
  onSaved: () => void;
}

interface ManagerRow {
  nama: string;
  email: string;
}

const parseManagerString = (namesStr?: string | null, emailsStr?: string | null): ManagerRow[] => {
  if (!namesStr && !emailsStr) return [{ nama: '', email: '' }];
  const names = (namesStr || '').split(',').map(s => s.trim());
  const emails = (emailsStr || '').split(',').map(s => s.trim());
  const maxLen = Math.max(names.length, emails.length);
  const result: ManagerRow[] = [];
  for (let i = 0; i < maxLen; i++) {
    const n = names[i] || '';
    const e = emails[i] || '';
    if (n || e) {
      result.push({ nama: n, email: e });
    }
  }
  return result.length > 0 ? result : [{ nama: '', email: '' }];
};

interface EditValues {
  namaDokumen: string;
  nomorDokumen: string;
  levelDokumen: string;
  tanggalSelesaiApproval: string;
  revisi: string;
  owner: string;
  pic: string;
  email: string;
  blockActivity: string;
  managerName: string;
  managerEmail: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Approvers (Prepared / Checked / Approved) — 🆕 BARU
// ─────────────────────────────────────────────────────────────────────────────
type ApproverRole = 'prepared' | 'checked' | 'approved';
interface ApproverRow { nama: string; email: string; }
interface ApproverState {
  prepared: ApproverRow[];
  checked:  ApproverRow[];
  approved: ApproverRow[];
}

interface StaffOption {
  kode: string;
  nama: string;
  email: string;
  jabatan: string | null;
  isManager: boolean;
  departmentNama?: string | null;
  unitNama?: string | null;
  parentDepartmentNama?: string | null;
}

const emptyApproverRow = (): ApproverRow => ({ nama: '', email: '' });
const emptyApproverState = (): ApproverState => ({
  prepared: [emptyApproverRow()],
  checked:  [emptyApproverRow()],
  approved: [emptyApproverRow()],
});

const APPROVER_ROLE_LABEL: Record<ApproverRole, string> = {
  prepared: 'Prepared', checked: 'Checked', approved: 'Approved',
};

// ─────────────────────────────────────────────────────────────────────────────
// AutoResizeTextarea
// Textarea yang tingginya mengikuti konten secara otomatis.
// Teknik: reset height ke 'auto' setiap render, lalu set ke scrollHeight.
// maxRows membatasi tinggi maksimum; setelah itu scroll muncul.
// ─────────────────────────────────────────────────────────────────────────────
interface AutoResizeTextareaProps {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  minRows?: number;
  maxRows?: number;
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
}

function AutoResizeTextarea({
  value,
  onChange,
  placeholder,
  disabled,
  className = '',
  minRows = 1,
  maxRows = 6,
  inputRef: externalRef,
}: AutoResizeTextareaProps) {
  const internalRef = useRef<HTMLTextAreaElement>(null);
  const ref = externalRef ?? internalRef;

  const resize = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';                          // collapse dulu
    const style      = getComputedStyle(el);
    const lineHeight = parseFloat(style.lineHeight) || 20;
    const paddingY   = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    const minH       = lineHeight * minRows + paddingY;
    const maxH       = lineHeight * maxRows + paddingY;
    const newH       = Math.min(Math.max(el.scrollHeight, minH), maxH);
    el.style.height     = `${newH}px`;  
    el.style.overflowY  = el.scrollHeight > maxH ? 'auto' : 'hidden';
  }, [minRows, maxRows, ref]);

  // Re-run resize setiap kali value berubah (termasuk saat prefill)
  useEffect(() => { resize(); }, [value, resize]);

  return (
    <textarea
      ref={ref}
      value={value}
      rows={minRows}
      onChange={e => onChange(e.target.value)}
      onInput={resize}
      placeholder={placeholder}
      disabled={disabled}
      className={`resize-none leading-relaxed ${className}`}
      style={{ overflowY: 'hidden' }}
    />
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Shared styling untuk semua field (input & textarea)
// ─────────────────────────────────────────────────────────────────────────────
const fieldCls =
  'w-full px-4 py-2.5 border border-slate-300 rounded-lg text-sm text-slate-900 ' +
  'placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 ' +
  'focus:border-transparent transition-all disabled:opacity-60 disabled:bg-slate-50 ' +
  'hover:border-slate-400 bg-white';

// Versi fieldCls TANPA 'w-full' — dipakai untuk input di dalam flex row
// (mis. baris Prepared/Checked/Approved) supaya class lebar (w-2/5, flex-1)
// tidak bentrok dengan w-full. Kalau w-full dan flex-1 sama-sama ada di satu
// input, urutan generate CSS Tailwind tidak dijamin w-full kalah — jadi bisa
// bikin input jadi sangat sempit (ini bug yang sempat terjadi sebelumnya).
const fieldClsFlex = fieldCls.replace('w-full ', '');

// ─────────────────────────────────────────────────────────────────────────────
// ApproverCombobox — Autocomplete Dropdown Nama Approver
// Bisa ketik langsung, dropdown otomatis memfilter nama sesuai awalan,
// dan saat dipilih email otomatis terisi berdasarkan data staff/manager.
// ─────────────────────────────────────────────────────────────────────────────
interface ApproverComboboxProps {
  value: string;
  email: string;
  staffList: StaffOption[];
  disabled?: boolean;
  placeholder?: string;
  onChange: (name: string, email: string) => void;
}

function ApproverCombobox({
  value,
  email,
  staffList,
  disabled,
  placeholder = 'Ketik nama approver...',
  onChange,
}: ApproverComboboxProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState(value || '');
  const [highlightIndex, setHighlightIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Sync internal query saat value dari luar berubah
  useEffect(() => {
    setQuery(value || '');
  }, [value]);

  // Tutup dropdown saat klik di luar
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Filter daftar staff berdasarkan input: utamakan awalan (prefix), lalu yang mengandung kata
  const filteredStaff = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return [...staffList].sort((a, b) => {
        if (a.isManager && !b.isManager) return -1;
        if (!a.isManager && b.isManager) return 1;
        return a.nama.localeCompare(b.nama);
      });
    }

    const startsWith: StaffOption[] = [];
    const wordStarts: StaffOption[] = [];
    const contains: StaffOption[] = [];

    staffList.forEach(s => {
      const namaLow = s.nama.toLowerCase();
      const kodeLow = (s.kode || '').toLowerCase();
      const words = namaLow.split(/\s+/);
      const isWordStart = words.some(w => w.startsWith(q));

      if (namaLow.startsWith(q) || kodeLow.startsWith(q)) {
        startsWith.push(s);
      } else if (isWordStart) {
        wordStarts.push(s);
      } else if (namaLow.includes(q) || (s.email && s.email.toLowerCase().includes(q))) {
        contains.push(s);
      }
    });

    if (startsWith.length > 0 || wordStarts.length > 0) {
      return [...startsWith, ...wordStarts];
    }
    return contains;
  }, [staffList, query]);

  const handleSelect = (staff: StaffOption) => {
    setQuery(staff.nama);
    setIsOpen(false);
    setHighlightIndex(-1);
    onChange(staff.nama, staff.email);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newName = e.target.value;
    setQuery(newName);
    setIsOpen(true);
    setHighlightIndex(-1);

    // Cek jika yang diketik persis sama dengan nama salah satu staff
    const exact = staffList.find(s => s.nama.toLowerCase().trim() === newName.toLowerCase().trim());
    if (exact) {
      onChange(newName, exact.email);
    } else if (!newName.trim()) {
      onChange('', '');
    } else {
      onChange(newName, email);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        setIsOpen(true);
        e.preventDefault();
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIndex(prev => {
        const next = prev < filteredStaff.length - 1 ? prev + 1 : 0;
        scrollIntoView(next);
        return next;
      });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIndex(prev => {
        const next = prev > 0 ? prev - 1 : filteredStaff.length - 1;
        scrollIntoView(next);
        return next;
      });
    } else if (e.key === 'Enter') {
      if (highlightIndex >= 0 && highlightIndex < filteredStaff.length) {
        e.preventDefault();
        handleSelect(filteredStaff[highlightIndex]);
      }
    } else if (e.key === 'Escape') {
      setIsOpen(false);
    }
  };

  const scrollIntoView = (index: number) => {
    if (!listRef.current) return;
    const items = listRef.current.querySelectorAll('[data-combobox-item]');
    if (items[index]) {
      (items[index] as HTMLElement).scrollIntoView({ block: 'nearest' });
    }
  };

  return (
    <div className={`relative w-1/2 ${isOpen ? 'z-30' : 'z-10'}`} ref={containerRef}>
      <div className="relative flex items-center">
        <input
          type="text"
          value={query}
          disabled={disabled}
          placeholder={placeholder}
          onChange={handleInputChange}
          onFocus={() => setIsOpen(true)}
          onKeyDown={handleKeyDown}
          className={`${fieldClsFlex} w-full pr-8 text-slate-900 font-medium`}
        />
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          onClick={() => setIsOpen(prev => !prev)}
          className="absolute right-2 p-1 text-slate-400 hover:text-slate-600 rounded transition-colors"
          title="Tampilkan daftar staff & manager"
        >
          <svg
            className={`w-4 h-4 transition-transform duration-200 ${isOpen ? 'rotate-180 text-blue-600' : ''}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </button>
      </div>

      {isOpen && (
        <div
          className="absolute left-0 top-full mt-1.5 w-full min-w-[280px] max-w-[360px] bg-white border border-slate-200 rounded-xl shadow-2xl z-50 overflow-hidden divide-y divide-slate-100 animate-in fade-in zoom-in-95 duration-100"
        >
          {/* Header indicator */}
          <div className="px-3 py-1.5 bg-slate-50 text-[10px] text-slate-500 font-semibold flex items-center justify-between">
            <span>
              {query.trim()
                ? `Cocok awalan: ${filteredStaff.length} orang`
                : `Semua Staff & Manager (${staffList.length})`}
            </span>
            <span className="text-blue-600 font-bold">Pilih untuk isi email</span>
          </div>

          {/* List options */}
          <div className="max-h-52 overflow-y-auto divide-y divide-slate-50" ref={listRef}>
            {filteredStaff.length === 0 ? (
              <div className="px-3 py-3 text-center text-xs text-slate-500">
                Tidak ada nama berawalan &quot;{query}&quot;
                <div className="text-[11px] text-slate-400 mt-0.5">Nama yang Anda ketik tetap dapat digunakan</div>
              </div>
            ) : (
              filteredStaff.map((s, i) => {
                const isSelected = value.toLowerCase().trim() === s.nama.toLowerCase().trim();
                const isHighlighted = i === highlightIndex;
                return (
                  <button
                    key={`${s.kode || s.email}-${i}`}
                    type="button"
                    data-combobox-item
                    onMouseDown={e => {
                      // Gunakan onMouseDown agar klik tidak didahului blur / click outside
                      e.preventDefault();
                      handleSelect(s);
                    }}
                    onMouseEnter={() => setHighlightIndex(i)}
                    className={`w-full text-left px-3 py-2 text-xs transition-colors flex items-center justify-between gap-2 ${
                      isHighlighted
                        ? 'bg-blue-50 text-blue-900'
                        : isSelected
                        ? 'bg-slate-100 text-slate-900 font-semibold border-l-4 border-blue-600'
                        : 'hover:bg-slate-50 text-slate-800'
                    }`}
                  >
                    <div className="truncate min-w-0">
                      <div className="font-medium text-slate-900 truncate">
                        {s.nama}
                        {s.jabatan && (
                          <span className="ml-1.5 text-[10px] font-normal px-1.5 py-0.5 bg-slate-100 text-slate-600 rounded">
                            {s.jabatan}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">{s.email}</div>
                    </div>
                    {s.isManager && (
                      <span className="text-[10px] px-1.5 py-0.5 bg-amber-50 text-amber-700 border border-amber-200 rounded font-bold flex-shrink-0">
                        Manager
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// ManagerCombobox — Autocomplete Dropdown Nama Manager
// Menampilkan daftar staff dengan is_manager = true, beserta departemen dan email.
// ─────────────────────────────────────────────────────────────────────────────
interface ManagerComboboxProps {
  value: string;
  email: string;
  managerList: StaffOption[];
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  onChange: (name: string, email: string) => void;
}

function ManagerCombobox({
  value,
  email,
  managerList,
  disabled,
  placeholder = 'Pilih atau cari manager...',
  className = '',
  onChange,
}: ManagerComboboxProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState(value || '');
  const [highlightIndex, setHighlightIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setQuery(value || '');
  }, [value]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const filteredManagers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return managerList;

    return managerList.filter(m => {
      const nama = m.nama.toLowerCase();
      const kode = (m.kode || '').toLowerCase();
      const mail = (m.email || '').toLowerCase();
      const dept = (m.departmentNama || m.unitNama || m.parentDepartmentNama || '').toLowerCase();
      return nama.includes(q) || kode.includes(q) || mail.includes(q) || dept.includes(q);
    });
  }, [managerList, query]);

  const handleSelect = (m: StaffOption) => {
    setQuery(m.nama);
    setIsOpen(false);
    setHighlightIndex(-1);
    onChange(m.nama, m.email);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newName = e.target.value;
    setQuery(newName);
    setIsOpen(true);
    setHighlightIndex(-1);

    const exact = managerList.find(m => m.nama.toLowerCase().trim() === newName.toLowerCase().trim());
    if (exact) {
      onChange(newName, exact.email);
    } else {
      onChange(newName, email);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        setIsOpen(true);
        e.preventDefault();
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIndex(prev => (prev < filteredManagers.length - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIndex(prev => (prev > 0 ? prev - 1 : filteredManagers.length - 1));
    } else if (e.key === 'Enter') {
      if (highlightIndex >= 0 && highlightIndex < filteredManagers.length) {
        e.preventDefault();
        handleSelect(filteredManagers[highlightIndex]);
      }
    } else if (e.key === 'Escape') {
      setIsOpen(false);
    }
  };

  return (
    <div className={`relative ${className || 'w-full'} ${isOpen ? 'z-40' : 'z-10'}`} ref={containerRef}>
      <div className="relative flex items-center">
        <input
          type="text"
          value={query}
          disabled={disabled}
          placeholder={placeholder}
          onChange={handleInputChange}
          onFocus={() => setIsOpen(true)}
          onKeyDown={handleKeyDown}
          className={`${fieldClsFlex} w-full pr-8 text-slate-900 font-medium`}
        />
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          onClick={() => setIsOpen(prev => !prev)}
          className="absolute right-2 p-1 text-slate-400 hover:text-slate-600 rounded transition-colors cursor-pointer"
          title="Tampilkan daftar manager"
        >
          <svg
            className={`w-4 h-4 transition-transform duration-200 ${isOpen ? 'rotate-180 text-amber-600' : ''}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </button>
      </div>

      {isOpen && (
        <div className="absolute left-0 top-full mt-1.5 w-full min-w-[280px] bg-white border border-slate-200 rounded-xl shadow-2xl z-50 overflow-hidden divide-y divide-slate-100 animate-in fade-in zoom-in-95 duration-100">
          <div className="px-3 py-1.5 bg-amber-50/70 text-[10px] text-amber-900 font-semibold flex items-center justify-between">
            <span>Daftar Manager ({filteredManagers.length})</span>
            <span className="text-amber-700 font-bold">Pilih untuk isi email</span>
          </div>

          <div className="max-h-52 overflow-y-auto divide-y divide-slate-50" ref={listRef}>
            {filteredManagers.length === 0 ? (
              <div className="px-3 py-3 text-center text-xs text-slate-500">
                Tidak ada manager yang cocok dengan &quot;{query}&quot;
                <div className="text-[11px] text-slate-400 mt-0.5">Nama yang Anda ketik tetap dapat disimpan</div>
              </div>
            ) : (
              filteredManagers.map((m, i) => {
                const isSelected = value.toLowerCase().trim() === m.nama.toLowerCase().trim();
                const isHighlighted = i === highlightIndex;
                const deptInfo = m.departmentNama || m.unitNama || m.parentDepartmentNama;
                return (
                  <button
                    key={`${m.kode || m.email}-${i}`}
                    type="button"
                    onMouseDown={e => {
                      e.preventDefault();
                      handleSelect(m);
                    }}
                    onMouseEnter={() => setHighlightIndex(i)}
                    className={`w-full text-left px-3 py-2 text-xs transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                      isHighlighted
                        ? 'bg-amber-50 text-amber-900'
                        : isSelected
                        ? 'bg-slate-100 text-slate-900 font-semibold border-l-4 border-amber-600'
                        : 'hover:bg-slate-50 text-slate-800'
                    }`}
                  >
                    <div className="truncate min-w-0">
                      <div className="font-semibold text-slate-900 truncate flex items-center gap-1.5">
                        <span>{m.nama}</span>
                        {deptInfo && (
                          <span className="text-[10px] font-medium px-1.5 py-0.5 bg-blue-50 text-blue-700 rounded border border-blue-100">
                            {deptInfo}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">{m.email}</div>
                    </div>
                    <span className="text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded font-bold shrink-0">
                      MGR
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// EditProcedureModal
// ─────────────────────────────────────────────────────────────────────────────
export default function EditProcedureModal({
  isOpen,
  onClose,
  procedure,
  onSaved,
}: EditProcedureModalProps) {
  const [values,   setValues]   = useState<EditValues>({
    namaDokumen: '', nomorDokumen: '', levelDokumen: '',
    tanggalSelesaiApproval: '', revisi: '0', owner: '', pic: '', email: '',
    blockActivity: '', managerName: '', managerEmail: '',
  });
  const [isSaving, setIsSaving] = useState(false);
  const [error,    setError]    = useState('');
  const [syncPdfTitle, setSyncPdfTitle] = useState(true);
  const [visible,  setVisible]  = useState(false);

  // 🆕 BARU: state untuk daftar prepared/checked/approved
  const [approvers,        setApprovers]        = useState<ApproverState>(emptyApproverState());
  const [approversLoading, setApproversLoading]  = useState(false);

  // 🆕 Data staff & manager dari kelola-departemen untuk dropdown nama approver & manager
  const [staffList,        setStaffList]        = useState<StaffOption[]>([]);
  const [staffLoading,     setStaffLoading]     = useState(false);

  // 🆕 State untuk daftar manager penanggung jawab (bisa 1 atau banyak)
  const [managers,         setManagers]         = useState<ManagerRow[]>([{ nama: '', email: '' }]);

  const firstFieldRef = useRef<HTMLTextAreaElement>(null);

  // 🆕 Helper data manager default & list opsi manager
  const defaultManagerName = procedure?.defaultManagerName || '';
  const defaultManagerEmail = procedure?.defaultManagerEmail || '';
  const picDept = procedure?.picDepartmentNama || procedure?.owner || '';
  const managerOptions = useMemo(() => staffList.filter(s => s.isManager), [staffList]);

  // Load data staff & manager dari kelola-departemen saat modal dibuka
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setStaffLoading(true);
    fetch('/review-prosedur/api/staff')
      .then(res => res.json())
      .then((data: StaffOption[]) => {
        if (active && Array.isArray(data)) {
          setStaffList(data);
        }
      })
      .catch(err => {
        console.error('Gagal memuat daftar staff untuk approvers:', err);
      })
      .finally(() => {
        if (active) setStaffLoading(false);
      });
    return () => { active = false; };
  }, [isOpen]);

  // Prefill form saat procedure berubah
  useEffect(() => {
    if (procedure) {
      const defaultMgr = procedure.defaultManagerName || procedure.managerName || '';
      const defaultMgrEmail = procedure.defaultManagerEmail || procedure.managerEmail || '';
      const initialMgrName = procedure.managerName || defaultMgr;
      const initialMgrEmail = procedure.managerEmail || defaultMgrEmail;

      setValues({
        namaDokumen:            procedure.namaDokumen,
        nomorDokumen:           procedure.nomorDokumen,
        levelDokumen:           procedure.levelDokumen,
        tanggalSelesaiApproval: extractDateYYYYMMDD(procedure.tanggalSelesaiApproval),
        revisi:                 String(procedure.revisi ?? '0'),
        owner:                  procedure.owner,
        pic:                    procedure.pic,
        email:                  procedure.email ?? '',
        blockActivity:          procedure.blockActivity ?? '',
        managerName:            initialMgrName,
        managerEmail:           initialMgrEmail,
      });

      setManagers(parseManagerString(initialMgrName, initialMgrEmail));
      setSyncPdfTitle(true);
      setError('');
    }
  }, [procedure]);

  // 🆕 Helper untuk manipulasi baris manager (bisa 1 atau banyak)
  const updateManagerRow = (idx: number, patch: { nama?: string; email?: string }) => {
    setManagers(prev => {
      const next = prev.map((row, i) => (i === idx ? { ...row, ...patch } : row));
      const joinedNames = next.map(m => m.nama.trim()).filter(Boolean).join(', ');
      const joinedEmails = next.map(m => m.email.trim()).filter(Boolean).join(', ');
      setValues(v => ({ ...v, managerName: joinedNames, managerEmail: joinedEmails }));
      return next;
    });
  };

  const addManagerRow = () => {
    setManagers(prev => [...prev, { nama: '', email: '' }]);
  };

  const removeManagerRow = (idx: number) => {
    setManagers(prev => {
      const next = prev.filter((_, i) => i !== idx);
      const finalNext = next.length > 0 ? next : [{ nama: '', email: '' }];
      const joinedNames = finalNext.map(m => m.nama.trim()).filter(Boolean).join(', ');
      const joinedEmails = finalNext.map(m => m.email.trim()).filter(Boolean).join(', ');
      setValues(v => ({ ...v, managerName: joinedNames, managerEmail: joinedEmails }));
      return finalNext;
    });
  };

  const handleApplyDefaultManager = () => {
    const defaultRows = parseManagerString(defaultManagerName, defaultManagerEmail);
    setManagers(defaultRows);
    const joinedNames = defaultRows.map(m => m.nama.trim()).filter(Boolean).join(', ');
    const joinedEmails = defaultRows.map(m => m.email.trim()).filter(Boolean).join(', ');
    change('managerName', joinedNames);
    change('managerEmail', joinedEmails);
  };

  const isDefaultManager = useMemo(() => {
    if (!defaultManagerName) return false;
    const curNames = managers.map(m => m.nama.trim().toLowerCase()).filter(Boolean).sort().join(',');
    const defNames = defaultManagerName.split(',').map(s => s.trim().toLowerCase()).filter(Boolean).sort().join(',');
    return curNames === defNames;
  }, [managers, defaultManagerName]);

  // 🆕 BARU: load daftar prepared/checked/approved saat procedure berubah
  useEffect(() => {
    if (!procedure) { setApprovers(emptyApproverState()); return; }
    let cancelled = false;
    setApproversLoading(true);
    fetch(`/review-prosedur/api/procedures/${encodeURIComponent(procedure.nomorDokumen)}/approvers`)
      .then(res => res.json())
      .then((data: { prepared: any[]; checked: any[]; approved: any[] }) => {
        if (cancelled) return;
        setApprovers({
          prepared: data.prepared?.length
            ? data.prepared.map(a => ({ nama: a.nama || '', email: a.email }))
            : [emptyApproverRow()],
          checked: data.checked?.length
            ? data.checked.map(a => ({ nama: a.nama || '', email: a.email }))
            : [emptyApproverRow()],
          approved: data.approved?.length
            ? data.approved.map(a => ({ nama: a.nama || '', email: a.email }))
            : [emptyApproverRow()],
        });
      })
      .catch(() => { if (!cancelled) setApprovers(emptyApproverState()); })
      .finally(() => { if (!cancelled) setApproversLoading(false); });
    return () => { cancelled = true; };
  }, [procedure]);

  // 🆕 Helper untuk manipulasi baris approver
  const updateApprover = (role: ApproverRole, idx: number, field: keyof ApproverRow, val: string) => {
    setApprovers(prev => {
      const list = [...prev[role]];
      list[idx] = { ...list[idx], [field]: val };
      return { ...prev, [role]: list };
    });
  };

  const addApproverRow = (role: ApproverRole) => {
    setApprovers(prev => ({ ...prev, [role]: [...prev[role], emptyApproverRow()] }));
  };

  const removeApproverRow = (role: ApproverRole, idx: number) => {
    setApprovers(prev => {
      const list = prev[role].filter((_, i) => i !== idx);
      return { ...prev, [role]: list.length ? list : [emptyApproverRow()] };
    });
  };

  // Animasi buka / tutup
  useEffect(() => {
    if (isOpen) {
      requestAnimationFrame(() => requestAnimationFrame(() => setVisible(true)));
      setTimeout(() => firstFieldRef.current?.focus(), 120);
    } else {
      setVisible(false);
    }
  }, [isOpen]);

  // Tutup dengan Escape
  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isOpen, isSaving, onClose]);

  const change = (field: keyof EditValues, val: string) => {
    setValues(prev => ({ ...prev, [field]: val }));
    setError('');
  };

  const validate = () => {
    if (!values.namaDokumen.trim())     return 'Nama Dokumen wajib diisi.';
    if (!values.nomorDokumen.trim())    return 'Nomor Dokumen wajib diisi.';
    if (!values.levelDokumen.trim())    return 'Level Dokumen wajib diisi.';
    if (!values.owner.trim())           return 'Owner wajib diisi.';
    if (!values.pic.trim())             return 'PIC wajib diisi.';
    return '';
  };

  const handleSave = async () => {
    const err = validate();
    if (err) { setError(err); return; }
    if (!procedure) return;

    try {
      setIsSaving(true);
      setError('');
      const originalNomor = procedure.nomorDokumen;
      const nomorBerubah  = values.nomorDokumen.trim() !== originalNomor.trim();

      const finalManagerNames = managers
        .map(m => m.nama.trim())
        .filter(Boolean)
        .join(', ');

      const finalManagerEmails = managers
        .map(m => m.email.trim())
        .filter(Boolean)
        .join(', ');

      const res = await fetch(
        `/review-prosedur/api/procedures/${encodeURIComponent(originalNomor)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            namaDokumen:            values.namaDokumen,
            ...(nomorBerubah && { nomorDokumenBaru: values.nomorDokumen }),
            levelDokumen:           values.levelDokumen,
            tanggalSelesaiApproval: values.tanggalSelesaiApproval,
            revisi:                 values.revisi,
            owner:                  values.owner,
            pic:                    values.pic,
            email:                  values.email,
            blockActivity:          values.blockActivity,
            managerName:            finalManagerNames,
            managerEmail:           finalManagerEmails,
            syncPdfTitle,
          }),
        }
      );

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Gagal menyimpan perubahan.');
        return;
      }

      // 🆕 BARU: simpan daftar prepared/checked/approved.
      // Nomor dokumen final dipakai (kalau nomor berubah, endpoint approvers
      // memakai nomor BARU karena PATCH di atas sudah commit perubahan nomor).
      const finalNomor = values.nomorDokumen.trim();
      const approversRes = await fetch(
        `/review-prosedur/api/procedures/${encodeURIComponent(finalNomor)}/approvers`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prepared: approvers.prepared.filter(a => a.email.trim()),
            checked:  approvers.checked.filter(a => a.email.trim()),
            approved: approvers.approved.filter(a => a.email.trim()),
          }),
        }
      );
      if (!approversRes.ok) {
        // Data utama sudah tersimpan; approver gagal disimpan tidak membatalkan
        // perubahan utama, tapi tetap diberitahukan ke admin.
        setError('Data prosedur tersimpan, tapi gagal menyimpan data prepared/checked/approved. Silakan coba edit lagi.');
        return;
      }

      onSaved();
      onClose();
    } catch {
      setError('Gagal menyimpan perubahan. Silakan coba lagi.');
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen && !visible) return null;

  // Change indicator
  const labelMap: Record<keyof EditValues, string> = {
    namaDokumen: 'Nama', nomorDokumen: 'Nomor', levelDokumen: 'Level',
    tanggalSelesaiApproval: 'Tanggal', revisi: 'Revisi',
    owner: 'Owner', pic: 'PIC', email: 'Email', blockActivity: 'Block Activity',
    managerName: 'Manager (MGR)', managerEmail: 'Email MGR',
  };
  const changedFields = procedure
    ? (Object.keys(values) as (keyof EditValues)[]).filter(key => {
        const orig = key === 'tanggalSelesaiApproval'
          ? extractDateYYYYMMDD(procedure.tanggalSelesaiApproval)
          : String((procedure as any)[key] ?? '');
        return values[key] !== orig;
      })
    : [];

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-50"
        style={{
          backgroundColor: `rgba(0,0,0,${visible ? 0.5 : 0})`,
          backdropFilter:  `blur(${visible ? 4 : 0}px)`,
          transition: 'background-color 200ms ease, backdrop-filter 200ms ease',
        }}
        onClick={() => { if (!isSaving) onClose(); }}
      />

      {/* Modal panel */}
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
        <div
          className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl pointer-events-auto
                     flex flex-col overflow-hidden"
          style={{
            maxHeight: '90vh',
            transform: visible ? 'translateY(0) scale(1)' : 'translateY(24px) scale(0.97)',
            opacity:   visible ? 1 : 0,
            transition: 'transform 220ms cubic-bezier(.34,1.56,.64,1), opacity 200ms ease',
          }}
          onClick={e => e.stopPropagation()}
        >
          {/* ── Header ── */}
          <div className="px-6 py-5 bg-gradient-to-r from-blue-50 via-blue-100 to-slate-50
                          border-b border-slate-200 flex items-start justify-between flex-shrink-0">
            <div>
              <div className="flex items-center gap-2.5 mb-1">
                <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center flex-shrink-0">
                  <svg className="w-4 h-4 text-white" fill="none" stroke="currentColor"
                    viewBox="0 0 24 24" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round"
                      d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                  </svg>
                </div>
                <h3 className="text-lg font-bold text-slate-900">Edit Prosedur</h3>
              </div>
              {procedure && (
                <p className="text-xs text-slate-500 ml-10">
                  <span className="font-mono font-semibold text-slate-600">
                    {procedure.nomorDokumen}
                  </span>
                  {' · '}perubahan tidak dapat dibatalkan setelah disimpan
                </p>
              )}
            </div>
            <button
              onClick={() => { if (!isSaving) onClose(); }}
              disabled={isSaving}
              className="w-8 h-8 flex items-center justify-center rounded-full text-slate-400
                         hover:text-slate-600 hover:bg-slate-200 transition-all flex-shrink-0
                         disabled:opacity-40"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor"
                viewBox="0 0 24 24" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* ── Scrollable body ── */}
          <div className="flex-1 overflow-y-auto">
            <div className="p-6 grid grid-cols-2 gap-4">

              {/* Nama Dokumen — textarea auto-resize, full width */}
              <div className="col-span-2">
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Nama Dokumen <span className="text-red-500">*</span>
                </label>
                <AutoResizeTextarea
                  inputRef={firstFieldRef}
                  value={values.namaDokumen}
                  onChange={v => change('namaDokumen', v)}
                  placeholder="Masukkan nama dokumen"
                  disabled={isSaving}
                  minRows={1}
                  maxRows={5}
                  className={fieldCls}
                />
                <label className="mt-2 inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={syncPdfTitle}
                    onChange={e => setSyncPdfTitle(e.target.checked)}
                    disabled={isSaving}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>
                    Perbarui juga judul pada halaman 1 PDF &amp; nama file unduhan (dokumen reguler ter-generate)
                  </span>
                </label>
              </div>

              {/* Nomor Dokumen */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Nomor Dokumen <span className="text-red-500">*</span>
                </label>
                <AutoResizeTextarea
                  value={values.nomorDokumen}
                  onChange={v => change('nomorDokumen', v)}
                  placeholder="Masukkan nomor dokumen"
                  disabled={isSaving}
                  minRows={1}
                  maxRows={2}
                  className={fieldCls}
                />
              </div>

              {/* Level Dokumen */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Level Dokumen <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={values.levelDokumen}
                  onChange={e => change('levelDokumen', e.target.value)}
                  placeholder="Masukkan level"
                  disabled={isSaving}
                  className={fieldCls}
                />
              </div>

              {/* Tanggal Selesai Approval */}
              <div className="col-span-2">
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Tanggal Selesai Approval <span className="text-slate-400 font-normal text-xs">(Opsional / Otomatis)</span>
                </label>
                <input
                  type="date"
                  value={values.tanggalSelesaiApproval}
                  onChange={e => change('tanggalSelesaiApproval', e.target.value)}
                  disabled={isSaving}
                  className={fieldCls}
                />
                <p className="text-xs text-slate-400 mt-1">
                  Otomatis terisi saat semua approver (Prepared, Checked, Approved) telah menyetujui dokumen.
                </p>
              </div>

              {/* Revisi */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Revisi
                </label>
                <input
                  type="text"
                  value={values.revisi}
                  onChange={e => change('revisi', e.target.value)}
                  placeholder="0"
                  disabled={isSaving}
                  className={fieldCls}
                />
              </div>

              {/* Owner — textarea: nama unit/orang bisa panjang */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Owner <span className="text-red-500">*</span>
                </label>
                <AutoResizeTextarea
                  value={values.owner}
                  onChange={v => change('owner', v)}
                  placeholder="Masukkan owner"
                  disabled={isSaving}
                  minRows={1}
                  maxRows={3}
                  className={fieldCls}
                />
              </div>

              {/* PIC */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  PIC <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={values.pic}
                  onChange={e => change('pic', e.target.value)}
                  placeholder="Masukkan PIC"
                  disabled={isSaving}
                  className={fieldCls}
                />
              </div>

              {/* Email PIC */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Email PIC
                </label>
                <AutoResizeTextarea
                  value={values.email}
                  onChange={v => change('email', v)}
                  placeholder="Masukkan email PIC"
                  disabled={isSaving}
                  minRows={1}
                  maxRows={3}
                  className={fieldCls}
                />
              </div>

              {/* ── Manager (MGR) Penanggung Jawab ── */}
              <div className="col-span-2 bg-gradient-to-br from-amber-50/50 via-slate-50 to-white p-4 rounded-xl border border-amber-200/80 shadow-xs">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <div className="w-6 h-6 rounded-md bg-amber-500 text-white flex items-center justify-center">
                      <ShieldCheck className="w-3.5 h-3.5" />
                    </div>
                    <div>
                      <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                        Manager Penanggung Jawab (MGR)
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Menerima eskalasi email jika PIC belum mereview dokumen pada bulan kedua
                      </p>
                    </div>
                  </div>

                  {/* Tombol Gunakan Default jika ada default dan nilainya berbeda */}
                  {defaultManagerName && !isDefaultManager && (
                    <button
                      type="button"
                      onClick={handleApplyDefaultManager}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-700 bg-amber-100/70 hover:bg-amber-200/80 rounded-lg transition-colors cursor-pointer"
                      title="Kembalikan ke Manager default sesuai departemen PIC"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Gunakan Default
                    </button>
                  )}
                </div>

                {/* Keterangan Manager Default dari Departemen */}
                <div className="mb-3 px-3 py-2 bg-white/80 rounded-lg border border-slate-200/70 text-xs flex items-center justify-between flex-wrap gap-2">
                  <span className="text-slate-600">
                    Default Departemen ({picDept}):{' '}
                    <strong className="text-slate-800">
                      {defaultManagerName ? defaultManagerName : 'Belum ditentukan di Kelola Departemen'}
                    </strong>
                    {defaultManagerEmail && (
                      <span className="text-slate-400 text-[11px] ml-1">({defaultManagerEmail})</span>
                    )}
                  </span>
                  {defaultManagerName && isDefaultManager && (
                    <span className="text-[11px] px-2 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded font-medium">
                      Aktif (Default)
                    </span>
                  )}
                  {defaultManagerName && !isDefaultManager && managers.some(m => m.nama.trim()) && (
                    <span className="text-[11px] px-2 py-0.5 bg-amber-50 text-amber-700 border border-amber-200 rounded font-medium">
                      Kustom ({managers.filter(m => m.nama.trim()).length} Manager)
                    </span>
                  )}
                </div>

                {/* Header Kolom Baris Manager */}
                <div className="flex gap-2 items-center text-xs font-semibold text-slate-600 mb-1.5 px-0.5">
                  <div className="w-1/2">
                    Nama Manager{' '}
                    <span className="text-slate-400 font-normal">
                      ({managers.length} Manager)
                    </span>
                  </div>
                  <div className="flex-1">Email Manager</div>
                  <div className="w-9 shrink-0"></div>
                </div>

                {/* List Baris Manager */}
                <div className="space-y-2.5">
                  {managers.map((row, idx) => (
                    <div key={idx} className="flex gap-2 items-start">
                      <ManagerCombobox
                        value={row.nama}
                        email={row.email}
                        managerList={managerOptions}
                        disabled={isSaving}
                        placeholder={`Pilih atau ketik nama manager ${idx + 1}...`}
                        className="w-1/2 min-w-0"
                        onChange={(newName, newEmail) => {
                          updateManagerRow(idx, {
                            nama: newName,
                            ...(newEmail ? { email: newEmail } : {}),
                          });
                        }}
                      />

                      <input
                        type="email"
                        value={row.email}
                        onChange={e => updateManagerRow(idx, { email: e.target.value })}
                        placeholder="Email manager..."
                        disabled={isSaving}
                        className={`${fieldClsFlex} flex-1 min-w-0`}
                      />

                      <button
                        type="button"
                        onClick={() => removeManagerRow(idx)}
                        disabled={isSaving || (managers.length === 1 && !row.nama && !row.email)}
                        title={managers.length > 1 ? 'Hapus baris manager ini' : 'Kosongkan baris'}
                        className="w-9 h-10 flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-slate-400 cursor-pointer shrink-0"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))}
                </div>

                {/* Tombol Tambah Manager & Keterangan */}
                <div className="mt-3 pt-2.5 border-t border-amber-200/60 flex items-center justify-between flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={addManagerRow}
                    disabled={isSaving}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-100/80 hover:bg-amber-200 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Plus size={14} />
                    <span>+ Tambah Manager</span>
                  </button>
                  <span className="text-[11px] text-slate-500">
                    Dokumen dapat memiliki 1 atau lebih manager penanggung jawab
                  </span>
                </div>
              </div>

              {/* 🆕 Block Activity — col-span-2 */}
              <div className="col-span-2">
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Block Activity
                </label>
                <input
                  type="text"
                  value={values.blockActivity}
                  onChange={e => change('blockActivity', e.target.value)}
                  placeholder="Masukkan block activity (opsional)"
                  disabled={isSaving}
                  className={fieldCls}
                />
              </div>

              {/* ── Prepared / Checked / Approved — 🆕 BARU ────────────────── */}
              <div className="col-span-2 border-t border-slate-200 pt-5 mt-1">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <svg className="w-4 h-4 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <h4 className="text-sm font-semibold text-slate-700">Prepared / Checked / Approved</h4>
                    {(approversLoading || staffLoading) && (
                      <span className="text-xs text-slate-400">memuat data staff...</span>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-400">Nama dari data Staff & Manager (email terisi otomatis)</span>
                </div>

                <div className="space-y-5 pb-8">
                  {(['prepared', 'checked', 'approved'] as ApproverRole[]).map(role => (
                    <div key={role}>
                      <div className="flex items-center justify-between mb-2">
                        <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide">
                          {APPROVER_ROLE_LABEL[role]}
                        </label>
                      </div>
                      <div className="space-y-2">
                        {approvers[role].map((row, idx) => (
                          <div key={idx} className="flex gap-2 items-start">
                            <ApproverCombobox
                              value={row.nama}
                              email={row.email}
                              staffList={staffList}
                              disabled={isSaving || approversLoading}
                              placeholder="Ketik nama approver..."
                              onChange={(newName, newEmail) => {
                                setApprovers(prev => {
                                  const list = [...prev[role]];
                                  list[idx] = { nama: newName, email: newEmail };
                                  return { ...prev, [role]: list };
                                });
                              }}
                            />

                            <input
                              type="email"
                              value={row.email}
                              placeholder="Email approver (otomatis terisi)"
                              disabled={isSaving || approversLoading}
                              onChange={e => updateApprover(role, idx, 'email', e.target.value)}
                              className={`${fieldClsFlex} flex-1 min-w-0`}
                            />

                            <button
                              type="button"
                              onClick={() => removeApproverRow(role, idx)}
                              disabled={isSaving || approversLoading}
                              title="Hapus baris"
                              className="px-2.5 py-2.5 text-red-400 hover:text-red-600 hover:bg-red-50
                                         rounded-lg transition-all disabled:opacity-40 flex-shrink-0"
                            >
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                              </svg>
                            </button>
                          </div>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => addApproverRow(role)}
                        disabled={isSaving || approversLoading}
                        className="mt-2 text-xs font-medium text-blue-600 hover:text-blue-800
                                   hover:underline transition-all disabled:opacity-40"
                      >
                        + Tambah {APPROVER_ROLE_LABEL[role].toLowerCase()}
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Change indicator */}
              {changedFields.length > 0 && (
                <div className="col-span-2 pt-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs text-slate-400 mr-0.5">Perubahan:</span>
                    {changedFields.map(key => (
                      <span
                        key={key}
                        className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-50
                                   border border-amber-200 text-amber-700 rounded text-xs font-medium"
                      >
                        ✎ {labelMap[key]}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Error banner */}
            {error && (
              <div className="mx-6 mb-5 px-4 py-3 bg-red-50 border border-red-200 rounded-lg
                              flex items-start gap-2.5">
                <svg className="w-4 h-4 text-red-500 flex-shrink-0 mt-0.5" fill="none"
                  stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round"
                    d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126z" />
                </svg>
                <p className="text-sm text-red-700 font-medium">{error}</p>
              </div>
            )}
          </div>

          {/* ── Footer — always visible ── */}
          <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center
                          justify-between flex-shrink-0">
            <p className="text-xs text-slate-500">
              <span className="text-red-500">*</span> wajib diisi
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => { if (!isSaving) onClose(); }}
                disabled={isSaving}
                className="px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-200
                           rounded-lg transition-all active:scale-95 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                onClick={handleSave}
                disabled={isSaving}
                className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm
                           font-semibold rounded-lg transition-all hover:shadow-md active:scale-95
                           disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
              >
                {isSaving ? (
                  <>
                    <svg className="animate-spin h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg"
                      fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10"
                        stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor"
                        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                    </svg>
                    Menyimpan...
                  </>
                ) : (
                  <>
                    <svg className="w-4 h-4" fill="none" stroke="currentColor"
                      viewBox="0 0 24 24" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                    Simpan Perubahan
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}