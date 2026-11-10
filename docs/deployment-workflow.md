# Rencana Kerja Mendetail — Evaluasi & Hardening Pra-Deploy LKP Parduli Rasa

Sebelum menulis rencana, ada **3 temuan baru** dari pendalaman ronde ini yang mengubah cara beberapa fix harus dikerjakan:

1. **Akar masalah B7 (test gagal) sudah pasti.** `apps/api/src/config/env.js:1` memakai `import 'dotenv/config'`, dan `dotenv` **tidak** menimpa env yang sudah ada — tapi di Windows men-set env ke string kosong justru **menghapus** variabelnya, sehingga `.env` root (berisi `DATABASE_URL` asli) kembali ter-inject → test menembak Postgres sungguhan. Jadi fix-nya bukan "hapus DATABASE_URL dari shell", melainkan memutus jalur dotenv saat test.
2. **`express-rate-limit` TIDAK ter-declare** (`npm ls express-rate-limit` → empty) walau ada folder nyasar di `node_modules`. Artinya rate limiting harus jadi dependency baru eksplisit, bukan sekadar import.
3. **`compression` tidak terpasang**, dan `app.use(express.json())` berada di **baris 103** — setelah `healthRouter` dan `mountAuthHandler`. Artinya request ke `/api/auth/*` (Better Auth) **tidak** melewati JSON parser itu (Better Auth punya handler sendiri), sehingga perubahan body-limit harus ditaruh di posisi yang tepat agar tidak mengganggu auth.

---

## Peta Ketergantungan Fase

```
Fase 0 (baseline & guardrail)
   │
   ├── Fase 1 (Laporan)  ── paralel ──  Fase 2 (Patch blocker)
   │                                        │
   │                                        ├── 2A .gitignore       (independen)
   │                                        ├── 2B body-limit+nginx (butuh 2G nginx order)
   │                                        ├── 2C CSP font         (independen)
   │                                        ├── 2D payment callback (butuh 2B utk test HTTP)
   │                                        ├── 2E midtrans status  (butuh 2D, satu domain file)
   │                                        ├── 2F seed guard       (independen)
   │                                        └── 2G test isolation   (butuh 2F agar seed test tak menghapus apa pun)
   │                                        │
   └────────────────────────────────────────┴── Fase 3 (High) ── Fase 4 (Medium/Low)
                                                          │
                                                    Fase 5 (Verifikasi berurutan)
                                                          │
                                                    Fase 6 (Runbook Hostinger + rollback)
```

Fase 1 dan Fase 2 bisa paralel karena Fase 1 hanya membaca. Fase 2D/2E menyentuh file yang sama (`payments.service.js`) → **wajib serialisasi**.

---

# FASE 0 — Baseline, Guardrail & Titik Balik
**Durasi: ±15 menit · Tidak mengubah kode · Wajib pertama**

| Langkah | Perintah / Aksi | Alasan |
|---|---|---|
| 0.1 | `git status --porcelain` → catat 11 file modified + `.env` untracked | Ada perubahan belum commit; patch harus tahu baseline |
| 0.2 | Commit WIP dulu: `git add -A -- ':!.env' && git commit -m "chore: wip sebelum hardening pra-deploy"` | `.env` di-exclude manual karena belum masuk `.gitignore` (B5) |
| 0.3 | `git tag pre-hardening-$(Get-Date -Format yyyyMMdd-HHmm)` | Titik rollback presisi |
| 0.4 | Buat branch `deploy/hostinger-hardening` | Isolasi; `main` tetap bisa di-deploy versi lama |
| 0.5 | Simpan baseline bukti ke folder `/tmp` (bukan repo): `npm run lint`, `npm test`, `npm run build` output | Pembanding "sebelum vs sesudah" |
| 0.6 | Catat `git rev-parse HEAD` (sekarang `2eb5de89`) | Untuk `graphify:update` nanti |

**Definisi selesai Fase 0:** ada tag + branch, baseline tersimpan, working tree bersih (kecuali `.env`).

> ⚠️ Catatan: 0.2 **akan** gagal jika `.env` tidak di-exclude → itu justru bukti B5 sebelum fix. Alternatif aman: kerjakan 2A (`.gitignore`) lebih dulu, lalu kembali ke 0.2. Saya sarankan urutan: **2A → 0.2 → sisa Fase 0**.

---

# FASE 1 — Laporan Evaluasi (Deliverable Utama)
**Durasi: ±60–90 menit · Hanya 1 file baru + 1 edit index · Read-only terhadap kode**

## 1.1 File yang dibuat
`docs/pre-deploy-evaluation-report.md` (±450–600 baris)

## 1.2 Struktur dokumen (11 seksi, urut)

