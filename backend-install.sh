#!/bin/bash
# AMBERSSHVPN backend (Next.js 14 + SQLite) -> VPS, via pm2 + Cloudflare Tunnel (walang cert, walang 80/443).
# Database: SQLite sa /opt/ambersshvpn/data/amber.db (may daily backup, 14 araw). Firebase ay para na lang sa push (opsyonal).
# Usage:
#   1) Sa Cloudflare Zero Trust > Networks > Tunnels: gumawa ng tunnel, kopyahin ang TOKEN.
#      Public hostname: api.DOMAIN-MO  ->  Service: HTTP  localhost:3000
#   2) Ilagay ang AMBERSSHVPN-main.zip sa VPS, tapos:
#        CF_TUNNEL_TOKEN=xxxxx bash backend-install.sh /root/AMBERSSHVPN-main.zip
#      Unang takbo: gagawa ng /opt/ambersshvpn/.env.production template at titigil. Punan, tapos ulitin ang command.
# Kasama sa install: zram (50% ng RAM) + 4GB swapfile, para hindi maubusan ng memory sa build.
# Hindi nito ginagalaw ang gomux, trial-portal, xray o kahit anong script mo.
set -e
ZIP="${1:-/root/AMBERSSHVPN-main.zip}"
DIR=/opt/ambersshvpn
PORT=3000
[ "$(id -u)" = 0 ] || { echo "Run as root"; exit 1; }
[ -f "$ZIP" ] || { echo "Walang $ZIP"; exit 1; }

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
TMP=$(mktemp -d); unzip -oq "$ZIP" -d "$TMP"
SRC=$(dirname "$(find "$TMP" -name package.json -not -path '*/node_modules/*' | head -1)")
[ -f "$SRC/package.json" ] || { echo "Walang package.json sa zip"; exit 1; }
# huwag burahin ang .env.production
cp -a "$SRC"/. "$DIR"/
rm -rf "$TMP"

# Ang command na "menu"
[ -f "$DIR/scripts/menu.sh" ] && install -m 755 "$DIR/scripts/menu.sh" /usr/local/bin/menu && echo "[*] Na-install ang command: menu"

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
  echo "[!] Punan muna: nano $DIR/.env.production  tapos ulitin ang command."
  exit 0
fi
for k in PANEL_SECRET CRON_SECRET ADMIN_SECRET; do
  grep -qE "^$k=.{16,}" "$DIR/.env.production" || { echo "[!] Kulang ang $k sa .env.production"; exit 1; }
done
grep -q '^DB_PATH=' "$DIR/.env.production" || echo 'DB_PATH=/opt/ambersshvpn/data/amber.db' >> "$DIR/.env.production"
mkdir -p "$DIR/data" /var/backups/ambersshvpn
chmod 700 "$DIR/data" /var/backups/ambersshvpn
chmod 600 "$DIR/.env.production"

echo "[*] Build"
cd "$DIR"
npm install --no-audit --no-fund >/dev/null
npm run build

echo "[*] pm2 (127.0.0.1:$PORT lang)"
pm2 delete ambersshvpn >/dev/null 2>&1 || true
pm2 start npm --name ambersshvpn -- start -- -H 127.0.0.1 -p $PORT
echo "[*] Auto-delete ng pm2 logs (pm2-logrotate: 10MB bawat file, 7 kopya, compressed)"
pm2 describe pm2-logrotate >/dev/null 2>&1 || pm2 install pm2-logrotate >/dev/null 2>&1 || echo "[!] Hindi na-install ang pm2-logrotate (menu > Tools > 8)."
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
CRON_SECRET=$(grep -oP '^CRON_SECRET=\K.*' "$DIR/.env.production" | tr -d '"' )
cat > /etc/cron.d/ambersshvpn-cleanup <<EOF
0 20 * * * root curl -fsS -m 60 -H "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:$PORT/api/cron/cleanup >/var/log/ambersshvpn-cleanup.log 2>&1
EOF
chmod 600 /etc/cron.d/ambersshvpn-cleanup

if [ -n "$CF_TUNNEL_TOKEN" ]; then
  echo "[*] Cloudflare Tunnel"
  if ! command -v cloudflared >/dev/null; then
    ARCH=$(dpkg --print-architecture)
    curl -fsSL -o /tmp/cloudflared.deb "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$ARCH.deb"
    dpkg -i /tmp/cloudflared.deb >/dev/null
  fi
  systemctl list-unit-files | grep -q '^cloudflared.service' || cloudflared service install "$CF_TUNNEL_TOKEN"
  systemctl enable --now cloudflared >/dev/null 2>&1 || true
else
  echo "[i] Walang CF_TUNNEL_TOKEN - nilaktawan ang tunnel."
fi

sleep 3
echo -n "[*] Local test: "
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:$PORT/ || true
echo
echo "Kung may luma kang data sa Firebase (isang beses lang):"
echo "  cd $DIR && node scripts/migrate-firestore.mjs --dry   # bilang muna"
echo "  pm2 stop ambersshvpn && node scripts/migrate-firestore.mjs && pm2 start ambersshvpn"
echo
echo "Susunod:"
echo "  curl -s https://api.DOMAIN-MO/user-status/test   # dapat sumagot ang backend"
echo "  Sa bawat VPS:  echo https://api.DOMAIN-MO > /etc/trial-portal.backend && systemctl restart trial-portal"
echo "  (Kung nasa parehong VPS ang backend at trial-portal: http://127.0.0.1:$PORT)"
