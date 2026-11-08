# Pre-Deploy Hardening — State File

> File ini adalah **working state** untuk sesi hardening pra-deploy Hostinger.
> Tujuannya: konteks kritis selamat dari context compaction.
> Aman untuk di-commit (tidak memuat secret).

Terakhir diperbarui: sesi hardening, **Fase 0, 1, 2 & 3 SELESAI**.

---

## Baseline Git

| Item | Nilai |
|---|---|
| HEAD sebelum hardening | `2eb5de89cfde087c37ecf70677647ffa02a69b38` |
| Branch awal | `main` |
| Branch kerja | `deploy/hostinger-hardening` |
| Commit baseline | `50ed273` — `chore: baseline WIP + guardrail pra-deploy Hostinger` |
| Tag rollback | `pre-hardening-20261108-0102` |
| Working tree | bersih (`.env` di-ignore, tidak pernah masuk history) |

File modified sebelum hardening dimulai (12):
`apps/api/package.json`, `apps/web/src/components/Sidebar/Sidebar.jsx`,
`apps/web/src/components/admin/AdminDashboardCharts.jsx`,
`apps/web/src/components/admin/AdminUi.jsx`,
`apps/web/src/components/admin/adminClassNames.js`,
`apps/web/src/components/ui/label.jsx`,
`apps/web/src/pages/admin/AdminDashboard.jsx`,
`apps/web/src/pages/dashboard/Dashboard.css`,
`apps/web/src/pages/dashboard/DashboardHome.jsx`,
`apps/web/src/pages/dashboard/PembayaranPage.jsx`,
`docs/deployment-workflow.md`, `package-lock.json`.
Plus `.env` (untracked, **tidak boleh** di-commit) — kini sudah di-ignore.

---

## Baseline Bukti (Fase 0.5)