| § | Seksi | Sumber bukti | Estimasi |
|---|---|---|---|
| 1 | **Executive summary + skor 54/100** (band "Risky"), 3 alasan cap 69 | hasil audit | 20 baris |
| 2 | **Scope & metode** — apa yang diperiksa, apa yang TIDAK (tanpa akses VPS/DB/Midtrans, tanpa E2E framework) | daftar file di §10 | 25 baris |
| 3 | **Matriks kesiapan per lapisan** (7 baris × kolom Status/Blocker/Catatan): Frontend, Backend API, Auth, Database/Migrasi, Payment, Infra/Nginx/PM2, QA/Tooling | file:line | ~20 baris |
| 4 | **Blocker (B1–B7)** — tabel: ID, Deskripsi, Bukti file:line, Dampak produksi, Rekomendasi, Estimasi usaha | lihat tabel di bawah §1.3 | 90 baris |
| 5 | **Risiko tinggi (H1–H6)**, medium, low — format sama, dipadatkan | — | 120 baris |
| 6 | **Temuan kekuatan** (jujur & singkat, wajib ada): arsitektur berlapis lulus 11.594 guardrail, repo-factory memory/DB ganda, error envelope konsisten, health/ready/diagnostics, migrasi Drizzle berurutan 0000–0004, sanitasi password di DTO (`registrations.service.js:295,313`) | `verify:*` output | 30 baris |
| 7 | **Runbook deploy Hostinger yang DIKOREKSI** — 12 langkah bernomor, dengan 5 koreksi eksplisit terhadap `deploy/README.md` | §1.4 | 100 baris |
| 8 | **Rencana rollback & incident** — skenario A (kode), B (env), C (DB/migrasi), D (pembayaran) | — | 40 baris |
| 9 | **Checklist pra-deploy** dalam format centang (`- [ ]`) siap dipakai ulang | — | 50 baris |
| 10 | **Lampiran bukti** — daftar 40+ file yang dibaca + perintah yang dijalankan + output ringkasnya | — | 40 baris |
| 11 | **Keputusan yang menunggu** (owner: user) — 4 hal | §1.5 | 20 baris |

## 1.3 Isi wajib tabel Blocker (disalin presisi dari audit)

| ID | Bukti (file:line) | Perbaikan |
|---|---|---|
| B1 | `apps/api/src/app.js:103` (`1mb`) + `RegisterPage.jsx:84-127` (2 dataUrl @2MB) + nginx tanpa `client_max_body_size` | limit khusus 8mb + nginx 8m |
| B2 | `deploy/nginx/*.conf.example:37` vs `apps/web/index.html:10-12` | CSP `style-src`+`font-src` |
| B3 | `payments.service.js:237` (`callbacks.finish`) vs `payments.routes.js:96` (POST only) | arahkan ke FE / tambah GET |
| B4 | `config/payment.js:8-10` + `payments.service.js:697-703` vs docs Midtrans `GET /v2/{order_id}/status` di `api.sandbox.midtrans.com` | ganti host+path, jangan telan error |
| B5 | `.gitignore` (tidak ada `.env`) + `git check-ignore .env` kosong | tambah entri |
| B6 | `apps/api/src/db/seed.js:95-124` (`TRUNCATE ... RESTART IDENTITY CASCADE`) | guard NODE_ENV + flag |
| B7 | lint 13 error (daftar lengkap 8 file) + `npm test` 8 fail (`certificates.test.mjs` → ECONNREFUSED) | fix lint + isolasi test |

## 1.4 Lima koreksi runbook yang harus masuk §7 laporan

| # | Isi `deploy/README.md` sekarang | Koreksi |
|---|---|---|
| K1 | Langkah 2: "Jalankan `npm ci`" | Harus `npm ci` **tanpa** `--omit=dev` (vite/eslint/drizzle-kit = devDeps). Tambah catatan memori VPS ≥1GB + swap. |
| K2 | Langkah 4: "Jalankan migrasi database yang dibutuhkan" | Harus `npm run db:migrate` **sebelum** build, dan **jangan** `db:seed` di produksi (TRUNCATE). Seed hanya untuk VPS baru yang memang kosong. |
| K3 | Langkah 6: PM2 `ecosystem.config.cjs` | **Tidak** memuat `NODE_ENV=production` dari `.env` — PM2 `env` hanya HOST/PORT. `NODE_ENV` harus ditambah di blok `env` PM2 **atau** `.env` harus terbaca (dotenv dipanggil di `env.js:1`, jadi aman **asal** cwd PM2 = root repo). Wajib diverifikasi karena `validateEnvironment()` melempar error saat `NODE_ENV=production`. |
| K4 | Langkah 7: pasang nginx | Wajib tambah `client_max_body_size 8m;`, `gzip on` + tipe aset, `expires 1y` untuk `/assets/`, `proxy_read_timeout 120s`. |
| K5 | Tidak ada | Wajib `chown`/`chmod` `UPLOADS_DIR` ke user PM2, dan **path absolut** (`.env` lokal sekarang relatif, len 9). |

