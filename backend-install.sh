#!/bin/bash
# AMBERSSHVPN backend (Next.js 14 + SQLite) -> VPS, via pm2 + Cloudflare Tunnel (walang cert, walang 80/443).
# Database: SQLite sa /opt/ambersshvpn/data/amber.db (may daily backup, 14 araw). Firebase ay para na lang sa push (opsyonal).
# Usage (isang command lang, siya na ang kukuha ng code):
#   bash <(wget -qO- https://raw.githubusercontent.com/noelrubio143/AMBERSSHVPN/main/backend-install.sh)
#   Itatanong ang mga secret at tunnel token (Enter para laktawan, puwedeng ilagay sa "backend" mamaya).
#   Opsyonal: CF_TUNNEL_TOKEN=xxxxx bash backend-install.sh [/path/AMBERSSHVPN-main.zip]
#   Sa Cloudflare tunnel, Public hostname: api.DOMAIN-MO  ->  Service: HTTP  localhost:3000
# Kasama sa install: zram (50% ng RAM) + 4GB swapfile, para hindi maubusan ng memory sa build.
# Hindi nito ginagalaw ang gomux, trial-portal, xray o kahit anong script mo.
set -e
ZIP="${1:-}"
URL=${AMBER_ZIP_URL:-https://github.com/noelrubio143/AMBERSSHVPN/archive/refs/heads/main.zip}
SELF=$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd || true)
DIR=/opt/ambersshvpn
PORT=3000
[ "$(id -u)" = 0 ] || { echo "Run as root"; exit 1; }
[ -z "$ZIP" ] || [ -f "$ZIP" ] || { echo "Walang $ZIP"; exit 1; }

echo "[*] Packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y >/dev/null
apt-get install -y curl unzip ca-certificates sqlite3 build-essential python3 >/dev/null
if ! command -v node >/dev/null || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 18 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash - >/dev/null
  apt-get install -y nodejs >/dev/null
fi
command -v pm2 >/dev/null || npm i -g pm2 >/dev/null

echo "[*] zram (dagdag na memory sa pamamagitan ng compression, para hindi maubusan sa build)"
if swapon --noheadings --show=NAME 2>/dev/null | grep -q zram; then
  echo "[i] May zram na, nilaktawan."
elif modprobe zram 2>/dev/null; then
  apt-get install -y zram-tools >/dev/null 2>&1 || true
  PCT=50
  printf 'ALGO=zstd\nPERCENT=%s\nPRIORITY=100\n' "$PCT" > /etc/default/zramswap
  systemctl enable zramswap >/dev/null 2>&1 || true
  systemctl restart zramswap >/dev/null 2>&1 || true
  if swapon --noheadings --show=NAME 2>/dev/null | grep -q zram; then
    echo "[*] Gumagana ang zram ($PCT% ng RAM)."
  else
    echo "[!] Hindi gumana ang zram. Tuloy ang install (tingnan: systemctl status zramswap)."
  fi
else
  echo "[i] Walang zram module ang kernel ng VPS na ito. Nilaktawan (puwedeng gumawa ng swapfile)."
fi

echo "[*] Swapfile 4GB (pang-backup kapag naubos ang RAM at zram; mas mababa ang priority kaysa zram)"
if swapon --noheadings --show=NAME 2>/dev/null | grep -qx /swapfile; then
  echo "[i] May /swapfile na, nilaktawan."
elif [ -e /swapfile ]; then
  echo "[!] May /swapfile na hindi naka-on. Nilaktawan (huwag galawin)."
