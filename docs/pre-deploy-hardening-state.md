# Pre-Deploy Hardening — State File

> File ini adalah **working state** untuk sesi hardening pra-deploy Hostinger.
> Tujuannya: konteks kritis selamat dari context compaction.
> Aman untuk di-commit (tidak memuat secret).

Terakhir diperbarui: sesi hardening, **Fase 0–6 SELESAI**.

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
## Medium (M1–M12) — SELESAI

M1 nginx gzip/cache/timeout (Fase 2) · M2 pool PG dituning · M3 `UPLOADS_DIR`
wajib absolut · M4 OG image = logo resmi 1600×1034 · M5 dua kontak WhatsApp
resmi · M6 route `path="*"` + halaman 404 · M7 file sampah root dihapus ·
M8 `requireRole.js` dihapus · M9 Radix disatukan ke workspace web · M10 alias
`/schedule` dihapus · M11 log auth `[auth]` + senyap di produksi · M12
referensi legacy dipertahankan (non-runtime) menunggu keputusan hapus.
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
- [x] Fase 3 — Risiko tinggi H1–H6 SELESAI
- [x] Fase 4 — Medium/low M1–M12 SELESAI
- [x] Fase 5 — Verifikasi berurutan SELESAI (4 bug produksi baru ditemukan & diperbaiki)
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

---

## Fase 4 — Medium & Low (M1–M12) SELESAI

| ID | Perbaikan | Bukti |
|---|---|---|
| **M1** | Nginx gzip, cache `/assets/`, timeout proxy | sudah selesai di Fase 2; template + README memuat seluruh directive |
| **M2** | Pool PostgreSQL dituning: `max=10`, idle 30s, connection acquisition timeout 5s, `allowExitOnIdle` | `apps/api/src/db/client.js` |
| **M3** | `UPLOADS_DIR` wajib absolut saat validasi produksi; README menyediakan `mkdir/chown/chmod` | `config/env.js`, `deploy/README.md` |
| **M4** | Logo resmi disalin ke `apps/web/public/logo-parduli-rasa.png` (1600×1034, 334327 bytes) dan dipakai sebagai default OG/Twitter image | `seoSchema.js`, `SEO.jsx` |
| **M5** | Dua WhatsApp resmi: Yunitha Chaironi `6287866776564`; Ferry Zaini Firdhaus `6287780676325`. Floating widget menampilkan keduanya; halaman Kontak juga menampilkan keduanya. | `config/whatsappContacts.js`, `ContactPage.jsx`, `WhatsAppFloat.jsx` |
| **M6** | Route catch-all + halaman 404 ringan dan accessible | `App.jsx`, `NotFoundPage.jsx` |
| **M7** | File sampah root dihapus (tidak ada lagi di working tree) | verifikasi `Test-Path` false |
| **M8** | `middleware/requireRole.js` dihapus karena tidak ada runtime import; `requireAuth.js` dipertahankan karena dipakai oleh Better Auth session path | `git diff`, search runtime 0 referensi |
| **M9** | Dependensi Radix hanya di workspace web; versi disamakan ke versi terpasang lockfile; root duplicate dihapus | `package.json`, `apps/web/package.json`, `package-lock.json`; `npm ls` deduped |
| **M10** | Alias singular `/schedule` dan `/schedule/:id/check-in` dihapus; frontend memakai plural canonical `/schedules` | `student.routes.js`, `studentClient.js` |
| **M11** | Fallback auth memakai prefix structured `[auth]` dan tidak menulis warning di produksi | `auth.routes.js` |
| **M12** | Dokumen legacy `docs/admin.service.legacy-reference.js` dipertahankan sementara sebagai referensi non-runtime; tidak masuk bundle deploy | `ARCHITECTURE.md`, `docs/admin.service.legacy-reference.js` |

Test baru: `apps/web/src/config/whatsappContacts.test.mjs`.

---

## Fase 5 — Verifikasi Berurutan SELESAI (4 bug produksi ditemukan)

