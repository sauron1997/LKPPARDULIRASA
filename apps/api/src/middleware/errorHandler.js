import { env } from '../config/env.js';
import { HttpError, sendError } from '../utils/http.js';

function getDefaultMessage(status) {
  if (status >= 500) {
    return 'Internal server error.';
  }

  if (status === 404) {
    return 'Resource not found.';
  }

  if (status === 401) {
    return 'Authentication required.';
  }

  if (status === 403) {
    return 'Access denied.';
  }

  return 'Request failed.';
}

function normalizeStatus(status) {
  return Number.isInteger(status) && status >= 400 && status < 600 ? status : 500;
}

/**
 * Body parser Express melempar error dengan `status`/`statusCode` 413 dan
 * `type: 'entity.too.large'` saat payload melewati limit. Tanpa pemetaan ini,
 * klien menerima 500 generik dan tidak tahu bahwa file-nya terlalu besar.
 */
function resolveBodyParserError(error) {
  const type = String(error?.type || '');
  const status = error?.status || error?.statusCode;

  if (type === 'entity.too.large' || status === 413) {
    return {
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Ukuran data yang dikirim terlalu besar. Perkecil file lalu coba lagi.',
    };
  }

  if (type === 'entity.parse.failed' || status === 400) {
    return {
      status: 400,
      code: 'INVALID_JSON_BODY',
      message: 'Format data yang dikirim tidak valid.',
    };
  }

  return null;
}

export function notFoundHandler(req, res, next) {
  next(new HttpError(404, `Route ${req.method} ${req.originalUrl} was not found.`, {
    code: 'NOT_FOUND',
  }));
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    next(error);
    return;
  }

  const parserError = resolveBodyParserError(error);

  if (parserError) {
    sendError(res, parserError.status, parserError.message, {
      code: parserError.code,
    });
    return;
  }

  const status = normalizeStatus(error?.status || error?.statusCode);
  const message = error?.message || getDefaultMessage(status);
  const code = error?.code || (status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'REQUEST_ERROR');
  const details = error?.details ?? (!env.isProduction && error?.cause ? String(error.cause) : undefined);

  sendError(res, status, message, {
    code,
    details: env.isProduction ? undefined : details,
  });
}
