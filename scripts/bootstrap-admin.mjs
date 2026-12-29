/**
 * Bootstrap admin produksi — `npm run auth:bootstrap`.
 *
 * Kenapa script ini ada
 * ---------------------
 * Sebelum ini tidak ada satu pun cara membuat akun admin yang PERSISTEN di
 * database produksi:
 *
 *   - `npm run db:seed` DILARANG di produksi (melakukan `TRUNCATE ... CASCADE`).
 *   - `scripts/update-admin.mjs` hanya menulis ulang password plaintext di
 *     `mockData.js`, dan tidak ikut ter-deploy (di-gitignore + path Windows).
 *   - Login admin karenanya hanya berjalan lewat fallback in-memory dari
 *     `mockData.js`, yang hilang setiap `pm2 restart`.
 *
 * Script ini menulis admin ke tabel `user`, `user_profiles`, dan
 * `login_identifiers` sehingga admin bertahan lintas restart dan terverifikasi
 * lewat Better Auth (`auth.api.signInEmail`) seperti user lain.
 *
 * Password TIDAK PERNAH ditulis ke file, log, atau argumen perintah. Nilainya
 * diminta secara interaktif dan disembunyikan saat diketik.
 *
 * Sifat:
 *   - Idempotent: aman dijalankan berulang. Jika admin sudah ada, script
 *     berhenti dengan pesan jelas (tanpa mengubah apa pun) kecuali diberi
 *     `--reset-password`, yang mengganti password admin yang ada.
 *   - Fail-closed: menolak berjalan tanpa `DATABASE_URL`.
 *
 * Pemakaian:
 *   NODE_ENV=production npm run auth:bootstrap
 *   NODE_ENV=production npm run auth:bootstrap -- --reset-password
 *
 * Logika inti diekspor (`bootstrapAdmin`) agar dapat diuji tanpa terminal
 * interaktif. Pola deteksi "dijalankan langsung" mengikuti `src/db/seed.js`.
 */
import readline from 'node:readline';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, or } from 'drizzle-orm';
import { normalizeLoginIdentifier } from '@lkp-parduli-rasa/domain/domain-relations';
import { auth } from '../apps/api/src/auth/index.js';
import { env } from '../apps/api/src/config/env.js';
import { db } from '../apps/api/src/db/client.js';
import {
  authUsers,
  authAccounts,
  loginIdentifiers,
  userProfiles,
} from '../apps/api/src/db/schema/index.js';

export const MIN_PASSWORD_LENGTH = 8;
const USERNAME_PATTERN = /^[a-zA-Z0-9_.-]+$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function fail(message) {
  console.error(`\n  GAGAL: ${message}\n`);
  process.exitCode = 1;
}

function info(message) {
  console.log(`  ${message}`);
}

/**
 * Tanya jawaban biasa (terlihat saat diketik).
 *
 * Menolak bila stdin berakhir (EOF) sebelum jawaban diterima. Tanpa ini,
 * menjalankan script dengan stdin kosong (`node script.mjs < /dev/null`) akan
 * membuat promise menggantung, event loop kosong, dan Node keluar dengan
 * exit code 0 — tampak sukses padahal tidak ada admin yang dibuat.
 */
function prompt(question) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve, reject) => {
    let answered = false;

    rl.question(question, (answer) => {
      answered = true;
      rl.close();
      resolve(String(answer || '').trim());
    });

    rl.on('close', () => {
      if (!answered) {
        reject(new Error(
          'Input berakhir sebelum jawaban diterima.\n'
          + '  Jalankan script ini secara interaktif di terminal.',
        ));
      }
    });
  });
}

/**
 * Tanya password tanpa menampilkannya di layar.
 *
 * Memakai raw mode + `keypress` agar karakter tidak di-echo. Bila stdin bukan
 * TTY (mis. dijalankan lewat pipe), input tersembunyi tidak mungkin dan script
 * menolak supaya password tidak bocor ke riwayat shell atau log CI.
 */
function promptHidden(question) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;

    if (!stdin.isTTY) {
      reject(new Error(
        'Input tersembunyi membutuhkan terminal interaktif (TTY).\n'
        + '  Jalankan script ini langsung di terminal VPS, bukan lewat pipe.',
      ));
      return;
    }

    stdout.write(question);
    readline.emitKeypressEvents(stdin);
    stdin.setRawMode(true);
    stdin.resume();

    let value = '';

    const finish = (result, error) => {
      stdin.removeListener('keypress', onKeypress);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
      if (error) reject(error);
      else resolve(result);
    };

    const onKeypress = (str, key = {}) => {
      if (key.ctrl && key.name === 'c') {
        finish(null, new Error('Dibatalkan oleh pengguna.'));
        return;
      }

      if (key.name === 'return' || key.name === 'enter') {
        finish(value);
        return;
      }

      if (key.name === 'backspace') {
        value = value.slice(0, -1);
        return;
      }

      if (str && !key.ctrl && !key.meta) {
        value += str;
      }
    };

    stdin.on('keypress', onKeypress);
  });
}