Fase 5 mengungkap sesuatu yang penting: **seluruh gate otomatis hijau, tetapi
jalur produksi masih rusak.** Empat bug ditemukan hanya karena langkah 5.7/5.8
diuji terhadap PostgreSQL nyata, bukan mode memori.

| # | Bug | Akar masalah | Dampak di produksi |
|---|---|---|---|
| **1** | `jsonb DEFAULT ''` tanpa cast | `learning.js:116` — `jsonb('value').default('')` | **Seluruh `db:migrate` gagal** (`invalid input syntax for type json`). Deploy dari VPS kosong tidak akan pernah berhasil. |
| **2** | Adapter Better Auth tanpa `schema` | `auth/index.js:8` — `drizzleAdapter(db, { provider: 'pg' })` | Registrasi → **HTTP 500** (`The model "user" was not found`). Login diam-diam jatuh ke mode in-memory. |
| **3** | Identifier login duplikat | `auth.persistence.js` — NIS dan username sama untuk siswa | **HTTP 500** (`duplicate key value violates unique constraint login_identifier_unique_idx`) pada setiap registrasi. |
| **4** | String ISO ke kolom timestamp | `payments.service.js` — `updatedAt: now` (string) | **HTTP 500** (`value.toISOString is not a function`) saat upload bukti, verifikasi, dan tolak pembayaran manual. |

### Mengapa gate otomatis tidak menangkapnya

Test suite berjalan di **mode memori** (`DATABASE_URL` dikosongkan). Keempat bug
di atas hanya muncul saat `DATABASE_URL` terisi:

- Bug 1 hanya ada di file SQL migrasi.
- Bug 2 hanya aktif saat `isDatabaseConfigured === true`.
- Bug 3 hanya melanggar unique index PostgreSQL.
- Bug 4 hanya terjadi pada kolom bertipe `timestamp` (bukan `text`).

Ini kesenjangan cakupan yang nyata, bukan kelalaian test. Test regresi baru
memeriksa sumber secara statis agar tidak butuh PostgreSQL di CI.

### Cara verifikasi

PostgreSQL 18 lokal (service Anda) dalam keadaan Stopped dan `Start-Service`
butuh admin, jadi dipakai **cluster sementara** di folder temp via `initdb`
pada port 55432 — tidak mengubah konfigurasi sistem Anda.

### Gate Fase 5

| # | Perintah | Hasil |
|---|---|---|
| 5.1 | `npm run lint` | 0 problems |
| 5.2 | `npm test` | **127 tests, 127 pass, 0 fail** |
| 5.3 | `npm run verify:modules` | 12/12 |
| 5.4 | `npm run verify:architecture` | **11.877 checks** |
| 5.5 | `npm run build` | hijau |
| 5.6 | `npm run smoke:dev` | `dev smoke (full) passed` |
| 5.7 | daftar (foto 2MB + ijazah 2MB) → payment → upload bukti | **7/7 PASS** dengan DB nyata |
| 5.8 | `GET /payments/:id/status` → 302 | Location benar |
| 5.9 | `npm run graphify:update` | 9.690 node / 12.032 edge |
| 5.10 | commit | — |

Verifikasi tambahan: `npm run db:migrate` dari database **kosong** → exit 0,
`migrations applied successfully!`, 32 tabel terbentuk.

Test regresi baru: `apps/api/tests/integration/phase5-migration-integrity.test.mjs`
(6 test; terbukti mendeteksi bug dengan nomor baris saat sengaja dirusak).

### Catatan untuk langkah deploy 6.7

`npm run db:migrate` **wajib** dijalankan sebelum `npm run build`. Sebelum
perbaikan bug 1, langkah ini selalu gagal sehingga runbook tidak dapat diikuti.

### Keputusan logo M4

Lampiran pengguna tersedia di mesin sebagai `C:\Users\feriz\Downloads\logo_prk.jpg.png`.
Aset yang digunakan adalah salinan **1600×1034 PNG** ke public web, bukan SVG
rekaan. Karena rasio aset bukan 1200×630, metadata OG/Twitter mengikuti ukuran
asli agar crawler tidak menerima aspect-ratio yang salah.

