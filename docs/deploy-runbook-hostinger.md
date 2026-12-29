# Runbook Deploy — Hostinger VPS

> Panduan deploy LKP Parduli Rasa ke Hostinger VPS (Ubuntu 24.04 + Nginx +
> PM2 + PostgreSQL). Setiap langkah punya perintah **verifikasi**; jangan
> lanjut ke langkah berikutnya sebelum verifikasinya lolos.
>
> Dokumen ini **menggantikan** langkah-langkah deploy di
> `docs/deployment-workflow.md` (FASE 6). Perbedaan penting ada di
> [Koreksi](#koreksi-terhadap-runbook-lama) di bagian akhir.

Topologi: frontend Vite (static) diserve Nginx; backend Express di
`127.0.0.1:3001`; Nginx me-reverse-proxy `/api`, `/api/auth`, `/health`;
PostgreSQL lokal di VPS yang sama.

---

## Ringkasan 15 Langkah

| # | Langkah | Perintah inti | Verifikasi |
|---|---|---|---|
| 1 | Siapkan server | `setup-vps.sh` | `node -v` → v22.x |
| 2 | Upload repo | `rsync`/`git` → `releases/<ts>` | `ls releases/` |
| 3 | Aktifkan release | `ln -sfn releases/<ts> current` | `readlink current` |
| 4 | Instal dependensi | `npm ci` (**tanpa** `--omit=dev`) | `node_modules/.bin/vite` ada |
| 5 | Isi `.env` produksi | 8 variabel wajib | `grep -c` → 8 |
| 6 | Migrasi database | `npm run db:migrate` | 32 tabel |
| 7 | **Bootstrap admin** | `npm run auth:bootstrap` | login admin berhasil |
| 8 | Build frontend | `npm run build` | `dist/index.html` ada |
| 9 | Jalankan PM2 | `pm2 start ...` | log `Backend listening` |
| 10 | Pasang Nginx | copy + `nginx -t` | `curl -I` 301 |
| 11 | Aktifkan SSL | `certbot -d X -d www.X` | HTTPS 200 |
| 12 | Cek permission uploads | `chown` ke user PM2 | `touch` berhasil |
| 13 | Checklist pasca-deploy | `post-deploy-checklist.sh` | semua PASS |
| 14 | Uji jalur kritis browser | daftar → bayar → dashboard | lulus |
| 15 | Latihan rollback | `ln -sfn` release lama | < 1 menit |

---

## Prasyarat

- VPS Hostinger Ubuntu 24.04 (RAM ≥ 2 GB disarankan)
- Akses SSH dengan user yang bisa `sudo`
- Domain sudah mengarah ke IP VPS (A record + `www` CNAME/A)
- Repo lokal dalam keadaan bersih: `git status` → nothing to commit

---

## Langkah 1 — Siapkan Server

```bash
# Di VPS
sudo bash deploy/scripts/setup-vps.sh --dry-run    # lihat rencana dulu
sudo bash deploy/scripts/setup-vps.sh --domain domain-anda
```

Skrip memasang: paket dasar, **Node 22 (NodeSource)**, PM2, Nginx,
PostgreSQL, Certbot; membuat direktori aplikasi; membuat role + database; dan
mengaktifkan ufw.

Skrip **tidak** menyentuh kode aplikasi dan **tidak** membuat `.env`.

> **Simpan password database yang dicetak skrip.** Password dibuat acak dan
> hanya ditampilkan sekali.

**Verifikasi:**

```bash
node -v            # harap: v22.x
npm -v
pm2 -v
nginx -v
psql --version
sudo -u postgres psql -c '\l' | grep lkp_parduli_rasa
ls -ld /var/lib/lkp-parduli-rasa/uploads
```

---

## Langkah 2 — Upload Repo

Upload ke folder release ber-timestamp, **bukan** langsung ke `current`.

```bash
# Dari komputer lokal
TS=$(date +%Y%m%d-%H%M%S)
rsync -avz --exclude node_modules --exclude .git --exclude apps/web/dist \
  ./ user@VPS_IP:/var/www/lkp-parduli-rasa/releases/$TS/
```

Alternatif via git:

```bash
# Di VPS
cd /var/www/lkp-parduli-rasa/releases
git clone <repo-url> $TS && cd $TS
```

**Verifikasi:**

```bash
ls -1 /var/www/lkp-parduli-rasa/releases/
```

---

## Langkah 3 — Aktifkan Release

```bash
cd /var/www/lkp-parduli-rasa
ln -sfn releases/$TS current
```

**Verifikasi:**

```bash
readlink -f current     # harap menunjuk ke releases/<ts>
```

> `current` adalah **symlink**, bukan direktori. Jangan `mkdir current`.

---

## Langkah 4 — Instal Dependensi

```bash
cd /var/www/lkp-parduli-rasa/current
npm ci          # TANPA --omit=dev
```

**Mengapa tanpa `--omit=dev`:** `vite` (build), `eslint` (lint), dan
`drizzle-kit` (migrasi) ada di `devDependencies` tetapi **dibutuhkan** saat
deploy. `npm ci --omit=dev` membuat langkah 6 dan 8 gagal dengan
`vite: not found`.

**Verifikasi:**

```bash
test -x node_modules/.bin/vite && echo "vite OK"
test -x node_modules/.bin/drizzle-kit && echo "drizzle-kit OK"
```

---

## Langkah 5 — Isi `.env` Produksi

```bash
cd /var/www/lkp-parduli-rasa/current
cp deploy/env/.env.production.example .env
nano .env
```

**8 variabel WAJIB** (backend menolak start bila ada yang kosong/placeholder):

1. `CLIENT_ORIGIN`
2. `CORS_ORIGINS`
3. `BETTER_AUTH_URL`
4. `BETTER_AUTH_SECRET`
5. `DATABASE_URL`
6. `UPLOADS_DIR`
7. `MIDTRANS_SERVER_KEY`
8. `WEBHOOK_BASE_URL`

Buat secret:

```bash
openssl rand -hex 32
```

**Verifikasi:**

```bash
# Harus 8, dan tidak ada nilai placeholder tersisa
grep -cE '^(CLIENT_ORIGIN|CORS_ORIGINS|BETTER_AUTH_URL|BETTER_AUTH_SECRET|DATABASE_URL|UPLOADS_DIR|MIDTRANS_SERVER_KEY|WEBHOOK_BASE_URL)=.+' .env
grep -nE 'domain-anda|replace-with|your-midtrans|ganti-password' .env   # harap kosong
chmod 600 .env
```

---

## Langkah 6 — Migrasi Database

```bash
cd /var/www/lkp-parduli-rasa/current
npm run db:migrate
```

> **JANGAN jalankan `npm run db:seed` di produksi.** Seed melakukan
> `TRUNCATE ... RESTART IDENTITY CASCADE` — menghapus **seluruh** data. Sejak
> hardening, seed menolak berjalan saat `NODE_ENV=production` kecuali diberi
> `--force` eksplisit.

Backup dulu bila database sudah berisi data:

```bash
sudo -u postgres pg_dump lkp_parduli_rasa | gzip \
  > /var/backups/lkp-parduli-rasa/pre-migrate-$(date +%Y%m%d-%H%M%S).sql.gz
```

**Verifikasi:**

```bash
sudo -u postgres psql -d lkp_parduli_rasa -c '\dt' | wc -l    # harap ~32 tabel
sudo -u postgres psql -d lkp_parduli_rasa -c "SELECT count(*) FROM \"user\";"
```

---

## Langkah 7 — Bootstrap Admin (WAJIB, langkah baru)

Tanpa langkah ini, akun admin tidak ada di database. Sebelum hardening, login
admin hanya berjalan lewat fallback in-memory dari `mockData.js` yang hilang
setiap restart — dan fallback itu kini **dilarang di produksi**.

```bash
cd /var/www/lkp-parduli-rasa/current
NODE_ENV=production npm run auth:bootstrap
```

Skrip meminta email, username, dan password secara interaktif. **Password tidak
pernah ditulis ke file, log, atau argumen perintah.**

> **Penting:** jalankan langsung di terminal VPS. Skrip **menolak** berjalan
> lewat pipe/redirect (non-TTY) supaya password tidak bocor ke riwayat shell
> atau log CI.

Untuk mengganti password admin yang sudah ada:

```bash
NODE_ENV=production npm run auth:bootstrap -- --reset-password
```

**Verifikasi:**

```bash
sudo -u postgres psql -d lkp_parduli_rasa -c \
  "SELECT u.email, u.role, p.permissions FROM \"user\" u JOIN user_profiles p ON p.auth_user_id = u.id;"
```

Harap melihat tepat satu baris dengan `role = admin` dan
`permissions = ["*"]`.

---

## Langkah 8 — Build Frontend

```bash
cd /var/www/lkp-parduli-rasa/current
npm run build
```

**Verifikasi:**

```bash
test -f apps/web/dist/index.html && echo "build OK"
```

> Build memakai `VITE_*` dari `.env`. Jalankan **setelah** langkah 5.

---

## Langkah 9 — Jalankan PM2

```bash
cd /var/www/lkp-parduli-rasa/current
pm2 start deploy/pm2/ecosystem.config.cjs
pm2 save
pm2 startup            # ikuti perintah yang dicetak
```

**Verifikasi:**

```bash
pm2 status
pm2 logs lkp-parduli-rasa-api --lines 20
```

Harap melihat: `Backend listening on http://127.0.0.1:3001`.

Bila muncul `Invalid production environment:` — perbaiki `.env` (langkah 5),
lalu `pm2 restart lkp-parduli-rasa-api`.

```bash
curl -s http://127.0.0.1:3001/health
curl -s http://127.0.0.1:3001/ready
```

---

## Langkah 10 — Pasang Nginx

```bash
sudo cp deploy/nginx/lkp-parduli-rasa.conf.example \
        /etc/nginx/sites-available/lkp-parduli-rasa
# Ganti 'domain-anda' dengan domain asli, mis. pardulirasa.id:
sudo sed -i 's/domain-anda/pardulirasa.id/g' /etc/nginx/sites-available/lkp-parduli-rasa
sudo ln -sfn /etc/nginx/sites-available/lkp-parduli-rasa \
             /etc/nginx/sites-enabled/lkp-parduli-rasa
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
```

Config sudah memuat yang wajib:

- `client_max_body_size 8m` — registrasi mengirim foto base64 (~5,4 MB);
  default 1 MB membuat setiap pendaftaran gagal 413 sebelum sampai Express
- `style-src` + `font-src` untuk Google Fonts
- `gzip`, cache `/assets/`, `proxy_read_timeout 120s`

**Verifikasi:**

```bash
curl -I http://127.0.0.1/
curl -s http://127.0.0.1/api/health
```

---

## Langkah 11 — Aktifkan SSL

```bash
sudo certbot --nginx -d domain-anda -d www.domain-anda
```

> **Wajib menyertakan `-d www.domain-anda`.** Nginx config memakai
> `server_name domain-anda www.domain-anda`. Tanpa `www`, pengunjung
> `www.domain-anda` mendapat peringatan sertifikat.

**Verifikasi:**

```bash
curl -I https://domain-anda/
curl -I https://www.domain-anda/
curl -s https://domain-anda/api/health
sudo certbot renew --dry-run
```

---

## Langkah 12 — Cek Permission Uploads

Direktori upload **harus** dimiliki oleh user yang menjalankan PM2.

```bash
# Lihat user PM2
pm2 info lkp-parduli-rasa-api | grep -i 'username\|exec cwd'
```

Samakan kepemilikan (ganti `www-data` bila PM2 dijalankan user lain):

```bash
sudo chown -R www-data:www-data /var/lib/lkp-parduli-rasa/uploads
sudo chmod 750 /var/lib/lkp-parduli-rasa/uploads
```

**Verifikasi:**

```bash
sudo -u www-data touch /var/lib/lkp-parduli-rasa/uploads/.write-test \
  && echo "uploads writable" \
  && sudo rm -f /var/lib/lkp-parduli-rasa/uploads/.write-test
```

> **Jangan** `chown` ke user yang berbeda dari user PM2. Proses backend akan
> gagal menulis file upload sehingga pendaftaran siswa error.

---

## Langkah 13 — Checklist Pasca-Deploy

```bash
bash deploy/scripts/post-deploy-checklist.sh https://domain-anda
```

Skrip memeriksa: runtime, PM2, `/health`, `/ready`, `/api/health`, artefak
build, endpoint publik, SPA fallback, dan dua pemeriksaan keamanan
(`/auth/me` harus 401 tanpa token; login kredensial salah harus 401).

Harap diakhiri `Smoke check complete — semua pemeriksaan lulus.`

---

## Langkah 14 — Uji Jalur Kritis di Browser

1. Buka `https://domain-anda` → landing tampil, logo & font termuat
2. Daftar siswa baru (foto + ijazah) → **tidak boleh 413**
3. Lanjut ke halaman pembayaran → upload bukti bayar → sukses
4. Login sebagai admin → verifikasi pembayaran
5. Login sebagai siswa → dashboard tampil
6. Refresh langsung ke route non-root (mis. `/masuk`) → **tidak 404**

---

## Langkah 15 — Latihan Rollback

Latih **sebelum** dibutuhkan.

| Skenario | Aksi | Waktu |
|---|---|---|
| Kode regresi | `ln -sfn releases/<sebelumnya> current` → `pm2 reload lkp-parduli-rasa-api` | < 1 menit |
| Env salah | perbaiki `.env` → `pm2 restart lkp-parduli-rasa-api` | < 2 menit |
| Migrasi merusak | restore `pg_dump` dari `/var/backups/lkp-parduli-rasa/` | < 10 menit |
| Pembayaran bermasalah | hentikan route pembayaran di Nginx (`deny`) — **jangan** matikan `MIDTRANS_SERVER_KEY` di produksi | < 5 menit |
| Server penuh | `pm2 logs` + `df -h` + `free -m`; restart bila perlu | < 5 menit |

**Verifikasi rollback:**

```bash
readlink -f /var/www/lkp-parduli-rasa/current
pm2 reload lkp-parduli-rasa-api
bash deploy/scripts/post-deploy-checklist.sh https://domain-anda
```

---

## Koreksi terhadap Runbook Lama

Delapan koreksi, semuanya terverifikasi dari kode/dokumen:

| # | Runbook lama | Masalah | Sekarang |
|---|---|---|---|
| K1 | `chown www-data` (langkah 6.13) vs `$USER` (deploy/README) | Dua dokumen bertentangan; bila salah, upload siswa gagal | Langkah 12: samakan dengan user PM2, diverifikasi `touch` |
| K2 | `sudo apt install nodejs npm` | Ubuntu 24.04 memasang Node 18/20, bukan 22 | Langkah 1: NodeSource (`setup-vps.sh`) |
| K3 | `post-deploy-checklist.sh` pakai `set -eu` + `curl -f` pada `/auth/me` | `/me` mengembalikan 401 → `set -e` menghentikan skrip → deploy sehat tampak gagal | Skrip ditulis ulang: tanpa `-e`, laporan PASS/FAIL per pemeriksaan |
| K4 | "isi 9 var wajib" | Sebenarnya **8** variabel unik (`UPLOADS_DIR` dihitung 2×) | Langkah 5: 8 variabel, dengan `grep -c` |
| K5 | `mkdir -p .../{releases,current}` | `current` harus symlink, bukan direktori | Langkah 3: `ln -sfn` (tanpa `mkdir current`) |
| K6 | `certbot --nginx -d domain` | SSL `www` tidak aktif | Langkah 11: `-d domain -d www.domain` |
| K7 | Tidak ada bootstrap admin | Login admin hanya lewat fallback in-memory yang hilang saat restart | Langkah 7: `npm run auth:bootstrap` |
| K8 | Kredensial admin ada di source ter-commit | `mockData.js` memuat password admin asli | Diganti `CHANGE_ME_ADMIN_PASSWORD`; guard produksi menolak fallback in-memory |

### Bug produksi yang ditemukan saat menyiapkan runbook ini

1. **Authentication bypass (KRITIS).** `auth.routes.js` tidak memeriksa
   `response.ok` dari `signInEmail` yang dipanggil dengan `asResponse: true`.
   Better Auth mengembalikan `Response` 401 saat password salah (bukan
   melempar error), sehingga blok `catch` tidak pernah terpicu dan **login
   dengan password apa pun berhasil** — termasuk sesi admin
   (`permissions: ['*']`). Diverifikasi langsung terhadap PostgreSQL nyata.
2. **Proses crash saat koneksi DB putus.** `pg` pool tanpa listener `'error'`
   membuat Node mematikan seluruh proses (`Connection terminated
   unexpectedly`) saat PostgreSQL restart atau koneksi idle diputus.
3. **Fallback in-memory aktif di produksi.** Password contoh `siswa123`
   (semua siswa) dapat dipakai login di produksi. Kini dilarang saat
   `NODE_ENV=production`.

Semuanya punya test regresi di
`apps/api/tests/integration/phase6-bootstrap-admin.test.mjs`.

---

## Catatan Operasional

- **`db:seed` dilarang di produksi.** `TRUNCATE ... CASCADE` menghapus seluruh
  data. Hanya untuk VPS yang benar-benar kosong, dan sadar risikonya.
- **`UPLOADS_DIR` wajib absolut dan di luar folder release**, agar file upload
  tidak hilang saat deploy berikutnya.
- **Port 3001 tidak dibuka ke publik.** Nginx yang meneruskan dari
  `127.0.0.1:3001`. Jangan tambahkan `ufw allow 3001`.
- **`MIDTRANS_SERVER_KEY` kosong = Mock Mode.** Backend menolak start di
  produksi bila kosong, jadi mode ini tidak bisa aktif tidak sengaja.
- **Password admin tidak ada di repo.** Buat/ganti hanya lewat
  `npm run auth:bootstrap`.
- Setelah mengubah kode: `npm run graphify:update`.