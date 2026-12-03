import { initializeApp, getApps } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

// App Check does not make browser-side verification trustworthy on its own,
// but it does stop a plain console script or curl-with-SDK from writing
// attendance rows. Enable enforcement for Firestore in the Firebase console
// once requests are flowing; until then this only attaches tokens.
const APP_CHECK_SITE_KEY = process.env.NEXT_PUBLIC_FIREBASE_APPCHECK_SITE_KEY;
const APP_CHECK_DEBUG = process.env.NEXT_PUBLIC_FIREBASE_APPCHECK_DEBUG === 'true';

let app;
let auth;
let db;
let appCheck;

if (typeof window !== 'undefined') {
  app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);

  if (APP_CHECK_SITE_KEY) {
    if (APP_CHECK_DEBUG) {
      // Prints a token to the console to register in the Firebase console for
      // local development. Never enable this in production.
      self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
    }
    try {
      appCheck = initializeAppCheck(app, {
        provider: new ReCaptchaV3Provider(APP_CHECK_SITE_KEY),
        isTokenAutoRefreshEnabled: true,
      });
    } catch {
      // A misconfigured key must not take the whole app down.
    }
  }

  auth = getAuth(app);
  db = getFirestore(app);
}

export { auth, db, appCheck };
export default app;
