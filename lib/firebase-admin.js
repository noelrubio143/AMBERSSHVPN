// lib/firebase-admin.js
// Pangalan ay pareho pa rin para hindi na galawin ang mga route. Ang DATABASE ay SQLite na (lib/db.js).
// Firebase ay para na lang sa PUSH NOTIFICATION (FCM) papunta sa AMBERMANAGER - hindi ito kayang palitan ng SQLite.
// Kung walang FIREBASE_* sa .env.production, laktaw lang ang push (gumagana pa rin ang lahat ng iba).
import { adminDb, FieldValue, FieldPath } from '@/lib/db';

let fcm = null;
function messaging() {
  const { FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY } = process.env;
  if (!FIREBASE_PROJECT_ID || !FIREBASE_CLIENT_EMAIL || !FIREBASE_PRIVATE_KEY) return null;
  if (!fcm) {
    // eslint-disable-next-line global-require
    const fb = require('firebase-admin');
    if (!fb.apps.length) {
      fb.initializeApp({
        credential: fb.credential.cert({
          projectId: FIREBASE_PROJECT_ID,
          clientEmail: FIREBASE_CLIENT_EMAIL,
          privateKey: FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
        }),
      });
    }
    fcm = fb.messaging();
  }
  return fcm;
}

const admin = { firestore: { FieldPath }, messaging };

export { admin, adminDb, FieldValue };
