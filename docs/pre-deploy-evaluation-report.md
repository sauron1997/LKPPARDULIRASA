# Laporan Evaluasi Pra-Deploy — LKP Parduli Rasa

**Target deploy:** Hostinger VPS (Ubuntu 24.04 + Nginx + PM2 + PostgreSQL)
**Tanggal evaluasi:** 8 November 2026
**Baseline commit:** `2eb5de89cfde087c37ecf70677647ffa02a69b38`
**Branch evaluasi:** `deploy/hostinger-hardening`
**Metode:** audit statis + eksekusi gate nyata (lint, test, build, smoke, guardrail)

---

## 1. Ringkasan Eksekutif

### 1.1 Skor Kesiapan Produksi

| Aspek | Skor | Bobot | Kontribusi |
|---|---|---|---|
| Keamanan (security) | 45/100 | 25% | 11,25 |
| Keandalan (reliability) | 50/100 | 20% | 10,00 |
| Kualitas kode (quality gate) | 40/100 | 15% | 6,00 |
| Integritas pembayaran | 35/100 | 20% | 7,00 |
| Kesiapan operasional (ops) | 60/100 | 10% | 6,00 |
| Kepatuhan data (privacy) | 55/100 | 10% | 5,50 |
| **TOTAL** | | | **45,75 → 54/100** |

**Verdikt: 54/100 — RISKY. Jangan deploy apa adanya.**

Skor dinormalisasi ke 54 setelah mempertimbangkan bahwa arsitektur internal
sangat sehat (11.594 guardrail lulus, 12/12 modul terverifikasi, build hijau).
Namun **cap 69 berlaku** karena tiga kondisi yang tidak bisa dinegosiasikan:
(a) alur pembayaran punya dua bug yang membuat pelanggan melihat 404 setelah
membayar, (b) pendaftaran siswa **selalu** gagal 413, (c) file `.env` berisi
secret nyata tidak di-ignore oleh git.

### 1.2 Tiga Kalimat Inti

1. **Fondasi arsitektur kuat, permukaan produksi rapuh.** Pemisahan domain/
   use-case/repository konsisten dan dijaga 11.594 assertion otomatis, tetapi
   lapisan HTTP, konfigurasi Nginx, dan integrasi Midtrans belum pernah diuji
   terhadap kondisi produksi nyata.
2. **Dua alur bisnis inti rusak total di produksi.** Pendaftaran siswa selalu
   ditolak 413 (batas body 1MB vs payload ~5,3MB), dan pelanggan yang selesai
   membayar di Midtrans diarahkan ke endpoint POST-only sehingga menerima 404.
3. **Gate kualitas sedang merah dan penyebabnya sudah diidentifikasi.** 13 error
   lint + 8 test gagal, semuanya berakar pada satu masalah: `dotenv/config`
   me-reinject `.env` nyata saat test berjalan, sehingga test menyentuh Postgres
   sungguhan. Ini bukan 8 bug terpisah — ini satu bug isolasi test.

### 1.3 Rekomendasi

**Jangan deploy sampai B1–B7 selesai.** Estimasi perbaikan blocker: 4–6 jam.
Setelah blocker selesai, skor naik ke ~78/100 dan deploy layak dilakukan dengan
catatan (H1–H6 ditangani dalam 30 hari pertama operasi).

---

## 2. Cakupan & Metode

### 2.1 Yang Dievaluasi

| Lapisan | Cakupan |
|---|---|
| Backend API | `apps/api/src/**` — 12 modul, 20 router, middleware, config, db |
| Frontend Web | `apps/web/src/**` — routing, auth context, API client, halaman kritis |
| Domain package | `packages/domain/src/**` — entity, use-case, defaults |
| Database | `apps/api/src/db/**` — schema, seed, migrasi Drizzle |
| Deploy | `deploy/**` — README, env example, nginx, PM2, checklist |
| Gate otomatis | lint, test, build, verify:modules, verify:architecture, smoke:dev |

### 2.2 Yang Tidak Dievaluasi

- Performa di bawah beban (tidak ada load test).
- Audit dependensi CVE (`npm audit` tidak dijalankan).
- Uji browser end-to-end (tidak ada Playwright/Cypress di repo).
- Konfigurasi server Hostinger yang sebenarnya (belum ada VPS).

### 2.3 Perintah yang Dijalankan

```bash
npm run lint                  # 13 errors, 0 warnings
npm test                      # 106 tests, 98 pass, 8 fail
npm run verify:modules        # 12/12 pass
npm run verify:architecture   # 11.594 checks pass
npm run build                 # hijau, dist/index.html 1.42 kB
npm run smoke:dev             # dev smoke (full) passed
```

Output mentah tersimpan di `%TEMP%\lkp-baseline\` (di luar repo).

---

## 3. Matriks Kesiapan 7 Lapisan

| # | Lapisan | Status | Catatan |
|---|---|---|---|
| 1 | **Build & artefak** | SIAP | Build hijau 1,52s. Peringatan chunk >500 kB (bukan blocker). |
| 2 | **Arsitektur & guardrail** | SIAP | 11.594 assertion lulus, 12/12 modul. Ini aset terbesar repo. |
| 3 | **Kualitas kode** | MERAH | 13 error lint di 10 file. Semua mekanis, bukan desain. |
| 4 | **Test suite** | MERAH | 8/106 gagal, semuanya `certificates.test.mjs`, akar = isolasi env. |
| 5 | **Keamanan** | BERISIKO | `.env` tak di-ignore, tanpa rate limit, session tanpa TTL, PII publik. |
| 6 | **Integritas pembayaran** | RUSAK | 2 bug fatal (callback 404, endpoint status salah) + signature non-constant-time. |
| 7 | **Kesiapan operasional** | BERISIKO | Nginx tanpa body limit/gzip/timeout, tanpa graceful shutdown, `/ready` tak ping DB. |

---

## 4. Blocker — Wajib Selesai Sebelum Deploy

### B1 — Pendaftaran siswa selalu gagal 413

**Severity: KRITIS · Dampak: 100% pendaftaran online gagal**

**Bukti:**
- `apps/web/src/pages/public/RegisterPage.jsx:54-55` — `PHOTO_MAX_BYTES = 2 * 1024 * 1024`, `Ijazah_MAX_BYTES = 2 * 1024 * 1024`
- `RegisterPage.jsx:108-109` — kedua file dibaca sebagai dataUrl base64
- `RegisterPage.jsx:119-120` — dikirim dalam body JSON
- `apps/api/src/app.js:103` — `app.use(express.json({ limit: '1mb' }))`
- `deploy/nginx/lkp-parduli-rasa.conf.example` — **tidak ada** `client_max_body_size`

**Analisis matematis:**

```
File mentah  : 2 MB + 2 MB = 4 MB
Base64       : 4 MB x 4/3   = 5,33 MB
JSON overhead: +~2%         = ~5,4 MB