## 1.5 Empat keputusan yang menunggu user (masuk §11)
1. **`/api/v1/public/students`** — dibuka tanpa login (NIS+nama+program). Tetap, dibatasi field, atau butuh login? (implikasi UU PDP)
2. **`docs/admin.service.legacy-reference.js`** (68KB) — diputuskan **pertahankan sementara** sebagai referensi migrasi; file tidak di-load runtime dan tetap berada di `docs/`, bukan bundle deploy.
3. **Nomor WhatsApp** — diputuskan **tetapkan dua kontak** di `apps/web/src/config/whatsappContacts.js`: Yunitha Chaironi (`6287866776564`) dan Ferry Zaini Firdhaus (`6287780676325`).
4. **Target Node di VPS** — repo tanpa `engines`; Node 20 vs 22 vs 24 (lokal pakai 24.13.1). Ini memengaruhi `--import`/`--env-file` yang saya pakai di Fase 2G.

**Definisi selesai Fase 1:** dokumen ada, semua klaim punya file:line, `docs/README`-style index tidak diperlukan, laporan bisa dibaca tanpa membuka kode.

---

# FASE 2 — Patch Blocker (7 item)
**Durasi: ±4–6 jam · 12 file disentuh**

## 2A. `.gitignore` — secret hygiene (B5)
**File:** `.gitignore` (+ verifikasi)
```
# Environment & secrets
.env
.env.*
!.env.example
!.env.production.example
```
| Langkah | Perintah | Kriteria lulus |
|---|---|---|
| 2A.1 | Tambah blok di atas | — |
| 2A.2 | `git check-ignore -v .env` | mengembalikan baris `.gitignore:N:.env` |
| 2A.3 | `git status --porcelain` | `.env` **hilang** dari daftar untracked |
| 2A.4 | Cek `.env` tak pernah ter-commit: `git log --all --oneline -- .env` | kosong (sudah saya konfirmasi kosong) |
| 2A.5 | Tambah baris peringatan di `deploy/README.md`: "`.env` tidak boleh masuk git; rotasi secret jika pernah ter-push" | — |

**Rollback:** hapus 4 baris. **Risiko:** `!.env.example` wajib ada agar template tetap tracked (sekarang `git ls-files` menunjukkan `.env.example` tracked — pastikan tetap).

---

## 2B. Body-limit JSON + nginx (B1) — **jalur bisnis utama**
**File:** `apps/api/src/app.js`, `deploy/nginx/lkp-parduli-rasa.conf.example`

**Rancangan (bukan global 8mb — hanya route upload):**
```js
// app.js, tepat SEBELUM mountRouteModules (baris ~103)
app.use(express.json({ limit: '1mb' }));                       // default ketat
const uploadJson = express.json({ limit: '8mb' });              // hanya endpoint upload
app.use(['/api/v1/registrations', '/api/v1/payments', '/api/v1/admin/content',
         '/api/v1/admin/media', '/api/v1/admin/classroom'], uploadJson);
```
> Alternatif lebih rapi (dan yang saya rekomendasikan): jangan sentuh `app.js` global; tambahkan `express.json({limit:'8mb'})` **sebagai argumen pertama** di route yang butuh, mis. `router.post('/', largeJson, handler)` di `registrations.routes.js:31` dan `payments.routes.js:84`. Kelebihan: limit besar hanya aktif di 2 endpoint, tidak bisa disalahgunakan. **Pilih varian ini.**

**nginx:**
```nginx
client_max_body_size 8m;   # di dalam blok server 443
```
| Langkah | Aksi | Kriteria lulus |
|---|---|---|
| 2B.1 | Tambah `express.json({ limit: '8mb' })` pada `POST /api/v1/registrations` (`registrations.routes.js:31`) | — |
| 2B.2 | Tambah pada `POST /api/v1/payments/:paymentId/proof` (`payments.routes.js:84`) — 2.5MB base64 ≈ 3.4MB | — |
| 2B.3 | Tambah `client_max_body_size 8m;` di template nginx (blok 443) | — |
| 2B.4 | **Uji 413→200:** start API di port 3999, POST JSON ±3MB ke `/api/v1/registrations` → harus **bukan** 413 (boleh 400/409 validasi) | status ≠ 413 |
| 2B.5 | **Uji batas:** POST 9MB → harus 413 (membuktikan limit masih ada) | status = 413 |
| 2B.6 | Uji regresi: POST 900KB ke `/api/v1/public/contact-messages` → normal | 200/201 |
| 2B.7 | Catat di laporan: envelope 413 saat ini keluar sebagai `INTERNAL_SERVER_ERROR` (errorHandler tidak memetakan `entity.too.large`) → **tambahkan** pemetaan `status 413` + `code PAYLOAD_TOO_LARGE` di `middleware/errorHandler.js` | pesan error jelas |

**Risiko:** `express.json` kedua pada path yang sama bisa konflik bila body sudah di-parse. Karena global parser di `app.js:103` jalan lebih dulu untuk semua path, **parser kedua tidak akan pernah aktif** (body sudah ter-parse & `req._body=true`). → **Koreksi rancangan:** tambahkan `skip` pada global parser untuk path upload:
```js
const skipUploadPaths = ['/api/v1/registrations', '/api/v1/payments'];
app.use(express.json({ limit: '1mb', type: (req) => !skipUploadPaths.some(p => req.path.startsWith(p)) }));
```
Ini poin teknis penting — kalau tidak, fix B1 **tidak berfungsi** dan kita hanya merasa sudah memperbaikinya. Uji 2B.4 wajib membuktikan.

