/**
 * Test regresi Fase 6 — bootstrap admin & guard produksi.
 *
 * Menutup dua masalah yang ditemukan saat menyiapkan runbook deploy:
 *
 *   1. Tidak ada cara membuat admin PERSISTEN di database produksi. Login admin
 *      hanya berjalan lewat fallback in-memory dari `mockData.js`, yang hilang
 *      setiap restart. `scripts/bootstrap-admin.mjs` menutup celah ini.
 *
 *   2. Fallback in-memory masih aktif di produksi. Karena `mockData.js` memuat
 *      password contoh (mis. `siswa123` untuk semua siswa), siapa pun yang tahu
 *      email atau NIS seorang siswa dapat login sebagai siswa tersebut.
 *      `auth.routes.js` kini menolak fallback itu saat `NODE_ENV=production`.
 *
 * Sama seperti test Fase 5, pemeriksaan dilakukan secara statis supaya tidak
 * butuh PostgreSQL untuk dijalankan di CI. Verifikasi terhadap database nyata
 * dilakukan terpisah saat Fase 6 (lihat docs/deploy-runbook-hostinger.md).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const repoFile = (relativePath) => fileURLToPath(
  new URL(`../../../../${relativePath}`, import.meta.url),
);

describe('Fase 6 — guard produksi pada fallback in-memory', () => {
  it('auth.routes menolak fallback in-memory saat produksi', async () => {
    const source = await readFile(
      repoFile('apps/api/src/modules/auth/auth.routes.js'),
      'utf8',
    );

    // Guard harus muncul SEBELUM `authService.authenticate(payload)`, karena
    // baris itulah yang membaca akun contoh dari mockData.js.
    const guardIndex = source.search(/if\s*\(\s*env\.isProduction\s*\)/);
    const fallbackIndex = source.indexOf('authService.authenticate(payload)');

    assert.ok(guardIndex !== -1, 'guard env.isProduction tidak ditemukan di auth.routes.js');
    assert.ok(fallbackIndex !== -1, 'pemanggilan authService.authenticate tidak ditemukan');
    assert.ok(
      guardIndex < fallbackIndex,
      'guard produksi harus berada SEBELUM fallback in-memory, '
      + 'jika tidak, akun contoh tetap dapat dipakai login di produksi',
    );
  });
});

describe('Fase 6 — KRITIS: verifikasi password Better Auth', () => {
  it('handleLogin memeriksa response.ok dari signInEmail', async () => {
    const source = await readFile(
      repoFile('apps/api/src/modules/auth/auth.routes.js'),
      'utf8',
    );

    /**
     * Dengan `asResponse: true`, Better Auth TIDAK melempar error saat password
     * salah — ia mengembalikan `Response` berstatus 401. Tanpa pemeriksaan
     * `response.ok`, blok catch tidak pernah terpicu dan setiap identifier
     * valid dengan password apa pun akan dianggap berhasil login.
     *
     * Ini bukan hipotesis: diuji langsung terhadap PostgreSQL nyata dan
     * terbukti login dengan password salah mengembalikan sesi admin
     * (`permissions: ['*']`).
     */
    assert.ok(
      /if\s*\(\s*!response\.ok\s*\)/.test(source),
      'handleLogin WAJIB memeriksa response.ok setelah signInEmail; '
      + 'tanpa ini terjadi authentication bypass total',
    );
  });

  it('pemeriksaan response.ok berada sebelum ok(res, ...)', async () => {
    const source = await readFile(
      repoFile('apps/api/src/modules/auth/auth.routes.js'),
      'utf8',
    );

    const okCheckIndex = source.search(/if\s*\(\s*!response\.ok\s*\)/);
    // Cari `ok(res, { token: null, ... })` — jalur sukses login.
    const successIndex = source.indexOf('ok(res, { token: null');

    assert.ok(okCheckIndex !== -1, 'pemeriksaan response.ok tidak ditemukan');
    assert.ok(successIndex !== -1, 'jalur sukses login tidak ditemukan');
    assert.ok(
      okCheckIndex < successIndex,
      'pemeriksaan response.ok harus SEBELUM ok(res, ...), '
      + 'jika tidak, respons sukses tetap dikirim meski password salah',
    );
  });

  it('blok catch tidak menelan HttpError yang sudah dilempar', async () => {
    const source = await readFile(
      repoFile('apps/api/src/modules/auth/auth.routes.js'),
      'utf8',
    );

    // Tanpa `if (error instanceof HttpError) throw error;` di dalam catch,
    // HttpError 401 dari pemeriksaan response.ok akan dibungkus ulang — pesan
    // tetap benar tetapi `details` ikut membocorkan pesan internal Better Auth.
    assert.ok(
      /if\s*\(\s*error instanceof HttpError\s*\)\s*throw error;/.test(source),
      'catch harus melempar ulang HttpError agar tidak membungkusnya kembali',
    );
  });
});

