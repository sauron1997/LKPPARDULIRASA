# Hostinger VPS Deploy

> **Runbook lengkap ada di
> [docs/deploy-runbook-hostinger.md](/D:/DATA%20FERRY%20PENTING/LKP%20Parduli%20Rasa/docs/deploy-runbook-hostinger.md).**
> Dokumen itu memuat 15 langkah dengan verifikasi per langkah, dan sudah
> mengoreksi 8 kesalahan pada versi lama (termasuk langkah bootstrap admin yang
> sebelumnya tidak ada). File ini hanya ringkasan.

Deploy target untuk repo ini adalah `Ubuntu 24.04 + Nginx + PM2 + PostgreSQL` dengan topologi same-origin:

- frontend Vite static diserve oleh `Nginx`
- backend Express berjalan di `127.0.0.1:3001`
- `Nginx` me-reverse-proxy `/api`, `/api/auth`, dan `/health`
- `PostgreSQL` berjalan lokal di VPS

## Prasyarat

- VPS Hostinger Ubuntu 24.04
- Domain sudah mengarah ke VPS
- Paket terpasang: `node`, `npm`, `nginx`, `postgresql`, `pm2`, `certbot`
- Build lokal sudah hijau: `npm run build`

## Struktur Direktori Rekomendasi

- release app: `/var/www/lkp-parduli-rasa/current`
- frontend build: `/var/www/lkp-parduli-rasa/current/apps/web/dist`
- upload persisten: `/var/lib/lkp-parduli-rasa/uploads`
- backup: `/var/backups/lkp-parduli-rasa`

## Env Produksi

Salin [deploy/env/.env.production.example](/D:/DATA%20FERRY%20PENTING/LKP%20Parduli%20Rasa/deploy/env/.env.production.example) menjadi file `.env` di folder release, lalu isi nilai sebenarnya.

Catatan:

- `VITE_API_BASE_URL` dikosongkan untuk same-origin production.
- `DATABASE_SSL_MODE=disable` cocok untuk PostgreSQL lokal di VPS yang sama.
- `BETTER_AUTH_URL` harus memakai origin HTTPS final, misalnya `https://domain-anda/api/auth`.

### Uploads persisten

Buat direktori upload sebelum PM2 dijalankan dan berikan kepemilikan ke user
yang **sama** dengan user yang menjalankan PM2. `UPLOADS_DIR` wajib berupa path
absolut:

```bash
sudo mkdir -p /var/lib/lkp-parduli-rasa/uploads
sudo chown -R www-data:www-data /var/lib/lkp-parduli-rasa/uploads
sudo chmod 750 /var/lib/lkp-parduli-rasa/uploads
```

> **Penting:** `www-data` di atas hanyalah contoh. Ganti dengan user yang
> benar-benar menjalankan PM2 di server Anda (mis. `$USER`, atau user khusus
> seperti `lkp`). Cek dengan:
>
> ```bash
> pm2 info lkp-parduli-rasa-api | grep -i username
> ```
>
> Kepemilikan yang **salah** membuat proses backend tidak bisa menulis file
> upload, sehingga pendaftaran siswa gagal. Verifikasi dengan:
>
> ```bash
> sudo -u www-data touch /var/lib/lkp-parduli-rasa/uploads/.write-test \
>   && echo "writable" && sudo rm -f /var/lib/lkp-parduli-rasa/uploads/.write-test
> ```

Jangan menyimpan upload di dalam folder release karena release baru dapat
mengganti atau menghapus file saat deploy berikutnya.

## Urutan Deploy

1. Siapkan server: `sudo bash deploy/scripts/setup-vps.sh --domain domain-anda`
2. Upload source repo ke `releases/<timestamp>`, lalu
   `ln -sfn releases/<timestamp> current` (dari dalam `/var/www/lkp-parduli-rasa`).
   `current` adalah **symlink**, bukan direktori.
3. Jalankan `npm ci` — **tanpa** `--omit=dev`.
   `vite`, `eslint`, dan `drizzle-kit` ada di `devDependencies` tetapi
   dibutuhkan oleh `npm run build` dan `npm run db:migrate`. Menjalankan
   `npm ci --omit=dev` akan membuat build gagal dengan `vite: not found`.
4. Siapkan file `.env` produksi (8 variabel wajib).
5. Jalankan `npm run db:migrate`.
   **JANGAN** menjalankan `npm run db:seed` di produksi — script itu melakukan
   `TRUNCATE ... RESTART IDENTITY CASCADE` yang menghapus seluruh data. Sejak
   hardening, seed menolak berjalan saat `NODE_ENV=production` kecuali diberi
   flag eksplisit `--force`.
6. **Buat admin pertama:** `NODE_ENV=production npm run auth:bootstrap`.
   Tanpa ini tidak ada admin di database. Jalankan langsung di terminal VPS
   (skrip menolak berjalan lewat pipe agar password tidak bocor).
7. Jalankan `npm run build`.
8. Start backend dengan PM2 memakai [deploy/pm2/ecosystem.config.cjs](/D:/DATA%20FERRY%20PENTING/LKP%20Parduli%20Rasa/deploy/pm2/ecosystem.config.cjs) yang menjalankan `apps/api/src/index.js`.
9. Pasang konfigurasi Nginx dari [deploy/nginx/lkp-parduli-rasa.conf.example](/D:/DATA%20FERRY%20PENTING/LKP%20Parduli%20Rasa/deploy/nginx/lkp-parduli-rasa.conf.example).
10. Aktifkan SSL dengan Certbot — **sertakan `-d www.domain-anda`**:
    `sudo certbot --nginx -d domain-anda -d www.domain-anda`.
11. Jalankan smoke check dari [deploy/scripts/post-deploy-checklist.sh](/D:/DATA%20FERRY%20PENTING/LKP%20Parduli%20Rasa/deploy/scripts/post-deploy-checklist.sh).

## Konfigurasi Nginx

Template Nginx ini mengasumsikan:

- `root` menunjuk ke folder `apps/web/dist`
- route SPA menggunakan `try_files $uri $uri/ /index.html`
- backend private di `127.0.0.1:3001`

Tambahan wajib yang sudah ada di template:

- `client_max_body_size 8m` — registrasi siswa mengirim foto sebagai dataUrl
  base64 (~5,4MB). Tanpa ini Nginx menolak dengan 413 sebelum sampai Express.
- `style-src` + `font-src` mengizinkan Google Fonts (`fonts.googleapis.com`
  dan `fonts.gstatic.com`).
- `gzip`, cache `/assets/`, dan `proxy_read_timeout 120s`.

Setelah menyalin config:

```bash
sudo nginx -t
sudo systemctl reload nginx
```

## PM2

Start backend:

```bash
pm2 start deploy/pm2/ecosystem.config.cjs
pm2 save
pm2 startup
```

## Smoke Check

Verifikasi minimum:

- `curl http://127.0.0.1:3001/health`
- `curl http://127.0.0.1:3001/api/health`
- `curl -I https://domain-anda/`
- `curl https://domain-anda/api/health`
- refresh langsung ke route SPA non-root tidak menghasilkan 404

## Catatan Risiko

- Repo ini masih punya pekerjaan lanjutan untuk persistence bisnis penuh; artefak deploy ini menyiapkan jalur VPS, bukan menyelesaikan seluruh hardening aplikasi.
- Attachment/file upload butuh storage durable yang konsisten dengan `UPLOADS_DIR`.
