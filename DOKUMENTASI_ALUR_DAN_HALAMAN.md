# Dokumentasi Alur & Penjelasan Halaman Aplikasi Review Prosedur

Aplikasi **Review Prosedur** (*Quality Management System — PT. Jatim Autocomp Indonesia*) adalah sistem manajemen siklus hidup dokumen mutu (Quality Manual, Procedure, dan Work Instruction) yang mencakup penjadwalan review berkala otomatis, review oleh PIC, alur persetujuan (approval) berjenjang berbasis QR Code, pengarsipan, hingga audit & backup sistem.

- **Base Path Aplikasi:** `/review-prosedur`
- **Teknologi Utama:** Next.js (App Router), PostgreSQL, Python Email Scheduler (`send_email.py`), serta `pdf-lib` / `pdfjs-dist` untuk pengolahan dan penandatanganan QR Code pada PDF.
- **Tiga Kelompok Pengguna:**
  1. **Admin / Reviewer:** Mengelola master prosedur, jadwal email, alur approval, arsip, departemen, user, SMTP, dan sistem.
  2. **PIC / Owner & Manager:** Menerima notifikasi review berkala, memberikan status review dokumen (`Relevan`, `Revisi`, `Obsolete`), mengajukan dokumen baru, dan memantau/menyetujui dokumen di Portal PIC.
  3. **Approver (`Prepared`, `Checked`, `Approved`):** Menyetujui atau menolak dokumen baik melalui tautan email khusus (`/acc/[token]`) maupun Portal Persetujuan PIC (`/pic-approval`).

---

## 1. Alur Utama Projek (End-to-End Workflow)

```mermaid
flowchart TD
    A["Dokumen Aktif (Status: RELEVAN)"] -->|"2 Bulan Sebelum Tgl Selesai Approval"| B["Bulan 1: Email Review ke PIC"]
    B -->|"PIC Belum Ada Aksi"| C["Bulan 2: Email Pengingat ke Manager (MGR)"]
    B -->|"PIC Review di Portal"| D{"Keputusan PIC"}
    C -->|"PIC / MGR Tindak Lanjut"| D

    D -->|"RELEVAN"| A
    D -->|"OBSOLETE"| E["Pindah ke Arsip Prosedur (Tab Obsolete)"]
    D -->|"REVISI"| F["Admin Upload File Revisi / Dokumen Baru"]

    F --> G["Masuk Approval Dokumen (Tab Perlu Approval)"]
    G --> H{"Pilih Mode Approval"}
    H -->|"Approval Biasa"| I["Susun Approver & Mulai Siklus"]
    H -->|"Approval Khusus"| J["Atur Posisi Drag & Resize Barcode di Template PDF"]
    J --> I

    I --> K["Tahap 1: Prepared -> 2: Checked -> 3: Approved"]
    K -->|"Ditolak"| L["Status Ditolak -> Upload Ulang Revisi"]
    L --> G
    K -->|"Semua Tahap ACC"| M["Generate QR Code & Halaman 1 Final -> Status RELEVAN"]
    M --> N["Tab Selesai 7 Hari: Isi/Edit Tanggal & Edit Judul/Barcode PDF"]
```

### Ringkasan Siklus Utama
1. **Review Berkala Otomatis (2 Bulan Sebelum Jatuh Tempo):**
   - **Bulan ke-1:** Scheduler mengirim email pengingat review ke **PIC** dokumen (`Belum dikirim ke PIC` → `Telah terkirim ke PIC`).
   - **Bulan ke-2:** Jika PIC belum melakukan aksi, sistem mengirim email pengingat ke **Manager (MGR)** departemen terkait (`Belum dikirim ke MGR (Nama)` → `Telah terkirim ke MGR (Nama)`).
   - **Lewat Jatuh Tempo / Atur Jadwal Ulang:** Admin dapat menjadwalkan ulang pengiriman email pengingat ke PIC maupun MGR melalui fitur *Atur Jadwal*.
2. **Tindakan Review oleh PIC:**
   - PIC membaca dokumen PDF melalui portal review, lalu menetapkan status:
     - **Relevan:** Dokumen masih berlaku, siklus review selesai untuk periode ini.
     - **Revisi:** Dokumen perlu diperbarui; admin/PIC mengunggah file revisi terbaru untuk masuk ke alur approval.
     - **Obsolete:** Dokumen tidak berlaku lagi dan otomatis dipindahkan ke halaman **Arsip Prosedur (Tab Obsolete)**.
