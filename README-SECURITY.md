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
