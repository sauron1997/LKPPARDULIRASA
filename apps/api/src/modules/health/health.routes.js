/**
 * Health & Readiness Routes — Phase 10.
 * Provides operational visibility endpoints.
 */

import { Router } from 'express';
import { sql } from 'drizzle-orm';
import { env, validateEnvironment } from '../../config/env.js';
import { isDatabaseConfigured } from '../../repositories/index.js';
import { db } from '../../db/client.js';

const router = Router();
const startedAt = new Date().toISOString();

const DB_PING_TIMEOUT_MS = 2000;

/**
 * Ping database dengan batas waktu.
 *
 * Sebelumnya `/ready` selalu mengembalikan 200 (`const ready = true`), sehingga
 * load balancer dan monitoring mengira aplikasi sehat padahal semua query
 * gagal. Sekarang kesiapan benar-benar diukur.
 *
 * @returns {Promise<{ok: boolean, reason?: string}>}
 */
async function pingDatabase() {
  if (!isDatabaseConfigured || !db) {
    // Mode memori: tidak ada dependensi eksternal yang perlu diperiksa.
    return { ok: true };
  }

  let timer;

  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`ping melebihi ${DB_PING_TIMEOUT_MS}ms`)),
        DB_PING_TIMEOUT_MS,
      );
    });

    await Promise.race([db.execute(sql`select 1`), timeout]);

    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error?.message || String(error) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * GET /health
 * Liveness probe — always responds quickly.
 * Returns basic app status for load balancers and monitoring.
 */
router.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: Math.floor(process.uptime()),
    startedAt,
  });
});

/**
 * GET /ready
 * Readiness probe — checks if the app is ready to serve traffic.
 * Verifies runtime mode and dependency availability.
 */
router.get('/ready', async (req, res) => {
  const runtime = {
    mode: isDatabaseConfigured ? 'database' : 'memory',
    databaseConfigured: isDatabaseConfigured,
    paymentMode: env.paymentMockMode ? 'mock' : 'live',
    environment: env.nodeEnv,
  };

  const envCheck = validateEnvironment({ strict: false });
  const database = await pingDatabase();

  const ready = database.ok;

  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not_ready',
    timestamp: new Date().toISOString(),
    runtime: {
      ...runtime,
      database: database.ok ? 'reachable' : 'unreachable',
    },
    config: {
      valid: envCheck.valid,
      mode: envCheck.mode,
      errorCount: envCheck.errors.length,
    },
    // Detail kegagalan hanya di luar produksi agar tidak membocorkan
    // informasi infrastruktur ke publik.
    ...(ready || env.isProduction ? {} : { reason: database.reason }),
  });
});

/**
 * GET /diagnostics
 * Extended runtime info (non-sensitive). Useful for admin debugging.
 */
router.get('/diagnostics', (_req, res) => {
  const envCheck = validateEnvironment({ strict: env.isProduction });

  res.json({
    app: env.appName,
    version: process.env.npm_package_version || '0.0.0',
    node: process.version,
    environment: env.nodeEnv,
    startedAt,
    uptime: Math.floor(process.uptime()),
    runtime: {
      mode: isDatabaseConfigured ? 'database' : 'memory',
      databaseConfigured: isDatabaseConfigured,
      paymentMode: env.paymentMockMode ? 'mock' : 'live',
    },
    config: {
      valid: envCheck.valid,
      mode: envCheck.mode,
      errors: env.isProduction ? envCheck.errors : envCheck.errors.slice(0, 3),
    },
    memory: {
      rss: Math.round(process.memoryUsage().rss / 1024 / 1024) + ' MB',
      heapUsed: Math.round(process.memoryUsage().heapUsed / 1024 / 1024) + ' MB',
    },
  });
});

export default router;
