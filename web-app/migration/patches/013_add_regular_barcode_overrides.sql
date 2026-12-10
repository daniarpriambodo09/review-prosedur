-- 013_add_regular_barcode_overrides.sql
-- Mendukung edit metadata (Nama & Jabatan) dan edit posisi/koordinat barcode
-- pada halaman pertama dokumen PDF reguler (Approval Biasa), termasuk dokumen lama.

ALTER TABLE procedure_documents
  ADD COLUMN IF NOT EXISTS regular_barcode_overrides JSONB DEFAULT NULL;

ALTER TABLE procedure_approval_actions
  ADD COLUMN IF NOT EXISTS jabatan_override TEXT DEFAULT NULL;
