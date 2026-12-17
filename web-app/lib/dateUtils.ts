// lib/dateUtils.ts
//
// Helper tanggal yang aman terhadap zona waktu (Asia/Jakarta / WIB) agar kolom
// bertipe DATE (YYYY-MM-DD) tidak pernah bergeser mundur/maju 1 hari akibat
// konversi UTC (.toISOString() / new Date('YYYY-MM-DD')).

const JAKARTA_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Mengambil bagian tanggal lokal WIB dalam format 'YYYY-MM-DD' dari string ISO,
 * string 'YYYY-MM-DD', atau objek Date tanpa pergeseran UTC.
 */
export function extractDateYYYYMMDD(value?: string | Date | null): string {
  if (!value) return '';

  if (value instanceof Date) {
    if (isNaN(value.getTime())) return '';
    return JAKARTA_FORMATTER.format(value);
  }

  const trimmed = String(value).trim();
  if (!trimmed) return '';

  // String DATE murni ('2026-01-15') atau timestamp tanpa zona waktu ('2026-01-15 00:00:00')
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed) || /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    return trimmed.slice(0, 10);
  }

  // String ISO dengan 'T' / 'Z' / offset (mis. '2026-01-14T17:00:00.000Z') -> konversi ke Asia/Jakarta
  const parsed = new Date(trimmed);
  if (!isNaN(parsed.getTime())) {
    return JAKARTA_FORMATTER.format(parsed);
  }

  return trimmed.slice(0, 10);
}

/**
 * Memecah tanggal menjadi { year, month (0..11), day (1..31) } secara aman
 * tanpa bergantung pada zona waktu UTC browser/server.
 */
export function parseDateParts(
  value?: string | Date | null
): { year: number; month: number; day: number } | null {
  const ymd = extractDateYYYYMMDD(value);
  const match = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10) - 1;
  const day = parseInt(match[3], 10);
  if (isNaN(year) || isNaN(month) || isNaN(day)) return null;
  return { year, month, day };
}
