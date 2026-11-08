/**
 * Test regresi Fase 3 (H1–H5).
 *
 * Mengunci perilaku yang sebelumnya tidak ada / salah:
 *   - H1: rate limiting ada, dan health/landing dikecualikan
 *   - H2: session punya TTL dan yang kedaluwarsa ditolak
 *   - H5: /ready benar-benar memeriksa database
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../src/app.js';
import { createAuthService } from '../../src/modules/auth/auth.service.js';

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

describe('H5 — /ready memeriksa database', () => {
  it('melaporkan status database di runtime', async () => {
    const res = await fetch(`${baseUrl}/ready`);
    const body = await res.json();

    assert.ok(
      ['reachable', 'unreachable'].includes(body.runtime.database),
      'runtime.database harus menyatakan keterjangkauan DB',
    );
  });

  it('/health tetap 200 (liveness tidak bergantung DB)', async () => {
    const res = await fetch(`${baseUrl}/health`);

    assert.equal(res.status, 200);
  });
});

describe('H1 — rate limiting', () => {
  it('tidak membatasi /health', async () => {
    for (let i = 0; i < 40; i += 1) {
      const res = await fetch(`${baseUrl}/health`);
      assert.notEqual(res.status, 429, `429 pada percobaan ke-${i + 1}`);
    }
  });

  it('tidak membatasi /api/v1/public/landing', async () => {
    for (let i = 0; i < 40; i += 1) {
      const res = await fetch(`${baseUrl}/api/v1/public/landing`);
      assert.notEqual(res.status, 429, `429 pada percobaan ke-${i + 1}`);
    }
  });

  it('membatasi login setelah 10 percobaan', async () => {
    let limited = null;

    for (let i = 0; i < 15; i += 1) {
      const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'tidak-ada@test.com', password: 'salah' }),
      });

      if (res.status === 429) {
        limited = await res.json();
        break;
      }
    }

    assert.ok(limited, 'login harus dibatasi setelah 10 percobaan');
    assert.equal(limited.error.code, 'TOO_MANY_AUTH_ATTEMPTS');
  });
});

describe('H2 — session TTL', () => {
  function buildServiceWithAccount() {
    const service = createAuthService();
    const { repositories } = service.getContext();

    repositories.accounts.insert({
      id: 'acc-ttl',
      username: 'ttl@test.com',
      loginId: 'ttl@test.com',
      password: 'rahasia',
      role: 'student',
      name: 'Uji TTL',
      email: 'ttl@test.com',
      status: 'active',
      createdAt: new Date().toISOString(),
    });

    return service;
  }

  it('mengembalikan expiresAt saat login', () => {
    const service = buildServiceWithAccount();
    const result = service.authenticate({
      identifier: 'ttl@test.com',
      password: 'rahasia',
    });

    assert.ok(result.expiresAt, 'login harus mengembalikan expiresAt');
    assert.ok(Date.parse(result.expiresAt) > Date.now(), 'expiresAt harus di masa depan');
  });

  it('menolak session yang sudah kedaluwarsa', () => {
    const service = buildServiceWithAccount();
    const { token } = service.authenticate({
      identifier: 'ttl@test.com',
      password: 'rahasia',
    });

    assert.ok(service.validateSession(token), 'session baru harus valid');

    const { repositories } = service.getContext();
    const session = repositories.sessions.raw().find((item) => item.token === token);
    session.expiresAt = new Date(Date.now() - 1000).toISOString();

    assert.equal(service.validateSession(token), null, 'session kedaluwarsa harus ditolak');
  });

  it('menolak session lama yang tidak punya expiresAt', () => {
    const service = buildServiceWithAccount();
    const { token } = service.authenticate({
      identifier: 'ttl@test.com',
      password: 'rahasia',
    });

    const { repositories } = service.getContext();
    const session = repositories.sessions.raw().find((item) => item.token === token);
    delete session.expiresAt;

    assert.equal(
      service.validateSession(token),
      null,
      'token tanpa expiresAt tidak boleh berlaku selamanya',
    );
  });
});