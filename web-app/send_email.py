"""
Email Scheduler - Procedure Management System
Mengirim reminder review dokumen secara terjadwal via SMTP.
"""

import html
import io
import os
import smtplib
import ssl
import sys
import psycopg2
from pathlib import Path
from email.message import EmailMessage
from email.utils import make_msgid, formatdate
from apscheduler.schedulers.blocking import BlockingScheduler
from datetime import datetime, timezone, timedelta
from collections import defaultdict
from urllib.parse import quote

# ── Zone waktu aplikasi resmi: WIB (Asia/Jakarta, UTC+7) ─────────────────
WIB = timezone(timedelta(hours=7))

# ── Fix encoding Windows (PM2 / cp1252) ────────────────────────────────────
if sys.stdout and hasattr(sys.stdout, "buffer"):
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")
if sys.stderr and hasattr(sys.stderr, "buffer"):
    sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8", errors="replace")

def load_db_config() -> dict:
    # Baca .env.local atau .env jika ada agar sinkron dengan konfigurasi web-app
    env_paths = [
        Path(__file__).parent / ".env.local",
        Path(__file__).parent / ".env",
        Path(__file__).parent.parent / ".env.local",
    ]
    for p in env_paths:
        if p.exists():
            try:
                with open(p, "r", encoding="utf-8") as f:
                    for line in f:
                        line = line.strip()
                        if line and not line.startswith("#") and "=" in line:
                            k, v = line.split("=", 1)
                            os.environ.setdefault(k.strip(), v.strip().strip("'\""))
            except Exception:
                pass

    return {
        "dbname":   os.getenv("DB_NAME", "procedure_management"),
        "user":     os.getenv("DB_USER", "postgres"),
        "password": os.getenv("DB_PASSWORD", "12345678"),
        "host":     os.getenv("DB_HOST", "localhost"),
        "port":     os.getenv("DB_PORT", "5432"),
    }

DB_CONFIG = load_db_config()

def get_db_connection():
    """
    Membuka koneksi ke database dan SELALU mengunci session timezone ke 'Asia/Jakarta'.
    Ini krusial agar perbandingan es.scheduled_email_at <= NOW() konsisten di server
    maupun laptop terlepas dari timezone default OS / database server.
    """
    conn = psycopg2.connect(**DB_CONFIG)
    cur = conn.cursor()
    cur.execute("SET TIME ZONE 'Asia/Jakarta';")
    cur.close()
    conn.commit()
    return conn

# Toleransi maintenance server: berapa hari jadwal yang sudah lewat masih
# boleh "susulan" terkirim (mis. server mati tepat di tanggal target, nyala
# lagi besoknya -> tetap kekirim). LEBIH DARI ini dianggap kelewat & harus
# menunggu siklus tahun berikutnya (TIDAK ada susulan tak terbatas).
GRACE_DAYS = 1

def log(level: str, message: str) -> None:
    ts = datetime.now(WIB).strftime("%Y-%m-%d %H:%M:%S")
    print(f"[{level}] {ts} - {message}", flush=True)

def log_info(msg: str)  -> None: log("INFO",  msg)
def log_error(msg: str) -> None: log("ERROR", msg)
def log_warn(msg: str)  -> None: log("WARN",  msg)

def update_heartbeat(status="RUNNING", error_msg=None) -> None:
    """Mencatat detak jantung (heartbeat) scheduler ke database agar dapat dipantau di web admin."""
    try:
        conn = get_db_connection()
        cur = conn.cursor()
        cur.execute("""
            CREATE TABLE IF NOT EXISTS system_heartbeats (
                service_name VARCHAR(100) PRIMARY KEY,
                last_heartbeat TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                status VARCHAR(50),
                last_error TEXT,
                updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        """)
        cur.execute("""
            INSERT INTO system_heartbeats (service_name, last_heartbeat, status, last_error, updated_at)
            VALUES ('email-scheduler', CURRENT_TIMESTAMP, %s, %s, CURRENT_TIMESTAMP)
            ON CONFLICT (service_name)
            DO UPDATE SET 
                last_heartbeat = CURRENT_TIMESTAMP, 
                status = EXCLUDED.status, 
                last_error = EXCLUDED.last_error,
                updated_at = CURRENT_TIMESTAMP;
        """, (status, error_msg))
        conn.commit()
        cur.close()
        conn.close()
    except Exception as e:
        log_warn(f"Failed to record system heartbeat: {e}")


def _ensure_scheme(url: str) -> str:
    """
    Tanpa skema (http:// atau https://), sebagian besar mail client TIDAK
    akan menganggap teks tersebut sebagai link -> tampil sebagai teks biasa.
    """
    url = (url or "").strip()
    if not url:
        return url
    # FIX: sebelumnya ("http://", "http://") -> https:// tidak pernah
    # terdeteksi, sehingga URL yang sudah https:// ditimpa jadi
    # "http://https://..." (rusak).
    # Default http:// (bukan https://) karena app ini diakses di jaringan
    # internal tanpa sertifikat SSL -> https:// akan error di sisi client.
    if not url.lower().startswith(("http://", "https://")):
        url = "http://" + url
    return url