---

## 2C. CSP nginx untuk Google Fonts (B2)
**File:** `deploy/nginx/lkp-parduli-rasa.conf.example:37`
```nginx
add_header Content-Security-Policy "default-src 'self';
  script-src 'self';
  style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;
  font-src 'self' https://fonts.gstatic.com;
  img-src 'self' data: https:;
  connect-src 'self';
  object-src 'none'; frame-ancestors 'self';" always;
```
| Langkah | Kriteria lulus |
|---|---|
| 2C.1 | Patch header | — |
| 2C.2 | `sudo nginx -t` di VPS (nanti, saat deploy) | syntax ok |
| 2C.3 | Verifikasi DevTools: request `fonts.googleapis.com` = 200, `gstatic` = 200, tidak ada CSP violation | 0 violation |
| 2C.4 | **Alternatif jangka panjang** (opsional, dicatat di laporan): self-host font via `@fontsource` → CSP tetap `'self'`, lebih cepat, lolos di jaringan ketat | — |

**Catatan:** `helmet()` di `app.js:86` juga memasang CSP default untuk response API. Tidak bertabrakan karena HTML disajikan nginx. Tapi kalau nanti API menyajikan HTML, dua header CSP akan dobel → catat sebagai risiko medium.

---

## 2D. Payment callback: `callbacks.finish` (B3)
**File:** `apps/api/src/modules/payments/payments.service.js:236-238`, `payments.routes.js`

**Keputusan desain (2 opsi, saya pilih Opsi 2):**
- **Opsi 1** — `finish: ${clientOrigin}/payment/${enrollmentId}` → customer kembali ke halaman pembayaran FE. Masalah: service tidak tahu `enrollmentId`→ punya (`enrollmentId` ada di scope `createPaymentTransaction`). Tapi `clientOrigin` dipakai server-side; untuk same-origin ini benar.
- **Opsi 2 (dipilih)** — tetap arahkan ke backend **tetapi** tambahkan handler `GET` yang mengalihkan (302) ke halaman FE. Kelebihan: `finish` tetap informatif bila `clientOrigin` salah konfigurasi; tidak bergantung `VITE_*`.

```js
// payments.routes.js — sebelum router.post('/:paymentId/status', ...)
router.get('/:paymentId/status', asyncHandler(async (req, res) => {
  const payment = await paymentsService.getAccessiblePaymentByEnrollment(
    req.query?.enrollment_id || req.params.paymentId,
    { accessToken: req.query?.token || '' },
  ).catch(() => null);
  const targetEnrollment = payment?.enrollmentId || req.query?.enrollment_id || '';
  const target = targetEnrollment ? `/payment/${encodeURIComponent(targetEnrollment)}` : '/dashboard';
  return res.redirect(302, new URL(target, env.clientOrigin).toString());
}));
```
Dan `finish` menjadi:
```js
finish: `${paymentConfig.webhookBaseUrl}/v1/payments/${paymentId}/status?enrollment_id=${encodeURIComponent(enrollmentId)}`,
```
| Langkah | Kriteria lulus |
|---|---|
| 2D.1 | `enrollmentId` dipastikan tersedia di scope (ya, parameter fungsi baris 208) | — |
| 2D.2 | Handler GET ditambahkan, **tidak** mengekspos data sensitif (hanya redirect) | — |
| 2D.3 | Uji: `curl -i http://127.0.0.1:3001/api/v1/payments/pay-x/status?enrollment_id=enr-1` → 302 ke `${CLIENT_ORIGIN}/payment/enr-1` | 302 + Location benar |
| 2D.4 | Uji POST tetap berfungsi (regresi) | 200 |

**Risiko:** route GET `/status` bisa jadi open-redirect bila `enrollment_id` dipakai mentah → sudah di-`encodeURIComponent` dan base URL dari `env.clientOrigin` (bukan dari user). ✓

---

## 2E. Midtrans status endpoint (B4)
**File:** `apps/api/src/config/payment.js`, `apps/api/src/modules/payments/payments.service.js:694-723`

**Perbaikan (hasil verifikasi dokumentasi resmi Midtrans):**
```js
// config/payment.js
snapBaseUrl: env.midtransIsProduction
  ? 'https://app.midtrans.com/snap/v1'
  : 'https://app.sandbox.midtrans.com/snap/v1',
apiBaseUrl: env.midtransIsProduction            // BARU
  ? 'https://api.midtrans.com/v2'
  : 'https://api.sandbox.midtrans.com/v2',
```
```js
// payments.service.js — checkPaymentStatus
const statusResponse = await fetch(
  `${paymentConfig.apiBaseUrl}/${encodeURIComponent(paymentId)}/status`,
  { headers: { Authorization: `Basic ${authString}`, Accept: 'application/json' } },
);
if (!statusResponse.ok) {
  console.warn(`[payments] Midtrans status check failed (${statusResponse.status}) for ${paymentId}`);
  return { orderId: paymentId, status: payment.status };
}
```
Dan **hapus** `catch {}` kosong → `catch (error) { console.error('[payments] status check error:', error.message); }`.

