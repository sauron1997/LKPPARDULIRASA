import { env } from './env.js';

export const paymentConfig = Object.freeze({
  isProduction: env.isProduction,
  midtransServerKey: env.midtransServerKey,
  midtransClientKey: env.midtransClientKey,
  isMockMode: env.paymentMockMode,
  snapBaseUrl: env.midtransIsProduction
    ? 'https://app.midtrans.com/snap/v1'
    : 'https://app.sandbox.midtrans.com/snap/v1',
  /**
   * Base URL Core API Midtrans untuk pengecekan status transaksi.
   * BERBEDA dari snapBaseUrl:
   *   - host  : `api.` bukan `app.`
   *   - path  : `/v2` bukan `/snap/v1`
   *   - param : order_id (bukan transaction_id)
   * Endpoint benar: GET {apiBaseUrl}/{order_id}/status
   */
  apiBaseUrl: env.midtransIsProduction
    ? 'https://api.midtrans.com/v2'
    : 'https://api.sandbox.midtrans.com/v2',
  webhookBaseUrl: env.webhookBaseUrl || `${env.clientOrigin}/api`,
  paymentPrefix: 'pay',
  paymentExpiryMinutes: 60,
  merchantName: env.appName,
});