else
  FREE_MB=$(df -Pm / | awk 'NR==2{print $4}')
  if [ "${FREE_MB:-0}" -lt 6144 ]; then
    echo "[!] Kulang ang disk (${FREE_MB} MB libre, kailangan 6 GB). Nilaktawan ang swapfile."
  else
    sw_on(){ chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon -p 10 /swapfile; }
    if fallocate -l 4G /swapfile 2>/dev/null && sw_on 2>/dev/null; then :
    else
      swapoff /swapfile 2>/dev/null || true; rm -f /swapfile
      dd if=/dev/zero of=/swapfile bs=1M count=4096 status=none && sw_on || rm -f /swapfile
    fi
    if swapon --noheadings --show=NAME 2>/dev/null | grep -qx /swapfile; then
      grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw,pri=10 0 0' >> /etc/fstab
      echo "[*] Gumagana ang 4GB swapfile."
    else
      echo "[!] Hindi gumana ang swapfile. Tuloy ang install."
    fi
  fi
fi

echo "[*] Code -> $DIR"
mkdir -p "$DIR"
TMP=$(mktemp -d)
if [ -z "$ZIP" ] && [ -f "$SELF/package.json" ]; then
  SRC="$SELF"            # nasa loob na ng na-extract na folder
else
  if [ -z "$ZIP" ]; then
    echo "[*] Dina-download ang code mula sa GitHub"
    ZIP="$TMP/main.zip"
    curl -fsSL -m 180 -o "$ZIP" "$URL" || { echo "[!] Hindi na-download. Ibigay ang zip: bash backend-install.sh /path/zip"; exit 1; }
  fi
  unzip -oq "$ZIP" -d "$TMP/src"
  SRC=$(dirname "$(find "$TMP/src" -name package.json -not -path '*/node_modules/*' | head -1)")
fi
[ -f "$SRC/package.json" ] || { echo "Walang package.json sa code"; exit 1; }
# huwag burahin ang .env.production
[ "$SRC" -ef "$DIR" ] || cp -a "$SRC"/. "$DIR"/
rm -rf "$TMP"

# Ang command na "backend" (dating "menu"). Binubura ang lumang kopya para hindi matakpan ang "menu" ng SSH script.
if [ -f /usr/local/bin/menu ] && head -3 /usr/local/bin/menu | grep -q "AMBER backend menu"; then rm -f /usr/local/bin/menu; fi
[ -f "$DIR/scripts/menu.sh" ] && install -m 755 "$DIR/scripts/menu.sh" /usr/local/bin/backend && echo "[*] Na-install ang command: backend"

# Rate-limit: gamitin ang IP na inilagay ng Cloudflare (hindi mapepeke ng user ang XFF)
if ! grep -q cf-connecting-ip "$DIR/lib/rate-limit.js"; then
  sed -i "s#const first = xff.split(',')\[0\].trim();#const first = (req.headers.get('cf-connecting-ip') || xff.split(',')[0]).trim();#" "$DIR/lib/rate-limit.js"
  grep -q cf-connecting-ip "$DIR/lib/rate-limit.js" || { echo "[!] Hindi na-patch ang rate-limit.js"; exit 1; }
fi

if [ ! -f "$DIR/.env.production" ]; then
  ( umask 077; cat > "$DIR/.env.production" <<'EOF'
# Kopyahin ang LAHAT ng halaga mula sa Vercel > Settings > Environment Variables.
# PANEL_SECRET = kapareho ng /etc/trial-portal.secret sa bawat VPS.
PANEL_SECRET=
CONFIG_SIGN_PRIVATE=
CONFIG_FILE_SECRET=
ADMIN_SECRET=
CRON_SECRET=
# Database (SQLite). Iwanang ganito.
DB_PATH=/opt/ambersshvpn/data/amber.db
# Firebase: PUSH NOTIFICATION na lang (alert sa AMBERMANAGER kapag may nag-avail) at para sa
# scripts/migrate-firestore.mjs. Kung wala, gumagana pa rin ang lahat maliban sa push.
FIREBASE_PROJECT_ID=
FIREBASE_CLIENT_EMAIL=
# isang linya, may \n, nasa loob ng double quotes:
FIREBASE_PRIVATE_KEY=""
CONFIG_REPO_OWNER=
CONFIG_REPO_NAME=
CONFIG_REPO_BRANCH=
CONFIG_READ_TOKEN=
# opsyonal (kung meron sa Vercel):
# LEGACY_CONFIG=
# REQUIRE_DEVICE_SIG=
# APP_CERT_SHA256=
EOF
  )