def load_smtp_settings() -> dict | None:
    try:
        conn = get_db_connection()
        cur  = conn.cursor()
        cur.execute("""
            SELECT smtp_host, smtp_port, smtp_username, smtp_password,
                   email_sender, use_tls, use_ssl, app_url
            FROM smtp_settings
            WHERE is_active = TRUE
            ORDER BY updated_at DESC
            LIMIT 1
        """)
        row = cur.fetchone()
        cur.close()
        conn.close()

        if not row:
            return None

        settings = {
            "smtp_host":     row[0],
            "smtp_port":     row[1],
            "smtp_username": row[2],
            "smtp_password": row[3],
            "email_sender":  row[4],
            "use_tls":       row[5],
            "use_ssl":       row[6],
            "app_url":       row[7],
        }

        username = settings["smtp_username"]
        sender   = settings["email_sender"]
        if username and sender and username.strip().lower() != sender.strip().lower():
            log_warn(
                f"email_sender ('{sender}') berbeda dari smtp_username ('{username}'). "
                f"Ini sering menyebabkan email masuk Spam karena SPF/DKIM tidak selaras."
            )

        return settings

    except Exception as e:
        log_error(f"Gagal membaca konfigurasi SMTP dari database: {e}")
        return None

def mark_emails_sent(conn, nomor_list: list) -> None:
    cur = conn.cursor()
    try:
        cur.execute("""
            UPDATE email_schedules
            SET email_status = 'sent', last_sent_at = NOW(), updated_at = NOW()
            WHERE nomor_dokumen = ANY(%s)
        """, (nomor_list,))
        cur.execute("""
            UPDATE procedure_documents
            SET status = 'Telah terkirim ke PIC', updated_at = NOW()
            WHERE nomor_dokumen = ANY(%s)
              AND status NOT IN ('Relevan', 'Revisi', 'Obsolete', 'Telah dibaca')
        """, (nomor_list,))
        conn.commit()
    except Exception as e:
        conn.rollback()
        raise e
    finally:
        cur.close()

def mark_emails_failed(conn, nomor_list: list, error_msg: str) -> None:
    cur = conn.cursor()
    try:
        cur.execute("""
            UPDATE email_schedules
            SET email_status = 'failed', error_message = %s,
                retry_count = retry_count + 1, updated_at = NOW()
            WHERE nomor_dokumen = ANY(%s)
        """, (str(error_msg)[:500], nomor_list))
        conn.commit()
    except Exception:
        conn.rollback()
    finally:
        cur.close()


# ── Tahap 2: eskalasi ke Manager ────────────────────────────────────────────
# Dipicu di (tanggalSelesaiApproval - 1 bulan, abaikan tahun) — HANYA kalau
# PIC belum memberi status (Relevan/Revisi/Obsolete) sampai saat itu.
# manager_email_scheduled_at & manager_email_status dihitung/di-set oleh
# app/api/procedures/route.ts (Node) saat dokumen masuk siklus review;
# di sini kita cuma polling & mengeksekusi pengirimannya.

def resolve_managers(cur, pic_field: str, owner: str = None) -> list[dict]:
    """
    Cari SEMUA manager yang membawahi PIC atau departemen dokumen ini.
    Mendukung:
      1. Via department_managers (jika ada assignment langsung)
      2. Manager departemen yang sama dengan PIC (sp.unit_id = sm.unit_id)
      3. Manager section yang sama dengan PIC
      4. Match via owner dokumen (misal owner = 'QA', dicari manager di QA)
    """
    if not pic_field and not owner:
        return []
    first_code = pic_field.replace(" ", "").split(",")[0].strip().upper() if pic_field else ""

    cur.execute("""
        WITH pic_info AS (
            SELECT 
                s.kode,
                s.unit_type,
                s.unit_id,
                CASE 
                    WHEN s.unit_type = 'department' THEN s.unit_id
                    WHEN s.unit_type = 'section' THEN sec.department_id
                END AS dept_id
            FROM staff_directory s
            LEFT JOIN sections sec ON s.unit_type = 'section' AND sec.id = s.unit_id
            WHERE s.kode = %s
        )
        SELECT DISTINCT m.email, m.nama
        FROM staff_directory m
        LEFT JOIN sections msec ON m.unit_type = 'section' AND msec.id = m.unit_id
        LEFT JOIN department_managers dm ON dm.manager_kode = m.kode
        LEFT JOIN pic_info pinfo ON true
        WHERE m.is_manager = true
          AND (
            (pinfo.dept_id IS NOT NULL AND dm.department_id = pinfo.dept_id)
            OR (pinfo.dept_id IS NOT NULL AND (
                (m.unit_type = 'department' AND m.unit_id = pinfo.dept_id)
                OR (m.unit_type = 'section' AND msec.department_id = pinfo.dept_id)
            ))
            OR (pinfo.unit_type = 'section' AND m.unit_type = 'section' AND m.unit_id = pinfo.unit_id)
            OR (%s IS NOT NULL AND (
                (m.unit_type = 'department' AND EXISTS (
                    SELECT 1 FROM departments d WHERE d.id = m.unit_id AND UPPER(d.nama) = UPPER(%s)
                ))
                OR (m.unit_type = 'section' AND EXISTS (
                    SELECT 1 FROM sections s2 WHERE s2.id = m.unit_id AND UPPER(s2.nama) = UPPER(%s)
                ))
            ))
          )
    """, (first_code, owner, owner, owner))
    rows = cur.fetchall()
    return [{"email": r[0], "nama": r[1]} for r in rows if r[0]]


