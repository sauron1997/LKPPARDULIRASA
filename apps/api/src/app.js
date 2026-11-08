import helmet from 'helmet';
import cors from 'cors';
import express from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { toNodeHandler } from 'better-auth/node';
import { env } from './config/env.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { apiLimiter, isRateLimitExemptPath } from './middleware/rateLimit.js';
import { sendError } from './utils/http.js';
import healthRouter from './modules/health/health.routes.js';

/**
 * Endpoint yang menerima payload JSON besar karena file dikirim sebagai
 * dataUrl base64. Base64 menambah ~33% ukuran, sehingga parser default
 * `1mb` selalu menolaknya dengan 413.
 *
 * Contoh: registrasi siswa mengirim 2 foto @2MB -> ~5,4MB setelah base64.
 * Batas 8mb memberi ruang untuk dua file sekaligus plus margin.
 *
 * PENTING: parser ini harus dipilih di level app, bukan per-route.
 * `express.json()` global berjalan sebelum route module ter-mount, jadi
 * menambahkan parser per-route tidak akan pernah aktif (body sudah
 * dikonsumsi). Lihat docs/pre-deploy-evaluation-report.md (B1).
 *
 * Tambahkan prefix baru di sini jika ada endpoint upload baru.
 */
const LARGE_PAYLOAD_PATHS = [
  `${env.apiBasePath}/v1/registrations`,
  `${env.apiBasePath}/v1/media`,
  `${env.apiBasePath}/v1/admin/media`,
  `${env.apiBasePath}/v1/payments`,
  `${env.apiBasePath}/v1/admin/payments`,
  `${env.apiBasePath}/v1/payment-settings`,
  `${env.apiBasePath}/v1/admin/payment-settings`,
  `${env.apiBasePath}/v1/admin/content`,
  `${env.apiBasePath}/v1/admin/classroom`,
  `${env.apiBasePath}/v1/admin/assessments`,
  `${env.apiBasePath}/v1/student/assessments`,
  `${env.apiBasePath}/v1/student/messages`,
  `${env.apiBasePath}/v1/admin/messages`,
];

function isLargePayloadPath(req) {
  const requestPath = String(req.path || '');

  return LARGE_PAYLOAD_PATHS.some(
    (prefix) => requestPath === prefix || requestPath.startsWith(`${prefix}/`),
  );
}

const parseDefaultJsonBody = express.json({ limit: '1mb' });
const parseLargeJsonBody = express.json({ limit: '8mb' });

/**
 * Pilih parser berdasarkan path. Request non-JSON (mis. multipart/form-data)
 * tetap dilewatkan tanpa dikonsumsi, sehingga parser multipart per-route
 * (utils/multipart.js) masih berfungsi.
 */
function jsonBodyParser(req, res, next) {
  const parser = isLargePayloadPath(req) ? parseLargeJsonBody : parseDefaultJsonBody;

  return parser(req, res, next);
}

const defaultRouteModules = [
  {
    basePath: env.apiBasePath,
    importPath: './routes/index.js',
  },
];

function resolveAuthExport(authModule) {
  return authModule?.auth || authModule?.default || null;
}

async function importOptionalModule(importPath) {
  const moduleUrl = new URL(importPath, env.serverRootUrl);

  if (!existsSync(fileURLToPath(moduleUrl))) {
    return null;
  }

  return import(moduleUrl.href);
}

function mountAuthHandler(app, authHandler) {
  app.all(env.authBasePath, authHandler);
  app.all(`${env.authBasePath}/*splat`, authHandler);
}

async function createAuthHandler() {
  const authModule = await importOptionalModule(env.authModulePath);
  const auth = resolveAuthExport(authModule);

  if (auth) {
    return toNodeHandler(auth);
  }

  return function authPlaceholder(req, res) {
    return sendError(res, 501, 'Better Auth is not configured yet.', {
      code: 'AUTH_NOT_CONFIGURED',
      details: `Expected ${env.authModulePath} to export auth or default.`,
    });
  };
}

async function mountRouteModules(app, routeModules) {
  for (const routeModule of routeModules) {
    const loadedModule = await importOptionalModule(routeModule.importPath);

    if (!loadedModule) {
      continue;
    }

    if (typeof loadedModule.registerRoutes === 'function') {
      await loadedModule.registerRoutes(app);
      continue;
    }

    const router = loadedModule.router || loadedModule.default;

    if (typeof router === 'function') {
      app.use(routeModule.basePath, router);
      continue;
    }

    throw new TypeError(
      `Route module ${routeModule.importPath} must export default/router middleware or registerRoutes(app).`,
    );
  }
}

export async function createApp(options = {}) {
  const app = express();
  const routeModules = options.routeModules || defaultRouteModules;
  const authHandler = await createAuthHandler();

  app.disable('x-powered-by');
  app.use(helmet());
  if (env.isProduction) {
    // Respect forwarded protocol/host when running behind Nginx on the VPS.
    app.set('trust proxy', 1);
  }

  app.use(cors({
    origin: env.corsOrigins.length > 0 ? env.corsOrigins : env.clientOrigin,
    credentials: true,
  }));

  // Health, readiness, and diagnostics endpoints
  app.use('/', healthRouter);
  app.use(env.apiBasePath, healthRouter);

  // Jaring pengaman umum. Health/readiness/landing dikecualikan agar
  // monitoring dan halaman depan tidak pernah terkena 429.
  app.use((req, res, next) => (
    isRateLimitExemptPath(req.path) ? next() : apiLimiter(req, res, next)
  ));

  mountAuthHandler(app, authHandler);

  app.use(jsonBodyParser);

  await mountRouteModules(app, routeModules);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export const createExpressApp = createApp;