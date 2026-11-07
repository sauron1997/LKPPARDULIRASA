/**
 * Test regresi untuk hardening HTTP pra-deploy.
 *
 * Mengunci perilaku yang sebelumnya rusak (lihat
 * docs/pre-deploy-evaluation-report.md):
 *   - B1: batas body parser (upload vs non-upload)
 *   - B3: callback Midtrans via GET harus redirect, bukan 404
 *   - PDP: /api/v1/public/students tidak boleh publik
 *
 * Test ini menjalankan app HTTP sungguhan di port acak, sehingga memverifikasi
 * urutan middleware (parser global berjalan sebelum route module) — hal yang
 * tidak bisa ditangkap oleh unit test service.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../src/app.js';

let server;
let baseUrl;

before(async () => {
  const app = await createApp();
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server?.close();
});

/** Body JSON valid berukuran mendekati `bytes`, meniru dataUrl base64. */
function jsonBodyOfSize(bytes) {
  return JSON.stringify({ name: 'uji', padding: 'A'.repeat(Math.max(0, bytes - 32)) });
}

async function postJson(path, bytes) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: jsonBodyOfSize(bytes),
  });
}

describe('B1 — batas ukuran body', () => {
  it('menerima payload 3MB di endpoint upload (bukan 413)', async () => {
    const res = await postJson('/api/v1/registrations', 3 * 1024 * 1024);

    assert.notEqual(
      res.status,
      413,
      'registrasi mengirim ~5,4MB base64; 3MB harus lolos parser',
    );
  });

  it('menolak payload 9MB dengan 413 PAYLOAD_TOO_LARGE', async () => {
    const res = await postJson('/api/v1/registrations', 9 * 1024 * 1024);

    assert.equal(res.status, 413);
    const payload = await res.json();
    assert.equal(payload.error.code, 'PAYLOAD_TOO_LARGE');
  });

  it('tetap membatasi endpoint non-upload pada 1MB', async () => {
    const res = await postJson('/api/v1/public/contact-messages', 3 * 1024 * 1024);

    assert.equal(res.status, 413, 'batas ketat harus tetap berlaku di luar path upload');
  });
});

describe('B3 — callback Midtrans via GET', () => {
  it('redirect 302, bukan 404', async () => {
    const res = await fetch(`${baseUrl}/api/v1/payments/pay-2026-001/status`, {
      redirect: 'manual',
    });

    assert.equal(res.status, 302, 'Midtrans membuka finish URL dengan GET');
    assert.ok(res.headers.get('location'), 'harus menyertakan Location');
  });

  it('meneruskan enrollment_id dari query ke redirect', async () => {
    const res = await fetch(
      `${baseUrl}/api/v1/payments/pay-2026-001/status?enrollment_id=enr-2026-001`,
      { redirect: 'manual' },
    );

    assert.equal(res.status, 302);
    assert.match(res.headers.get('location') || '', /enr-2026-001/);
  });
});

describe('PDP — data siswa tidak publik', () => {
  it('menolak /api/v1/public/students tanpa login', async () => {
    const res = await fetch(`${baseUrl}/api/v1/public/students`);

    assert.equal(res.status, 401);
    const payload = await res.json();
    assert.equal(payload.error.code, 'UNAUTHORIZED');
  });

  it('tetap menyajikan landing page tanpa login', async () => {
    const res = await fetch(`${baseUrl}/api/v1/public/landing`);

    assert.equal(res.status, 200);
  });
});