`Out-File -Encoding utf8` di PS 5.1 menyisipkan BOM ke pesan commit. Gunakan:
```powershell
[System.IO.File]::WriteAllText($path, $msg, (New-Object System.Text.UTF8Encoding($false)))
```

- Perintah dengan output tak terprediksi **wajib byte-capped**.
- Setelah mengubah kode: `npm run graphify:update` (aturan AGENTS.md).
- Gate akhir Fase 5 (urutan tetap): lint → test → verify:modules →
  verify:architecture → build → smoke:dev → uji jalur kritis.
- Jangan pernah jalankan `db:seed` di database produksi.

---

## Fase 6 — Runbook Deploy Hostinger SELESAI

Fase 6 menyiapkan runbook deploy yang **terbukti akurat**. Saat menulisnya,
pengujian terhadap PostgreSQL nyata menemukan **3 bug produksi baru** — salah
satunya kerentanan keamanan paling serius di seluruh sesi.

### 3 bug produksi yang ditemukan di Fase 6

| # | Bug | Akar masalah | Dampak di produksi |
|---|---|---|---|
| **1** | **Authentication bypass (KRITIS)** | `auth.routes.js` tidak memeriksa `response.ok` dari `signInEmail` (`asResponse: true`) | **Login dengan password APA PUN berhasil.** Better Auth mengembalikan `Response` 401 saat password salah (tidak melempar error), sehingga blok `catch` tidak terpicu. Terbukti: login `admin@…` dengan password salah → HTTP 200 + sesi admin `permissions: ['*']`. |
| **2** | Proses crash saat koneksi DB putus | `pg` pool tanpa listener `'error'` (`db/client.js`) | PostgreSQL restart / koneksi idle diputus → Node melempar *unhandled `'error'` event* dan **seluruh proses mati** (`Connection terminated unexpectedly`), bukan sekadar satu request gagal. |
| **3** | Fallback in-memory aktif di produksi | `auth.routes.js` jatuh ke `authService.authenticate()` yang membaca `mockData.js` | Password contoh `siswa123` (semua siswa) dapat dipakai login di produksi lewat identifier yang bisa ditebak (email/NIS). |

Tambahan: **kredensial admin asli ter-commit** di
`packages/domain/src/mockData.js:277,861` (file tracked git) — diganti
`CHANGE_ME_ADMIN_PASSWORD`. Juga ditemukan tidak ada cara membuat admin
persisten di database (login admin hanya hidup di memori, hilang saat restart).

### Mengapa gate otomatis tidak menangkapnya

Test suite berjalan di **mode memori** tanpa PostgreSQL, dan bug 1 hanya muncul
pada jalur `useDatabasePersistence` (butuh DB nyata + kredensial nyata). Bug 2
hanya muncul saat koneksi DB benar-benar diputus. Bug 3 baru berbahaya saat
`NODE_ENV=production` dengan DB aktif.

### Perbaikan

| File | Perbaikan |
|---|---|
| `apps/api/src/modules/auth/auth.routes.js` | Periksa `!response.ok` → lempar 401; lempar ulang `HttpError` di catch; **guard produksi** menolak fallback in-memory |
| `apps/api/src/db/client.js` | `pool.on('error', …)` — log dan buang koneksi rusak, proses tetap hidup |
| `packages/domain/src/mockData.js` | Password admin → `CHANGE_ME_ADMIN_PASSWORD` (2 lokasi) |
| `scripts/bootstrap-admin.mjs` | **BARU** — buat/ganti admin persisten di DB; password diminta interaktif & tersembunyi; fail-closed pada non-TTY; idempotent |
| `package.json` | Script `auth:bootstrap` |
| `deploy/scripts/setup-vps.sh` | **BARU** — setup server idempotent + `--dry-run` |
| `deploy/scripts/post-deploy-checklist.sh` | Ditulis ulang: hapus `set -e` + `curl -f` pada `/auth/me`; laporan PASS/FAIL; **2 pemeriksaan keamanan** (auth/me 401, login salah 401) |
| `deploy/env/.env.production.example` | 8 variabel wajib ditandai; tambah `VITE_SITE_URL`; cara generate secret |
| `deploy/pm2/ecosystem.config.cjs` | `max_memory_restart`, `merge_logs`, `restart_delay`, `kill_timeout` |
| `deploy/README.md` | Selaraskan konflik `www-data` vs `$USER`; arahkan ke runbook baru |
| `docs/deploy-runbook-hostinger.md` | **BARU** — 15 langkah + 8 koreksi (K1–K8) |

