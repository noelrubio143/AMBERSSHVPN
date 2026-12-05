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
