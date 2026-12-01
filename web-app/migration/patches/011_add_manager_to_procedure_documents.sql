-- 011_add_manager_to_procedure_documents.sql
-- Menambahkan kolom manager_name dan manager_email ke procedure_documents
-- untuk mendukung penugasan manager manual per prosedur.

ALTER TABLE procedure_documents ADD COLUMN IF NOT EXISTS manager_name TEXT;
ALTER TABLE procedure_documents ADD COLUMN IF NOT EXISTS manager_email TEXT;