def mark_manager_emails_sent(conn, nomor_mgr_map: dict) -> None:
    cur = conn.cursor()
    try:
        for nomor, mgr_name in nomor_mgr_map.items():
            cur.execute("""
                UPDATE email_schedules
                SET manager_email_status = 'sent', manager_email_sent_at = NOW(),
                    manager_name = COALESCE(%s, manager_name),
                    updated_at = NOW()
                WHERE nomor_dokumen = %s
            """, (mgr_name, nomor))
            target_status = f"Telah terkirim ke MGR ({mgr_name})" if mgr_name else "Telah terkirim ke MGR"
            cur.execute("""
                UPDATE procedure_documents
                SET status = %s, updated_at = NOW()
                WHERE nomor_dokumen = %s
                  AND status NOT IN ('Relevan', 'Revisi', 'Obsolete')
            """, (target_status, nomor))
        conn.commit()
    except Exception as e:
        conn.rollback()
        raise e
    finally:
        cur.close()


def mark_manager_emails_skipped(conn, nomor_list: list) -> None:
    """PIC sudah memberi status sebelum T-1bulan tercapai -> tidak perlu eskalasi."""
    cur = conn.cursor()
    try:
        cur.execute("""
            UPDATE email_schedules
            SET manager_email_status = 'skipped', updated_at = NOW()
            WHERE nomor_dokumen = ANY(%s)
        """, (nomor_list,))
        conn.commit()
    except Exception as e:
        conn.rollback()
        raise e
    finally:
        cur.close()


def mark_manager_emails_failed(conn, nomor_list: list, error_msg: str) -> None:
    cur = conn.cursor()
    try:
        cur.execute("""
            UPDATE email_schedules
            SET manager_email_status = 'failed', manager_email_error = %s,
                updated_at = NOW()
            WHERE nomor_dokumen = ANY(%s)
        """, (str(error_msg)[:500], nomor_list))
        conn.commit()
    except Exception:
        conn.rollback()
    finally:
        cur.close()

def _build_html_body(pic: str, dokumen_list: list, review_link: str) -> str:
    rows_html = ""
    for i, doc in enumerate(dokumen_list, 1):
        bg = "#f9f9f9" if i % 2 == 0 else "#ffffff"
        nama_safe  = html.escape(str(doc["nama"]))
        nomor_safe = html.escape(str(doc["nomor"]))
        rows_html += (
            f'<tr style="background-color:{bg};">'
            f'<td style="padding:10px 14px;border-bottom:1px solid #e8e8e8;'
            f'color:#555;font-size:13px;">{i}</td>'
            f'<td style="padding:10px 14px;border-bottom:1px solid #e8e8e8;'
            f'color:#333;font-size:13px;">{nama_safe}</td>'
            f'<td style="padding:10px 14px;border-bottom:1px solid #e8e8e8;'
            f'color:#666;font-size:13px;">{nomor_safe}</td>'
            f'</tr>'
        )

    pic_safe         = html.escape(str(pic))
    review_link_safe = html.escape(review_link, quote=True)

    html_out = f"""\
<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1.0">
  <title>Reminder Review Prosedur</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f6f8;font-family:Arial,Helvetica,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0"
         style="background-color:#f4f6f8;padding:32px 0;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0"
               style="background-color:#ffffff;border-radius:8px;
                      box-shadow:0 2px 8px rgba(0,0,0,0.08);
                      max-width:600px;width:100%;">
          <tr>
            <td style="background-color:#1a56db;padding:28px 32px;
                       border-radius:8px 8px 0 0;">
              <h1 style="margin:0;color:#ffffff;font-size:20px;
                         font-weight:700;letter-spacing:0.3px;">
                Reminder Review Prosedur
              </h1>
              <p style="margin:6px 0 0;color:#c7d9ff;font-size:13px;">
                Procedure Management System
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px;">
              <p style="margin:0 0 16px;color:#333;font-size:15px;line-height:1.6;">
                Dear. PIC Review Prosedur,
              </p>
              <p style="margin:0 0 24px;color:#555;font-size:14px;line-height:1.6;">
                Terdapat dokumen prosedur yang perlu Anda review.
                Mohon segera tinjau dokumen berikut:
              </p>
              <table width="100%" cellpadding="0" cellspacing="0"
                     style="border:1px solid #e0e0e0;border-radius:6px;
                            border-collapse:collapse;margin-bottom:28px;">
                <thead>
                  <tr style="background-color:#f0f4ff;">
                    <th style="padding:10px 14px;text-align:left;color:#444;s
                               font-size:13px;font-weight:700;border-bottom:2px solid #d0d8f0;
                               width:36px;">#</th>
                    <th style="padding:10px 14px;text-align:left;color:#444;
                               font-size:13px;font-weight:700;border-bottom:2px solid #d0d8f0;">
                      Nama Dokumen</th>
                    <th style="padding:10px 14px;text-align:left;color:#444;
                               font-size:13px;font-weight:700;border-bottom:2px solid #d0d8f0;">
                      Nomor</th>
                  </tr>
                </thead>
                <tbody>
                  {rows_html}
                </tbody>
              </table>
              <table cellpadding="0" cellspacing="0" style="margin:0 auto 24px;">
                <tr>
                  <td align="center"
                      style="background-color:#1a56db;border-radius:6px;">
                    <a href="{review_link_safe}"
                       target="_blank"
                       rel="noopener noreferrer"
                       style="display:inline-block;padding:13px 32px;
                              color:#ffffff;font-size:15px;font-weight:700;
                              text-decoration:none;letter-spacing:0.3px;">
                      Review Dokumen
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 8px;color:#888;font-size:12px;
                        text-align:center;">
                Apabila tombol tidak dapat diklik, gunakan link berikut:
              </p>
              <p style="margin:0 0 24px;text-align:center;word-break:break-all;">
                <a href="{review_link_safe}"
                   target="_blank"
                   rel="noopener noreferrer"
                   style="color:#1a56db;font-size:12px;text-decoration:underline;">
                  {review_link_safe}
                </a>
              </p>
              <table width="100%" cellpadding="0" cellspacing="0"
                     style="background-color:#f8f9ff;border-left:4px solid #1a56db;
                            border-radius:4px;margin-bottom:8px;">
                <tr>
                  <td style="padding:14px 16px;">
                    <p style="margin:0 0 8px;color:#333;font-size:13px;font-weight:700;">
                      Cara menggunakan:
                    </p>
                    <ol style="margin:0;padding-left:18px;color:#555;font-size:13px;
                               line-height:1.8;">
                      <li>Login ke sistem menggunakan akun Anda.</li>
                      <li>Klik tombol <em>Review Dokumen Saya</em>.</li>
                      <li>Periksa dan berikan status pada setiap dokumen.</li>
                    </ol>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8f9fa;padding:18px 32px;
                       border-top:1px solid #e8e8e8;border-radius:0 0 8px 8px;">
              <p style="margin:0;color:#aaa;font-size:12px;text-align:center;
                        line-height:1.6;">
                Email ini dikirim secara otomatis oleh
                <strong style="color:#888;">Procedure Management System</strong>.<br>
                Mohon tidak membalas email ini.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
"""
    return html_out