fi
ENVF="$DIR/.env.production"
getv(){ grep -m1 "^$1=" "$ENVF" | cut -d= -f2- | tr -d '"'; }
setv(){ local t; t=$(mktemp); grep -v "^$1=" "$ENVF" > "$t" || true; printf '%s=%s\n' "$1" "$2" >> "$t"; cat "$t" > "$ENVF"; rm -f "$t"; }
if [ -t 0 ]; then
  echo "[*] Mga setting (kopyahin mula sa Vercel). Enter = laktawan muna."
  for k in PANEL_SECRET ADMIN_SECRET CONFIG_SIGN_PRIVATE CONFIG_FILE_SECRET CONFIG_READ_TOKEN CONFIG_REPO_OWNER CONFIG_REPO_NAME CONFIG_REPO_BRANCH; do
    [ -z "$(getv $k)" ] || continue
    v=""
    case $k in
      CONFIG_REPO_*) read -rp "  $k: " v || true;;
      *) read -rsp "  $k (di makikita): " v || true; echo;;
    esac
    [ -z "$v" ] || setv $k "$v"
  done
fi
if [ -t 0 ] && { [ -z "$(getv FIREBASE_PROJECT_ID)" ] || [ -z "$(getv FIREBASE_CLIENT_EMAIL)" ] || [ -z "$(getv FIREBASE_PRIVATE_KEY)" ]; }; then
  echo "[*] Firebase (para makuha ang dating data). Enter = laktawan."
  read -rp "  FIREBASE_PROJECT_ID: " v || true; v=$(printf %s "$v" | tr -d '" ,'); [ -z "$v" ] || setv FIREBASE_PROJECT_ID "$v"
  read -rp "  FIREBASE_CLIENT_EMAIL: " v || true; v=$(printf %s "$v" | tr -d '" ,'); [ -z "$v" ] || setv FIREBASE_CLIENT_EMAIL "$v"
  echo "  FIREBASE_PRIVATE_KEY: i-paste ang buo (BEGIN hanggang END), tapos Enter. Hindi makikita."
  key=""
  while IFS= read -rs line; do
    key="$key${key:+\\n}$line"
    case $line in *"END PRIVATE KEY"*) break;; esac
    [ -n "$key" ] || break
    case $key in *BEGIN*) ;; *) break;; esac
  done
  while read -rs -t 1 _; do :; done   # itapon ang sobrang linya ng na-paste
  echo
  case $key in
    *"-----BEGIN PRIVATE KEY-----"*"-----END PRIVATE KEY-----"*)
      key=${key#*-----BEGIN PRIVATE KEY-----}; key=${key%%-----END PRIVATE KEY-----*}
      setv FIREBASE_PRIVATE_KEY "\"-----BEGIN PRIVATE KEY-----${key}-----END PRIVATE KEY-----\\n\"";;
    "") ;;
    *) echo "[!] Hindi buo ang private key, hindi inilagay. Ulitin ang command mamaya.";;
  esac
fi
if [ -t 0 ]; then
  echo "[*] Opsyonal (Enter lang kung hindi sigurado; puwedeng hindi gumana ang lumang app kapag mali)"
  if [ -z "$(getv LEGACY_CONFIG)" ]; then
    read -rp "  LEGACY_CONFIG (off = tanggihan ang lumang app): " v || true
    case $v in off) setv LEGACY_CONFIG off;; "") ;; *) echo "[!] 'off' lang ang tinatanggap, nilaktawan.";; esac
  fi
  if [ -z "$(getv REQUIRE_DEVICE_SIG)" ]; then
    read -rp "  REQUIRE_DEVICE_SIG (on = pirma ng device ay kailangan): " v || true
    case $v in on) setv REQUIRE_DEVICE_SIG on;; "") ;; *) echo "[!] 'on' lang ang tinatanggap, nilaktawan.";; esac
  fi