/**
 * Cari user yang sudah memakai email atau username tersebut.
 */
async function findExistingUser(email, username) {
  const normalizedUsername = normalizeLoginIdentifier(username);
  const rows = await db
    .select()
    .from(authUsers)
    .where(or(
      eq(authUsers.email, email),
      eq(authUsers.username, username),
      eq(authUsers.username, normalizedUsername),
    ))
    .limit(1);

  return rows[0] || null;
}

/**
 * Pastikan user ini lengkap sebagai admin: role, profil, dan identifier login.
 * Dipisah agar bisa dipakai untuk membuat admin baru maupun memperbaiki admin
 * yang sudah ada tetapi profilnya belum lengkap (healing).
 */
async function ensureAdminRecords(authUserId, email, username) {
  const now = new Date();
  const normalizedEmail = normalizeLoginIdentifier(email);
  const normalizedUsername = normalizeLoginIdentifier(username);

  await db.transaction(async (tx) => {
    await tx
      .update(authUsers)
      .set({
        role: 'admin',
        accountId: 'acc-admin',
        username,
        updatedAt: now,
      })
      .where(eq(authUsers.id, authUserId));

    const [existingProfile] = await tx
      .select()
      .from(userProfiles)
      .where(eq(userProfiles.authUserId, authUserId))
      .limit(1);

    if (existingProfile) {
      await tx
        .update(userProfiles)
        .set({
          role: 'admin',
          status: 'active',
          displayName: existingProfile.displayName || 'Administrator',
          permissions: ['*'],
          updatedAt: now,
        })
        .where(eq(userProfiles.authUserId, authUserId));
    } else {
      await tx.insert(userProfiles).values({
        authUserId,
        role: 'admin',
        status: 'active',
        studentId: null,
        displayName: 'Administrator',
        permissions: ['*'],
        createdAt: now,
        updatedAt: now,
      });
    }

    // `login_identifiers.identifier` punya unique index, jadi duplikat harus
    // dibuang sebelum insert (email == username bila keduanya sama).
    const candidates = [
      { id: `${authUserId}:email`, type: 'email', identifier: normalizedEmail },
      { id: `${authUserId}:username`, type: 'username', identifier: normalizedUsername },
    ].filter((item) => item.identifier);

    const seen = new Set();
    const uniqueIdentifiers = candidates.filter((item) => {
      if (seen.has(item.identifier)) return false;
      seen.add(item.identifier);
      return true;
    });

    // Hapus identifier lama milik user ini agar aman dijalankan ulang, lalu
    // sisipkan ulang. Tidak menyentuh identifier milik user lain.
    await tx.delete(loginIdentifiers).where(eq(loginIdentifiers.authUserId, authUserId));

    if (uniqueIdentifiers.length > 0) {
      await tx.insert(loginIdentifiers).values(uniqueIdentifiers.map((item) => ({
        id: item.id,
        authUserId,
        identifier: item.identifier,
        type: item.type,
        createdAt: now,
        updatedAt: now,
      })));
    }
  });
}

/**
 * Buat user Better Auth baru (hash password + baris `account`).
 */
async function createAuthUser({ email, username, password }) {
  await auth.api.signUpEmail({
    body: {
      name: 'Administrator',
      email,
      password,
      username,
      role: 'admin',
    },
    headers: new Headers({
      origin: env.clientOrigin,
      referer: env.clientOrigin,
    }),
  });

  const [created] = await db
    .select()
    .from(authUsers)
    .where(eq(authUsers.email, email))
    .limit(1);

  if (!created) {
    throw new Error(`User ${email} tidak ditemukan setelah signUpEmail.`);
  }

  return created;
}

/**
 * Ganti password admin yang sudah ada.
 *
 * `auth.api.setPassword` menyasar sesi yang sedang aktif, jadi tidak cocok
 * untuk script. Cara yang benar adalah menghapus baris `account` lalu membuat
 * ulang lewat `signUpEmail` — tetapi email sudah terpakai sehingga sign-up akan
 * ditolak. Karena itu di sini password ditulis langsung memakai `hashPassword`
 * dari Better Auth, memakai algoritma yang sama seperti sign-up.
 */
async function resetPassword(authUserId, newPassword) {
  const { hashPassword } = await import('better-auth/crypto');
  const hashed = await hashPassword(newPassword);
  const now = new Date();

  const updated = await db
    .update(authAccounts)
    .set({ password: hashed, updatedAt: now })
    .where(eq(authAccounts.userId, authUserId))
    .returning({ id: authAccounts.id });

  if (updated.length === 0) {
    throw new Error(
      'Baris kredensial (account) untuk user ini tidak ditemukan, '
      + 'sehingga password tidak bisa diganti.',
    );
  }
}

export function isValidEmail(value) {
  return EMAIL_PATTERN.test(String(value || ''));
}

export function isValidUsername(value) {
  return USERNAME_PATTERN.test(String(value || ''));
}

