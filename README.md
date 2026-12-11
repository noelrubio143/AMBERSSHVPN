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

**Kung kailangan ilipat ang backend sa ibang VPS (isang command lang, bilang root):**

```
bash <(wget -qO- https://raw.githubusercontent.com/noelrubio143/AMBERSSHVPN/main/backend-install.sh)
```

Siya na ang kukuha ng code, magtatanong ng mga secret (kopyahin mula sa dati), ng Firebase (para kopyahin ang dating data) at ng tunnel token, magbi-build, at magpapaandar. Enter para laktawan ang isang tanong, tapos ilagay sa `backend` mamaya.

**Para madala ang pinakabagong data:** sa lumang VPS, `backend`, **4** (Tools), **3** (Backup). Kopyahin ang backup na iyon sa bagong VPS bilang `/root/amber.db` BAGO i-run ang command. Kusa itong ibabalik (at hindi na kokopya mula Firebase, na luma na).

**Kasama sa install ang dagdag na memory:** zram (50% ng RAM, naka-compress, mabilis) at isang 4GB swapfile (`/swapfile`) na pang-backup. Mas mataas ang priority ng zram, kaya ito ang unang gagamitin. Kailangan ng 6 GB na libreng disk para sa swapfile; kung kulang, nilalaktawan lang ito at tuloy ang install. Hindi ito lumalaktaw ng install kahit pumalya ang isa sa dalawa.

**Auto-delete ng logs:** kasama rin sa install ang `pm2-logrotate` (10 MB bawat file, 7 kopya lang ang itinatago, compressed), kaya hindi pupunuin ng pm2 logs ang disk. Kung gusto mo itong i-set nang hindi nag-i-install ulit: `backend`, `4` (Tools), `8`. Para makita ang laki: `du -sh /root/.pm2/logs`.

Para tingnan: `swapon --show; free -h` (dapat may `/dev/zram0` at `/swapfile`).

Para alisin:

```
systemctl disable --now zramswap
swapoff /swapfile && rm /swapfile && sed -i '\#^/swapfile #d' /etc/fstab
```

Ang mga secret ay nasa `/opt/ambersshvpn/.env.production`. (Huwag ilagay ang token o `.env.production` sa repo.)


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

### 0. MENU (ito ang pinakamadali: i-type lang `backend`)

Nasa menu ang lahat: status, transactions (hanapin ang GCash ref/user), pag-set ng secrets at config (nakatago ang tina-type), restart, logs, backup, cleanup, reset device, install/update mula sa zip, pagkuha ng `PINNED_PUBKEY` at paggawa ng bagong keypair. Hindi na kailangang tandaan ang mga command sa ibaba.

**BAGONG VPS: deretso sa menu (unang install)**

1. I-paste ito (isang beses lang). Bubuksan agad nito ang menu:

```
curl -fsSL https://raw.githubusercontent.com/noelrubio143/AMBERSSHVPN/main/scripts/menu.sh -o /usr/local/bin/backend && chmod +x /usr/local/bin/backend && backend
```

2. Sa menu piliin ang **9** (dagdag memory: zram 50% + 4GB swapfile). Gawin ito bago mag-install kung maliit ang RAM.
3. Piliin ang **5** (Install / Update), tapos **1** (i-download mula sa GitHub). Ilagay ang `CF_TUNNEL_TOKEN` at ang mga secret kapag tinanong. Tuloy-tuloy na hanggang umandar ang backend.
4. Kung may nilaktawan, punan sa `backend`, **3** (Secrets at config).

Pagkatapos, i-type lang ang `backend` kahit kailan.

**Install, paraan 1 (galing sa GitHub, isang linya lang):**

```
curl -fsSL https://raw.githubusercontent.com/noelrubio143/AMBERSSHVPN/main/scripts/menu.sh -o /usr/local/bin/backend && chmod +x /usr/local/bin/backend && backend
```

Kung private ang repo, hindi ito gagana (404). Gamitin ang paraan 2.

**Pang-update ng backend mula sa GitHub:**