fi
# CRON_SECRET ay sa VPS lang ginagamit, kaya ligtas gawing random
[ -n "$(getv CRON_SECRET)" ] || setv CRON_SECRET "$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')"
BLANK=""
for k in PANEL_SECRET ADMIN_SECRET CONFIG_SIGN_PRIVATE CONFIG_FILE_SECRET CONFIG_READ_TOKEN; do
  [ -n "$(getv $k)" ] || BLANK="$BLANK $k"
done
grep -q '^DB_PATH=' "$DIR/.env.production" || echo 'DB_PATH=/opt/ambersshvpn/data/amber.db' >> "$DIR/.env.production"
mkdir -p "$DIR/data" /var/backups/ambersshvpn
chmod 700 "$DIR/data" /var/backups/ambersshvpn
chmod 600 "$DIR/.env.production"

echo "[*] Build"
cd "$DIR"
npm install --no-audit --no-fund >/dev/null
npm run build

# Ibalik ang backup mula sa lumang VPS: ilagay lang sa /root/amber.db (o /root/amber-*.db) bago i-run
RESTORED=""
BK=${AMBER_DB:-$(ls -t /root/amber*.db 2>/dev/null | head -1 || true)}
if [ -n "$BK" ] && [ -f "$BK" ]; then
  DBF=$(getv DB_PATH)
  USERS_BK=$(sqlite3 "$BK" "select count(*) from docs where collection='users';" 2>/dev/null || true)
  if ! [ "${USERS_BK:-0}" -gt 0 ] 2>/dev/null || [ "$(sqlite3 "$BK" 'PRAGMA integrity_check;' 2>/dev/null)" != ok ]; then
    echo "[!] Sira o walang user ang $BK, hindi ibinalik."
  else
    N=$(sqlite3 "$DBF" "select count(*) from docs where collection='users';" 2>/dev/null || true)
    GO=y
    if [ "${N:-0}" -gt 0 ] 2>/dev/null; then
      GO=n
      if [ -t 0 ]; then
        echo "[!] May $N user na sa database. PAPALITAN ito ng $BK ($USERS_BK user)."
        read -rp "    Ituloy ang restore? [y/N] " GO || true
      fi
    fi
    if [ "$GO" = y ] || [ "$GO" = Y ]; then
      echo "[*] Ibinabalik ang database mula $BK ($USERS_BK user)"
      pm2 stop ambersshvpn >/dev/null 2>&1 || true
      [ ! -f "$DBF" ] || sqlite3 "$DBF" ".backup '/var/backups/ambersshvpn/amber-bago-restore-$(date +%F-%H%M%S).db'"
      sqlite3 "$BK" ".backup '$DBF.bago'"
      rm -f "$DBF-wal" "$DBF-shm"
      mv "$DBF.bago" "$DBF"; chmod 600 "$DBF"
      mv "$BK" "$BK.naibalik"   # para hindi maulit sa susunod na takbo
      RESTORED=1
    fi
  fi
fi

# Kopyahin ang dating data mula Firestore (users, payments) - kung walang na-restore na backup
if [ -z "$RESTORED" ] && [ -n "$(getv FIREBASE_PROJECT_ID)" ] && [ -n "$(getv FIREBASE_CLIENT_EMAIL)" ] && [ -n "$(getv FIREBASE_PRIVATE_KEY)" ]; then
  DBF=$(getv DB_PATH)
  N=$(sqlite3 "$DBF" "select count(*) from docs where collection='users';" 2>/dev/null || true)
  GO=y
  if [ "${N:-0}" -gt 0 ] 2>/dev/null; then
    GO=n
    if [ -t 0 ]; then
      echo "[!] May $N user na sa database. Ang galing Firebase ang papalit sa magkaparehong record."
      read -rp "    Kopyahin pa rin mula Firebase? [y/N] " GO || true
    fi
  fi
  if [ "$GO" = y ] || [ "$GO" = Y ]; then
    echo "[*] Kinokopya ang data mula Firebase"
    [ ! -f "$DBF" ] || sqlite3 "$DBF" ".backup '/var/backups/ambersshvpn/amber-bago-migrate-$(date +%F-%H%M).db'"
    DB_PATH="$DBF" node scripts/migrate-firestore.mjs || echo "[!] Pumalya ang pagkopya (tingnan ang error sa itaas). Tuloy ang install."
  fi
