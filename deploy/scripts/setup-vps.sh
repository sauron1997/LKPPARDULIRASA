#!/usr/bin/env bash
#
# setup-vps.sh — persiapan server Hostinger VPS untuk LKP Parduli Rasa.
#
# CAKUPAN: HANYA menyiapkan server (paket, user, direktori, database).
# Skrip ini SENGAJA tidak menyentuh kode aplikasi: tidak meng-upload repo,
# tidak menjalankan `npm ci`/`db:migrate`/`build`, tidak mengaktifkan SSL, dan
# tidak menyentuh `.env`. Langkah-langkah itu ada di
# docs/deploy-runbook-hostinger.md karena memerlukan nilai rahasia dan domain
# yang sudah mengarah ke VPS.
#
# Sifat:
#   - Idempotent: aman dijalankan berulang.
#   - `--dry-run` menampilkan rencana tanpa mengubah apa pun.
#   - Meminta konfirmasi sebelum tindakan yang mengubah sistem.
#
# Pemakaian:
#   sudo bash deploy/scripts/setup-vps.sh --dry-run
#   sudo bash deploy/scripts/setup-vps.sh
#   sudo bash deploy/scripts/setup-vps.sh --domain contoh.id --db-name lkp_parduli_rasa
#
set -euo pipefail

# ---------- Konfigurasi bawaan ----------
NODE_MAJOR="22"
APP_USER="${APP_USER:-www-data}"
APP_ROOT="/var/www/lkp-parduli-rasa"
UPLOADS_DIR="/var/lib/lkp-parduli-rasa/uploads"
BACKUP_DIR="/var/backups/lkp-parduli-rasa"
DB_NAME="${DB_NAME:-lkp_parduli_rasa}"
DB_USER="${DB_USER:-lkp_app}"
DOMAIN="${DOMAIN:-}"
DRY_RUN=0

# ---------- Warna ----------
if [ -t 1 ]; then
  C_RESET='\033[0m'; C_OK='\033[0;32m'; C_INFO='\033[0;36m'
  C_WARN='\033[0;33m'; C_ERR='\033[0;31m'; C_HEAD='\033[1;37m'
else
  C_RESET=''; C_OK=''; C_INFO=''; C_WARN=''; C_ERR=''; C_HEAD=''
fi

step()  { printf "\n${C_HEAD}==> %s${C_RESET}\n" "$1"; }
info()  { printf "    ${C_INFO}%s${C_RESET}\n" "$1"; }
ok()    { printf "    ${C_OK}[OK] %s${C_RESET}\n" "$1"; }
warn()  { printf "    ${C_WARN}[!] %s${C_RESET}\n" "$1"; }
die()   { printf "\n${C_ERR}[GAGAL] %s${C_RESET}\n\n" "$1" >&2; exit 1; }

# Jalankan perintah, atau hanya tampilkan bila --dry-run.
run() {
  if [ "$DRY_RUN" -eq 1 ]; then
    printf "    ${C_WARN}[dry-run]${C_RESET} %s\n" "$*"
    return 0
  fi
  "$@"
}

# ---------- Argumen ----------
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --domain)  DOMAIN="${2:-}"; shift ;;
    --db-name) DB_NAME="${2:-}"; shift ;;
    --db-user) DB_USER="${2:-}"; shift ;;
    --app-user) APP_USER="${2:-}"; shift ;;
    -h|--help)
      sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) die "Argumen tidak dikenal: $1" ;;
  esac
  shift
done

# ---------- Pemeriksaan awal ----------
step "Pemeriksaan awal"

if [ "$(id -u)" -ne 0 ] && [ "$DRY_RUN" -eq 0 ]; then
  die "Jalankan dengan sudo: sudo bash $0"
fi

# `OS_RELEASE` dapat di-override agar skrip bisa diuji (mis. di CI) tanpa
# mengubah sistem. Di VPS normal nilainya tetap `/etc/os-release`.
OS_RELEASE="${OS_RELEASE:-/etc/os-release}"