```
curl -fsSL -o /root/AMBERSSHVPN-main.zip https://github.com/noelrubio143/AMBERSSHVPN/archive/refs/heads/main.zip
backend
```

Piliin ang `5` (Install / Update), tapos Enter lang sa path ng zip.

**Install, paraan 2** (kung wala pa ang file sa VPS: i-paste ang buong block, isang beses lang):

```
cat > /usr/local/bin/backend <<'EOF'
#!/bin/bash
# AMBER backend menu. I-type lang:  backend
D=${AMBER_DIR:-/opt/ambersshvpn}
F=$D/.env.production
DB=$D/data/amber.db
[ "$(id -u)" = 0 ] || { echo "Gamitin bilang root"; exit 1; }

get(){ grep -m1 "^$1=" "$F" | cut -d= -f2- | tr -d '"'; }
setv(){ local t; t=$(mktemp); grep -v "^$1=" "$F" > "$t"; printf '%s=%s\n' "$1" "$2" >> "$t"; cat "$t" > "$F"; rm -f "$t"; chmod 600 "$F"; }
len(){ printf %s "$(get "$1")" | wc -c; }
pause(){ echo; read -rp "[Enter] balik sa menu " _; }
ask(){ local a; read -rp "$1 [y/N] " a; [ "$a" = y ] || [ "$a" = Y ]; }
clean(){ printf %s "$1" | tr -cd 'A-Za-z0-9_-'; }
restart(){ (cd "$D" && pm2 restart ambersshvpn --update-env >/dev/null 2>&1) && echo "Na-restart ang app." || echo "Pumalya ang restart."; }
fixcron(){ printf '0 20 * * * root curl -fsS -m 60 -H "Authorization: Bearer %s" http://127.0.0.1:3000/api/cron/cleanup >/var/log/ambersshvpn-cleanup.log 2>&1\n' "$(get CRON_SECRET)" > /etc/cron.d/ambersshvpn-cleanup; chmod 600 /etc/cron.d/ambersshvpn-cleanup; echo "Na-update ang cleanup cron."; }
q(){ sqlite3 -separator ' | ' "$DB" "$1"; }

status(){
  clear; echo "== STATUS =="
  pm2 list 2>/dev/null | grep -E "name|ambersshvpn"
  echo "cloudflared: $(systemctl is-active cloudflared 2>/dev/null)"
  echo "local  /pay: $(curl -s -o /dev/null -w '%{http_code}' -m 8 http://127.0.0.1:3000/pay)"
  echo "public /pay: $(curl -s -o /dev/null -w '%{http_code}' -m 8 https://api.amberss.site/pay)"
  echo; echo "Haba ng env (0 = blangko):"
  awk -F= '/^[A-Z_]+=/{v=$0; sub(/^[^=]*=/,"",v); printf "  %-22s %s\n",$1,length(v)}' "$F"
  pause
}

pay_summary(){
  echo "== BUOD =="
  q "select json_extract(data,'\$.status'), count(*), coalesce(sum(json_extract(data,'\$.amount')),0) from docs where collection='payments' group by 1;"
  echo "users: $(q "select count(*) from docs where collection='users';")"
  echo "active: $(q "select count(*) from docs where collection='users' and json_extract(data,'\$.subscriptionExpiry') > strftime('%Y-%m-%dT%H:%M:%fZ','now');")"
}
pay_list(){ # $1 = where clause extra, $2 = limit
  q "select id, coalesce(json_extract(data,'\$.amount'),0), json_extract(data,'\$.months')||'mo', json_extract(data,'\$.status'), substr(coalesce(json_extract(data,'\$.paidAt'),json_extract(data,'\$.createdAt'),''),1,10), substr(json_extract(data,'\$.userId'),1,8) from docs where collection='payments' $1 order by coalesce(json_extract(data,'\$.paidAt'),json_extract(data,'\$.createdAt')) desc limit $2;"
}
adm_post(){ # $1 = path, $2 = reference
  curl -s -m 30 -X POST "http://127.0.0.1:3000/api/admin/$1" -H "Content-Type: application/json" -H "x-admin-key: $(get ADMIN_SECRET)" -d "{\"reference\":\"$2\"}"; echo
}
approve_pay(){
  echo "== MANUAL APPROVE =="; echo "Pending ngayon (ref | amount | buwan | status | petsa | user):"
  pay_list "and json_extract(data,'\$.status')='pending'" 50
  echo; read -rp "GCash ref na i-a-approve (Enter para kanselahin): " r; r=$(clean "$r"); [ -z "$r" ] && return
  ask "Nakita mo na ba sa GCash ang pera na may ref $r at tamang amount?" || { echo "Kinansela."; return; }
  adm_post approve "$r"
}
reject_pay(){
  echo "== I-REJECT (peke o maling ref) =="
  pay_list "and json_extract(data,'\$.status')='pending'" 50
  echo; read -rp "GCash ref na i-re-reject (Enter para kanselahin): " r; r=$(clean "$r"); [ -z "$r" ] && return
  ask "I-reject ang $r? (hindi mabibigyan ng subscription)" || { echo "Kinansela."; return; }
  adm_post reject "$r"
}
pay_menu(){
  while :; do
    clear; echo "== TRANSACTIONS =="; echo "(ref | amount | buwan | status | petsa | user)"; echo
    echo " 1) Buod (bilang at kabuuan)"
    echo " 2) Pinakabago 20 (approved)"
    echo " 3) Pending"
    echo " 4) Hanapin (GCash ref o user ID)"
    echo " 5) Lahat ng user na active ngayon"
    echo " 6) MANUAL APPROVE (GCash ref)"
    echo " 7) I-reject ang pending"
    echo " 0) Balik"
    read -rp "> " c
    case $c in
      1) pay_summary; pause;;
      2) pay_list "and json_extract(data,'\$.status')='approved'" 20; pause;;
      3) pay_list "and json_extract(data,'\$.status')='pending'" 50; pause;;
      4) read -rp "Ref o user ID: " s; s=$(clean "$s"); [ -n "$s" ] && pay_list "and (upper(id)=upper('$s') or json_extract(data,'\$.userId')='$s')" 20; pause;;
      5) q "select id, json_extract(data,'\$.subscriptionExpiry') from docs where collection='users' and json_extract(data,'\$.subscriptionExpiry') > strftime('%Y-%m-%dT%H:%M:%fZ','now') order by 2 desc limit 100;"; pause;;
      6) approve_pay; pause;;
      7) reject_pay; pause;;
      0) return;;
    esac
  done
}

KEYS=(ADMIN_SECRET PANEL_SECRET CRON_SECRET CONFIG_FILE_SECRET CONFIG_READ_TOKEN CONFIG_SIGN_PRIVATE CONFIG_REPO_OWNER CONFIG_REPO_NAME CONFIG_REPO_BRANCH)
syncpanel(){
  if [ -d /etc ] && systemctl list-unit-files 2>/dev/null | grep -q '^trial-portal'; then
    printf %s "$(get PANEL_SECRET)" > /etc/trial-portal.secret; chmod 600 /etc/trial-portal.secret
    echo "http://127.0.0.1:3000" > /etc/trial-portal.backend
    systemctl restart trial-portal && echo "Na-sync at na-restart ang trial-portal."
  else
    echo "Walang trial-portal sa VPS na ito. Sa kabilang VPS, ilagay ang PANEL_SECRET sa"
    echo "/etc/trial-portal.secret at: echo https://api.amberss.site > /etc/trial-portal.backend"
  fi
}
key_menu(){
  local k=$1 c v
  while :; do
    clear; echo "== $k  (haba: $(len "$k")) =="; echo
    echo " 1) Tingnan ang value"
    echo " 2) Ilagay / palitan (paste, nakatago)"
    case $k in ADMIN_SECRET|PANEL_SECRET|CRON_SECRET) echo " 3) Gumawa ng random (48)";; esac
    echo " 0) Balik"
    read -rp "> " c
    case $c in
      1) echo; echo "$(get "$k")"; echo; read -rp "[Enter] para i-clear ang screen " _; clear;;
      2) case $k in CONFIG_REPO_*) read -rp "Value: " v;; *) read -rsp "Paste (di makikita): " v; echo;; esac
         [ -z "$v" ] && { echo "Walang inilagay."; pause; continue; }
         setv "$k" "$v"; after "$k"; return;;
      3) case $k in ADMIN_SECRET|PANEL_SECRET|CRON_SECRET)
           ask "Gumawa ng bagong $k? (mapapalitan ang luma)" && { setv "$k" "$(openssl rand -hex 24)"; after "$k"; return; };; esac;;
      0) return;;
    esac
  done
}
after(){
  echo "Nailagay ang $1 (haba $(len "$1"))."
  [ "$1" = CRON_SECRET ] && fixcron
  [ "$1" = PANEL_SECRET ] && ask "I-sync sa trial-portal ng VPS na ito?" && syncpanel
  [ "$1" = ADMIN_SECRET ] && echo "Ilagay din ang bago sa Admin key ng AMBERMANAGER."
  restart; pause
}
secrets_menu(){
  while :; do
    clear; echo "== SECRETS / CONFIG =="; echo
    local i=1; for k in "${KEYS[@]}"; do printf ' %d) %-20s haba %s\n' $i "$k" "$(len "$k")"; i=$((i+1)); done
    echo " 0) Balik"
    read -rp "> " c
    [ "$c" = 0 ] && return
    case $c in ''|*[!0-9]*) continue;; esac
    [ "$c" -ge 1 ] && [ "$c" -le ${#KEYS[@]} ] && key_menu "${KEYS[$((c-1))]}"
  done
}

reset_device(){
  read -rp "User ID: " u; u=$(clean "$u"); [ -z "$u" ] && return
  curl -s -X POST http://127.0.0.1:3000/api/admin/reset-device -H "Content-Type: application/json" -H "x-admin-key: $(get ADMIN_SECRET)" -d "{\"userId\":\"$u\"}"; echo
}
backup(){ mkdir -p /var/backups/ambersshvpn; f=/var/backups/ambersshvpn/amber-manual-$(date +%F-%H%M).db; sqlite3 "$DB" ".backup '$f'" && chmod 600 "$f" && echo "Backup: $f"; ls -lh /var/backups/ambersshvpn | tail -5; }
tools_menu(){
  while :; do
    clear; echo "== TOOLS =="; echo
    echo " 1) I-restart ang app"
    echo " 2) Logs (huling 30)"
    echo " 3) Backup ng database ngayon"
    echo " 4) Patakbuhin ang cleanup ngayon"
    echo " 5) Reset device ng customer"
    echo " 6) I-sync ang PANEL_SECRET sa trial-portal"
    echo " 7) I-restart ang cloudflared"
    echo " 8) Auto-delete ng logs (pm2-logrotate)"
    echo " 0) Balik"
    read -rp "> " c
    case $c in
      1) restart; pause;;
      2) pm2 logs ambersshvpn --lines 30 --nostream 2>&1 | tail -40; pause;;
      3) backup; pause;;
      4) curl -fsS -m 60 -H "Authorization: Bearer $(get CRON_SECRET)" http://127.0.0.1:3000/api/cron/cleanup; echo; pause;;
      5) reset_device; pause;;
      6) syncpanel; pause;;
      7) systemctl restart cloudflared && echo "OK"; pause;;
      8) logrotate_setup; pause;;
      0) return;;
    esac
  done
}

show_pubkey(){
  clear; echo "== PINNED_PUBKEY (public lang, ligtas ilagay sa app) =="; echo
  local k; k=$(get CONFIG_SIGN_PRIVATE)
  [ -n "$k" ] || { echo "Blangko ang CONFIG_SIGN_PRIVATE."; return; }
  printf '%s' "$k" | base64 -d 2>/dev/null | openssl pkey -inform DER -pubout -outform DER 2>/dev/null | base64 -w0
  echo; echo
  echo "Kung walang lumabas, hindi base64 DER ang format ng key."
}
gen_keypair(){
  clear; echo "== BAGONG KEYPAIR =="; echo
  echo "BABALA: kapag pinalitan ang CONFIG_SIGN_PRIVATE, hindi na magve-verify ang lumang app"
  echo "hangga't hindi mo napapalitan ang PINNED_PUBKEY at nare-release ang bagong APK."
  ask "Sigurado ka bang gagawa ng bago?" || return
  local out priv pub
  out=$(cd "$D" && node scripts/gen-keys.mjs) || { echo "Pumalya ang gen-keys."; return; }
  priv=$(printf '%s\n' "$out" | sed -n 's/^CONFIG_SIGN_PRIVATE=//p')
  pub=$(printf '%s\n' "$out" | sed -n 's/^PINNED_PUBKEY=//p')
  setv CONFIG_SIGN_PRIVATE "$priv"
  echo "Nailagay ang bagong private key sa .env.production."
  echo; echo "PINNED_PUBKEY=$pub"; echo
  restart
}
install_backend(){
  clear; echo "== INSTALL / UPDATE =="; echo
  local zip=/root/AMBERSSHVPN-main.zip tok c
  local url=${AMBER_ZIP_URL:-https://github.com/noelrubio143/AMBERSSHVPN/archive/refs/heads/main.zip}
  echo " 1) I-download ang pinakabago mula sa GitHub (inirerekomenda)"
  echo " 2) Gamitin ang zip na nasa $zip"
  echo " 0) Balik"
  read -rp "> " c
  case $c in
    1) command -v curl >/dev/null || apt-get install -y curl >/dev/null 2>&1
       curl -fsSL -m 180 -o "$zip" "$url" || { echo "Hindi na-download (private ang repo o walang net). Gamitin ang option 2."; return; };;
    2) [ -f "$zip" ] || { echo "Walang $zip"; return; };;
    *) return;;
  esac
  command -v unzip >/dev/null || apt-get install -y unzip >/dev/null 2>&1
  unzip -p "$zip" '*/backend-install.sh' > /tmp/amber-bi.sh 2>/dev/null
  [ -s /tmp/amber-bi.sh ] || { echo "Walang backend-install.sh sa zip."; return; }
  read -rp "CF_TUNNEL_TOKEN (Enter kung wala / naka-install na): " tok
  ask "Ituloy ang install/update? (magre-rebuild at magre-restart ang app)" || { rm -f /tmp/amber-bi.sh; return; }
  CF_TUNNEL_TOKEN="$tok" bash /tmp/amber-bi.sh "$zip"
  rm -f /tmp/amber-bi.sh
  echo; echo "Kung bago pa lang ito: punan ang secrets sa option 3 ng backend, tapos piliin ulit ang 5."
}

rl_view(){
  clear; echo "== RATE LIMIT =="; echo
  echo "Limit: cfgip 60/min | cfgu 8/min | acctip 120/min | acctu 10 sa 10 min"
  local now n; now=$(date +%s)000
  n=$(q "select count(*) from docs where collection='rateLimits' and json_extract(data,'\$.exp') > $now;")
  echo; echo "Aktibong counter: $n"
  if [ "${n:-0}" -gt 0 ]; then
    echo "(scope | counter | kabuuang request | pinakamataas | na-block)"
    q "select json_extract(data,'\$.scope'), count(*), sum(json_extract(data,'\$.n')), max(json_extract(data,'\$.n')), sum(case when (json_extract(data,'\$.scope')='cfgip' and json_extract(data,'\$.n')>60) or (json_extract(data,'\$.scope')='cfgu' and json_extract(data,'\$.n')>8) or (json_extract(data,'\$.scope')='acctip' and json_extract(data,'\$.n')>120) or (json_extract(data,'\$.scope')='acctu' and json_extract(data,'\$.n')>10) then 1 else 0 end) from docs where collection='rateLimits' and json_extract(data,'\$.exp') > $now group by 1 order by 1;"
  else
    echo "Wala pang request ngayon. (Normal kung walang gumagamit sa huling ilang minuto.)"
  fi
  echo; echo "Huling 10 counter (scope | request | hanggang, UTC):"
  q "select json_extract(data,'\$.scope'), json_extract(data,'\$.n'), datetime(json_extract(data,'\$.exp')/1000,'unixepoch') from docs where collection='rateLimits' order by json_extract(data,'\$.exp') desc limit 10;"
  echo; echo "cfg = kumukuha ng config | acct = nagre-renew ng token/panel"
  echo "na-block = counter na lumampas sa limit (nakakuha ng 429)"
  echo "Binubura ng daily cleanup ang mga luma."
}
rl_test(){
  clear; echo "== TEST NG RATE LIMIT =="; echo
  echo "10 request sa /api/config gamit ang peking device ID. Dapat: 8 beses 403, tapos 429."
  local u=test$RANDOM$RANDOM i out=""
  for i in $(seq 1 10); do out="$out$(curl -s -o /dev/null -w '%{http_code}' -m 8 "http://127.0.0.1:3000/api/config?u=$u") "; done
  echo; echo "Resulta: $out"; echo
  case "$out" in *429*) echo "GUMAGANA ang rate limit.";; *) echo "Walang 429. Tingnan: pm2 logs ambersshvpn --err";; esac
}
rl_menu(){
  while :; do
    clear; echo "== RATE LIMIT =="; echo
    echo " 1) Tingnan ang counters"
    echo " 2) I-test kung gumagana (10 request)"
    echo " 0) Balik"
    read -rp "> " c
    case $c in 1) rl_view; pause;; 2) rl_test; pause;; 0) return;; esac
  done
}

mem_setup(){
  clear; echo "== DAGDAG NA MEMORY: zram 50% + 4GB swapfile =="; echo
  ask "Ituloy?" || return
  if swapon --noheadings --show=NAME 2>/dev/null | grep -q zram; then
    echo "[i] May zram na."
  elif modprobe zram 2>/dev/null; then
    apt-get install -y zram-tools >/dev/null 2>&1
    printf 'ALGO=zstd\nPERCENT=50\nPRIORITY=100\n' > /etc/default/zramswap
    systemctl enable zramswap >/dev/null 2>&1; systemctl restart zramswap >/dev/null 2>&1
    swapon --noheadings --show=NAME 2>/dev/null | grep -q zram && echo "[*] Gumagana ang zram (50%)." || echo "[!] Hindi gumana ang zram (systemctl status zramswap)."
  else
    echo "[i] Walang zram module ang kernel ng VPS na ito."
  fi
  if swapon --noheadings --show=NAME 2>/dev/null | grep -qx /swapfile; then
    echo "[i] May /swapfile na."
  elif [ -e /swapfile ]; then
    echo "[!] May /swapfile na hindi naka-on. Hindi ginalaw."
  else
    local free; free=$(df -Pm / | awk 'NR==2{print $4}')
    if [ "${free:-0}" -lt 6144 ]; then
      echo "[!] Kulang ang disk (${free} MB libre, kailangan 6 GB)."
    else
      sw_on(){ chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon -p 10 /swapfile; }
      if ! { fallocate -l 4G /swapfile 2>/dev/null && sw_on 2>/dev/null; }; then
        swapoff /swapfile 2>/dev/null; rm -f /swapfile
        dd if=/dev/zero of=/swapfile bs=1M count=4096 status=none && sw_on || rm -f /swapfile
      fi
      if swapon --noheadings --show=NAME 2>/dev/null | grep -qx /swapfile; then
        grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw,pri=10 0 0' >> /etc/fstab
        echo "[*] Gumagana ang 4GB swapfile."
      else
        echo "[!] Hindi gumana ang swapfile."
      fi
    fi
  fi
  echo; swapon --show; free -h
}

logrotate_setup(){
  clear; echo "== AUTO-DELETE NG LOGS (pm2-logrotate) =="; echo
  pm2 describe pm2-logrotate >/dev/null 2>&1 || pm2 install pm2-logrotate || { echo "Hindi na-install."; return; }
  pm2 set pm2-logrotate:max_size 10M >/dev/null
  pm2 set pm2-logrotate:retain 7 >/dev/null
  pm2 set pm2-logrotate:compress true >/dev/null
  pm2 save >/dev/null 2>&1
  echo "Naka-set: 10MB bawat file, 7 kopya (binubura ang lampas), compressed."
  echo; du -sh /root/.pm2/logs 2>/dev/null
}

while :; do
  clear
  echo "===== AMBER BACKEND ====="
   if [ ! -f "$F" ]; then
    echo "(Wala pang .env.production: i-install muna.)"
    echo " 5) Install / Update"
    echo " 9) Dagdag memory (zram 50% + 4GB swap)"
    echo " 0) Labas"
    read -rp "> " c
    case $c in 5) install_backend; pause;; 9) mem_setup; pause;; 0) clear; exit 0;; esac
    continue
  fi
 echo " 1) Status"
  echo " 2) Transactions / customers"
  echo " 3) Secrets at config"
  echo " 4) Tools (restart, logs, backup)"
  echo " 5) Install / Update (zip)"
  echo " 6) Ipakita ang PINNED_PUBKEY"
  echo " 7) Gumawa ng bagong keypair"
  echo " 8) Rate limit (tingnan / i-test)"
  echo " 9) Dagdag memory (zram 50% + 4GB swap)"
  echo " 0) Labas"
  read -rp "> " c
  case $c in 1) status;; 2) pay_menu;; 3) secrets_menu;; 4) tools_menu;; 5) install_backend; pause;; 6) show_pubkey; pause;; 7) gen_keypair; pause;; 8) rl_menu;; 9) mem_setup; pause;; 0) clear; exit 0;; esac
done
EOF
chmod +x /usr/local/bin/backend
```