Tambahan: **signature compare constant-time** di `handleMidtransNotification` (baris 325):
```js
import { timingSafeEqual } from 'node:crypto';
const safeEqual = (a, b) => {
  const ba = Buffer.from(String(a)), bb = Buffer.from(String(b));
  return ba.length === bb.length && timingSafeEqual(ba, bb);
};
```
| Langkah | Kriteria lulus |
|---|---|
| 2E.1 | `apiBaseUrl` ditambah ke `paymentConfig` | `paymentConfig` frozen tetap (test `env.test.mjs` masih lulus) |
| 2E.2 | Path & host diganti ke `/v2/{order_id}/status` | — |
| 2E.3 | Error tidak lagi ditelan | log muncul saat Midtrans tak terjangkau |
| 2E.4 | `timingSafeEqual` untuk signature | — |
| 2E.5 | Test: panggil `checkPaymentStatus` dengan mock fetch → assert URL = `.../v2/pay-1/status` (tambahkan unit test baru `payments-status.test.mjs`) | pass |

**Risiko:** `gross_amount` dari Midtrans berupa string `"1000000.00"` sedangkan DB menyimpan `amount` numerik → bandingkan dengan normalisasi `Number(...)`. Perlu dicek saat 2E.4 agar tidak menolak notifikasi valid.

---

## 2F. Guard destruktif `seed.js` (B6)
**File:** `apps/api/src/db/seed.js:546-558`
```js
const isProduction = process.env.NODE_ENV === 'production';
const hasForce = process.argv.includes('--force');

if (process.argv[1] === new URL(import.meta.url).pathname) {
  if (isProduction && !hasForce) {
    console.error('REFUSED: db:seed melakukan TRUNCATE pada semua tabel.');
    console.error('Jalankan dengan --force HANYA pada database kosong/baru.');
    process.exit(1);
  }
  if (!isProduction) {
    console.warn('[seed] Menghapus SELURUH isi database target. Lanjut dalam 5 detik... (Ctrl+C untuk batal)');
    await new Promise((r) => setTimeout(r, 5000));
  }
  seedDatabase()...
}
```
Tambahan di `apps/api/package.json`: `"db:seed": "node src/db/seed.js"` (tetap) + dokumentasikan `--force`. Dan di `deploy/README.md` K2: **jangan** jalankan `db:seed` di produksi.
| Langkah | Kriteria lulus |
|---|---|
| 2F.1 | Guard + delay ditambahkan | — |
| 2F.2 | Uji `NODE_ENV=production npm run db:seed` (tanpa DB) → exit code 1 + pesan REFUSED, **tanpa** menyentuh DB | exit 1, log benar |
| 2F.3 | Uji `--force` dengan `DATABASE_URL` kosong → gagal karena DB tak ada (bukan TRUNCATE) | tidak ada koneksi |
| 2F.4 | Uji dev: prompt 5 detik muncul | — |

---

## 2G. Isolasi test + bersihkan 13 error lint (B7)
**File baru:** `apps/api/tests/setup.mjs`, `apps/api/src/config/env.js` (1 baris), `package.json` (script `test:*`), 8 file lint.

### 2G.1 Isolasi DB (akar masalah: dotenv vs env kosong di Windows)
```js
// apps/api/tests/setup.mjs
process.env.NODE_ENV = 'test';
delete process.env.DATABASE_URL;
delete process.env.MIDTRANS_SERVER_KEY;
```
```js
// apps/api/src/config/env.js — baris 1
import dotenv from 'dotenv';
if (process.env.NODE_ENV !== 'test') dotenv.config();
```
```json
// package.json root
"test": "node --import ./apps/api/tests/setup.mjs --test apps/api/tests/**/*.test.mjs packages/domain/tests/**/*.test.mjs",
"test:api": "node --import ./apps/api/tests/setup.mjs --test apps/api/tests/**/*.test.mjs",
"test:domain": "node --test packages/domain/tests/**/*.test.mjs"
```
> Diuji dengan pendekatan: `--import` dijalankan **sebelum** test file, jadi `NODE_ENV=test` sudah ter-set saat `env.js` di-import. Konfirmasi: Node 24 mendukung `--import` (sudah saya cek `node --help`).

| Langkah | Kriteria lulus |
|---|---|
| 2G.1 | `npm test` → **0 fail**, 8 test `certificates` kembali lulus di mode memory | 0 fail |
| 2G.2 | Pastikan `env.isProduction` tetap `false` di test | test `env.test.mjs` lulus |
| 2G.3 | Verifikasi tidak ada koneksi 5432: jalankan test dengan Postgres mati → tetap lulus | 0 ECONNREFUSED |

