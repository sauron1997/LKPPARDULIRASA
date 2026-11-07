# Pre-Deploy Hardening — State File

> File ini adalah **working state** untuk sesi hardening pra-deploy Hostinger.
> Tujuannya: konteks kritis selamat dari context compaction.
> Aman untuk di-commit (tidak memuat secret).

Terakhir diperbarui: sesi hardening, **Fase 0 & Fase 1 SELESAI**.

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
- [ ] Fase 2 — Patch blocker (2A .gitignore ✅, 2B–2G belum)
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

`Out-File -Encoding utf8` di PS 5.1 menyisipkan BOM ke pesan commit. Gunakan:
```powershell
[System.IO.File]::WriteAllText($path, $msg, (New-Object System.Text.UTF8Encoding($false)))
```

- Perintah dengan output tak terprediksi **wajib byte-capped**.
- Setelah mengubah kode: `npm run graphify:update` (aturan AGENTS.md).
- Gate akhir Fase 5 (urutan tetap): lint → test → verify:modules →
  verify:architecture → build → smoke:dev → uji jalur kritis.
- Jangan pernah jalankan `db:seed` di database produksi.