def _build_plain_body(pic: str, dokumen_list: list, review_link: str) -> str:
    lines = [
        f"Dear. PIC Review Prosedur{pic},",
        "",
        "Terdapat dokumen prosedur yang perlu Anda review:",
        "",
    ]
    for i, doc in enumerate(dokumen_list, 1):
        lines.append(f"  {i}. {doc['nama']} ({doc['nomor']})")
    lines += [
        "",
        "Silakan akses melalui link berikut:",
        review_link,
        "",
        "Cara penggunaan:",
        "1. Login ke sistem menggunakan akun Anda.",
        "2. Klik tombol Review Dokumen Saya.",
        "3. Periksa dan berikan status pada setiap dokumen.",
        "",
        "Terima kasih.",
        "Procedure Management System",
    ]
    return "\n".join(lines)


def _build_manager_html_body(manager_nama: str, dokumen_list: list) -> str:
    """
    dokumen_list: list of dict {nama, nomor, pic} — hanya `nama` yang
    ditampilkan di body (sesuai format informasi ke departemen, bukan
    tabel detail per-PIC).
    """
    items_html = ""
    for doc in dokumen_list:
        nama_safe = html.escape(str(doc["nama"]))
        items_html += (
            f'<li style="margin-bottom:6px;color:#333;font-size:14px;line-height:1.6;">'
            f'{nama_safe}</li>'
        )

    manager_safe = html.escape(str(manager_nama or "Bapak/Ibu"))

    return f"""\
<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1.0">
  <title>Informasi Review Prosedur</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f6f8;font-family:Arial,Helvetica,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0"
         style="background-color:#f4f6f8;padding:32px 0;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0"
               style="background-color:#ffffff;border-radius:8px;
                      box-shadow:0 2px 8px rgba(0,0,0,0.08);
                      max-width:600px;width:100%;">
          <tr>
            <td style="background-color:#c2410c;padding:28px 32px;
                       border-radius:8px 8px 0 0;">
              <h1 style="margin:0;color:#ffffff;font-size:20px;
                         font-weight:700;letter-spacing:0.3px;">
                Informasi Review Prosedur
              </h1>
              <p style="margin:6px 0 0;color:#fde3d0;font-size:13px;">
                Procedure Management System
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px;">
              <p style="margin:0 0 16px;color:#333;font-size:15px;line-height:1.6;">
                Yth. Bapak/Ibu {manager_safe},
              </p>
              <p style="margin:0 0 16px;color:#555;font-size:14px;line-height:1.6;">
                Kami ingin menginformasikan bahwa terdapat beberapa prosedur pada
                departemen Bapak/Ibu yang perlu dilakukan review untuk memastikan
                prosedur tersebut masih relevan dan sesuai dengan proses yang
                berjalan saat ini.
              </p>
              <p style="margin:0 0 8px;color:#333;font-size:14px;line-height:1.6;">
                Adapun prosedur yang perlu direview adalah sebagai berikut :
              </p>
              <ul style="margin:0 0 20px;padding-left:22px;">
                {items_html}
              </ul>
              <p style="margin:0 0 16px;color:#555;font-size:14px;line-height:1.6;">
                Untuk proses review selanjutnya akan dilakukan oleh Supervisor terkait.
              </p>
              <p style="margin:0 0 16px;color:#555;font-size:14px;line-height:1.6;">
                Email ini kami sampaikan sebagai informasi, mengenai adanya
                prosedur yang perlu direview pada departemen Bapak/Ibu.
              </p>
              <p style="margin:0;color:#333;font-size:14px;line-height:1.6;">
                Terimakasih atas perhatian dan kerja samanya.
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8f9fa;padding:18px 32px;
                       border-top:1px solid #e8e8e8;border-radius:0 0 8px 8px;">
              <p style="margin:0;color:#aaa;font-size:12px;text-align:center;
                        line-height:1.6;">
                Email ini dikirim secara otomatis oleh
                <strong style="color:#888;">Procedure Management System</strong>.<br>
                Mohon tidak membalas email ini.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
"""