### 2G.2 Daftar tepat 13 error lint & perbaikannya
| File:line | Error | Perbaikan |
|---|---|---|
| `.claude/helpers/statusline.cjs:22` | rule tak dikenal | tambah `globalIgnores(['.claude/**'])` di `eslint.config.js` |
| `apps/api/src/app.js:9` | `ok` unused | hapus dari import |
| `apps/api/src/modules/auth/auth.service.js:5` | `createServiceError` unused | hapus dari import |
| `apps/api/src/modules/courses/courses.service.js:1` | `rebuildMediaLibrary` unused | hapus |
| `courses.service.js:3` | `slugify` unused | hapus |
| `apps/api/src/repositories/schedule.drizzle-repo.js:5` | `and` unused | hapus |
| `apps/web/src/components/SEO/SEO.jsx:71` | fast-refresh mixed exports | pindahkan `DEFAULT_DESC`/konstanta ke `SEO.constants.js` |
| `apps/web/src/components/ui/skeleton.jsx:16` | `Component` unused | hapus destructure |
| `packages/domain/src/entities/student.entity.js:42` | `password` unused | `delete` eksplisit atau rename `_password` |
| `packages/domain/src/use-cases/schedule.usecase.js:10,13,14` | 3 import unused | hapus |
| `packages/domain/src/use-cases/student.usecase.js:6` | `cloneValue` unused | hapus |

| Langkah | Kriteria lulus |
|---|---|
| 2G.4 | Semua 13 diperbaiki | `npm run lint` → **0 problems** |
| 2G.5 | `npm run verify:architecture` | tetap 11.594 pass (tidak ada boundary baru dilanggar) |
| 2G.6 | `npm run verify:modules` | tetap 12/12 |

---

## 2H. Gerbang Fase 2 (wajib hijau sebelum lanjut)
```
npm run lint                    → 0 problems
npm test                        → 0 fail
npm run verify:modules          → 12/12
npm run verify:architecture     → 11.594 pass
npm run build                   → sukses, exit 0
npm run smoke:dev               → "dev smoke (full) passed"
```
Jika salah satu merah: **jangan** lanjut ke Fase 3.

---

# FASE 3 — Risiko Tinggi (6 item)
**Durasi: ±4–5 jam · Dependency baru: 1 (`express-rate-limit`)**

| ID | Item | File | Rancangan |
|---|---|---|---|
| H1 | Rate limiting | `apps/api/src/middleware/rateLimit.js` (baru), `auth.routes.js:164`, `registrations.routes.js:31`, `public.routes.js:48`, `payments.routes.js:46` | `npm i express-rate-limit`; 3 limiter: `authLimiter` (10/15min per IP), `publicWriteLimiter` (20/10min), `webhookLimiter` (120/min, `skipSuccessfulRequests:false`); aktif hanya `/v1/auth/login`, `/v1/registrations`, `/v1/public/contact-messages`, `/v1/payments/webhook/*`. **Catatan `trust proxy=1` sudah diset (app.js:89)** sehingga IP asli dari nginx terbaca. |
| H2 | Session TTL | `auth.service.js:63-71,78-85` | Tambah `expiresAt` = now+8 jam saat insert; `validateSession` tolak bila lewat + hapus; purge opportunistik pada setiap `authenticate()`. |
| H3 | Webhook signature fail-closed | `payments.service.js:314-327` | Bila `paymentConfig.isMockMode === false` **dan** tidak ada server key → lempar 503 (bukan lewat). Tambah `timingSafeEqual` (dari 2E.4). |
| H4 | Graceful shutdown | `apps/api/src/index.js`, `server.js` | `process.on('SIGTERM'/'SIGINT')` → `server.close()` + `pool.end()` + timeout 10s → `process.exit(1)`. Penting untuk `pm2 restart` di Hostinger. |
| H5 | `/ready` ping DB | `modules/health/health.routes.js:32-54` | `await db.execute(sql\`select 1\`)` dengan timeout 1.5s → `ready=false`+503 bila gagal. Bungkus `try/catch`, jangan bocorkan pesan error. |
| H6 | Peringatan `npm ci` | `deploy/README.md` | K3 di §1.4 + tambah baris "JANGAN `--omit=dev`". |

**Urutan pengerjaan (penting):** H4 → H5 → H3 → H2 → H1 → H6.
Alasan: H4/H5/H3 kecil & independen; H2 menyentuh auth (paling berisiko, butuh semua hijau); H1 menambah middleware yang **bisa** memblokir smoke test sendiri → dikerjakan setelah smoke stabil, dan `smoke:dev` harus tetap lulus (health & landing tidak boleh kena limit).

**Kriteria lulus Fase 3:**
- curl 11× berturut ke `/api/v1/auth/login` → 11 = 429
- restart API saat ada request berjalan → log `SIGTERM received, closing server` dan exit 0
- `curl /health` mati-DB-simulasi → `/ready` 503
- `verify:all` tetap hijau