/**
 * Logika inti tanpa prompt — dipakai `main()` dan test.
 *
 * Mengembalikan `{ status }` dengan nilai:
 *   - `'created'`        : admin baru dibuat
 *   - `'password-reset'` : password admin yang ada diganti
 *   - `'exists'`         : admin sudah ada, tidak ada perubahan
 */
export async function bootstrapAdmin({ email, username, password, resetPassword: shouldReset = false }) {
  if (!env.databaseUrl || !db) {
    throw new Error('DATABASE_URL tidak terkonfigurasi.');
  }

  if (!isValidEmail(email)) {
    throw new Error(`Format email tidak valid: ${email}`);
  }

  if (!isValidUsername(username)) {
    throw new Error('Username hanya boleh berisi huruf, angka, titik, garis bawah, dan tanda hubung.');
  }

  if (String(password || '').length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Password minimal ${MIN_PASSWORD_LENGTH} karakter.`);
  }

  const existing = await findExistingUser(email, username);

  if (existing && !shouldReset) {
    return { status: 'exists', userId: existing.id, email: existing.email };
  }

  if (existing && shouldReset) {
    await resetPassword(existing.id, password);
    await ensureAdminRecords(existing.id, existing.email, existing.username || username);
    return { status: 'password-reset', userId: existing.id, email: existing.email };
  }

  const created = await createAuthUser({ email, username, password });
  await ensureAdminRecords(created.id, email, username);
  return { status: 'created', userId: created.id, email };
}

async function main() {
  const resetRequested = process.argv.includes('--reset-password');

  console.log('\n=== Bootstrap Admin — LKP Parduli Rasa ===\n');

  if (!env.databaseUrl) {
    fail('DATABASE_URL tidak terkonfigurasi. Isi .env produksi terlebih dahulu.');
    return;
  }

  if (!db) {
    fail('Koneksi database tidak tersedia.');
    return;
  }

  info(`Database : ${env.databaseUrl.replace(/:[^:@/]+@/, ':***@')}`);
  info(`Mode     : ${env.isProduction ? 'production' : 'development'}`);
  console.log('');

  if (!env.isProduction) {
    info('PERINGATAN: NODE_ENV bukan "production". Script ini biasanya '
      + 'dijalankan dengan NODE_ENV=production.');
    console.log('');
  }

  const email = await prompt('  Email admin       : ');
  const username = await prompt('  Username admin    : ');

  if (!isValidEmail(email)) {
    fail(`Format email tidak valid: ${email}`);
    return;
  }

  if (!isValidUsername(username)) {
    fail('Username hanya boleh berisi huruf, angka, titik, garis bawah, dan tanda hubung.');
    return;
  }

  const existing = await findExistingUser(email, username);

  if (existing && !resetRequested) {
    console.log('');
    info(`User "${existing.email}" sudah ada. Tidak ada perubahan yang dilakukan.`);
    info('Untuk mengganti password admin tersebut, jalankan ulang dengan:');
    info('  npm run auth:bootstrap -- --reset-password');
    console.log('');
    return;
  }

  const passwordLabel = (resetRequested && existing) ? 'Password baru     ' : 'Password admin    ';
  const password = await promptHidden(`  ${passwordLabel}: `);
  const confirmation = await promptHidden('  Ulangi password   : ');

  if (password !== confirmation) {
    fail('Password tidak sama. Tidak ada perubahan yang dilakukan.');
    return;
  }

  const result = await bootstrapAdmin({
    email,
    username,
    password,
    resetPassword: resetRequested && Boolean(existing),
  });

  console.log('');

  if (result.status === 'created') {
    info(`Admin dibuat: ${result.email}`);
    info(`  auth user id : ${result.userId}`);
    info('  role         : admin');
    info('  permissions  : *');
  } else if (result.status === 'password-reset') {
    info(`Password admin berhasil diganti: ${result.email}`);
  } else {
    info(`User "${result.email}" sudah ada. Tidak ada perubahan.`);
  }

  console.log('');
  info('Selesai. Verifikasi dengan login di aplikasi memakai email/username di atas.');
  console.log('');
}

/**
 * Deteksi "dijalankan langsung" — pola sama seperti `src/db/seed.js`.
 * `fileURLToPath` dipakai karena `import.meta.url` berbentuk URL-encoded di
 * Windows sedangkan `process.argv[1]` memakai path native.
 */
function isRunDirectly() {
  const scriptPath = process.argv[1];
  if (!scriptPath) return false;
  return resolve(scriptPath) === resolve(fileURLToPath(import.meta.url));
}

if (isRunDirectly()) {
  main()
    .catch((error) => {
      fail(error?.message || String(error));
    })
    .finally(async () => {
      // `allowExitOnIdle` sudah diset di pool, tetapi menutup eksplisit membuat
      // script one-shot berhenti segera tanpa menunggu idle timer.
      await db?.$client?.end?.().catch(() => {});
    });
}