def _build_manager_plain_body(manager_nama: str, dokumen_list: list) -> str:
    lines = [
        f"Yth. Bapak/Ibu {manager_nama or 'Bapak/Ibu'},",
        "",
        "Kami ingin menginformasikan bahwa terdapat beberapa prosedur pada",
        "departemen Bapak/Ibu yang perlu dilakukan review untuk memastikan",
        "prosedur tersebut masih relevan dan sesuai dengan proses yang berjalan",
        "saat ini.",
        "",
        "Adapun prosedur yang perlu direview adalah sebagai berikut :",
    ]
    for doc in dokumen_list:
        lines.append(f"  - {doc['nama']}")
    lines += [
        "",
        "Untuk proses review selanjutnya akan dilakukan oleh Supervisor terkait.",
        "",
        "Email ini kami sampaikan sebagai informasi, mengenai adanya prosedur",
        "yang perlu direview pada departemen Bapak/Ibu.",
        "",
        "Terimakasih atas perhatian dan kerja samanya.",
    ]
    return "\n".join(lines)


def send_manager_email(smtp_cfg: dict, receiver: str, manager_nama: str, dokumen_list: list) -> None:
    smtp_host    = smtp_cfg["smtp_host"]
    smtp_port    = smtp_cfg["smtp_port"]
    email_sender = smtp_cfg["email_sender"]
    use_tls      = smtp_cfg["use_tls"]
    use_ssl      = smtp_cfg["use_ssl"]
    username     = smtp_cfg["smtp_username"]
    password     = smtp_cfg["smtp_password"]
    has_auth     = bool(username and password)

    log_info(
        f"Sending ESCALATION email to {receiver} (Manager: {manager_nama}) | "
        f"SMTP: {smtp_host}:{smtp_port} | TLS={use_tls} | SSL={use_ssl} | Auth={has_auth}"
    )

    sender_domain = email_sender.split("@")[-1] if "@" in email_sender else smtp_host

    msg = EmailMessage()
    msg["Subject"]    = "Informasi: Prosedur Perlu Direview pada Departemen Anda"
    msg["From"]       = email_sender
    msg["To"]         = receiver
    msg["Date"]       = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=sender_domain)
    msg["Reply-To"]   = email_sender

    plain_body = _build_manager_plain_body(manager_nama, dokumen_list)
    html_body  = _build_manager_html_body(manager_nama, dokumen_list)

    msg.set_content(plain_body)
    msg.add_alternative(html_body, subtype="html")

    ssl_ctx = ssl.create_default_context()
    ssl_ctx.check_hostname = False
    ssl_ctx.verify_mode    = ssl.CERT_NONE

    if use_ssl:
        with smtplib.SMTP_SSL(smtp_host, smtp_port, context=ssl_ctx) as smtp:
            if has_auth:
                smtp.login(username, password)
            smtp.send_message(msg)
    elif use_tls:
        with smtplib.SMTP(smtp_host, smtp_port) as smtp:
            smtp.ehlo()
            smtp.starttls(context=ssl_ctx)
            smtp.ehlo()
            if has_auth:
                smtp.login(username, password)
            smtp.send_message(msg)
    else:
        with smtplib.SMTP(smtp_host, smtp_port) as smtp:
            if has_auth:
                smtp.login(username, password)
            smtp.send_message(msg)

    log_info(f"Escalation email successfully sent to {receiver}")