3. **Alur Persetujuan (Approval) Berjenjang:**
   - Dokumen yang memerlukan pengesahan masuk ke tab **Perlu Approval**.
   - Admin dapat memilih **Approval Biasa** (halaman 1 dibuatkan oleh template sistem dengan kolom `APPROVED | CHECKED | PREPARED`) atau **Approval Khusus** (memakai template cover milik admin, dengan posisi & ukuran QR barcode diatur secara *drag & resize*).
   - Proses berjalan berurutan dari **Prepared → Checked → Approved**.
   - Jika ada penolakan (*Reject*), proses berhenti dan admin dapat mengunggah ulang revisi (penolakan pada dokumen baru tidak memunculkan *Dokumen Lama* pembanding; pembanding hanya muncul untuk revisi dari dokumen yang sebelumnya sudah pernah selesai approval).
   - Setelah tahap **Approved** selesai, sistem menyematkan QR code verifikasi pada PDF final dan mengembalikan status dokumen menjadi **RELEVAN**.
4. **Pasca-Approval:**
   - Pada tab **Selesai (7 Hari)** (dan pada halaman **Detail Prosedur** untuk dokumen lama), admin dapat:
     - **Isi / Edit Tanggal:** Membubuhkan tanggal selesai approval pada tabel Catatan Perubahan di PDF.
     - **Edit Barcode / Judul PDF (Dokumen Reguler):** Mengubah Judul Dokumen (mendukung huruf Jepang & multiline `Enter`), Nama, Jabatan, serta posisi/koordinat QR barcode halaman 1 tanpa merusak halaman 2 dst.

---

## 2. Penjelasan Setiap Halaman (Page)

### A. Halaman Autentikasi

| Halaman | Route | Fungsi Utama |
| :--- | :--- | :--- |
| **Login Admin / Reviewer** | `/review-prosedur/login-page` | Halaman masuk untuk Administrator / Reviewer menggunakan `username` dan `password`. Dilengkapi navigasi ke Portal PIC serta deteksi sesi tidak aktif / tab ditutup untuk keamanan auto-logout. |
| **Login Portal PIC** | `/review-prosedur/pic-login` | Halaman masuk khusus PIC & Manager menggunakan `email` dan `password`. Jika sudah login, halaman login otomatis mengarahkan ke dashboard masing-masing peran. |

---

### B. Halaman Panel Admin (`AdminLayout`)

