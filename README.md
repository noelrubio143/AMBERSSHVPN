```
https://noelrubio143.github.io/AMBERSSHVPN/download.html
```


---

## Backend (api.amberss.site) - para sa ibang VPS

Nasa isang VPS lang ang backend (pm2 + Cloudflare Tunnel). Ang ibang VPS ay ituturo lang dito.

**Sa bawat ibang VPS (kopyahin at i-paste):**

```
echo https://api.amberss.site > /etc/trial-portal.backend && systemctl restart trial-portal
```

Kailangan din na kapareho ng `/etc/trial-portal.secret` ng bawat VPS ang `PANEL_SECRET` sa backend.

**Test (dapat sumagot ang backend):**

```
curl -s https://api.amberss.site/user-status/test
```

**Kung nasa parehong VPS ang backend at trial-portal:**

```
echo http://127.0.0.1:3000 > /etc/trial-portal.backend && systemctl restart trial-portal
```

**Kung kailangan ilipat ang backend sa ibang VPS:**

```
CF_TUNNEL_TOKEN=xxxxx bash backend-install.sh /root/AMBERSSHVPN-main.zip
```

Unang takbo: gagawa ng `/opt/ambersshvpn/.env.production` at titigil. Punan, tapos ulitin ang command. (Huwag ilagay ang token o `.env.production` sa repo.)


---

## Database: SQLite (wala nang Firestore)

- Ang data (users, payments, manual_grants, adminDevices, rateLimits) ay nasa **isang file**: `/opt/ambersshvpn/data/amber.db` (`DB_PATH` sa `.env.production`).
- Hindi nagbago ang API at ang `PANEL_SECRET` / token format, kaya **walang gagalawin sa MYSCRIPT, server.py o sa mga app**.
- Firebase ay para na lang sa **push notification** (alert sa AMBERMANAGER kapag may nag-avail). Kung walang `FIREBASE_*`, laktaw ang push; gumagana pa rin ang lahat.
- Daily backup: `/var/backups/ambersshvpn/amber-YYYY-MM-DD.db` (14 araw). Manual: `sqlite3 /opt/ambersshvpn/data/amber.db ".backup '/root/amber.db'"`.

### Paglipat ng luma mong data (Firestore -> SQLite), isang beses lang

```
cd /opt/ambersshvpn
node scripts/migrate-firestore.mjs --dry      # bilang lang ng bawat collection
pm2 stop ambersshvpn
node scripts/migrate-firestore.mjs            # kopya (hindi binubura ang Firestore)
pm2 start ambersshvpn
```

Tingnan na magkapareho ang bilang ng Firestore at SQLite sa output bago i-delete ang kahit ano sa Firebase.


---

## COMMAND CHEAT SHEET (kopyahin at i-paste)

> Lahat ng ito ay sa **backend VPS** (`/opt/ambersshvpn`). Huwag mag-screenshot o mag-send ng laman ng secrets kahit kanino.

### 1. Unang install / paglipat sa bagong VPS

```
CF_TUNNEL_TOKEN=xxxxx bash backend-install.sh /root/AMBERSSHVPN-main.zip
```

Unang takbo: gagawa ng `.env.production` at titigil. Punan (`nano /opt/ambersshvpn/.env.production`), tapos ulitin ang command sa itaas.

### 2. Gumawa ng secrets (PANEL, ADMIN, CRON)

```
F=/opt/ambersshvpn/.env.production
for k in PANEL_SECRET ADMIN_SECRET CRON_SECRET; do
  sed -i "/^$k=/d" $F
  echo "$k=$(openssl rand -hex 24)" >> $F
done
```

Kung pinalitan mo ang `CRON_SECRET`, i-update din ang cron ng cleanup (naka-bake doon ang lumang secret):

```
S=$(grep -oP '^CRON_SECRET=\K.*' /opt/ambersshvpn/.env.production | tr -d '"')
echo "0 20 * * * root curl -fsS -m 60 -H \"Authorization: Bearer $S\" http://127.0.0.1:3000/api/cron/cleanup >/var/log/ambersshvpn-cleanup.log 2>&1" > /etc/cron.d/ambersshvpn-cleanup
chmod 600 /etc/cron.d/ambersshvpn-cleanup
```

Kung gusto mo lang palitan ang isa (halimbawa PANEL_SECRET):

```
sed -i '/^PANEL_SECRET=/d' /opt/ambersshvpn/.env.production
echo "PANEL_SECRET=$(openssl rand -hex 24)" >> /opt/ambersshvpn/.env.production
```

### 3. I-check kung may laman ang env (haba lang ang ipinapakita, hindi ang secret)

```
awk -F= '/^[A-Z_]+=/{v=$0; sub(/^[^=]*=/,"",v); print $1, length(v)}' /opt/ambersshvpn/.env.production
```

Dapat **48** ang `PANEL_SECRET`, `ADMIN_SECRET`, `CRON_SECRET` (kung gumamit ng `openssl rand -hex 24`). Walang dapat blangko (0) sa `CONFIG_SIGN_PRIVATE`, `CONFIG_FILE_SECRET`, `CONFIG_REPO_*`, `CONFIG_READ_TOKEN`.

### 4. Kunin ang secret para ilagay sa app/panel (i-copy lang, huwag i-screenshot)

```
grep '^PANEL_SECRET=' /opt/ambersshvpn/.env.production
grep '^ADMIN_SECRET=' /opt/ambersshvpn/.env.production
```