Test regresi: `apps/api/tests/integration/phase6-bootstrap-admin.test.mjs`
(11 test; terbukti mendeteksi auth bypass dengan 2 fail saat `response.ok`
sengaja dihapus).

### Verifikasi Fase 6 (terhadap PostgreSQL 18 nyata)

| # | Verifikasi | Hasil |
|---|---|---|
| 6.1 | `bootstrapAdmin` end-to-end (create → idempotent → reset password) | **27/27 PASS** |
| 6.2 | Password tersimpan sebagai hash, terverifikasi `better-auth/crypto` | PASS |
| 6.3 | Password lama ditolak setelah reset | PASS |
| 6.4 | Login admin (DB nyata, `NODE_ENV=production`) | HTTP 200 `success:true` |
| 6.5 | Login password salah / placeholder / siswa mock | **HTTP 401** (sebelumnya 200 — bypass) |
| 6.6 | Admin bertahan setelah PostgreSQL restart | PASS (1 user) |
| 6.7 | Crash test: PostgreSQL dimatikan saat koneksi idle | API **tetap hidup**; log `[db] pool error (koneksi rusak dibuang)` |
| 6.8 | API pulih otomatis setelah PostgreSQL kembali | health/ready 200 |
| 6.9 | `setup-vps.sh --dry-run` | exit 0, rencana benar |
| 6.10 | `post-deploy-checklist.sh` | 8/9 PASS (hanya `pm2` absen di Windows); capai ringkasan → bug `set -e` hilang |
| 6.11 | `bash -n` pada 2 skrip | SYNTAX OK |

### Gate Fase 6

| # | Perintah | Hasil |
|---|---|---|
| 6.12 | `npm run lint` | 0 problems |
| 6.13 | `npm test` | **138 tests, 138 pass, 0 fail** (+11 dari Fase 5) |
| 6.14 | `npm run verify:modules` | 12/12 |
| 6.15 | `npm run verify:architecture` | **11.965 checks** |
| 6.16 | `npm run build` | hijau (`dist/index.html` ada) |
| 6.17 | `npm run smoke:dev` | `dev smoke (full) passed` |

### Koreksi runbook lama (K1–K8)

K1 `chown www-data` vs `$USER` · K2 `apt install nodejs` (bukan Node 22) ·
K3 `set -e` + `curl -f` pada `/auth/me` · K4 "9 var wajib" (sebenarnya 8) ·
K5 `mkdir current` (harus symlink) · K6 certbot tanpa `-d www` ·
K7 tidak ada bootstrap admin · K8 kredensial admin di source ter-commit.

### Keputusan user Fase 6

1. Kredensial admin di `mockData.js` → **placeholder `CHANGE_ME_ADMIN_PASSWORD`** + `bootstrap-admin.mjs`
2. Password admin produksi → **diminta interaktif** (tidak ada di file)
3. Cakupan `setup-vps.sh` → **setup server saja** (tidak deploy kode)

### Catatan untuk eksekusi di VPS

- Fase 6a (runbook + skrip) selesai. **Fase 6b (eksekusi) di tangan user** —
  butuh akses VPS, domain, dan kredensial Midtrans.
- `setup-vps.sh` mencetak password database **sekali**; simpan saat itu juga.
- `npm run auth:bootstrap` **wajib** dijalankan langsung di terminal VPS.