---

# FASE 4 — Medium & Low
**Durasi: ±3 jam · Semua opsional-tapi-murah, dikerjakan setelah Fase 3 stabil**

| ID | Item | File | Aksi |
|---|---|---|---|
| M1 | nginx gzip/cache/timeout | template nginx | `gzip on; gzip_types text/css application/javascript application/json image/svg+xml;` + `location /assets/ { expires 1y; add_header Cache-Control "public, immutable"; }` + `proxy_read_timeout 120s` |
| M2 | Pool PG | `db/client.js:20-25` | `max: 10, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000, allowExitOnIdle: true` |
| M3 | `UPLOADS_DIR` absolut | `deploy/env/.env.production.example` | sudah absolut; tambah instruksi `chown` + `mkdir -p` di README |
| M4 | `og-image.jpg` | `apps/web/public/` | gunakan logo resmi `logo-parduli-rasa.png` (1600×1034) sebagai Open Graph/Twitter image |
| M5 | WhatsApp placeholder | `apps/web/src/config/whatsappContacts.js` | dua kontak resmi dengan tautan `wa.me`, ditampilkan pada floating widget dan halaman Kontak |
| M6 | Catch-all 404 route | `App.jsx` | `<Route path="*" element={<Navigate to="/" replace />} />` + halaman NotFound ringan |
| M7 | File sampah root | `escapeCsvValue(row[key])).join('` | hapus (`Remove-Item -LiteralPath`) |
| M8 | Dead middleware | `middleware/requireAuth.js`, `requireRole.js` | Hapus `requireRole.js` + `requireAuth/requireRole` yang tak dipakai; pertahankan `loadRequestAuth` (dipakai `session.js:6`) |
| M9 | Radix duplikat | `package.json` root vs `apps/web/package.json` | Samakan versi (hapus dari root, biarkan workspace) — **uji build** setelahnya |
| M10 | Route duplikat legacy | `student.routes.js:32-54` | Tandai deprecated; hapus setelah FE dipastikan pakai satu varian |
| M11 | `console.warn` auth fallback | `auth.routes.js:80` | Ganti ke structured `[auth]` prefix + `env.isProduction ? nothing : warn` |
| M12 | Legacy doc | `docs/admin.service.legacy-reference.js` | dipertahankan sementara sebagai referensi non-runtime; keputusan penghapusan ditunda agar tidak menghapus artefak migrasi sebelum backup dokumentasi |

**Kriteria lulus:** `lint` 0, `test` 0 fail, `build` hijau, bundle `vendor-react` tetap ±537KB (jangan naik), `verify:*` hijau.

---

# FASE 5 — Verifikasi Berurutan (Gate Akhir)
**Durasi: ±25 menit · Urutan tidak boleh diubah**

| # | Perintah | Syarat lulus | Jika gagal |
|---|---|---|---|
| 5.1 | `npm run lint` | 0 problems | perbaiki, ulang dari 5.1 |
| 5.2 | `npm test` | 0 fail (≥101 test) | audit setup isolasi |
| 5.3 | `npm run verify:modules` | 12/12 | — |
| 5.4 | `npm run verify:architecture` | 11.594 pass | cek boundary baru |
| 5.5 | `npm run build` | exit 0, dist terbentuk | cek import rusak dari M9/M8 |
| 5.6 | `npm run smoke:dev` | `dev smoke (full) passed` | cek port 3311/4173 bebas |
| 5.7 | Uji manual 3 jalur kritis di dev: **daftar (foto 2MB + ijazah 2MB) → halaman payment → upload bukti** | ketiga langkah 2xx/3xx benar | kembali ke 2B |
| 5.8 | Uji `GET /api/v1/payments/:id/status?...` → 302 | Location benar | kembali ke 2D |
| 5.9 | `npm run graphify:update` (AGENTS.md wajib setelah ubah kode) | graph ter-update, commit baru tercatat | — |
| 5.10 | `git add -A && git commit -m "..."` (opsional beberapa commit logis) | `.env` tidak ikut | — |

**Catatan eksekusi:** semua perintah dengan output tak terprediksi (`lint`, `test`, `build`, `smoke`) **wajib byte-capped** — praktik yang sudah saya pakai: ambil 4–6KB pertama + 4KB terakhir.

---

# FASE 6 — Runbook Deploy Hostinger (yang dikoreksi)
**Durasi: ±20 menit menulis + eksekusi di VPS (di luar sesi ini)**

