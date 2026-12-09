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