if [ ! -f "$OS_RELEASE" ]; then
  die "$OS_RELEASE tidak ditemukan; skrip ini untuk Ubuntu/Debian."
fi

# shellcheck disable=SC1090
. "$OS_RELEASE"
info "Sistem : ${PRETTY_NAME:-tidak diketahui}"
info "Kernel : $(uname -r)"
info "Domain : ${DOMAIN:-<belum diisi>}"
info "Mode   : $([ "$DRY_RUN" -eq 1 ] && echo 'DRY-RUN (tidak ada perubahan)' || echo 'EKSEKUSI')"

if [ "$DRY_RUN" -eq 1 ]; then
  warn "Tidak ada perubahan yang akan dilakukan."
fi

if [ "$DRY_RUN" -eq 0 ] && [ "${FORCE:-0}" != "1" ]; then
  printf "\n    Skrip ini akan menginstal paket dan membuat database.\n"
  printf "    Lanjutkan? [y/N] "
  read -r answer
  case "$answer" in
    y|Y|yes|YES) ;;
    *) die "Dibatalkan oleh pengguna." ;;
  esac
fi

# ---------- 1. Paket dasar ----------
step "1/7 Memasang paket dasar"

run apt-get update -qq
run apt-get install -y -qq ca-certificates curl gnupg git ufw fail2ban
ok "Paket dasar siap"

# ---------- 2. Node.js ----------
step "2/7 Memasang Node.js ${NODE_MAJOR} LTS (NodeSource)"

# PENTING: `apt install nodejs` di Ubuntu 24.04 memasang Node versi repo
# Ubuntu (18/20), bukan Node 22. Repo NodeSource diperlukan agar versi yang
# terpasang sesuai keputusan proyek.
CURRENT_NODE="$(node -v 2>/dev/null || echo 'none')"

# Perbandingan memakai `case` karena `[ ]` (POSIX test) tidak mendukung glob:
# `[ "$x" = "v22."* ]` membandingkan string literal, bukan mencocokkan pola.
case "$CURRENT_NODE" in
  "v${NODE_MAJOR}."*) NODE_OK=1 ;;
  *) NODE_OK=0 ;;
esac

if [ "$NODE_OK" -eq 1 ]; then
  ok "Node.js sudah versi ${NODE_MAJOR} ($CURRENT_NODE)"
else
  info "Node saat ini: $CURRENT_NODE -> memasang Node ${NODE_MAJOR}"
  run bash -c "curl -fsSL https://deb.nodesource.com/setup_${NODE_MAJOR}.x | bash -"
  run apt-get install -y -qq nodejs
  ok "Node.js ${NODE_MAJOR} terpasang"
fi

if [ "$DRY_RUN" -eq 0 ]; then
  info "node: $(node -v)   npm: $(npm -v)"
fi

run npm install -g pm2
ok "PM2 terpasang"

# ---------- 3. Nginx, PostgreSQL, Certbot ----------
step "3/7 Memasang Nginx, PostgreSQL, Certbot"

run apt-get install -y -qq nginx postgresql postgresql-contrib certbot python3-certbot-nginx
run systemctl enable --now nginx
run systemctl enable --now postgresql
ok "Nginx, PostgreSQL, Certbot siap"

# ---------- 4. Direktori ----------
step "4/7 Menyiapkan direktori aplikasi"

# Catatan: `current` TIDAK dibuat sebagai direktori. Langkah deploy membuatnya
# sebagai symlink (`ln -sfn releases/<ts> current`). Membuat direktori lebih
# dulu membuat symlink gagal atau bersarang.
run mkdir -p "$APP_ROOT/releases"
run mkdir -p "$UPLOADS_DIR"
run mkdir -p "$BACKUP_DIR"

if [ "$DRY_RUN" -eq 0 ]; then
  if id "$APP_USER" >/dev/null 2>&1; then
    chown -R "$APP_USER":"$APP_USER" "$UPLOADS_DIR" "$BACKUP_DIR"
    chmod 750 "$UPLOADS_DIR"
    ok "Kepemilikan uploads -> $APP_USER ($(stat -c '%a' "$UPLOADS_DIR"))"
  else
    warn "User '$APP_USER' tidak ada; lewati chown. Sesuaikan setelah user dibuat."
  fi