def sweep_stale_schedules(conn) -> None:
    """
    Jaring pengaman rutin — dijalankan di AWAL setiap siklus, SEBELUM
    mengirim apapun. Menandai jadwal PIC/Manager yang sudah lewat masa
    toleransi maintenance (GRACE_DAYS) sebagai 'failed'/'skipped', supaya
    tidak menumpuk selamanya di status 'pending'/'not_applicable' menunggu
    siklus tahun depan yang tidak akan pernah datang tepat waktu.
    Tanpa ini, dokumen yang kelewat toleransi akan tetap 'pending' terus
    dan berpotensi ikut ke-query lagi kalau grace window-nya berubah nanti.
    """
    cur = conn.cursor()
    try:
        cur.execute("""
            UPDATE email_schedules
            SET email_status = 'failed',
                error_message = %s,
                updated_at = NOW()
            WHERE email_status = 'pending'
              AND scheduled_email_at::date < (CURRENT_DATE - %s)
        """, (
            f"Dilewati otomatis: tanggal target sudah lewat masa toleransi maintenance ({GRACE_DAYS} hari) - menunggu siklus tahun berikutnya",
            GRACE_DAYS,
        ))
        pic_swept = cur.rowcount

        cur.execute("""
            UPDATE email_schedules
            SET manager_email_status = 'skipped',
                manager_email_error = %s,
                updated_at = NOW()
            WHERE manager_email_status = 'not_applicable'
              AND manager_email_scheduled_at IS NOT NULL
              AND manager_email_scheduled_at::date < (CURRENT_DATE - %s)
        """, (
            f"Dilewati otomatis: tanggal target sudah lewat masa toleransi maintenance ({GRACE_DAYS} hari) - menunggu siklus tahun berikutnya",
            GRACE_DAYS,
        ))
        manager_swept = cur.rowcount

        conn.commit()
        if pic_swept or manager_swept:
            log_info(f"Sweep: {pic_swept} jadwal PIC & {manager_swept} jadwal manager ditandai kelewat (lewat toleransi {GRACE_DAYS} hari).")
    except Exception as e:
        conn.rollback()
        log_error(f"Sweep stale schedules failed: {e}")
    finally:
        cur.close()


def check_and_send_manager_emails(conn, smtp_cfg: dict) -> None:
    # NOTE: kondisi query di bawah pakai window toleransi GRACE_DAYS hari
    # (bukan exact-date, bukan '<= NOW()' tak terbatas). Reminder manager
    # jatuh di tanggal 1 pada bulan (deadline - 1) — lihat
    # app/api/procedures/route.ts (addMonthsFirstDay). Kalau lewat dari
    # window ini, sweep_stale_schedules() di atas akan menandainya 'skipped'
    # di siklus berikutnya, bukan menunggu di sini selamanya.
    log_info("Checking manager escalation schedules...")

    cur = conn.cursor()
    try:
        cur.execute("""
            SELECT
                es.nomor_dokumen,
                pd.nama_dokumen,
                pd.pic,
                pd.status,
                pd.owner,
                COALESCE(NULLIF(pd.manager_name, ''), es.manager_name) as manager_name,
                pd.manager_email
            FROM email_schedules es
            JOIN procedure_documents pd
              ON es.nomor_dokumen = pd.nomor_dokumen
            WHERE es.manager_email_status IN ('not_applicable', 'pending')
              AND es.manager_email_scheduled_at IS NOT NULL
              AND es.manager_email_scheduled_at <= NOW()
              AND es.manager_email_scheduled_at::date >= (CURRENT_DATE - %s)
        """, (GRACE_DAYS,))
        rows = cur.fetchall()
    except Exception as e:
        log_error(f"Failed to fetch manager escalation candidates: {e}")
        cur.close()
        return
    finally:
        cur.close()

    if not rows:
        log_info("No manager escalation due at this time.")
        return

    log_info(f"Found {len(rows)} document(s) due for manager escalation check")

    already_reviewed = ["Relevan", "Revisi", "Obsolete"]

    skip_list: list = []
    to_send:  list = []  # (nomor, nama_dokumen, pic, owner, assigned_mgr_name, assigned_mgr_email)

    for nomor, nama_dokumen, pic, status, owner, assigned_mgr_name, assigned_mgr_email in rows:
        if status in already_reviewed:
            # PIC sudah kasih status sebelum T-1bulan tercapai -> skip, tidak perlu eskalasi.
            skip_list.append(nomor)
            continue
        to_send.append((nomor, nama_dokumen, pic, owner, assigned_mgr_name, assigned_mgr_email))

    if skip_list:
        try:
            mark_manager_emails_skipped(conn, skip_list)
            log_info(f"Skipped manager escalation for {len(skip_list)} document(s) — PIC already reviewed.")
        except Exception as e:
            log_error(f"Failed to mark manager emails as skipped: {e}")

    if not to_send:
        return

    # Resolve manager per PIC / owner, lalu kelompokkan dokumen per manager email
    grouped: dict = defaultdict(list)      # (manager_email, manager_nama) -> [ {nama, nomor, pic} ]
    doc_managers: dict = defaultdict(list) # nomor_dokumen -> [manager_email, ...] (utk agregasi status)
    doc_mgr_names: dict = {}               # nomor_dokumen -> manager_name string
    unresolved: list = []                  # dokumen yang manager-nya tidak ketemu sama sekali

    cur = conn.cursor()
    try:
        for nomor, nama_dokumen, pic, owner, assigned_mgr_name, assigned_mgr_email in to_send:
            if assigned_mgr_name and assigned_mgr_email:
                names = [n.strip() for n in str(assigned_mgr_name).split(",") if n.strip()]
                emails = [e.strip() for e in str(assigned_mgr_email).split(",") if e.strip()]
                managers = []
                for i, email in enumerate(emails):
                    name = names[i] if i < len(names) else email
                    managers.append({"nama": name, "email": email})
            elif assigned_mgr_name:
                names = [n.strip() for n in str(assigned_mgr_name).split(",") if n.strip()]
                managers = []
                for n in names:
                    cur.execute("SELECT email, nama FROM staff_directory WHERE is_manager = true AND nama ILIKE %s LIMIT 1", (n,))
                    r = cur.fetchone()
                    if r and r[0]:
                        managers.append({"email": r[0], "nama": r[1] or n})
                if not managers:
                    managers = resolve_managers(cur, pic, owner)
            else:
                managers = resolve_managers(cur, pic, owner)

            if not managers:
                log_warn(f"Manager tidak ditemukan untuk PIC='{pic}' Owner='{owner}' (dokumen {nomor}) — dilewati, coba lagi siklus berikutnya.")
                unresolved.append(nomor)
                continue
            resolved_mgr_name = ", ".join(m["nama"] for m in managers) or assigned_mgr_name or ""
            doc_mgr_names[nomor] = resolved_mgr_name
            for manager in managers:
                key = (manager["email"], manager["nama"])
                grouped[key].append({"nama": nama_dokumen, "nomor": nomor, "pic": pic})
                doc_managers[nomor].append(manager["email"])
    finally:
        cur.close()

    # Kirim per grup manager, catat sukses/gagal PER EMAIL MANAGER dulu
    send_success: dict = {}  # manager_email -> True/False

    for (manager_email, manager_nama), dokumen_list in grouped.items():
        nomor_list = [d["nomor"] for d in dokumen_list]
        log_info(f"Processing Manager={manager_nama} | email={manager_email} | docs={len(dokumen_list)}")

        try:
            send_manager_email(smtp_cfg, manager_email, manager_nama, dokumen_list)
            send_success[manager_email] = True
            log_info(f"Completed escalation for Manager: {manager_nama}")
        except Exception as e:
            send_success[manager_email] = False
            log_error(f"Failed to send escalation email for Manager {manager_nama}: {e}")

    sent_docs   = [n for n, mgrs in doc_managers.items() if all(send_success.get(m) for m in mgrs)]
    failed_docs = [n for n, mgrs in doc_managers.items() if not all(send_success.get(m) for m in mgrs)]

    if sent_docs:
        try:
            nomor_mgr_map = {n: doc_mgr_names.get(n, "") for n in sent_docs}
            mark_manager_emails_sent(conn, nomor_mgr_map)
        except Exception as e:
            log_error(f"Failed to mark manager emails as sent: {e}")

    if failed_docs:
        try:
            mark_manager_emails_failed(conn, failed_docs, "Satu atau lebih email manager gagal terkirim")
        except Exception as e:
            log_error(f"Failed to mark manager emails as failed: {e}")

    log_info("Manager escalation check completed.")


