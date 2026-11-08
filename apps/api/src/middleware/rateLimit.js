/**
 * Rate limiting terpusat.
 *
 * Sebelumnya aplikasi tidak punya pembatas sama sekali: endpoint login bisa
 * di-brute-force tanpa batas, endpoint publik bisa dibanjiri spam, dan webhook
 * bisa di-flood.
 *
 * Catatan penting soal IP:
 *   `app.js` men-set `trust proxy = 1` saat produksi, sehingga `req.ip` berisi
 *   IP klien nyata di belakang Nginx (bukan 127.0.0.1). Tanpa itu, semua
 *   pengunjung akan berbagi satu kuota.
 *
 * Endpoint yang DIKECUALIKAN dari pembatasan:
 *   - `/health`, `/ready`, `/diagnostics` -> dipanggil monitoring tiap beberapa
 *     detik; membatasinya akan membuat alert palsu.
 *   - `/api/v1/public/landing` -> halaman depan, dibaca setiap kunjungan.
 */
import rateLimit from 'express-rate-limit';

const MINUTE = 60 * 1000;

function buildLimiter({ windowMs, limit, message, code }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    // Format respons disamakan dengan error envelope aplikasi agar frontend
    // tidak perlu menangani bentuk error baru.
    handler: (req, res) => {
      res.status(429).json({
        success: false,
        error: { code, message },
      });
    },
  });
}

/** Login/registrasi auth: cegah brute-force kredensial. */
export const authLimiter = buildLimiter({
  windowMs: 15 * MINUTE,
  limit: 10,
  code: 'TOO_MANY_AUTH_ATTEMPTS',
  message: 'Terlalu banyak percobaan masuk. Coba lagi dalam 15 menit.',
});

/** Penulisan publik (pendaftaran, pesan kontak): cegah spam. */
export const publicWriteLimiter = buildLimiter({
  windowMs: 10 * MINUTE,
  limit: 20,
  code: 'TOO_MANY_REQUESTS',
  message: 'Terlalu banyak permintaan. Coba lagi beberapa saat lagi.',
});

/** Webhook pembayaran: longgar, karena Midtrans bisa mengirim retry beruntun. */
export const webhookLimiter = buildLimiter({
  windowMs: MINUTE,
  limit: 120,
  code: 'TOO_MANY_REQUESTS',
  message: 'Terlalu banyak notifikasi pembayaran.',
});

/** Batas umum untuk seluruh API: jaring pengaman terhadap penyalahgunaan. */
export const apiLimiter = buildLimiter({
  windowMs: MINUTE,
  limit: 300,
  code: 'TOO_MANY_REQUESTS',
  message: 'Terlalu banyak permintaan. Coba lagi beberapa saat lagi.',
});

/**
 * Path yang tidak boleh dibatasi. Dipakai oleh `apiLimiter` di app.js.
 */
export function isRateLimitExemptPath(requestPath) {
  const path = String(requestPath || '');

  return path === '/health'
    || path === '/ready'
    || path === '/diagnostics'
    || path.endsWith('/health')
    || path.endsWith('/ready')
    || path.endsWith('/diagnostics')
    || path.endsWith('/public/landing');
}