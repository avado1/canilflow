import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import { getAI, GoogleAIBackend } from 'firebase/ai';
import { getFunctions } from 'firebase/functions';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';

async function loadAppConfig() {
  const localCfg = self.CANILFLOW_FIREBASE_CONFIG;
  if (localCfg?.firebaseConfig?.apiKey) {
    return localCfg;
  }
  try {
    const res = await fetch('/__/firebase/init.json');
    if (res.ok) {
      const hostingConfig = await res.json();
      return {
        appId: localCfg?.appId || 'canilsistema1',
        databaseId: localCfg?.databaseId || 'bancodedadoscanil1',
        appCheckSiteKey: localCfg?.appCheckSiteKey || '',
        vapidKey: localCfg?.vapidKey || '',
        firebaseConfig: hostingConfig
      };
    }
  } catch (_) {}
  throw new Error('Configuração do Firebase ausente. Copie public/firebase-config.example.js para public/firebase-config.js.');
}

export const APP_CONFIG = await loadAppConfig();
export const firebaseApp = initializeApp(APP_CONFIG.firebaseConfig);

// Firebase App Check (protege Firebase AI Logic, Firestore, Functions e Storage em produção)
export let appCheckStatus = { enabled: false, mode: 'inactive' };
const appCheckSiteKey = (APP_CONFIG.appCheckSiteKey || '').trim();
if (appCheckSiteKey) {
  try {
    if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
      self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
    }
    initializeAppCheck(firebaseApp, {
      provider: new ReCaptchaEnterpriseProvider(appCheckSiteKey),
      isTokenAutoRefreshEnabled: true
    });
    appCheckStatus = { enabled: true, mode: 'recaptcha-enterprise' };
  } catch (err) {
    console.warn('[App Check] Não foi possível inicializar:', err?.message || err);
  }
}

export const auth = getAuth(firebaseApp);
auth.languageCode = 'pt-BR';

// Persistência Offline-First no Firestore (resiliência em áreas do canil com sinal fraco de Wi-Fi/4G)
let firestoreInstance;
export let offlinePersistenceEnabled = false;
try {
  firestoreInstance = initializeFirestore(
    firebaseApp,
    { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) },
    APP_CONFIG.databaseId
  );
  offlinePersistenceEnabled = true;
} catch (_) {
  firestoreInstance = getFirestore(firebaseApp, APP_CONFIG.databaseId);
}

export const db = firestoreInstance;
export const storage = getStorage(firebaseApp);
export const ai = getAI(firebaseApp, { backend: new GoogleAIBackend() });
export const functions = getFunctions(firebaseApp, 'southamerica-east1');

export const DATA_PATH = ['artifacts', APP_CONFIG.appId, 'public', 'data'];
