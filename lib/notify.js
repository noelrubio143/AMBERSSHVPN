import { admin, adminDb } from '@/lib/firebase-admin';

// Sends a push notification to every admin phone registered in "adminDevices"
// (the AMBERMANAGER app registers its token there). Never throws: a failed push
// must not break the customer's payment submission.
// Returns { devices, sent, failed }.
export async function notifyAdmins(title, body) {
  const result = { devices: 0, sent: 0, failed: 0 };
  try {
    const fcm = admin.messaging();
    if (!fcm) return result; // walang FIREBASE_* sa .env.production -> walang push
    const snap = await adminDb.collection('adminDevices').limit(20).get();
    const tokens = snap.docs.map((d) => d.id);
    result.devices = tokens.length;
    if (!tokens.length) return result;

    const res = await fcm.sendEachForMulticast({
      tokens,
      notification: { title, body },
      data: { type: 'payment', title, body },
      android: {
        priority: 'high',
        ttl: 60 * 60 * 1000,
        notification: { channelId: 'payments_alert', sound: 'default', defaultVibrateTimings: true },
      },
    });
    result.sent = res.successCount;
    result.failed = res.failureCount;

    // Remove tokens that no longer exist (app uninstalled / token changed).
    const dead = [];
    res.responses.forEach((r, i) => {
      if (r.success) return;
      const code = (r.error && r.error.code) || '';
      if (/registration-token-not-registered|invalid-registration-token|invalid-argument/.test(code)) {
        dead.push(tokens[i]);
      }
    });
    await Promise.all(dead.map((t) => adminDb.collection('adminDevices').doc(t).delete()));
  } catch (err) {
    console.error('notifyAdmins failed:', err);
  }
  return result;
}
