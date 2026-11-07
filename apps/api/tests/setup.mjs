/**
 * Isolasi environment untuk test suite.
 *
 * Dimuat lewat `--import` SEBELUM file test mana pun, sehingga setiap modul
 * yang di-import oleh test melihat environment yang sudah bersih.
 *
 * Kenapa ini perlu:
 *   `src/config/env.js` memuat `dotenv/config`, yang membaca ulang file `.env`
 *   milik developer. Di Windows, men-set variabel ke string kosong MENGHAPUS
 *   variabel tersebut dari proses, sehingga `dotenv` menganggapnya belum ada
 *   dan me-reinject nilai asli dari `.env`.
 *
 *   Akibatnya test yang seharusnya berjalan di mode memori malah menyentuh
 *   PostgreSQL nyata dan gagal dengan ECONNREFUSED 127.0.0.1:5432
 *   (lihat docs/pre-deploy-evaluation-report.md, B7b).
 *
 * Dengan menetapkan NODE_ENV=test di sini, `config/env.js` melewati dotenv
 * sepenuhnya dan test selalu hermetis — tidak peduli isi `.env` lokal.
 */

process.env.NODE_ENV = 'test';

// Pastikan test tidak pernah menyentuh layanan eksternal.
delete process.env.DATABASE_URL;
delete process.env.MIDTRANS_SERVER_KEY;
delete process.env.MIDTRANS_CLIENT_KEY;

// Nonaktifkan mode produksi agar validasi ketat tidak dijalankan.
process.env.MIDTRANS_IS_PRODUCTION = 'false';