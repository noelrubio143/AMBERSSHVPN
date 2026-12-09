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
