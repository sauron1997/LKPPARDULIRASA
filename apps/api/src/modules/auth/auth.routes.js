import { Router } from 'express';
import { splitSetCookieHeader } from 'better-auth/cookies';
import { fromNodeHeaders } from 'better-auth/node';
import { createAuthService } from './auth.service.js';
import {
  canUseDatabaseAuthPersistence,
  ensurePersistedIdentityLink,
  findPersistedIdentityByIdentifier,
} from './auth.persistence.js';
import { asyncHandler, HttpError, ok } from '../../utils/http.js';
import { auth } from '../../auth/index.js';
import { loadAppSession, requireAppSession } from '../../auth/session.js';
import { authLimiter } from '../../middleware/rateLimit.js';
import { env } from '../../config/env.js';

const authService = createAuthService();

function getSessionToken(req) {
  return req.headers.authorization || req.headers['x-session-token'] || '';
}

function applyResponseHeaders(res, headers) {
  if (!headers) {
    return;
  }

  headers.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie') {
      res.append('set-cookie', splitSetCookieHeader(value));
      return;
    }

    res.setHeader(key, value);
  });
}

async function handleLogin(req, res) {
  const payload = req.body || {};
  const useDatabasePersistence = canUseDatabaseAuthPersistence();

  // Try database persistence first if configured
  if (useDatabasePersistence) {
    try {
      const persistedIdentity = await findPersistedIdentityByIdentifier(payload.identifier);
      if (persistedIdentity) {
        // User exists in database - verify password with Better-Auth
        const signInEmail = persistedIdentity.authUser?.email || persistedIdentity.account?.email;
        if (!signInEmail) {
          throw new HttpError(401, 'Email/NIS/username atau password salah.', {
            code: 'INVALID_CREDENTIALS',
          });
        }

        try {
          const response = await auth.api.signInEmail({
            body: {
              email: signInEmail,
              password: payload?.password,
            },
            headers: fromNodeHeaders(req.headers),
            asResponse: true,
          });

          /**
           * WAJIB: periksa status respons.
           *
           * Dengan `asResponse: true`, Better Auth TIDAK melempar error saat
           * password salah — ia mengembalikan objek `Response` berstatus 401.
           * Blok `catch` di bawah karena itu tidak pernah terpicu, sehingga
           * tanpa pemeriksaan ini siapa pun yang mengirim identifier valid
           * dengan password apa pun akan dianggap berhasil login dan menerima
           * sesi — termasuk sesi admin (`permissions: ['*']`).
           *
           * Terbukti dengan pengujian langsung: `signInEmail` mengembalikan
           * `status=401 ok=false` untuk password salah.
           */
          if (!response.ok) {
            throw new HttpError(401, 'Email/NIS/username atau password salah.', {
              code: 'INVALID_CREDENTIALS',
            });
          }

          applyResponseHeaders(res, response.headers);
          const healedIdentity = await ensurePersistedIdentityLink({
            authUserId: persistedIdentity.authUser?.id || null,
            identifier: payload.identifier,
          }).catch(() => persistedIdentity);
          ok(res, { token: null, user: healedIdentity?.user || persistedIdentity.user });
          return;
        } catch (error) {
          // Better-Auth signInEmail failed - password mismatch
          if (error instanceof HttpError) throw error;
          throw new HttpError(401, 'Email/NIS/username atau password salah.', {
            code: 'INVALID_CREDENTIALS',
            details: error?.message || null,
          });
        }
      }
    } catch (error) {
      // Re-throw HttpError
      if (error instanceof HttpError) throw error;
      // For other DB errors, fall through to in-memory mode
      if (!env.isProduction) {
        console.warn('[auth] Database auth failed; falling back to in-memory:', error?.message);
      }
    }
  }

  /**
   * Guard produksi — fallback in-memory DILARANG.
   *
   * Sampai di sini artinya kredensial tidak terverifikasi lewat database:
   * user tidak ditemukan di `login_identifiers`, atau query database gagal.
   * Tanpa guard ini kode jatuh ke `authService.authenticate()`, yang membaca
   * akun dari `packages/domain/src/mockData.js`. Akun mock itu memuat password
   * contoh (mis. `siswa123` untuk semua siswa) sehingga siapa pun yang tahu
   * identifier seorang siswa — email atau NIS, keduanya bisa ditebak — dapat
   * login sebagai siswa tersebut di produksi.
   *
   * Di produksi `DATABASE_URL` selalu terisi (lihat `validateEnvironment`),
   * jadi jalur database adalah satu-satunya jalur autentikasi yang sah.
   * Admin pertama dibuat lewat `npm run auth:bootstrap`, bukan lewat fallback.
   *
   * Di dev/test guard ini tidak aktif agar akun contoh tetap bisa dipakai.
   */
  if (env.isProduction) {
    throw new HttpError(401, 'Email/NIS/username atau password salah.', {
      code: 'INVALID_CREDENTIALS',
    });
  }

  // In-memory mode: authenticate against seed data
  try {
    const authResult = authService.authenticate(payload);
    const { account, user, token } = authResult;
    const signInEmail = account?.email || user?.email;

    // If database persistence is available, sync the user to Better-Auth
    if (useDatabasePersistence && signInEmail) {
      try {
        // Try to sign up in Better-Auth (ignore if user already exists)
        await auth.api.signUpEmail({
          body: {
            name: user.name,
            email: signInEmail,
            password: payload?.password,
            username: user.role === 'student' && user.nis ? user.nis : user.username || signInEmail,
            role: user.role,
            studentId: user.studentId != null ? String(user.studentId) : undefined,
            nis: user.nis || undefined,
            accountId: user.accountId || account.id,
            courseId: user.courseId != null ? String(user.courseId) : undefined,
            enrollmentId: user.enrollmentId || undefined,
          },
          headers: fromNodeHeaders(req.headers),
        }).catch((err) => {
          // Ignore 400, 409, 422 errors (user exists or validation issues)
          if (![400, 409, 422].includes(err?.statusCode)) {
            if (!env.isProduction) {
              console.warn('[auth] Provisioning warning:', err?.message);
            }
          }
        });
      } catch (provisionError) {
        // Non-critical - user is already authenticated via in-memory
        if (!env.isProduction) {
          console.warn('[auth] Provisioning skipped:', provisionError?.message);
        }
      }
    }

    // Return in-memory session token (already created by authenticate())
    ok(res, { token, user });
    return;
  } catch (error) {
    throw new HttpError(401, 'Email/NIS/username atau password salah.', {
      code: 'INVALID_CREDENTIALS',
      details: error?.message || null,
    });
  }
}