fi

echo "[*] pm2 (127.0.0.1:$PORT lang)"
pm2 delete ambersshvpn >/dev/null 2>&1 || true
pm2 start npm --name ambersshvpn -- start -- -H 127.0.0.1 -p $PORT
echo "[*] Auto-delete ng pm2 logs (pm2-logrotate: 10MB bawat file, 7 kopya, compressed)"
pm2 describe pm2-logrotate >/dev/null 2>&1 || pm2 install pm2-logrotate >/dev/null 2>&1 || echo "[!] Hindi na-install ang pm2-logrotate (backend > Tools > 8)."
pm2 set pm2-logrotate:max_size 10M >/dev/null 2>&1 || true
pm2 set pm2-logrotate:retain 7 >/dev/null 2>&1 || true
pm2 set pm2-logrotate:compress true >/dev/null 2>&1 || true
pm2 save >/dev/null
pm2 startup systemd -u root --hp /root >/dev/null 2>&1 || true

echo "[*] Daily SQLite backup (14 araw)"
cat > /etc/cron.d/ambersshvpn-backup <<'EOF'
30 19 * * * root f=/var/backups/ambersshvpn/amber-$(date +\%F).db; sqlite3 /opt/ambersshvpn/data/amber.db ".backup '$f'" && find /var/backups/ambersshvpn -name 'amber-*.db' -mtime +14 -delete
EOF
chmod 644 /etc/cron.d/ambersshvpn-backup

echo "[*] Daily cleanup (kapalit ng Vercel cron)"
CRON_SECRET=$(getv CRON_SECRET)
cat > /etc/cron.d/ambersshvpn-cleanup <<EOF
0 20 * * * root curl -fsS -m 60 -H "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:$PORT/api/cron/cleanup >/var/log/ambersshvpn-cleanup.log 2>&1
EOF
chmod 600 /etc/cron.d/ambersshvpn-cleanup

if [ -z "$CF_TUNNEL_TOKEN" ] && [ -t 0 ]; then
  echo "[*] Cloudflare tunnel token (eyJ...). Enter = laktawan / panatilihin ang dati."
  read -rsp "  Token (di makikita): " CF_TUNNEL_TOKEN || true; echo
fi
CF_TUNNEL_TOKEN="${CF_TUNNEL_TOKEN##* }"   # kung buong command ang na-paste, token lang ang kukunin
if [ -n "$CF_TUNNEL_TOKEN" ]; then
  echo "[*] Cloudflare Tunnel"
  if ! command -v cloudflared >/dev/null; then
    ARCH=$(dpkg --print-architecture)
    curl -fsSL -o /tmp/cloudflared.deb "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$ARCH.deb"
    dpkg -i /tmp/cloudflared.deb >/dev/null
  fi
  # palitan ang lumang service para magamit ang bagong token
  if systemctl list-unit-files | grep -q '^cloudflared.service'; then cloudflared service uninstall >/dev/null 2>&1 || true; fi
  cloudflared service install "$CF_TUNNEL_TOKEN"
  systemctl enable --now cloudflared >/dev/null 2>&1 || true
else
  echo "[i] Walang bagong token - hindi ginalaw ang tunnel."
fi

sleep 3
echo -n "[*] Local test: "
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:$PORT/ || true
echo
[ -z "$BLANK" ] || echo "[!] Blangko pa:$BLANK  -> i-type ang: backend"
echo "Susunod:"
echo "  curl -s https://api.DOMAIN-MO/user-status/test   # dapat sumagot ang backend"
echo "  Sa bawat VPS:  echo https://api.DOMAIN-MO > /etc/trial-portal.backend && systemctl restart trial-portal"
echo "  (Kung nasa parehong VPS ang backend at trial-portal: http://127.0.0.1:$PORT)"