Disimpan di `%TEMP%\lkp-baseline\` (di luar repo, tidak ikut ter-commit).

| Check | Hasil baseline | Target setelah hardening |
|---|---|---|
| `npm run lint` | ❌ **13 errors, 0 warnings** (8 file) | 0 problems |
| `npm test` | ❌ **106 tests · 98 pass · 8 fail** (29× ECONNREFUSED ke PG nyata) | 106 pass, 0 fail |
| `npm run verify:modules` | ✅ 12/12 pass | tetap 12/12 |
| `npm run verify:architecture` | ✅ 11.594 checks pass | tetap ≥11.594 |
| `npm run build` | ✅ built, `dist/index.html` 1.42 kB, warning chunk >500 kB | tetap hijau |
| `npm run smoke:dev` | ✅ `dev smoke (full) passed` | tetap pass |

Catatan penting: `verify:architecture` **lulus** meski ada 13 error lint → kedua
gate ini independen, jadi perbaikan lint tidak akan merusak guardrail.

---

## Skor Audit

**54/100 — Risky.** Cap 69 berlaku karena: webhook/payment callback salah, upload registrasi 413, `.env` tidak di-ignore.

---

## Blocker (B1–B7)

| ID | Ringkas | Bukti |
|---|---|---|
| B1 | Registrasi 413: 2 dataUrl @2MB base64 vs `express.json limit 1mb` + nginx default 1MB | `apps/api/src/app.js:103`, `RegisterPage.jsx:84-127`, nginx template |
| B2 | CSP nginx blokir Google Fonts | `deploy/nginx/*.conf.example:37` vs `apps/web/index.html:10-12` |
| B3 | `callbacks.finish` Midtrans → route POST-only | `payments.service.js:237` vs `payments.routes.js:96` |
| B4 | Status Midtrans pakai `/snap/v1/{txid}/status` (tidak ada). Benar: `GET {apiBase}/v2/{order_id}/status` | `config/payment.js:8-10`, `payments.service.js:697-703` |
| B5 | `.env` tidak di-ignore | `.gitignore` |
| B6 | `db:seed` = `TRUNCATE ... CASCADE` | `apps/api/src/db/seed.js:95-124` |
| B7 | Lint 13 error + 8 test fail (ECONNREFUSED ke PG nyata) | output lint/test |

## Risiko Tinggi (H1–H6)

| ID | Ringkas |
|---|---|
| H1 | Tanpa rate limiting (`express-rate-limit` TIDAK ter-declare) |
| H2 | Session token in-memory tanpa TTL + disimpan di localStorage |
| H3 | Signature webhook bisa lewat saat mock mode; compare non-constant-time |
| H4 | Tidak ada graceful shutdown (SIGTERM/`server.close`/`pool.end`) |
| H5 | `/ready` tidak ping DB |
| H6 | `npm ci --omit=dev` akan merusak deploy (vite/drizzle-kit = devDeps) |

## Medium (M1–M12)
M1 nginx gzip/cache/timeout · M2 pool PG tanpa tuning · M3 `UPLOADS_DIR` relatif
· M4 `og-image.jpg` tidak ada · M5 WhatsApp placeholder `6281234567890` · M6 tidak
ada route `path="*"` · M7 file sampah root `escapeCsvValue(row[key])).join('` ·
M8 dead middleware `requireRole.js` · M9 Radix duplikat root vs web · M10 route
duplikat legacy `student.routes.js:32-54` · M11 `console.warn` auth fallback ·
M12 `docs/admin.service.legacy-reference.js` 68KB.

---

## Keputusan Teknis yang Sudah Ditetapkan

1. **B1**: pakai `skip` pada global JSON parser untuk path upload (per-route parser
   tidak akan pernah aktif karena global parser jalan lebih dulu).
2. **B3**: Opsi 2 — tambah handler `GET /:paymentId/status` yang 302 ke
   `${env.clientOrigin}/payment/:enrollmentId`, plus `callbacks.finish` menyertakan
   `?enrollment_id=`.
3. **B4**: tambah `apiBaseUrl` di `paymentConfig`
   (`https://api.midtrans.com/v2` / `https://api.sandbox.midtrans.com/v2`).
4. **B7**: akar masalah = `dotenv/config` me-reinject `.env` saat `DATABASE_URL`
   dikosongkan di Windows. Fix: `NODE_ENV=test` + `dotenv` di-skip saat test.

---

## Progres Fase

- [x] Fase 0 — Baseline, guardrail, titik balik
- [x] Fase 1 — Laporan `docs/pre-deploy-evaluation-report.md` (908 baris, 12 seksi)
- [x] Fase 2 — Patch blocker B1–B7 SELESAI (semua gate hijau)
- [x] Fase 3 — Risiko tinggi H1–H6 SELESAI (semua gate hijau)
- [ ] Fase 3 — Risiko tinggi
- [ ] Fase 4 — Medium/low
- [ ] Fase 5 — Verifikasi berurutan
- [ ] Fase 6 — Runbook Hostinger

---

## Catatan Operasional

### Koreksi terhadap audit awal (hasil verifikasi ulang Fase 1)

Tiga klaim audit awal ternyata **tidak akurat** dan sudah dikoreksi di laporan:

1. **PM2 `NODE_ENV`** — audit awal bilang `NODE_ENV` tidak di-set di PM2.
   Faktanya `deploy/pm2/ecosystem.config.cjs` **sudah** men-set
   `NODE_ENV: 'production'`. Bukan masalah.
2. **Jumlah file lint** — bukan 8 file, melainkan **10 file** dengan 13 error.
3. **H3 severity** — `validateEnvironment` (`env.js:138-140`) mewajibkan
   `MIDTRANS_SERVER_KEY` di produksi dan throw saat import. Jadi mock-mode
   bypass **tidak bisa** aktif diam-diam. Severity turun KRITIS -> TINGGI.

### Fakta terverifikasi yang mengubah desain perbaikan

- **B1 wajib skip-global.** `express.json()` di `app.js:103` jalan sebelum
  route module di `app.js:105`. Parser per-route tidak akan pernah aktif.
- **B4 pakai `order_id`, bukan `transaction_id`.** Endpoint benar:
  `GET {api}/v2/{order_id}/status`.
- **B7 = satu bug.** `dotenv/config` di `env.js:1` me-reinject `.env` nyata
  saat test. Fix di isolasi env, bukan 8 perbaikan terpisah.
- **Path upload yang perlu parser longgar:** `/api/v1/registrations`,
  `/api/v1/media`, `/api/v1/payments` (lihat `routes/index.js:22,29-30,33`).

### Aturan commit (PowerShell)

### Hasil Fase 2 (gate 2H) — semua hijau

| Gate | Baseline | Sesudah Fase 2 |
|---|---|---|
| `eslint .` | 13 errors | **0 problems** (exit 0) |
| `npm test` | 106 tests · 98 pass · **8 fail** | 106 tests · **106 pass · 0 fail** |
| `verify:modules` | 12/12 | 12/12 |
| `verify:architecture` | 11.594 | **11.688** (+94 dari file baru) |
| `build` | hijau | hijau (2,85s) |
| `smoke:dev` | pass | pass |

Ditambah **7 test regresi permanen** di
`apps/api/tests/integration/http-hardening.test.mjs` yang mengunci B1, B3, dan
aturan wajib-login `/public/students` pada level HTTP sungguhan. Total test
sekarang **113, semuanya lulus**.

Verifikasi empiris (skrip di luar repo, 7/7 PASS):
- 3MB ke `/api/v1/registrations` -> HTTP 400 (bukan 413) — parser longgar aktif
- 9MB -> HTTP 413 `PAYLOAD_TOO_LARGE` — batas tetap ditegakkan
- 3MB ke `/api/v1/public/contact-messages` -> 413 — endpoint biasa tetap 1MB
- `GET /api/v1/payments/pay-2026-001/status` -> 302 (bukan 404)
- `GET ...?enrollment_id=enr-2026-001` -> 302 ke `/payment/enr-2026-001`
- `GET /api/v1/public/students` -> 401 `UNAUTHORIZED` (keputusan c)
- `GET /api/v1/public/landing` -> 200 (tetap publik)

### TEMUAN BARU saat Fase 2 — bug pre-existing di `seed.js`

`apps/api/src/db/seed.js` memakai `new URL(import.meta.url).pathname` untuk
mendeteksi "dijalankan langsung". Di Windows nilainya URL-encoded dengan garis
miring depan (`/D:/DATA%20FERRY...`), sedangkan `process.argv[1]` memakai
backslash dan spasi asli. Keduanya **tidak pernah sama**, sehingga
`npm run db:seed` **diam-diam tidak menjalankan apa pun** (exit 0, tanpa output).

Diperbaiki dengan `fileURLToPath()` + `resolve()`. Seed kini benar-benar
berjalan (terbukti: mode dev menampilkan `TRUNCATE TABLE ...` dan gagal di
Postgres yang tidak aktif, seperti yang seharusnya).

Catatan: bug ini menjelaskan kenapa guard B6 awal tidak terpicu. Setelah fix,
guard terbukti bekerja — `NODE_ENV=production` tanpa `--force` -> exit 1 dengan
pesan `DITOLAK: db:seed akan menghapus SELURUH data...`.

### Keputusan user yang mengikat Fase 2

1. **Node VPS = 22 LTS** -> `--import` di script test boleh dipakai (dipakai).
2. **`/api/v1/public/students` = WAJIB LOGIN** -> `requireAuth()` ditambahkan.
3. **Fase 2 dikerjakan penuh** (B1–B7).

### File yang berubah di Fase 2

Kode: `app.js`, `errorHandler.js`, `config/payment.js`, `config/env.js`,
`middleware/errorHandler.js`, `modules/payments/payments.routes.js`,
`modules/payments/payments.service.js`, `modules/public/public.routes.js`,
`db/seed.js`, `modules/auth/auth.service.js`, `modules/courses/courses.service.js`,
`repositories/schedule.drizzle-repo.js`, `components/ui/skeleton.jsx`,
`components/SEO/SEO.jsx`, `entities/student.entity.js`,
`use-cases/schedule.usecase.js`, `use-cases/student.usecase.js`

Baru: `apps/api/tests/setup.mjs`, `apps/web/src/components/SEO/seoSchema.js`

Konfigurasi: `eslint.config.js`, `package.json`,
`deploy/nginx/lkp-parduli-rasa.conf.example`, `deploy/README.md`

---

## Fase 3 — Risiko Tinggi (H1–H6) SELESAI

| ID | Perbaikan | Bukti |
|---|---|---|
| **H1** | `express-rate-limit@^8.7.3` (sebelumnya **tidak ter-declare**). Limiter: auth 10/15mnt, public-write 20/10mnt, webhook 120/mnt, API global 300/mnt. `/health`, `/ready`, `/diagnostics`, `/public/landing` dikecualikan. | 40 request ke `/health` & `/landing` tanpa 429; login → 429 `TOO_MANY_AUTH_ATTEMPTS` |
| **H2** | Session TTL 7 hari (`expiresAt`). Session kedaluwarsa dihapus saat dibaca. Session lama tanpa `expiresAt` dianggap kedaluwarsa. | `expiresAt` dikembalikan; session kedaluwarsa & tanpa TTL ditolak |
| **H3** | `timingSafeEqual` via `safeCompare()` menggantikan `!==`. | signature palsu → `Invalid signature key`; signature valid lolos |
| **H4** | Graceful shutdown SIGTERM/SIGINT: `server.close()` → `closeDatabasePool()` → exit, timeout paksa 10s. | `closeDatabasePool()` ditambahkan di `db/client.js` |
| **H5** | `/ready` menjalankan `select 1` dengan timeout 2s; 503 bila gagal. Detail error hanya di luar produksi. | `/ready` → 503 `database=unreachable` saat DB mati (sebelumnya selalu 200) |
| **H6** | `npm ci` tanpa `--omit=dev` didokumentasikan di `deploy/README.md`. | selesai di Fase 2 |

### Gate Fase 3

| Gate | Fase 2 | Fase 3 |
|---|---|---|
| `eslint .` | 0 | **0** |
| `npm test` | 113 | **121** (semua lulus) |
| `verify:modules` | 12/12 | 12/12 |
| `verify:architecture` | 11.688 | **11.847** |
| `build` | hijau | hijau |
| `smoke:dev` | pass | pass |

Test regresi baru: `apps/api/tests/integration/phase3-hardening.test.mjs` (8 test).

### Catatan H2 — keputusan yang diambil

Dipilih **opsi (a) incremental**: tambah `expiresAt` dengan session tetap
in-memory. Alasan: non-breaking, tidak menyentuh `localStorage`/`apiClient.js`,
dan bisa di-upgrade ke cookie `HttpOnly` kapan saja tanpa rework.

**Follow-up yang masih terbuka (bukan blocker):**
- Session masih in-memory → semua pengguna ter-logout saat PM2 restart.
- Token masih di `localStorage` → rentan bila ada XSS.
- Rekomendasi jangka menengah: pindah ke cookie `HttpOnly; Secure; SameSite=Lax`
  (Better Auth mendukung native).

### Catatan H1 — IP di belakang Nginx

`app.js` sudah men-set `trust proxy = 1` saat produksi, sehingga `req.ip`
berisi IP klien nyata. Tanpa itu semua pengunjung akan berbagi satu kuota.

`Out-File -Encoding utf8` di PS 5.1 menyisipkan BOM ke pesan commit. Gunakan:
```powershell
[System.IO.File]::WriteAllText($path, $msg, (New-Object System.Text.UTF8Encoding($false)))
```

- Perintah dengan output tak terprediksi **wajib byte-capped**.
- Setelah mengubah kode: `npm run graphify:update` (aturan AGENTS.md).
- Gate akhir Fase 5 (urutan tetap): lint → test → verify:modules →
  verify:architecture → build → smoke:dev → uji jalur kritis.
- Jangan pernah jalankan `db:seed` di database produksi.