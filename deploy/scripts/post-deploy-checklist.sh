#!/usr/bin/env bash
#
# post-deploy-checklist.sh — verifikasi pasca-deploy LKP Parduli Rasa.
#
# Jalankan di VPS setelah PM2 dan Nginx aktif:
#   bash deploy/scripts/post-deploy-checklist.sh
#   bash deploy/scripts/post-deploy-checklist.sh https://domain-anda
#
set -uo pipefail

# CATATAN PENTING soal `set -e`:
# Versi sebelumnya memakai `set -eu` DAN `curl -f` pada `/api/v1/auth/me`.
# Endpoint itu memang mengembalikan 401 tanpa token, `curl -f` menganggapnya
# error, dan `set -e` menghentikan skrip SEBELUM mencetak ringkasan — sehingga
# deploy yang sehat tampak gagal. Karena itu `-e` tidak dipakai di sini dan
# setiap pemeriksaan melaporkan PASS/FAIL sendiri.

BACKEND="${BACKEND:-http://127.0.0.1:3001}"
PUBLIC_URL="${1:-}"
APP_ROOT="${APP_ROOT:-/var/www/lkp-parduli-rasa/current}"

PASS=0
FAIL=0

if [ -t 1 ]; then
  C_OK='\033[0;32m'; C_ERR='\033[0;31m'; C_INFO='\033[0;36m'; C_RESET='\033[0m'
else
  C_OK=''; C_ERR=''; C_INFO=''; C_RESET=''
fi

pass() { printf "  ${C_OK}PASS${C_RESET}  %s\n" "$1"; PASS=$((PASS + 1)); }
fail() { printf "  ${C_ERR}FAIL${C_RESET}  %s\n" "$1"; FAIL=$((FAIL + 1)); }
head() { printf "\n${C_INFO}== %s ==${C_RESET}\n" "$1"; }

# Ambil HTTP status tanpa `-f` (agar 4xx tidak dianggap kegagalan skrip).
http_code() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$1" 2>/dev/null || echo '000'
}

expect_code() {
  local label="$1" url="$2" expected="$3"
  local code
  code="$(http_code "$url")"
  if [ "$code" = "$expected" ]; then
    pass "$label (HTTP $code)"
  else
    fail "$label (harap HTTP $expected, dapat $code)"
  fi
}

printf "\n=== Post-Deploy Checklist — LKP Parduli Rasa ===\n"
printf "Backend : %s\n" "$BACKEND"
[ -n "$PUBLIC_URL" ] && printf "Publik  : %s\n" "$PUBLIC_URL"

head "Runtime"
if command -v node >/dev/null 2>&1; then
  pass "node $(node -v)"
else
  fail "node tidak ditemukan"
fi

if command -v pm2 >/dev/null 2>&1; then
  pm2 describe lkp-parduli-rasa-api >/dev/null 2>&1 \
    && pass "PM2 process 'lkp-parduli-rasa-api' terdaftar" \
    || fail "PM2 process 'lkp-parduli-rasa-api' tidak ditemukan"
else
  fail "pm2 tidak ditemukan"
fi

head "Backend lokal"
expect_code "health"  "$BACKEND/health" 200
expect_code "ready"   "$BACKEND/ready"  200

# `/api/health` adalah alias yang dipakai Nginx.
expect_code "api/health" "$BACKEND/api/health" 200

head "Frontend build"
if [ -f "$APP_ROOT/apps/web/dist/index.html" ]; then
  pass "dist/index.html ada"
else
  fail "dist/index.html tidak ada di $APP_ROOT/apps/web/dist"
fi

head "Endpoint publik"
landing_code="$(http_code "$BACKEND/api/v1/public/landing")"
if [ "$landing_code" = "200" ]; then
  pass "public/landing (HTTP 200)"
else
  fail "public/landing (harap 200, dapat $landing_code)"
fi

# `/api/v1/auth/me` WAJIB 401 tanpa token. Ini memverifikasi bahwa autentikasi
# benar-benar menolak permintaan anonim — sekaligus mengonfirmasi bahwa guard
# produksi (fallback in-memory dilarang) aktif.
me_code="$(http_code "$BACKEND/api/v1/auth/me")"
if [ "$me_code" = "401" ]; then
  pass "auth/me menolak tanpa token (HTTP 401)"
else
  fail "auth/me harus 401 tanpa token, dapat $me_code (PERIKSA KEAMANAN)"
fi

# Buktikan bahwa login dengan password salah DITOLAK. Ini menangkap regresi
# authentication bypass (Better Auth mengembalikan Response 401, bukan throw).
login_body='{"identifier":"__nonexistent__","password":"__wrong__"}'
login_code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 \
  -X POST "$BACKEND/api/v1/auth/login" \
  -H 'Content-Type: application/json' \
  -d "$login_body" 2>/dev/null || echo '000')"
if [ "$login_code" = "401" ]; then
  pass "login kredensial salah ditolak (HTTP 401)"
else
  fail "login kredensial salah harus 401, dapat $login_code (PERIKSA KEAMANAN)"
fi

if [ -n "$PUBLIC_URL" ]; then
  head "Lewat HTTPS publik"
  expect_code "landing publik"  "$PUBLIC_URL/"          200
  expect_code "api health publik" "$PUBLIC_URL/api/health" 200

  # SPA fallback: refresh langsung ke route non-root tidak boleh 404.
  expect_code "SPA fallback (/masuk)" "$PUBLIC_URL/masuk" 200
fi

head "Ringkasan"
total=$((PASS + FAIL))
printf "  %d/%d pemeriksaan lulus\n" "$PASS" "$total"

if [ "$FAIL" -eq 0 ]; then
  printf "\n${C_OK}Smoke check complete — semua pemeriksaan lulus.${C_RESET}\n\n"
  exit 0
fi

printf "\n${C_ERR}Smoke check GAGAL — %d pemeriksaan tidak lulus.${C_RESET}\n\n" "$FAIL"
exit 1
