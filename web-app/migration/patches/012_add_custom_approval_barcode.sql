-- 012_add_custom_approval_barcode.sql
-- Menambahkan dukungan mode approval ("normal" = Approval Biasa, "custom" = Approval Khusus)
-- serta konfigurasi posisi & ukuran barcode approver (drag & resize) per dokumen dan per siklus.

ALTER TABLE procedure_documents
  ADD COLUMN IF NOT EXISTS approval_mode VARCHAR(20) NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS custom_barcode_positions JSONB DEFAULT NULL;

ALTER TABLE procedure_approval_cycles
  ADD COLUMN IF NOT EXISTS approval_mode VARCHAR(20) NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS custom_barcode_positions JSONB DEFAULT NULL;
