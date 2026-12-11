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
restart(){
  ( cd "$D" || exit 1
    if pm2 describe ambersshvpn >/dev/null 2>&1; then pm2 restart ambersshvpn --update-env >/dev/null 2>&1
    elif [ -d .next ]; then pm2 start npm --name ambersshvpn -- start -- -H 127.0.0.1 -p 3000 >/dev/null 2>&1 && pm2 save >/dev/null 2>&1
    else exit 1; fi
  ) && echo "Na-restart ang app." || echo "Pumalya ang restart. Patakbuhin ang install (backend-install.sh)."
}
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