fi

info "Struktur:"
info "  $APP_ROOT/releases   (release per deploy)"
info "  $APP_ROOT/current    (symlink, dibuat saat deploy)"
info "  $UPLOADS_DIR         (upload persisten, di luar release)"
info "  $BACKUP_DIR          (dump database)"

# ---------- 5. Database ----------
step "5/7 Menyiapkan PostgreSQL"

if [ "$DRY_RUN" -eq 0 ]; then
  if sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='${DB_USER}'" | grep -q 1; then
    ok "Role '${DB_USER}' sudah ada"
  else
    DB_PASSWORD="$(openssl rand -base64 24 | tr -d '/+=' | cut -c1-24)"
    sudo -u postgres psql -v ON_ERROR_STOP=1 -q \
      -c "CREATE ROLE ${DB_USER} LOGIN PASSWORD '${DB_PASSWORD}';"
    ok "Role '${DB_USER}' dibuat"
    printf "\n"
    printf "    ${C_WARN}=== SIMPAN PASSWORD INI SEKARANG ===${C_RESET}\n"
    printf "    ${C_WARN}DATABASE_URL=postgres://%s:%s@127.0.0.1:5432/%s${C_RESET}\n" \
      "$DB_USER" "$DB_PASSWORD" "$DB_NAME"
    printf "    ${C_WARN}Password tidak ditampilkan lagi.${C_RESET}\n\n"
  fi

  if sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'" | grep -q 1; then
    ok "Database '${DB_NAME}' sudah ada"
  else
    sudo -u postgres createdb -O "$DB_USER" "$DB_NAME"
    ok "Database '${DB_NAME}' dibuat (owner: ${DB_USER})"
  fi

  sudo -u postgres psql -v ON_ERROR_STOP=1 -q -d "$DB_NAME" \
    -c "GRANT ALL ON SCHEMA public TO ${DB_USER};" \
    -c "ALTER SCHEMA public OWNER TO ${DB_USER};"
  ok "Hak akses schema public diberikan"
else
  info "[dry-run] buat role '${DB_USER}' + database '${DB_NAME}'"
fi

# ---------- 6. Firewall ----------
step "6/7 Mengonfigurasi firewall (ufw)"

run ufw allow OpenSSH
run ufw allow 'Nginx Full'
run ufw --force enable
ok "ufw aktif (SSH + Nginx; port 3001 tidak dibuka ke publik)"

# ---------- 7. Ringkasan ----------
step "7/7 Ringkasan"

printf "\n"
info "Terpasang:"
if [ "$DRY_RUN" -eq 0 ]; then
  printf "    node   : %s\n" "$(node -v)"
  printf "    npm    : %s\n" "$(npm -v)"
  printf "    pm2    : %s\n" "$(pm2 -v 2>/dev/null || echo 'terpasang')"
  printf "    nginx  : %s\n" "$(nginx -v 2>&1 | cut -d/ -f2)"
  printf "    psql   : %s\n" "$(psql --version | awk '{print $3}')"
fi

printf "\n"
info "Langkah selanjutnya (lihat docs/deploy-runbook-hostinger.md):"
info "  1. Upload repo ke $APP_ROOT/releases/<timestamp>"
info "  2. ln -sfn releases/<timestamp> $APP_ROOT/current"
info "  3. npm ci  (TANPA --omit=dev)"
info "  4. Isi .env produksi (8 variabel wajib)"
info "  5. npm run db:migrate   (JANGAN db:seed)"
info "  6. npm run auth:bootstrap   (membuat admin pertama)"
info "  7. npm run build"
info "  8. pm2 start deploy/pm2/ecosystem.config.cjs && pm2 save && pm2 startup"
info "  9. Pasang nginx + certbot -d <domain> -d www.<domain>"

printf "\n"
ok "Setup server selesai."
printf "\n"