def send_email(smtp_cfg: dict, receiver: str, pic: str, dokumen_list: list) -> None:
    smtp_host    = smtp_cfg["smtp_host"]
    smtp_port    = smtp_cfg["smtp_port"]
    email_sender = smtp_cfg["email_sender"]
    app_url      = _ensure_scheme(smtp_cfg["app_url"].rstrip("/"))
    use_tls      = smtp_cfg["use_tls"]
    use_ssl      = smtp_cfg["use_ssl"]
    username     = smtp_cfg["smtp_username"]
    password     = smtp_cfg["smtp_password"]
    has_auth     = bool(username and password)

    review_link = f"{app_url}/review-prosedur/pic-login"

    log_info(
        f"Sending email to {receiver} (PIC: {pic}) | "
        f"SMTP: {smtp_host}:{smtp_port} | TLS={use_tls} | SSL={use_ssl} | Auth={has_auth}"
    )

    sender_domain = email_sender.split("@")[-1] if "@" in email_sender else smtp_host

    msg = EmailMessage()
    msg["Subject"]    = "Reminder Review Prosedur"
    msg["From"]       = email_sender
    msg["To"]         = receiver
    msg["Date"]       = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=sender_domain)
    msg["Reply-To"] = email_sender
    # List-Unsubscribe SENGAJA TIDAK dipakai: header ini adalah sinyal kuat
    # bagi Gmail bahwa email adalah "bulk mail" (newsletter/marketing),
    # yang membuat Gmail berpotensi men-skip Inbox meski bukan Spam
    # (mail tetap ada, tapi cuma muncul di "Semua Email"). Karena email ini
    # adalah reminder internal (bukan bulk marketing), header ini dihapus.

    plain_body = _build_plain_body(pic, dokumen_list, review_link)
    html_body  = _build_html_body(pic, dokumen_list, review_link)

    msg.set_content(plain_body)
    msg.add_alternative(html_body, subtype="html")

    ssl_ctx = ssl.create_default_context()
    ssl_ctx.check_hostname = False
    ssl_ctx.verify_mode    = ssl.CERT_NONE

    if use_ssl:
        with smtplib.SMTP_SSL(smtp_host, smtp_port, context=ssl_ctx) as smtp:
            if has_auth:
                smtp.login(username, password)
            smtp.send_message(msg)
    elif use_tls:
        with smtplib.SMTP(smtp_host, smtp_port) as smtp:
            smtp.ehlo()
            smtp.starttls(context=ssl_ctx)
            smtp.ehlo()
            if has_auth:
                smtp.login(username, password)
            smtp.send_message(msg)
    else:
        with smtplib.SMTP(smtp_host, smtp_port) as smtp:
            if has_auth:
                smtp.login(username, password)
            smtp.send_message(msg)

    log_info(f"Email successfully sent to {receiver}")