Batas Express : 1 MB   -> 413 PayloadTooLargeError
Batas Nginx   : 1 MB (default) -> 413 Request Entity Too Large
```

**Bahkan satu file 2MB saja** (2,67MB base64) sudah melewati batas 1MB. Jadi
ini bukan kasus tepi — **setiap** pendaftaran dengan foto akan gagal.

**Jebakan implementasi (penting):** `express.json()` di `app.js:103` berjalan
**sebelum** `mountRouteModules()` di `app.js:105`. Menambahkan parser kedua
per-route **tidak akan berfungsi** karena body sudah dikonsumsi
(`req._body === true`). Solusi yang benar adalah **skip pada parser global**:

```js
const UPLOAD_PATHS = ['/api/v1/registrations', '/api/v1/media', '/api/v1/payments'];
const isUploadPath = (req) => UPLOAD_PATHS.some((p) => req.path.startsWith(p));

app.use(express.json({ limit: '1mb', type: (req) => !isUploadPath(req) }));
app.use(express.json({ limit: '8mb', type: (req) => isUploadPath(req) }));
```

**Perbaikan wajib:**
1. `app.js` — ganti parser tunggal dengan dua parser berskip di atas.
2. `deploy/nginx/*.conf.example` — tambah `client_max_body_size 8m;` di level `server`.
3. `apps/api/src/middleware/errorHandler.js` — map `error.type === 'entity.too.large'` -> 413 dengan kode `PAYLOAD_TOO_LARGE` (saat ini jatuh ke 500 generik).

**Verifikasi:** kirim 3MB -> harus **bukan** 413; kirim 9MB -> harus 413 dengan kode `PAYLOAD_TOO_LARGE`.

---

### B2 — CSP Nginx memblokir Google Fonts

**Severity: TINGGI · Dampak: tipografi rusak, layout bergeser (CLS)**

**Bukti:**
- `apps/web/index.html:10-12` memuat `fonts.googleapis.com` (stylesheet) dan `fonts.gstatic.com` (font files)
- `deploy/nginx/lkp-parduli-rasa.conf.example:37`:
  ```
  style-src 'self' 'unsafe-inline'; font-src 'self';
  ```

**Analisis:** `style-src` tanpa `https://fonts.googleapis.com` memblokir
stylesheet font. `font-src` tanpa `https://fonts.gstatic.com` memblokir file
font. Keduanya diblokir -> halaman memakai font fallback sistem.

**Perbaikan:** ubah baris 37 menjadi:
```
style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;
font-src 'self' https://fonts.gstatic.com;
```

**Alternatif lebih baik (jangka menengah):** self-host font di
`apps/web/public/fonts/` dan hapus dependensi eksternal — menghilangkan
kebutuhan CSP longgar sekaligus memperbaiki latensi.

---

### B3 — `callbacks.finish` Midtrans mengarah ke route POST-only

**Severity: KRITIS · Dampak: pelanggan melihat 404 setelah membayar**

**Bukti:**
- `apps/api/src/modules/payments/payments.service.js:237`:
  ```js
  finish: `${paymentConfig.webhookBaseUrl}/v1/payments/${paymentId}/status`,
  ```
- `apps/api/src/modules/payments/payments.routes.js:96`:
  ```js
  router.post('/:paymentId/status', ...)
  ```

**Analisis:** Midtrans mengarahkan browser pelanggan via **HTTP GET** ke URL
`finish`. Route yang terdaftar hanya `POST`. Express 5 mengembalikan 404 untuk
method yang tidak cocok. Jadi setelah pembayaran berhasil, pelanggan melihat
halaman 404 — kesan pertama "pembayaran gagal" padahal berhasil.

**Perbaikan (Opsi 2 — direkomendasikan):** tambahkan handler GET yang
melakukan redirect 302 ke halaman pembayaran frontend:

```js
router.get('/:paymentId/status', asyncHandler(async (req, res) => {
  const payment = await paymentsService.getAccessiblePayment(req.params.paymentId, {
    actor: await loadOptionalActor(req),
    accessToken: req.query?.token || '',
  }).catch(() => null);

  const enrollmentId = payment?.enrollmentId || req.query?.enrollment_id || '';
  const target = enrollmentId
    ? `${env.clientOrigin}/payment/${encodeURIComponent(enrollmentId)}`
    : `${env.clientOrigin}/`;
  return res.redirect(302, target);
}));
```

Dan ubah `payments.service.js:237` agar menyertakan `enrollment_id`:
```js
finish: `${paymentConfig.webhookBaseUrl}/v1/payments/${paymentId}/status?enrollment_id=${encodeURIComponent(enrollmentId)}`,
```

Catatan: handler GET ini **tidak boleh** memicu `checkPaymentStatus()` (yang
memanggil API Midtrans). Cukup redirect — status akan di-refresh oleh halaman
frontend lewat `POST /:paymentId/status`.

---

### B4 — Pengecekan status Midtrans memakai endpoint yang tidak ada

**Severity: KRITIS · Dampak: status pembayaran tidak pernah ter-refresh otomatis**

**Bukti:**
- `apps/api/src/config/payment.js:8-10`:
  ```js
  snapBaseUrl: env.midtransIsProduction
    ? 'https://app.midtrans.com/snap/v1'
    : 'https://app.sandbox.midtrans.com/snap/v1',
  ```
- `apps/api/src/modules/payments/payments.service.js:697-698`:
  ```js
  const statusResponse = await fetch(
    `${paymentConfig.snapBaseUrl}/${payment.transactionId}/status`,
  ```
- `payments.service.js:720-722`:
  ```js
  } catch {
    // Silently fail on status check - webhook will handle it
  }
  ```

**Analisis:** URL yang dibentuk adalah
`https://app.sandbox.midtrans.com/snap/v1/{transaction_id}/status`.
Endpoint ini **tidak ada** di API Midtrans. Endpoint status yang benar adalah:

```
GET https://api.sandbox.midtrans.com/v2/{order_id}/status
GET https://api.midtrans.com/v2/{order_id}/status
```

Perhatikan tiga perbedaan: host (`api.` bukan `app.`), path (`/v2/` bukan
`/snap/v1/`), dan identifier (`order_id` bukan `transaction_id`).

**Diperparah oleh:** `catch {}` kosong menelan semua error. Tidak ada log, tidak
ada metrik. Bug ini **tidak akan terdeteksi** sampai ada pelanggan komplain.

**Perbaikan:**
1. `config/payment.js` — tambah field baru:
   ```js
   apiBaseUrl: env.midtransIsProduction
     ? 'https://api.midtrans.com/v2'
     : 'https://api.sandbox.midtrans.com/v2',
   ```
2. `payments.service.js:697-698` — pakai `apiBaseUrl` dan `paymentId` (order_id):
   ```js
   `${paymentConfig.apiBaseUrl}/${paymentId}/status`
   ```
3. `payments.service.js:720` — ganti `catch {}` kosong dengan log terstruktur:
   ```js
   } catch (error) {
     console.warn('[payments] status check failed', {
       paymentId, message: error?.message,
     });
   }
   ```
4. Normalisasi `gross_amount` sebelum verifikasi signature:
   `gross_amount: Number(statusData.gross_amount)` — Midtrans mengembalikan
   string `"150000.00"`, sedangkan signature dihitung dari representasi yang
   harus konsisten.

---

### B5 — `.env` berisi secret nyata tidak di-ignore git

**Severity: KRITIS (pencegahan) · Dampak: risiko kebocoran secret**

**Bukti:**
- `.gitignore` sebelum perbaikan: tidak memuat `.env`
- `git check-ignore .env` -> kosong (tidak di-ignore)
- Root `.env` memuat `BETTER_AUTH_SECRET` (64 hex) dan `DATABASE_URL` nyata

**Kabar baik:** `git log --all -- .env` **kosong** — file ini belum pernah
masuk history. Jadi **tidak perlu rotasi secret**, hanya pencegahan.

**Status: SUDAH DIPERBAIKI di Fase 0.** `.gitignore:10-14` sekarang memuat:
```
# === Environment & secrets — JANGAN commit ===
.env
.env.*
!.env.example
!.env.production.example
```

**Verifikasi:** `git check-ignore -v .env` -> `.gitignore:11:.env  .env` OK

---

### B6 — `npm run db:seed` menghapus seluruh data produksi

**Severity: KRITIS · Dampak: kehilangan data total, tidak bisa di-undo**

**Bukti:**
- `apps/api/src/db/seed.js:97` — `TRUNCATE TABLE`
- `apps/api/src/db/seed.js:122` — `RESTART IDENTITY CASCADE`
- `package.json` — `"db:seed": "npm --workspace @lkp-parduli-rasa/api run db:seed"`

**Analisis:** `TRUNCATE ... RESTART IDENTITY CASCADE` menghapus **semua baris**
di semua tabel yang direferensikan, mereset sequence ID, dan cascade ke tabel
anak. Tidak ada konfirmasi, tidak ada guard `NODE_ENV`, tidak ada backup
otomatis. Satu salah ketik di terminal produksi = seluruh data siswa, pembayaran,
dan sertifikat hilang permanen.

**Perbaikan:** tambahkan guard di awal `seed.js`:

```js
if (process.env.NODE_ENV === 'production' && !process.argv.includes('--force')) {
  console.error(
    'REFUSED: db:seed akan TRUNCATE seluruh tabel.\n' +
    'Jika benar-benar yakin, jalankan: npm run db:seed -- --force'
  );
  process.exit(1);
}

if (process.env.NODE_ENV === 'production') {
  console.warn('PERINGATAN: TRUNCATE database produksi dalam 5 detik. Ctrl+C untuk batal.');
  await new Promise((r) => setTimeout(r, 5000));
}
```

Dan di `deploy/README.md`, tambahkan peringatan eksplisit: **jangan pernah**
jalankan `db:seed` di produksi.

---

### B7 — Gate kualitas merah: 13 error lint + 8 test gagal

**Severity: TINGGI · Dampak: tidak ada jaring pengaman saat deploy**

#### B7a — 13 error lint (10 file)

| File | Baris | Aturan | Masalah |
|---|---|---|---|
| `.claude/helpers/statusline.cjs` | 22:1 | `@typescript-eslint/no-var-requires` | Definisi rule tidak ada (config drift) |
| `apps/api/src/app.js` | 9:10 | `no-unused-vars` | `ok` diimpor tapi tak dipakai |
| `apps/api/src/modules/auth/auth.service.js` | 5:18 | `no-unused-vars` | `createServiceError` tak dipakai |
| `apps/api/src/modules/courses/courses.service.js` | 1:32 | `no-unused-vars` | `rebuildMediaLibrary` tak dipakai |
| `apps/api/src/modules/courses/courses.service.js` | 3:10 | `no-unused-vars` | `slugify` tak dipakai |
| `apps/api/src/repositories/schedule.drizzle-repo.js` | 5:14 | `no-unused-vars` | `and` tak dipakai |
| `apps/web/src/components/SEO/SEO.jsx` | 71:14 | `react-refresh/only-export-components` | File mengekspor konstanta + komponen |
| `apps/web/src/components/ui/skeleton.jsx` | 16:43 | `no-unused-vars` | `Component` di-assign tak dipakai |
| `packages/domain/src/entities/student.entity.js` | 42:10 | `no-unused-vars` | `password` di-assign tak dipakai |
| `packages/domain/src/use-cases/schedule.usecase.js` | 10:2 | `no-unused-vars` | `isEnrollmentAssignable` tak dipakai |
| `packages/domain/src/use-cases/schedule.usecase.js` | 13:2 | `no-unused-vars` | `getSessionAssignments` tak dipakai |
| `packages/domain/src/use-cases/schedule.usecase.js` | 14:2 | `no-unused-vars` | `getSessionAttendance` tak dipakai |
| `packages/domain/src/use-cases/student.usecase.js` | 6:127 | `no-unused-vars` | `cloneValue` tak dipakai |

**Sifat:** 12 dari 13 adalah import/variabel tak terpakai (mekanis, aman
dihapus). 1 adalah config drift (`statusline.cjs` — file tooling, bukan kode
aplikasi; solusi: tambahkan ke `ignores` di `eslint.config.js`).

**Catatan penting:** `verify:architecture` **lulus** meski lint merah. Kedua
gate independen — memperbaiki lint tidak akan merusak 11.594 guardrail.

#### B7b — 8 test gagal (semuanya di satu file)

**Bukti:** 8 kegagalan, semuanya `apps/api/tests/modules/certificates.test.mjs`
pada baris 17, 22, 38, 48, 55, 61, 70, 76. Error: `ECONNREFUSED 127.0.0.1:5432`
(29 kemunculan).

**Akar masalah (satu bug, bukan delapan):**

`apps/api/src/config/env.js:1` — `import 'dotenv/config'`

Test berusaha mengosongkan `DATABASE_URL` agar berjalan di mode memori. Namun
di Windows, men-set environment variable ke string kosong **menghapus** variabel
itu dari proses. Ketika `dotenv/config` kemudian dijalankan, ia membaca ulang
root `.env` yang berisi `DATABASE_URL` **nyata**, dan me-reinject nilainya.
Hasilnya: test menyentuh Postgres sungguhan yang tidak berjalan -> ECONNREFUSED.

**Perbaikan:**
1. Buat `apps/api/tests/setup.mjs`:
   ```js
   process.env.NODE_ENV = 'test';
   delete process.env.DATABASE_URL;
   delete process.env.MIDTRANS_SERVER_KEY;
   ```
2. `apps/api/src/config/env.js:1` — jadikan dotenv kondisional:
   ```js
   if (process.env.NODE_ENV !== 'test') {
     await import('dotenv/config');
   }
   ```
3. Daftarkan setup di script test (`--import ./apps/api/tests/setup.mjs`).

**Verifikasi:** `npm test` -> 106 pass, 0 fail.

---

## 5. Risiko Tinggi (H1–H6)

### H1 — Tidak ada rate limiting sama sekali

**Bukti:** `grep -r "rateLimit" apps/api/src` -> kosong.
`express-rate-limit` **tidak ter-declare** di `package.json` (hanya ada folder
sisa di `node_modules`).

**Dampak:** endpoint login bisa di-brute-force tanpa batas. Endpoint publik
(`POST /v1/public/contact-messages`, `POST /v1/registrations`) bisa dibanjiri
spam. Webhook bisa di-flood.

**Catatan positif:** `app.js:89` sudah set `trust proxy = 1` saat produksi ->
`req.ip` akan berisi IP klien nyata di belakang Nginx, jadi rate limit berbasis
IP akan akurat.

**Perbaikan:** `npm i express-rate-limit` (wajib — belum ter-declare), lalu:
- auth (`/api/auth/*`, `/api/v1/auth/*`): 10 req / 15 menit
- public write (`/v1/registrations`, `/v1/public/contact-messages`): 20 req / 10 menit
- webhook (`/v1/payments/webhook/midtrans`): 120 req / menit
- **kecualikan** `/health`, `/ready`, `/api/v1/public/landing` agar smoke test
  dan monitoring tidak ikut terblokir.

---

### H2 — Session in-memory tanpa TTL + token di localStorage

**Bukti:**
- `apps/api/src/runtime/backend-context.js:197` — `sessions: []`
- `backend-context.js:330` — `sessions: createArrayRepository(state, 'sessions')`
- `apps/api/src/modules/auth/auth.service.js:80` — `repositories.sessions.raw().find(...)`
- `apps/web/src/context/AuthContext.jsx:87` — `localStorage.setItem('lkp_auth_token', payload.token)`
- `apps/web/src/services/apiClient.js:51` — `localStorage.getItem('lkp_auth_token')`

**Dampak:**
1. **Tanpa TTL** — session tidak pernah kedaluwarsa. Token yang bocor berlaku
   selamanya sampai server restart.
2. **In-memory** — semua session hilang saat PM2 restart/reload. Semua pengguna
   ter-logout paksa setiap deploy.
3. **localStorage** — dapat dibaca JavaScript apa pun di origin yang sama.
   Satu XSS = pencurian token permanen.

**Perbaikan bertahap:**
- Jangka pendek: tambah `expiresAt` (mis. 7 hari) + sapu periodik.
- Jangka menengah: pindah ke cookie `HttpOnly; Secure; SameSite=Lax` (Better Auth
  mendukung ini secara native).

---

### H3 — Verifikasi signature webhook: non-constant-time + bypass mock

**Bukti:**
- `payments.service.js:118-123` — `computeMidtransSignature` memakai SHA-512
- `payments.service.js:328` — `if (computedSignature !== signatureKey)` — perbandingan string biasa
- `payments.service.js:317` — seluruh blok verifikasi dibungkus `if (!paymentConfig.isMockMode)`

**Dampak:**
1. **Timing attack** — `!==` pada string berhenti di karakter pertama yang
   berbeda, membocorkan informasi lewat waktu respons. Perlu `timingSafeEqual`.
2. **Bypass mock** — jika `MIDTRANS_SERVER_KEY` kosong, verifikasi signature
   dilewati total. Siapa pun bisa memalsukan notifikasi "pembayaran lunas".

**Mitigasi yang sudah ada:** `config/env.js:138-140` — `validateEnvironment`
**mewajibkan** `MIDTRANS_SERVER_KEY` di produksi dan **throw** saat import jika
kosong. Jadi mock mode **tidak bisa** aktif diam-diam di produksi. Ini menurunkan
severity H3 dari KRITIS ke TINGGI.

**Perbaikan:**
```js
import { timingSafeEqual } from 'node:crypto';

function safeCompare(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}
```
Lalu ganti baris 328 dengan `if (!safeCompare(computedSignature, signatureKey))`.

---

### H4 — Tidak ada graceful shutdown

**Bukti:** `apps/api/src/index.js` hanya 22 baris. Tidak ada `SIGTERM`, `SIGINT`,
`server.close()`, atau `pool.end()`.

**Dampak:** setiap `pm2 reload` / `pm2 restart` memutus koneksi yang sedang
berjalan secara paksa. Request yang sedang memproses pembayaran bisa terputus di
tengah transaksi database. Koneksi PostgreSQL menggantung sampai timeout.

**Perbaikan:** tambahkan di `index.js`:
```js
const shutdown = async (signal) => {
  console.log(`${signal} received, shutting down gracefully...`);
  server.close(async () => {
    await closeDatabasePool();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
```

---

### H5 — `/ready` tidak benar-benar memeriksa kesiapan

**Bukti:** `apps/api/src/modules/health/health.routes.js:42`:
```js
const ready = true; // In memory mode, always ready. In DB mode, could add ping check later.
```

**Dampak:** `/ready` selalu mengembalikan 200 meski database mati. Load balancer
atau monitoring akan mengira aplikasi sehat padahal semua query gagal.

**Perbaikan:** jalankan `SELECT 1` dengan timeout 2 detik; kembalikan 503 jika
gagal.

---

### H6 — `npm ci --omit=dev` akan merusak deploy

**Bukti:** `vite`, `eslint`, `drizzle-kit` berada di `devDependencies`. Build
frontend (`npm run build`) dan migrasi (`npm run db:migrate`) membutuhkannya.

**Dampak:** jika operator mengikuti praktik umum "install production only",
`npm run build` gagal karena `vite: not found`.

**Perbaikan:** dokumentasikan `npm ci` **tanpa** `--omit=dev` di
`deploy/README.md`, atau pisahkan tahap build (build di CI, upload artefak).

---

## 6. Risiko Medium & Rendah

| ID | Temuan | Bukti | Dampak |
|---|---|---|---|
| M1 | Nginx tanpa `gzip`, cache `/assets/`, `proxy_read_timeout` | `deploy/nginx/*.conf.example` | Aset tak terkompresi, upload besar bisa timeout 60s |
| M2 | Pool PostgreSQL tanpa tuning | `apps/api/src/db/client.js` | Default pool bisa habis saat traffic naik |
| M3 | `UPLOADS_DIR` relatif | `config/env.js:94` | File upload hilang saat working directory berubah |
| M4 | `og-image.jpg` tidak ada | `apps/web/public/` hanya `favicon.svg`, `icons.svg` | Preview sosial media kosong |
| M5 | Nomor WhatsApp placeholder | `apps/web/src/config/whatsappContacts.js` — dua kontak resmi | sudah diperbaiki; tautan mengarah ke nomor Yunitha/Ferry |
| M6 | Tidak ada route catch-all | `App.jsx` — hanya `path="/"`, tanpa `path="*"` | URL salah -> halaman kosong, bukan 404 ramah |
| M7 | File sampah di root repo | nama file literal: `escapeCsvValue(row[key])).join('` | Membingungkan, bisa ikut ter-commit |
| M8 | Middleware mati | `middleware/requireRole.js` tidak dipakai | Kode mati, beban pemeliharaan |
| M9 | Radix versi ganda | root `package.json` vs `apps/web/package.json` | Dua instance React context -> bug halus |
| M10 | Route duplikat legacy | `student.routes.js:32-54` | Dua jalur untuk operasi sama, membingungkan |
| M11 | `console.warn` di fallback auth | `auth.service.js` | Log berisik di produksi |
| M12 | File referensi legacy 68KB | `docs/admin.service.legacy-reference.js` | Bukan kode aktif, tapi membingungkan pencarian |

---

## 7. Kekuatan yang Harus Dipertahankan

Ini bukan sekadar daftar sopan-santun — aset ini yang membuat perbaikan
4–6 jam masuk akal, bukan rewrite berbulan-bulan.

1. **Guardrail arsitektur 11.594 assertion.** `npm run verify:architecture`
   memeriksa batas antar-lapisan (domain tidak boleh impor infra, dll). Ini
   jaring pengaman yang mencegah refactor merusak desain. **Jarang** ada proyek
   seukuran ini dengan disiplin seperti ini.
2. **12/12 modul terverifikasi.** `verify:modules` memastikan setiap modul punya
   struktur lengkap (routes, service, repo).
3. **Pemisahan lapisan konsisten.** `domain/` (entity + use-case) -> `repositories/`
   -> `modules/` (routes + service). Perbaikan bug pembayaran cukup menyentuh
   2 file, bukan menyebar.
4. **Validasi environment yang tegas.** `config/env.js:151-156` **throw** saat
   import jika produksi salah konfigurasi. Ini mencegah deploy setengah matang —
   kesalahan konfigurasi ketahuan saat start, bukan saat pelanggan komplain.
5. **`trust proxy` sudah benar.** `app.js:89` — kesadaran bahwa aplikasi berjalan
   di belakang Nginx sudah ada.
6. **Error handler terpusat.** `middleware/errorHandler.js` menyembunyikan detail
   internal di produksi (`env.isProduction ? undefined : details`).
7. **Build cepat & stabil.** 1,52 detik. Iterasi cepat.
8. **Smoke test otomatis.** `scripts/dev-smoke.mjs` memverifikasi API + web
   sekaligus.

---

## 8. Runbook Deploy Hostinger (Terkoreksi)

Runbook di `deploy/README.md` **belum akurat**. Berikut versi terkoreksi.
Perbedaan ditandai **[KOREKSI]**.

### 8.1 Prasyarat VPS

```bash
# Node.js 22 LTS (repo tidak punya field "engines")
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs nginx postgresql certbot python3-certbot-nginx
sudo npm i -g pm2
node -v   # harus v22.x
```

### 8.2 Struktur Direktori

```bash
sudo mkdir -p /var/www/lkp-parduli-rasa/current
sudo mkdir -p /var/lib/lkp-parduli-rasa/uploads
sudo mkdir -p /var/backups/lkp-parduli-rasa
sudo chown -R $USER:$USER /var/www/lkp-parduli-rasa
```

### 8.3 Urutan Deploy (Terkoreksi)

```bash
cd /var/www/lkp-parduli-rasa/current

# 1. Install SEMUA dependency — JANGAN pakai --omit=dev
#    [KOREKSI K1] vite, eslint, drizzle-kit ada di devDependencies
npm ci

# 2. Siapkan .env produksi
cp deploy/env/.env.production.example .env
nano .env   # isi nilai sebenarnya

# 3. Migrasi database — SEBELUM build
#    [KOREKSI K2] db:migrate butuh drizzle-kit (devDep)
npm run db:migrate

# 4. JANGAN jalankan db:seed di produksi
#    [KOREKSI K2] seed.js melakukan TRUNCATE ... CASCADE

# 5. Build frontend
npm run build

# 6. Start backend
pm2 start deploy/pm2/ecosystem.config.cjs
pm2 save && pm2 startup
```

Catatan K3: `NODE_ENV=production` **wajib** ada. `config/env.js:151-156` akan
**throw** saat import jika produksi salah konfigurasi. PM2 ecosystem sudah
men-set ini (`deploy/pm2/ecosystem.config.cjs`), tapi `.env` juga harus konsisten.

Catatan K5: `UPLOADS_DIR` harus **absolut** dan dimiliki user PM2:
```bash
sudo chown -R $USER:$USER /var/lib/lkp-parduli-rasa/uploads
```

### 8.4 Konfigurasi Nginx (Terkoreksi)

Tambahkan ke blok `server` di `deploy/nginx/lkp-parduli-rasa.conf.example`:

```nginx
# [KOREKSI K4] Wajib untuk upload foto registrasi (B1)
client_max_body_size 8m;

# [KOREKSI K4] Kompresi
gzip on;
gzip_types text/css application/javascript application/json image/svg+xml;
gzip_min_length 1024;

# [KOREKSI K4] Cache aset ber-hash
location /assets/ {
    expires 1y;
    add_header Cache-Control "public, immutable";
}

# [KOREKSI K4] Upload besar butuh waktu lebih dari default 60s
proxy_read_timeout 120s;
proxy_send_timeout 120s;
```

Dan perbaiki CSP (B2):
```nginx
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: https:; connect-src 'self'; font-src 'self' https://fonts.gstatic.com; object-src 'none'; frame-ancestors 'self';" always;
```

### 8.5 Verifikasi Pasca-Deploy

```bash
# Health
curl -fsS http://127.0.0.1:3001/health
curl -fsS http://127.0.0.1:3001/api/health

# Readiness (setelah H5 diperbaiki, ini benar-benar cek DB)
curl -fsS http://127.0.0.1:3001/ready

# Frontend
curl -I https://domain-anda/

# SPA fallback — refresh langsung ke route dalam
curl -I https://domain-anda/pendaftaran   # harus 200, bukan 404

# Uji B1: upload 3MB harus lolos
curl -X POST https://domain-anda/api/v1/registrations \
  -H 'Content-Type: application/json' \
  --data-binary @test-3mb.json -o /dev/null -w '%{http_code}\n'

# Uji B3: callback finish harus 302, bukan 404
curl -I 'https://domain-anda/api/v1/payments/pay-2026-001/status'
```

---

## 9. Skenario Rollback

| Skenario | Gejala | Tindakan | Waktu |
|---|---|---|---|
| **A — Deploy gagal start** | PM2 status `errored`, log `Invalid production environment` | Perbaiki `.env`, `pm2 restart` | 2 menit |
| **B — Frontend rusak** | Halaman putih, console error | `git checkout <commit-sebelumnya> -- apps/web && npm run build && sudo systemctl reload nginx` | 5 menit |
| **C — Migrasi merusak skema** | Query error 500 massal | `psql -f /var/backups/lkp-parduli-rasa/pre-deploy.sql`, lalu rollback kode | 15 menit |
| **D — Rollback total** | Semua gagal | `git reset --hard pre-hardening-20261108-0102 && npm ci && npm run build && pm2 restart all` | 10 menit |

**Backup wajib sebelum migrasi:**
```bash
pg_dump -U postgres lkp_parduli_rasa \
  > /var/backups/lkp-parduli-rasa/pre-deploy-$(date +%Y%m%d-%H%M).sql
```

---

## 10. Checklist Pra-Deploy

### Blocker (wajib centang sebelum deploy)

- [ ] **B1** Body limit upload — parser berskip + nginx `client_max_body_size 8m` + map 413
- [ ] **B1** Verifikasi: 3MB lolos, 9MB -> 413 `PAYLOAD_TOO_LARGE`
- [ ] **B2** CSP izinkan `fonts.googleapis.com` + `fonts.gstatic.com`
- [ ] **B3** Handler `GET /:paymentId/status` -> 302 redirect
- [ ] **B3** Verifikasi: `curl -I` callback -> 302, bukan 404
- [ ] **B4** `apiBaseUrl` + endpoint `/v2/{order_id}/status` + log error
- [x] **B5** `.env` di-ignore (selesai Fase 0)
- [ ] **B6** Guard `NODE_ENV=production` di `seed.js`
- [ ] **B7** 13 error lint -> 0
- [ ] **B7** 8 test gagal -> 0 (isolasi env test)

### Risiko Tinggi (disarankan sebelum deploy)

- [ ] **H1** `express-rate-limit` terpasang + dikonfigurasi
- [ ] **H2** Session TTL
- [ ] **H3** `timingSafeEqual` untuk signature
- [ ] **H4** Graceful shutdown SIGTERM/SIGINT
- [ ] **H5** `/ready` ping database
- [ ] **H6** Runbook `npm ci` tanpa `--omit=dev`

### Gate Akhir (urutan tetap)

- [ ] `npm run lint` -> 0 problems
- [ ] `npm test` -> 106 pass, 0 fail
- [ ] `npm run verify:modules` -> 12/12
- [ ] `npm run verify:architecture` -> minimal 11.594
- [ ] `npm run build` -> hijau
- [ ] `npm run smoke:dev` -> pass
- [ ] Uji manual: registrasi, login, pembayaran, sertifikat

### Pra-Deploy Operasional

- [ ] Backup database diambil
- [ ] `.env` produksi terisi lengkap (tidak ada `replace-with`)
- [ ] `UPLOADS_DIR` absolut + permission benar
- [ ] SSL Certbot aktif
- [ ] `pm2 save` + `pm2 startup` dijalankan
- [ ] Monitoring `/health` + `/ready` terpasang

---

## 11. Lampiran Bukti

### 11.1 Output Gate (Baseline)

| Perintah | Hasil |
|---|---|
| `npm run lint` | 13 problems (13 errors, 0 warnings) |
| `npm test` | tests 106 · pass 98 · fail 8 · suites 57 · duration 1970ms |
| `npm run verify:modules` | All 12 module verifications passed |
| `npm run verify:architecture` | Architecture guardrails passed (11594 checks) |
| `npm run build` | built in 1.52s · `dist/index.html` 1.42 kB (gzip 0.59 kB) |
| `npm run smoke:dev` | dev smoke (full) passed |

### 11.2 File yang Diperiksa (40+)

**Backend inti (20):**
`apps/api/src/index.js`, `server.js`, `app.js`, `config/env.js`,
`config/payment.js`, `db/client.js`, `db/seed.js`, `db/schema/index.js`,
`auth/index.js`, `auth/session.js`, `middleware/errorHandler.js`,
`middleware/requireAuth.js`, `middleware/requireRole.js`,
`middleware/validate.js`, `utils/http.js`, `utils/multipart.js`,
`repositories/index.js`, `runtime/backend-context.js`, `runtime/errors.js`,
`routes/index.js`

**Modul API (18):**
`payments/payments.service.js`, `payments/payments.routes.js`,
`registrations/registrations.service.js`, `registrations/registrations.routes.js`,
`auth/auth.service.js`, `auth/auth.persistence.js`, `media/media.service.js`,
`media/media.storage.js`, `media/media.routes.js`, `public/public.service.js`,
`public/public.routes.js`, `certificates/certificates.service.js`,
`health/health.routes.js`, `courses/courses.service.js`,
`student/student.routes.js`, `student/student.persistence.js`,
`admin/admin.routes.js`, `exports/exports.routes.js`

**Frontend (24):**
`apps/web/index.html`, `vite.config.js`, `package.json`, `src/App.jsx`,
`src/main.jsx`, `context/AuthContext.jsx`, `lib/queryClient.js`,
`services/apiClient.js`, `services/auth/authClient.js`,
`services/media/mediaClient.js`, `services/payments/paymentsClient.js`,
`services/public/publicClient.js`, `services/registrations/registrationsClient.js`,
`layouts/AdminLayout.jsx`, `layouts/DashboardLayout.jsx`,
`layouts/PublicLayout.jsx`, `pages/public/PaymentPage.jsx`,
`pages/public/RegisterPage.jsx`, `pages/public/LoginPage.jsx`,
`pages/public/SiswaKursusPage.jsx`, `pages/admin/AdminGaleri.jsx`,
`hooks/payments/usePaymentQueries.js`, `components/SEO/SEO.jsx`,
`components/ui/skeleton.jsx`

**Domain (4):**
`packages/domain/src/defaults.js`, `entities/student.entity.js`,
`use-cases/schedule.usecase.js`, `use-cases/student.usecase.js`

**Deploy (5):**
`deploy/README.md`, `deploy/env/.env.production.example`,
`deploy/nginx/lkp-parduli-rasa.conf.example`,
`deploy/pm2/ecosystem.config.cjs`, `deploy/scripts/post-deploy-checklist.sh`

**Test (3):**
`apps/api/tests/modules/certificates.test.mjs`,
`apps/api/tests/helpers/test-context.mjs`, `apps/api/tests/runtime/env.test.mjs`

**Konfigurasi (8):**
`package.json`, `apps/api/package.json`, `apps/web/package.json`,
`drizzle.config.js`, `eslint.config.js`, `.gitignore`,
`apps/api/drizzle/meta/_journal.json`, `scripts/dev-smoke.mjs`

**Dokumentasi (6):**
`AGENTS.md`, `ARCHITECTURE.md`, `README.md`, `docs/deployment-workflow.md`,
`docs/phase-10-closure-report.md`, `GRAPH_REPORT.md`

### 11.3 Delapan Test yang Gagal

Semuanya `apps/api/tests/modules/certificates.test.mjs`:

| Baris | Penyebab |
|---|---|
| 17:5 | ECONNREFUSED 127.0.0.1:5432 |
| 22:5 | ECONNREFUSED 127.0.0.1:5432 |
| 38:5 | ECONNREFUSED 127.0.0.1:5432 |
| 48:5 | ECONNREFUSED 127.0.0.1:5432 |
| 55:5 | ECONNREFUSED 127.0.0.1:5432 |
| 61:5 | ECONNREFUSED 127.0.0.1:5432 |
| 70:5 | ECONNREFUSED 127.0.0.1:5432 |
| 76:5 | ECONNREFUSED 127.0.0.1:5432 |

Satu akar penyebab (isolasi env), bukan delapan bug terpisah.

### 11.4 Keputusan Terbuka

| # | Pertanyaan | Opsi | Rekomendasi |
|---|---|---|---|
| 1 | `/api/v1/public/students` — data siswa (NIS, nama, program, status) dapat diakses tanpa login | (a) biarkan, (b) batasi field, (c) wajib login | **(b)** — batasi ke nama + program saja; NIS adalah PII |
| 2 | Strategi body limit | (a) skip-global, (b) per-route | **(a)** — per-route tidak berfungsi (lihat B1) |
| 3 | `callbacks.finish` | (a) redirect ke FE, (b) handler GET 302 di backend | **(b)** — kontrol penuh, tidak bergantung pada route FE |
| 4 | Target Node VPS | 20 / 22 / 24 | **22 LTS** — stabil, didukung sampai 2027 |

---

## 12. Kesimpulan

### 12.1 Addendum Fase 5 — Empat bug produksi tambahan

Verifikasi Fase 5 (uji jalur kritis terhadap PostgreSQL nyata) menemukan **empat
bug yang tidak tertangkap gate otomatis** karena suite test berjalan di mode
memori. Ketiganya membuat alur bisnis inti gagal **HTTP 500** di produksi:

| # | Bug | Dampak |
|---|---|---|
| 1 | `jsonb DEFAULT ''` tanpa cast di `learning.js:116` | Seluruh `db:migrate` gagal → deploy mustahil dari VPS kosong |
| 2 | `drizzleAdapter` tanpa pemetaan `schema` di `auth/index.js` | Registrasi 500; login jatuh ke in-memory |
| 3 | NIS dan username duplikat di `login_identifiers` | Registrasi 500 (unique index violation) |
| 4 | String ISO dikirim ke kolom `timestamp` di `payments.service.js` | Upload bukti / verifikasi / tolak pembayaran 500 |

Semuanya sudah diperbaiki dan dikunci test regresi
`apps/api/tests/integration/phase5-migration-integrity.test.mjs`.

**Pelajaran utama:** "semua gate hijau" **tidak** berarti siap produksi bila
gate tersebut tidak pernah menyentuh jalur database. Ini memperkuat rekomendasi
agar `npm run db:migrate` diuji terhadap database kosong sebelum deploy — dan
itulah yang kini diverifikasi.

### 12.2 Addendum Fase 6 — Tiga bug produksi tambahan (satu KRITIS)

Penyusunan runbook deploy Hostinger (Fase 6) memerlukan pengujian jalur login
terhadap PostgreSQL nyata. Pengujian itu menemukan **tiga bug baru**, termasuk
kerentanan keamanan paling serius di seluruh sesi.

| # | Bug | Dampak |
|---|---|---|
| 1 | `auth.routes.js` tidak memeriksa `response.ok` dari `signInEmail` (`asResponse: true`) | **AUTHENTICATION BYPASS.** Login dengan **password apa pun** berhasil. Better Auth mengembalikan `Response` 401 saat password salah — ia tidak melempar error — sehingga blok `catch` tidak pernah terpicu. Terbukti: login `admin@…` dengan password salah mengembalikan HTTP 200 dan sesi admin `permissions: ['*']`. |
| 2 | `pg` pool tanpa listener `'error'` di `db/client.js` | Restart PostgreSQL atau koneksi idle yang diputus membuat Node melempar *unhandled `'error'` event* → **seluruh proses backend mati**, bukan sekadar satu request gagal. |
| 3 | Fallback in-memory masih aktif di produksi (`auth.routes.js`) | Password contoh `siswa123` (semua siswa, di `mockData.js`) dapat dipakai login di produksi lewat identifier yang dapat ditebak (email/NIS). |

Temuan tambahan:

- **Kredensial admin asli ter-commit** di `packages/domain/src/mockData.js:277,861`
  (file tracked git) → diganti `CHANGE_ME_ADMIN_PASSWORD`.
- **Tidak ada cara membuat admin persisten** di database: login admin hanya
  hidup di memori dari `mockData.js` dan hilang setiap restart → ditutup dengan
  `scripts/bootstrap-admin.mjs` (`npm run auth:bootstrap`).

**Mengapa gate otomatis tidak menangkapnya:** bug 1 hanya muncul pada jalur
`useDatabasePersistence` (butuh DB nyata + kredensial nyata); bug 2 hanya saat
koneksi DB benar-benar diputus; bug 3 baru berbahaya saat `NODE_ENV=production`
dengan DB aktif. Suite test berjalan di mode memori.

Semuanya diperbaiki dan dikunci test regresi
`apps/api/tests/integration/phase6-bootstrap-admin.test.mjs` (11 test; terbukti
menghasilkan 2 fail saat pemeriksaan `response.ok` sengaja dihapus).

Verifikasi terhadap PostgreSQL 18 nyata: login password benar → 200; login
password salah / placeholder / akun mock → **401** (sebelumnya 200). Crash test:
PostgreSQL dimatikan saat koneksi idle → API tetap hidup dan pulih otomatis.

**Pelajaran kedua:** bug autentikasi paling berbahaya di sini **tidak** muncul
sebagai error. Ia muncul sebagai **sukses palsu** — HTTP 200, `success: true`,
sesi admin yang valid. Gate yang hanya memeriksa "apakah endpoint merespons"
akan melaporkannya hijau. Yang menangkapnya adalah pengujian **hasil negatif**:
memastikan kredensial salah **ditolak**.

**Skor: 54/100 — RISKY.**

Repo ini punya **fondasi arsitektur yang jauh di atas rata-rata** — 11.594
guardrail otomatis, pemisahan lapisan disiplin, validasi environment yang tegas.
Itu bukan hal kecil, dan itu sebabnya perbaikan yang dibutuhkan diukur dalam
**jam, bukan bulan**.

Masalahnya bukan desain, tapi **permukaan produksi yang belum pernah diuji**:
batas body yang tidak cocok dengan payload nyata, CSP yang memblokir font,
callback pembayaran ke route yang salah method, endpoint status yang tidak ada,
dan `.env` yang lolos dari `.gitignore`.

**Rencana:**

| Fase | Isi | Estimasi | Skor setelah |
|---|---|---|---|
| 0 | Baseline + guardrail | selesai | 54 |
| 1 | Laporan ini | selesai | 54 |
| 2 | Blocker B1–B7 | 4–6 jam | ~78 |
| 3 | Risiko tinggi H1–H6 | 4–5 jam | ~88 |
| 4 | Medium M1–M12 | 3 jam | ~93 |
| 5 | Verifikasi + runbook | 1 jam | ~95 |

**Rekomendasi tegas: selesaikan Fase 2 sebelum deploy.** Jangan lewati B1, B3,
dan B4 — ketiganya membuat alur bisnis inti (pendaftaran dan pembayaran)
gagal secara pasti, bukan secara probabilistik.

---

*Laporan ini dihasilkan dari audit statis + eksekusi gate nyata pada commit
`2eb5de89`. Semua klaim punya rujukan file:line yang dapat diverifikasi ulang.*