describe('Fase 6 — tidak ada kredensial admin di source yang ter-commit', () => {
  it('mockData.js tidak memuat password admin asli', async () => {
    const source = await readFile(
      repoFile('packages/domain/src/mockData.js'),
      'utf8',
    );

    // Password asli tidak ditulis di test ini (agar tidak ikut ter-commit).
    // Yang diperiksa: akun admin memakai placeholder, bukan password literal.
    const adminLines = source
      .split('\n')
      .filter((line) => line.includes("'acc-admin'") || line.includes('id: 1, username'));

    assert.ok(adminLines.length > 0, 'baris akun admin tidak ditemukan di mockData.js');

    adminLines.forEach((line) => {
      assert.ok(
        line.includes('CHANGE_ME_ADMIN_PASSWORD'),
        'akun admin harus memakai placeholder CHANGE_ME_ADMIN_PASSWORD, '
        + `bukan password literal: ${line.trim().slice(0, 80)}`,
      );
    });
  });

  it('mockData.js tidak memuat pola password produksi', async () => {
    const source = await readFile(
      repoFile('packages/domain/src/mockData.js'),
      'utf8',
    );

    // Password siswa contoh memang tetap ada (dipakai dev), tetapi akun admin
    // tidak boleh punya password literal apa pun.
    const adminPasswordLiterals = source
      .split('\n')
      .filter((line) => line.includes("'acc-admin'") || line.includes('id: 1, username'))
      .flatMap((line) => line.match(/password:\s*'([^']*)'/g) || [])
      .filter((match) => !match.includes('CHANGE_ME'));

    assert.deepEqual(
      adminPasswordLiterals,
      [],
      `akun admin tidak boleh memakai password literal:\n${adminPasswordLiterals.join('\n')}`,
    );
  });
});

describe('Fase 6 — script bootstrap admin', () => {
  it('bootstrap-admin.mjs ada dan mengekspor logika inti', async () => {
    const source = await readFile(repoFile('scripts/bootstrap-admin.mjs'), 'utf8');

    assert.ok(
      /export\s+async\s+function\s+bootstrapAdmin/.test(source),
      'bootstrapAdmin harus diekspor agar dapat diuji tanpa terminal interaktif',
    );
  });

  it('bootstrap-admin.mjs tidak memuat password hardcoded', async () => {
    const source = await readFile(repoFile('scripts/bootstrap-admin.mjs'), 'utf8');

    // Password hanya boleh berasal dari prompt tersembunyi, tidak dari literal.
    const literalPasswords = source
      .split('\n')
      .filter((line) => /password\s*[:=]\s*['"][^'"]+['"]/.test(line))
      .filter((line) => !/passwordLabel|password\s*[:=]\s*['"]{2}/.test(line));

    assert.deepEqual(
      literalPasswords,
      [],
      `password tidak boleh hardcoded:\n${literalPasswords.join('\n')}`,
    );
  });

  it('bootstrap-admin.mjs memakai prompt tersembunyi & fail-closed pada non-TTY', async () => {
    const source = await readFile(repoFile('scripts/bootstrap-admin.mjs'), 'utf8');

    assert.ok(
      /stdin\.isTTY/.test(source),
      'harus memeriksa TTY agar password tidak bocor lewat pipe',
    );
    assert.ok(
      /setRawMode\(true\)/.test(source),
      'harus memakai raw mode agar password tidak tampil di layar',
    );
  });

  it('bootstrap-admin.mjs terdaftar sebagai script npm', async () => {
    const pkg = JSON.parse(await readFile(repoFile('package.json'), 'utf8'));

    assert.equal(
      pkg.scripts['auth:bootstrap'],
      'node scripts/bootstrap-admin.mjs',
      'script auth:bootstrap harus terdaftar di package.json',
    );
  });

  it('bootstrap-admin.mjs mendeteksi "dijalankan langsung" seperti seed.js', async () => {
    const source = await readFile(repoFile('scripts/bootstrap-admin.mjs'), 'utf8');

    assert.ok(
      /function\s+isRunDirectly/.test(source),
      'harus memakai isRunDirectly() agar import dari test tidak menjalankan main()',
    );
    assert.ok(
      /fileURLToPath\(import\.meta\.url\)/.test(source),
      'harus memakai fileURLToPath agar perbandingan path benar di Windows',
    );
  });
});