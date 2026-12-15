# Sealed config (protocol v2) - deploy order matters

1. `node scripts/gen-keys.mjs`  -> prints CONFIG_SIGN_PRIVATE and PINNED_PUBKEY.
2. Vercel -> Environment Variables:
   - `CONFIG_SIGN_PRIVATE` = the private value (never commit it, never put it in the app)
   - `CONFIG_FILE_SECRET`  = NEW secret (rotate it, see step 5)
   Redeploy. Old apps keep working (legacy response) until step 6.
3. AMBERV2RAY: put PINNED_PUBKEY into `security/VBSealedConfig.kt` (`PINNED_PUBKEY`), bump version, release.
   The APK no longer contains any key that can decrypt the config.
4. AMBERMANAGER: VBPublishCrypto.SHARED_SECRET must equal CONFIG_FILE_SECRET. Change it, then publish again
   (the old secret is inside released APKs, so treat it as public).
5. Also change VBPublishCrypto's secret ONLY in the Manager (owner app) + Vercel. AMBERV2RAY must not have it.
6. When most users updated: set `LEGACY_CONFIG=off` on Vercel. Old apps then get 426 "Please update".

What this fixes: nobody can decrypt the config by unzipping the APK, replaying/capturing traffic, or faking the server.
What it does NOT fix: a user who runs the app on a rooted phone can still read what the app is using at runtime.
For that: short-lived per-device accounts (next step).

# Device-bound panel token (panel-token v2)

The app signs `panel-token|<userId>|<ts>` with a Keystore key and sends `pub`, `sig`, `ts`, `cert`.
First valid request binds the public key to the user (`users/{userId}.devicePub`); later requests must match.

Vercel env:
- `REQUIRE_DEVICE_SIG` = `on` once most users updated (old apps get 426 "Please update the app."). Default: off.
- `APP_CERT_SHA256`    = SHA-256 fingerprint(s) of your release signing cert (optional, weak: the app reports it itself).
- `PANEL_SECRET` must stay equal to /etc/trial-portal.secret on every VPS.

AMBERMANAGER -> "Reset device" calls `POST /api/admin/reset-device {userId}` (header x-admin-key) when a customer
changes phone and sees "device does not match".


# Per-device short-lived accounts (`/api/account-token`)

New route. The app asks for a 5-minute token that is good for ONE VPS host and ONE one-time app key (`epk`):
`POST /api/account-token {userId, server, epk, pub, sig, ts, cert}`; `sig` is the Keystore signature over
`account|<userId>|<ts>|<server>|<sha256(epk)>` (a signature for panel-token can not be replayed here).
Only an active subscriber gets a token; the device key is bound like in panel-token (and a signature is always required).
The app then sends the token to `server.py` (`POST /api/lease` on the VPS), which creates the account and answers
encrypted for `epk`, so the plain-HTTP reply can not be read by anybody else, even with a captured token.

Vercel env: nothing new. `PANEL_SECRET` must equal `/etc/trial-portal.secret` on every VPS (same as panel-token).
Rate limits (`lib/rate-limit.js`): `acctIp` 120/min, `acctUser` 10 per 10 min (the app asks about once per 3 hours).
In AMBERMANAGER tick "Dynamic account" on a profile (leave username / password / UUID empty). Old apps ignore the flag and
would ask the user for a login, so publish a config with dynamic profiles only after the new AMBERV2RAY is released.


# RR03: key ng .rr file ay nasa VPS (para sa AMBER CUSTOM)

Walang key sa file at walang key sa APK. Ang file ay may random `fileId` lang; ang key ay nasa SQLite ng backend (naka-encrypt, derived sa ADMIN_SECRET).

- Export sa AMBER CUSTOM (walang password) -> nire-register ng app ang (fileId, key) sa `POST /api/admin/rr-key` gamit ang x-admin-key mo.
- Import ng customer (walang password) -> `POST /api/rr-key`: pirmado ng Keystore key ng phone, sealed ang sagot para sa app na iyon lang.
- Limits: `RRKEY_MAX_DEVICES` (default 3 device kada file), expiry, rate limit kada IP at kada file.
- Revoke: `curl -X POST https://api.DOMAIN/api/admin/rr-key -H "x-admin-key: $ADMIN_SECRET" -H "Content-Type: application/json" -d '{"fileId":"<32 hex>","action":"revoke"}'`
- Reset ng device list (nagpalit ng phone): `"action":"reset-devices"`.
- Status: `GET /api/admin/rr-key?fileId=<32 hex>` (walang key na ibinabalik).
- Huwag palitan ang ADMIN_SECRET nang hindi nagre-re-export ng mga file (nakadepende dito ang pag-encrypt ng mga key sa DB).