async function handleSession(req, res) {
  ok(res, await loadAppSession(req));
}

async function handleMe(req, res) {
  const session = await loadAppSession(req);
  ok(res, session.user);
}

async function handleLogout(req, res) {
  const token = getSessionToken(req);
  const session = await loadAppSession(req);
  let result = { success: true };

  if (token) {
    result = authService.logout(token);
  }

  if (session.provider === 'better-auth') {
    const response = await auth.api.signOut({
      headers: fromNodeHeaders(req.headers),
      asResponse: true,
    });

    applyResponseHeaders(res, response.headers);
  }

  ok(res, result);
}

export function createAuthRouter() {
  const router = Router();

router.post('/login', authLimiter, asyncHandler(handleLogin));
  router.get('/session', requireAppSession(), asyncHandler(handleSession));
  router.get('/me', requireAppSession(), asyncHandler(handleMe));
  router.post('/logout', requireAppSession(), asyncHandler(handleLogout));

  return router;
}

export function createAuthSessionRouter() {
  const router = Router();

  router.get('/session', requireAppSession(), asyncHandler(handleSession));
  router.get('/me', requireAppSession(), asyncHandler(handleMe));
  router.post('/logout', requireAppSession(), asyncHandler(handleLogout));

  return router;
}

const router = createAuthRouter();
export const authSessionRouter = createAuthSessionRouter();

export default router;