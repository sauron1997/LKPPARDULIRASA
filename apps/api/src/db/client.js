import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { env } from '../config/env.js';
import * as schema from './schema/index.js';

export const isDatabaseConfigured = Boolean(env.databaseUrl);

function resolveSslConfig() {
  if (env.databaseSslMode === 'require') {
    return { rejectUnauthorized: true };
  }

  if (env.databaseSslMode === 'no-verify') {
    return { rejectUnauthorized: false };
  }

  return false;
}

/**
 * Batas per proses, bukan hasil load test VPS: 10 koneksi, idle 30 detik,
 * akuisisi koneksi maksimal 5 detik. Ini bukan timeout eksekusi query.
 * Sesuaikan total (jumlah proses × max) dengan max_connections PostgreSQL.
 * allowExitOnIdle membantu skrip one-shot berhenti tanpa menunggu idle timer.
 */
export const pool = isDatabaseConfigured
  ? new Pool({
    connectionString: env.databaseUrl,
    ssl: resolveSslConfig(),
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    allowExitOnIdle: true,
  })
  : null;

export const db = pool ? drizzle({ client: pool, schema }) : null;

export function requireDb() {
  if (!db) {
    throw new Error('DATABASE_URL is not configured.');
  }

  return db;
}

/**
 * Tutup pool PostgreSQL dengan rapi.
 *
 * Dipanggil saat graceful shutdown (SIGTERM/SIGINT). Tanpa ini, koneksi
 * menggantung sampai server-side timeout dan PostgreSQL menumpuk backend
 * process setiap kali PM2 me-restart aplikasi.
 *
 * Aman dipanggil walau database tidak dikonfigurasi (mode memori).
 */
export async function closeDatabasePool() {
  if (!pool) {
    return;
  }

  await pool.end();
}