#!/bin/bash
# AMBERSSHVPN backend (Next.js 14 + SQLite) -> VPS, via pm2 + Cloudflare Tunnel (walang cert, walang 80/443).
# Database: SQLite sa /opt/ambersshvpn/data/amber.db (may daily backup, 14 araw). Firebase ay para na lang sa push (opsyonal).
# Usage:
#   1) Sa Cloudflare Zero Trust > Networks > Tunnels: gumawa ng tunnel, kopyahin ang TOKEN.
#      Public hostname: api.DOMAIN-MO  ->  Service: HTTP  localhost:3000
#   2) Ilagay ang AMBERSSHVPN-main.zip sa VPS, tapos:
#        CF_TUNNEL_TOKEN=xxxxx bash backend-install.sh /root/AMBERSSHVPN-main.zip
#      Unang takbo: gagawa ng /opt/ambersshvpn/.env.production template at titigil. Punan, tapos ulitin ang command.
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