def check_and_send_emails() -> None:
    # NOTE: query di bawah pakai window toleransi GRACE_DAYS hari (BUKAN
    # exact-date, BUKAN '<= NOW()' tak terbatas). Email PIC jatuh di tanggal
    # 1 pada bulan (deadline - 2) — lihat app/api/procedures/route.ts
    # (addMonthsFirstDay). Kalau server sempat mati tepat di tanggal target,
    # begitu nyala lagi (dalam GRACE_DAYS hari) tetap akan terkirim di run
    # berikutnya. Lewat dari itu, sweep_stale_schedules() menandainya
    # 'failed' dan menunggu siklus tahun depan — TIDAK ada susulan tak
    # terbatas.
    log_info("Checking email schedules...")
    update_heartbeat("RUNNING")

    smtp_cfg = load_smtp_settings()
    if smtp_cfg is None:
        log_warn("SMTP configuration not found in database.")
        log_warn("Open admin panel > SMTP Settings and save a configuration.")
        log_warn("Scheduler is still running and will retry on next interval.")
        return

    log_info(f"SMTP loaded: {smtp_cfg['smtp_host']}:{smtp_cfg['smtp_port']}")

    try:
        conn = get_db_connection()
    except Exception as e:
        log_error(f"Cannot connect to database: {e}")
        return

    # Sweep dulu SEBELUM query — supaya baris yang sudah lewat toleransi
    # tidak ikut ke-load sebagai kandidat kirim di siklus ini.
    sweep_stale_schedules(conn)

    cur = conn.cursor()
    try:
        cur.execute("""
            SELECT
                es.nomor_dokumen,
                es.scheduled_email_at,
                pd.nama_dokumen,
                pd.pic,
                pd.email
            FROM email_schedules es
            JOIN procedure_documents pd
              ON es.nomor_dokumen = pd.nomor_dokumen
            WHERE es.email_status = 'pending'
              AND es.scheduled_email_at <= NOW()
              AND es.scheduled_email_at::date >= (CURRENT_DATE - %s)
              AND pd.email IS NOT NULL
              AND pd.email != ''
            ORDER BY es.scheduled_email_at ASC
        """, (GRACE_DAYS,))
        rows = cur.fetchall()
    except Exception as e:
        log_error(f"Failed to fetch pending emails: {e}")
        cur.close()
        conn.close()
        return
    finally:
        cur.close()

    log_info(f"Found {len(rows)} document(s) pending delivery")

    grouped: dict = defaultdict(list)
    for nomor, sched, nama, pic, email in rows:
        grouped[(pic, email)].append({"nomor": nomor, "nama": nama})

    for (pic, email), dokumen_list in grouped.items():
        nomor_list = [d["nomor"] for d in dokumen_list]

        log_info(
            f"Processing PIC={pic} | email={email} | docs={len(dokumen_list)}"
        )

        try:
            send_email(smtp_cfg, email, pic, dokumen_list)
            mark_emails_sent(conn, nomor_list)
            log_info(f"Completed for PIC: {pic}")

        except smtplib.SMTPAuthenticationError as e:
            log_error(f"SMTP authentication failed for {email}: {e}")
            try:
                mark_emails_failed(conn, nomor_list, str(e))
            except Exception as e2:
                log_error(f"Failed to update status (failed) for {pic}: {e2}")

        except (smtplib.SMTPConnectError, smtplib.SMTPServerDisconnected,
                ConnectionRefusedError, OSError) as e:
            log_error(f"Cannot connect to SMTP server for {email}: {e}")
            try:
                mark_emails_failed(conn, nomor_list, str(e))
            except Exception as e2:
                log_error(f"Failed to update status (failed) for {pic}: {e2}")

        except Exception as e:
            log_error(f"Failed to send email for PIC {pic}: {e}")
            try:
                mark_emails_failed(conn, nomor_list, str(e))
            except Exception as e2:
                log_error(f"Failed to update status (failed) for {pic}: {e2}")

    # ── Tahap 2: cek eskalasi ke manager (jalan tiap siklus yang sama) ──────
    try:
        check_and_send_manager_emails(conn, smtp_cfg)
    except Exception as e:
        log_error(f"Manager escalation check failed: {e}")

    conn.close()
    update_heartbeat("RUNNING")
    log_info("Email check cycle completed.")

print("=" * 70)
print("EMAIL SCHEDULER - PROCEDURE MANAGEMENT SYSTEM")
print(f"SMTP source  : database (table smtp_settings)")
print(f"Interval     : 2 minutes")
print(f"Database     : {DB_CONFIG['dbname']} @ {DB_CONFIG['host']}")
print(f"Started at   : {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
print("=" * 70)

update_heartbeat("RUNNING")
check_and_send_emails()

scheduler = BlockingScheduler()
scheduler.add_job(
    check_and_send_emails,
    "interval",
    minutes=2,
)

log_info("Scheduler started. Press Ctrl+C to stop.")
scheduler.start()