- `ADMIN_SECRET` -> ilagay sa **AMBERMANAGER** (Admin key). Ikaw lang ang may alam nito.
- `PANEL_SECRET` -> ilagay sa `/etc/trial-portal.secret` ng bawat VPS na may trial-portal:

```
echo -n "ILAGAY_DITO_ANG_PANEL_SECRET" > /etc/trial-portal.secret
chmod 600 /etc/trial-portal.secret
systemctl restart trial-portal
```

### 5. pm2 (start / restart / logs)

Simulan (unang beses o pagkatapos ng `pm2 delete`):

```
cd /opt/ambersshvpn
pm2 start npm --name ambersshvpn -- start -- -H 127.0.0.1 -p 3000
pm2 save
pm2 startup
```

Restart pagkatapos baguhin ang `.env.production` (kailangan ang `--update-env`):

```
pm2 restart ambersshvpn --update-env
```

Status at logs:

```
pm2 list
pm2 logs ambersshvpn --lines 30 --nostream
pm2 flush
```

Dapat `online` at hindi tumataas ang `↺`.

### 6. Pag-update ng code / rebuild

```
cd /opt/ambersshvpn
npm install
npm run build
pm2 restart ambersshvpn --update-env
```

Kung may bagong zip: `bash backend-install.sh /root/AMBERSSHVPN-main.zip` (hindi nito binubura ang `.env.production`).

Kapag lumabas ang `next: not found` sa logs: wala pang `node_modules`/`.next`. Takbuhin ang `npm install` at `npm run build` sa itaas.

### 7. Test

Sa loob ng VPS:

```
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3000/pay
ss -tlnp | grep 3000
```

`200` ang dapat sa `/pay`. (Normal ang `400` sa `/api/config` kapag walang parameter.)

Mula sa labas (sa pamamagitan ng Cloudflare Tunnel):

```
curl -s https://api.amberss.site/user-status/test
```

### 8. Cloudflare Tunnel

Walang nginx/Caddy/cert at walang port 80/443 na kailangan. Ang tunnel ang nagdadala ng `https://api.amberss.site` papunta sa `localhost:3000`.

```
systemctl status cloudflared --no-pager
journalctl -u cloudflared -n 30 --no-pager
systemctl restart cloudflared
```

Kung wala pang tunnel sa VPS na ito:

```
CF_TUNNEL_TOKEN=xxxxx bash backend-install.sh /root/AMBERSSHVPN-main.zip
```

Sa Cloudflare Zero Trust, ang Public hostname ay dapat `api.amberss.site` -> Service `HTTP` -> `localhost:3000`.

### 9. Server URL sa mga app

- Sa **AMBERMANAGER** (Payments/Config/Publish) at sa **AMBERV2RAY**: Server URL = `https://api.amberss.site`
- **Hindi** na ito `ambersshvpn.vercel.app` (luma, kaya 500 ang lumalabas).
- Kung may Server URL din na nakalagay sa source code ng app, palitan at i-rebuild ang APK.

### 10. Cleanup at backup

Subukan ang cleanup nang manu-mano:

```
S=$(grep -oP '^CRON_SECRET=\K.*' /opt/ambersshvpn/.env.production | tr -d '"')
curl -fsS -H "Authorization: Bearer $S" http://127.0.0.1:3000/api/cron/cleanup
cat /var/log/ambersshvpn-cleanup.log
crontab -l; cat /etc/cron.d/ambersshvpn-cleanup | cut -c1-60
```

Backup ng database:

```
sqlite3 /opt/ambersshvpn/data/amber.db ".backup '/root/amber.db'"
ls -l /var/backups/ambersshvpn/
```

### 11. Reset device ng customer (palit ng phone)

```
curl -s -X POST http://127.0.0.1:3000/api/admin/reset-device \
  -H "Content-Type: application/json" \
  -H "x-admin-key: $(grep -oP '^ADMIN_SECRET=\K.*' /opt/ambersshvpn/.env.production | tr -d '"')" \
  -d '{"userId":"ILAGAY_ANG_USERID"}'
```

(O gamitin ang "Reset device" sa AMBERMANAGER.)

### 12. Gumawa ng bagong signing keys (sealed config)

```
cd /opt/ambersshvpn
node scripts/gen-keys.mjs
```

Ilagay ang `CONFIG_SIGN_PRIVATE` sa `.env.production`. Ang `PINNED_PUBKEY` ay sa AMBERV2RAY (`VBSealedConfig.kt`). Tingnan ang `README-SECURITY.md`.

### 13. Mabilis na diagnosis

| Sintomas | Dahilan / Ayos |
|---|---|
| App: "Server error (code 500)" | Maling Server URL (Vercel pa), o blangko ang env. Ituro sa `https://api.amberss.site`, i-check ang #3 |
| `systemctl restart ambersshvpn` -> not found | pm2 ang gamit, hindi systemd. Gamitin ang `pm2 restart ambersshvpn --update-env` |
| `pm2 list` ay walang laman | Hindi tumatakbo. Gawin ang #5 (start) |
| `next: not found` | `npm install` at `npm run build` muna |
| `PANEL_SECRET` / `ADMIN_SECRET` length 0 | Blangko. Gawin ang #2 |
| Hindi makapasok ang subscribers sa Panel | `PANEL_SECRET` dito != `/etc/trial-portal.secret` sa VPS (#4) |
| 401/403 sa Payments ng AMBERMANAGER | Mali ang Admin key. Kapareho dapat ng `ADMIN_SECRET` |
| Hindi maabot ang `https://api.amberss.site` | Patay ang cloudflared (#8) o mali ang tunnel hostname |