#### 1. Dashboard (`/review-prosedur/home`)
- **Screenshot:** [01-dashboard-home.png](file:///d:/Magang/Projek/Review%20Prosedur/screenshots/01-dashboard-home.png)
- **Fungsi:** Pusat pemantauan ringkas kepatuhan peninjauan prosedur berdasarkan filter **Tahun** dan **Bulan**.
- **Fitur Utama:**
  - Kartu statistik utama (*Total Dokumen*, *Dokumen Relevan*, *Perlu Revisi*, *Belum Direview*).
  - Notifikasi permintaan masuk dari PIC (permintaan review ulang / pengajuan dokumen baru) serta pintasan **+ Tambah Prosedur** dan **Rekap Audit (Excel)**.
  - Grafik **Analisis Dokumen & Review Keseluruhan** (perbandingan Total vs Sudah Direview, summary Relevan / Pernah Revisi / Pernah Obsolete, dan grafik per Section/Departemen).
  - Log aktivitas sistem terbaru (*Activity Log*) dan indikator status kesehatan server/scheduler di header.

#### 2. Status Prosedur (`/review-prosedur/status-review`)
- **Screenshot:** [02-status-prosedur.png](file:///d:/Magang/Projek/Review%20Prosedur/screenshots/02-status-prosedur.png)
- **Fungsi:** Daftar master seluruh dokumen prosedur aktif beserta status review dan jadwal emailnya.
- **Fitur Utama:**
  - Pencarian, filter status/owner/level, dan pengurutan kolom tabel yang ringkas tanpa scroll horizontal.
  - Akses ke fitur **Atur Jadwal Email** (tab terpisah untuk jadwal ke **PIC** maupun **MGR**), **Upload / Lihat PDF**, **Catatan Revisi**, serta **Export Excel**.
  - Klik nama/nomor dokumen untuk membuka halaman **Detail Prosedur** (`/status-review/[nomorDokumen]`).

#### 3. Detail Prosedur (`/review-prosedur/status-review/[nomorDokumen]`)
- **Screenshot:** [03-detail-prosedur-TEST-0309.png](file:///d:/Magang/Projek/Review%20Prosedur/screenshots/03-detail-prosedur-TEST-0309.png)
- **Fungsi:** Halaman detail lengkap untuk satu dokumen prosedur tertentu.
- **Fitur Utama:**
  - Informasi lengkap dokumen (Nomor, Judul, Level, Tanggal Selesai Approval, Revisi, Owner, PIC, Email PIC, Manager Penanggung Jawab, dan Jadwal Email).
  - **Panel Tindakan:** *Lihat Dokumen PDF* (dengan mode Full Screen, Cetak, Unduh, dan Bandingkan Versi), *Approval Dokumen*, *Edit Barcode PDF* (mengedit Judul, Nama, Jabatan, & posisi barcode dokumen reguler termasuk dokumen lama > 7 hari), *Edit Data* (sekaligus sinkronisasi judul ke halaman 1 PDF & nama file unduhan), serta *Arsipkan Dokumen*.
  - **Diskusi Dokumen:** Kolom chat real-time antara Admin dan para Approver yang menempel pada nomor dokumen.

#### 4. Approval Dokumen (`/review-prosedur/approval-dokumen`)
- **Screenshot:** [04-approval-dokumen.png](file:///d:/Magang/Projek/Review%20Prosedur/screenshots/04-approval-dokumen.png)
- **Fungsi:** Pusat pengelolaan seluruh proses persetujuan dokumen berjenjang.
- **Fitur Utama:**
  - Kartu filter ringkasan tahap: *Perlu Approval*, *Revisi*, *Prepared*, *Checked*, *Approved*, dan *Selesai (7 Hari)*.
  - **Tab Perlu Approval:** Memilih mode **Approval Biasa** atau **Approval Khusus** (beserta modal drag & resize posisi barcode), mengatur susunan approver, dan memulai siklus approval.
  - **Tab Berjalan:** Memantau progres ACC, melihat detail penolakan & upload ulang revisi, serta opsi pengembalian (*Kembalikan ke Tab Perlu Approval* atau *Batalkan & Kembalikan ke Status RELEVAN*).
  - **Tab Selesai (7 Hari):** Fitur **Isi/Edit Tanggal** selesai approval pada PDF dan **Edit Barcode** (ubah Judul, Nama, Jabatan, dan posisi barcode halaman 1).

#### 5. Arsip Prosedur (`/review-prosedur/arsip-prosedur`)
- **Screenshot:** [05-arsip-prosedur.png](file:///d:/Magang/Projek/Review%20Prosedur/screenshots/05-arsip-prosedur.png)
- **Fungsi:** Penyimpanan dokumen yang tidak lagi aktif di daftar prosedur utama.
- **Fitur Utama:**
  - Terbagi menjadi **2 Tab**:
    1. **Obsolete:** Dokumen yang ditandai berstatus `Obsolete` oleh PIC atau Admin.
    2. **Terhapus (Trash):** Dokumen yang dihapus/diarsipkan dari daftar prosedur aktif.
  - Di kedua tab tersedia tombol **Restore** (mengembalikan dokumen ke daftar aktif dengan status `RELEVAN`) dan tombol **Hapus Permanen**.

#### 6. Kelola Departemen (`/review-prosedur/kelola-departemen`)
- **Screenshot:** [06-kelola-departemen.png](file:///d:/Magang/Projek/Review%20Prosedur/screenshots/06-kelola-departemen.png)
- **Fungsi:** Mengelola struktur organisasi (*Departemen*, *Section / Owner*, dan *Daftar Staff / PIC / Manager*).
- **Fitur Utama:**
  - Mengelola relasi *Section* ke *Departemen* (mengubah nama Section otomatis memperbarui kolom `Owner` di seluruh dokumen aktif & arsip).
  - Mengelola data **Staff & Manager** (kode, nama, email, jabatan, penanda Manager, serta relasi *many-to-many* ke Section) yang digunakan untuk penentuan otomatis Manager saat review bulan ke-2 dan daftar autocomplete approver.
  - Dukungan import data staff/PIC dari file Excel.

#### 7. Kelola User (`/review-prosedur/user-management`)
- **Screenshot:** [07-kelola-user.png](file:///d:/Magang/Projek/Review%20Prosedur/screenshots/07-kelola-user.png)
- **Fungsi:** Manajemen akun login sistem (Admin, Reviewer, dan akun Portal PIC) serta direktori staff.
- **Fitur Utama:**
  - Membuat, mengedit, mengaktifkan/menonaktifkan, mengatur role user, serta mereset password akun.

#### 8. Pengaturan SMTP (`/review-prosedur/smtp-settings`)
- **Screenshot:** [08-pengaturan-smtp.png](file:///d:/Magang/Projek/Review%20Prosedur/screenshots/08-pengaturan-smtp.png)
- **Fungsi:** Konfigurasi server email keluar (*SMTP Host, Port, Username, Password, Email Sender, TLS/SSL*) serta `App URL` dasar untuk tautan review & ACC di dalam isi email.

#### 9. Jadwal Otomatis Email (`/review-prosedur/email-schedules-settings`)
- **Screenshot:** [09-jadwal-otomatis-email.png](file:///d:/Magang/Projek/Review%20Prosedur/screenshots/09-jadwal-otomatis-email.png)
- **Fungsi:** Mengatur aturan penjadwalan pengiriman email review otomatis oleh scheduler Python (`send_email.py`).
- **Fitur Utama:**
  - Pengaturan berapa bulan sebelum tanggal selesai approval, tanggal dalam bulan, serta jam & menit pengiriman untuk **Tahap 1 (PIC)** dan **Tahap 2 (Manager/MGR)**, termasuk opsi *Auto-Reschedule*.

#### 10. Sistem & Backup (`/review-prosedur/system-settings`)
- **Screenshot:** [10-sistem-dan-backup.png](file:///d:/Magang/Projek/Review%20Prosedur/screenshots/10-sistem-dan-backup.png)
- **Fungsi:** Pemantauan kesehatan infrastruktur aplikasi dan pencadangan data.
- **Fitur Utama:**
  - Status real-time **Web Server (Next.js)**, **Database (PostgreSQL)**, dan **Python Email Scheduler**.
  - Fitur **Backup Database** untuk mengunduh salinan database PostgreSQL secara aman.

---

### C. Halaman Portal PIC & Owner

| Halaman | Route | Fungsi Utama |
| :--- | :--- | :--- |
| **Dashboard PIC** | `/review-prosedur/pic-dashboard` | Ringkasan dokumen milik PIC yang login, grafik kepatuhan section, daftar dokumen yang perlu direview, log aktivitas PIC, serta fitur **Ajukan Dokumen Baru** atau **Minta Review Ulang**. |
| **Halaman Review PIC / Owner** | `/review-prosedur/review-page-owner/[pic]` | Halaman khusus bagi PIC untuk membaca PDF dokumennya dan menetapkan status review (`Relevan`, `Revisi`, atau `Obsolete`) secara batch maupun satuan. |
| **Persetujuan Dokumen PIC** | `/review-prosedur/pic-approval` | Portal terpusat bagi user/PIC/Manager yang ditunjuk sebagai approver (`Prepared` / `Checked` / `Approved`). Menampilkan tab **Tugas Saya** (hanya dokumen yang menunggu ACC user tersebut), pratinjau PDF, dan tombol ACC / Tolak langsung. |
| **Profil PIC** | `/review-prosedur/pic-profile` | Halaman pengelolaan profil dan pembaruan kata sandi akun PIC. |

---

### D. Halaman Publik (Tanpa Login)

| Halaman | Route | Fungsi Utama |
| :--- | :--- | :--- |
| **Halaman ACC via Token Email** | `/review-prosedur/acc/[token]` | Tampilan *split-screen* yang dibuka dari tautan email approval. Sisi kiri menampilkan pratinjau PDF + pembanding versi lama/baru, sisi kanan menampilkan identitas approver, stepper alur approval, dan tombol **Setujui (ACC)** / **Tolak** (otomatis menutup tab setelah selesai ACC sesuai kebutuhan user), plus widget chat diskusi dokumen. |
| **Verifikasi QR Code** | `/review-prosedur/verify/[code]` | Halaman *read-only* yang terbuka saat QR code pada halaman 1 PDF discan. Menampilkan status keabsahan tanda tangan digital, peran (`Prepared` / `Checked` / `Approved`), Nama & Jabatan, Email, waktu ACC, serta Nomor dan Judul Dokumen. |
