module.exports = {
  apps: [
    {
      name: 'lkp-parduli-rasa-api',
      cwd: '/var/www/lkp-parduli-rasa/current',
      script: 'apps/api/src/index.js',
      instances: 1,
      autorestart: true,
      max_restarts: 5,
      time: true,
      // VPS kecil (2 GB) mudah kehabisan memori saat upload base64 besar
      // (registrasi mengirim foto ~5,4 MB sebagai dataUrl). Tanpa batas ini,
      // OOM killer membunuh proses dan seluruh situs mati; dengan batas ini
      // PM2 me-restart hanya aplikasi.
      max_memory_restart: '450M',
      // Gabungkan stdout/stderr ke satu file log agar mudah dibaca.
      merge_logs: true,
      // Beri jeda sebelum restart agar crash-loop tidak membebani CPU.
      restart_delay: 2000,
      // Jangan anggap proses "online" hanya karena sudah start; tunggu listen.
      wait_ready: false,
      kill_timeout: 10000,
      env: {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: '3001',
      },
    },
  ],
};