Pagkatapos, kahit saan sa VPS:

```
backend
```

**Mga option sa main menu:**

| # | Option | Gamit |
|---|--------|-------|
| 1 | Status | pm2, cloudflared, /pay check, haba ng bawat env |
| 2 | Transactions / customers | buod, pending, hanapin ang GCash ref o user ID. Nandito rin ang **6) MANUAL APPROVE** at **7) I-reject** |
| 3 | Secrets at config | tingnan o palitan ang laman ng `.env.production` |
| 4 | Tools | restart, logs, backup, cleanup, reset device |
| 5 | Install / Update (zip) | nagtatanong ng path ng zip at CF token, tapos tinatakbo ang `backend-install.sh` |
| 6 | Ipakita ang PINNED_PUBKEY | kinukuha ang public key mula sa `CONFIG_SIGN_PRIVATE` (ilagay sa app) |
| 7 | Gumawa ng bagong keypair | bagong `CONFIG_SIGN_PRIVATE` at `PINNED_PUBKEY` |
| 8 | Rate limit | tingnan ang counters (cfg/acct, na-block) at i-test kung gumagana (dapat 8 beses 403, tapos 429) |
| 9 | Dagdag memory | zram 50% + 4GB swapfile (puwede kahit hindi pa naka-install ang backend) |

> Babala sa #7: kapag pinalitan ang private key, hindi na magve-verify ang lumang app hangga't hindi napapalitan ang `PINNED_PUBKEY` at nare-release ang bagong APK. Huwag i-paste kahit saan ang `CONFIG_SIGN_PRIVATE`; ang public key lang ang puwede.

**Pag-update gamit ang menu:** ilagay ang bagong zip sa `/root/AMBERSSHVPN-main.zip` (i-download mula sa GitHub gaya ng nasa itaas), i-type ang `backend`, piliin ang `5`.

Tandaan: ang mga transaction ay nasa SQLite (`/opt/ambersshvpn/data/amber.db`), hindi na sa Firebase. Ang Firebase ay lumang kopya na lang.

### 1. Unang install / paglipat sa bagong VPS

```
bash <(wget -qO- https://raw.githubusercontent.com/noelrubio143/AMBERSSHVPN/main/backend-install.sh)
```

Isang takbo lang. Ang mga nilaktawang secret ay mailalagay sa `backend`.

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

Kung wala pang tunnel sa VPS na ito (itatanong ang token):

```
bash <(wget -qO- https://raw.githubusercontent.com/noelrubio143/AMBERSSHVPN/main/backend-install.sh)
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