| Langkah | Perintah | Verifikasi |
|---|---|---|
| 6.1 | `sudo apt install nodejs npm nginx postgresql certbot` (Node 20/22 LTS sesuai keputusan) | `node -v` |
| 6.2 | `sudo mkdir -p /var/www/lkp-parduli-rasa/{releases,current}` ; `sudo mkdir -p /var/lib/lkp-parduli-rasa/uploads` | — |
| 6.3 | Upload repo → `releases/<ts>` → symlink `current` | `readlink current` |
| 6.4 | `npm ci` (**tanpa** `--omit=dev`) | `node_modules/.bin/vite` ada |
| 6.5 | Buat `.env` produksi dari `deploy/env/.env.production.example`; isi 9 var wajib | `grep -c` = 9 |
| 6.6 | `sudo -u postgres createdb lkp_parduli_rasa` + user + grant | `psql -c '\dt'` |
| 6.7 | `npm run db:migrate` (0000→0004) | tabel `user`, `students`, `payments` ada |
| 6.8 | **JANGAN** `db:seed` kecuali VPS benar-benar baru; jika perlu: `node src/db/seed.js --force` | konfirmasi manual |
| 6.9 | `npm run build` | `dist/index.html` ada |
| 6.10 | `NODE_ENV=production` **wajib** terset (PM2 `env` atau `.env`); `pm2 start deploy/pm2/ecosystem.config.cjs` | log: `Backend listening on http://127.0.0.1:3001` |
| 6.11 | Pasang nginx (dengan 5 koreksi K1–K5) + `nginx -t` + reload | — |
| 6.12 | `sudo certbot --nginx -d domain` | HTTPS aktif |
| 6.13 | `sudo chown -R www-data:www-data /var/lib/lkp-parduli-rasa/uploads` (user PM2) | `touch` test file berhasil |
| 6.14 | `bash deploy/scripts/post-deploy-checklist.sh` | semua `curl` 2xx |
| 6.15 | Uji jalur kritis browser: daftar → bayar → dashboard | lulus |

## Rollback (siapkan sebelum deploy)
| Skenario | Aksi | Waktu |
|---|---|---|
| Kode regresi | `git reset --hard <tag pre-hardening>` → `pm2 reload` | < 2 menit |
| Env salah | `pm2 stop`, perbaiki `.env`, `pm2 start` | < 3 menit |
| Migrasi merusak | restore `pg_dump` pra-migrasi (buat di langkah 6.7: `pg_dump > /var/backups/...`) | < 10 menit |
| Pembayaran bermasalah | set `MIDTRANS_SERVER_KEY=` kosong → mock mode **hanya jika** `NODE_ENV≠production`; lebih aman: matikan route pembayaran lewat nginx `deny` | < 5 menit |
| Release baru gagal total | `ln -sfn releases/<sebelumnya> current` + `npx serve` tidak perlu, cukup reload nginx | < 1 menit |

---

# Estimasi Total

| Fase | Durasi | File disentuh | Dapat diparalelkan |
|---|---|---|---|
| 0 | 15 mnt | 0 (git) | — |
| 1 | 60–90 mnt | 1 baru | ✅ dengan 2A/2C/2F |
| 2 | 4–6 jam | 12 | 2A, 2C, 2F paralel; 2D→2E serial; 2G setelah 2F |
| 3 | 4–5 jam | 8 | H4,H5 independen; H2,H1 serial di akhir |
| 4 | 3 jam | 12 | hampir semua paralel |
| 5 | 25 mnt | 0 | serial |
| 6 | 20 mnt + VPS | 1 | — |
| **Total** | **≈ 13–16 jam kerja efektif** | ~30 file | |

---

# Risiko Eksekusi & Mitigasi

| Risiko | Dampak | Mitigasi |
|---|---|---|
| 2B tidak berfungsi karena global parser jalan lebih dulu | B1 tidak benar-benar terperbaiki | uji wajib 2B.4 & 2B.5 (harus ≠413 dan =413) |
| 2G mengubah perilaku env di produksi | API gagal start | guard hanya `NODE_ENV !== 'test'`; uji `NODE_ENV=production node -e "import('./apps/api/src/config/env.js')"` |
| H1 rate limit memblokir smoke test | Gate Fase 5 merah | health/landing dikecualikan; uji smoke sebelum & setelah |
| 2E `gross_amount` desimal | notifikasi valid ditolak | normalisasi `Number()` + unit test |
| M9 merusak build | build merah | kerjakan M9 **terakhir** di Fase 4 dan langsung `npm run build` |
| Patch besar dalam 1 commit | rollback sulit | commit per-fase (`fix(security):`, `fix(payment):`, dst.) |

---

# Yang Saya Butuhkan dari Anda untuk Mulai (Act mode)

1. **Cakupan:** (a) hanya Fase 0–1 (laporan), (b) Fase 0–2 (blocker), (c) Fase 0–5 (semua kode), atau (d) semuanya termasuk runbook.
2. **Dua keputusan yang memblokir Fase 2** — (i) `express.json` limit: per-route atau skip-global (saya rekomendasikan skip-global, itu satu-satunya yang benar); (ii) `callbacks.finish`: Opsi 1 (redirect FE) atau Opsi 2 (GET handler + 302, rekomendasi saya).
3. **Target Node di VPS** (20/22/24) — memengaruhi apakah saya boleh pakai `--import`.

Toggle ke **Act mode** dan jawab 3 poin di atas; saya mulai dari Fase 0 → 2A → Fase 0 → Fase 1, lalu lanjut sesuai cakupan.