import { env } from './config/env.js';
import { startServer } from './server.js';
import { closeDatabasePool } from './db/client.js';

// Note: production env validation is handled automatically by config/env.js on import.

/**
 * Graceful shutdown.
 *
 * Tanpa ini, `pm2 reload` / `pm2 restart` memutus koneksi yang sedang
 * berjalan secara paksa: request yang sedang memproses pembayaran bisa
 * terputus di tengah transaksi database, dan koneksi PostgreSQL menggantung
 * sampai timeout.
 *
 * Urutan: berhenti menerima koneksi baru -> tunggu request aktif selesai ->
 * tutup pool database -> keluar. Batas waktu 10 detik mencegah proses
 * menggantung selamanya bila ada request yang macet.
 */
const SHUTDOWN_TIMEOUT_MS = 10_000;
let isShuttingDown = false;

async function shutdown(signal, server) {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;
  console.log(`${signal} diterima, menghentikan server dengan rapi...`);

  const forceExit = setTimeout(() => {
    console.error(
      `Shutdown melebihi ${SHUTDOWN_TIMEOUT_MS}ms, keluar paksa.`,
    );
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);

  // Jangan biarkan timer ini menahan proses tetap hidup.
  forceExit.unref();

  try {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });

    await closeDatabasePool();

    clearTimeout(forceExit);
    console.log('Shutdown selesai.');
    process.exit(0);
  } catch (error) {
    console.error('Shutdown gagal:', error);
    process.exit(1);
  }
}

try {
  const { url, server } = await startServer();
  console.log(`Backend listening on ${url}`);

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM', server);
  });
  process.on('SIGINT', () => {
    void shutdown('SIGINT', server);
  });
} catch (error) {
  const host = env.host === '0.0.0.0' ? 'localhost' : env.host;
  console.error(`Failed to start backend server on http://${host}:${env.port}.`);

  if (error?.code === 'EADDRINUSE') {
    console.error(
      `Port ${env.port} is already in use. Start the app once with \`npm run dev\` from the repo root, or run \`npm run dev:api\` only when the root dev command is not already running.`,
    );
    console.error(`Stop the existing process on port ${env.port}, then try again.`);
  }

  console.error(error);
  process.exitCode = 1;
}
