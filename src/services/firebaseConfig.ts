import { initializeApp, getApps, deleteApp, type FirebaseApp } from 'firebase/app';
import {
  initializeFirestore,
  getFirestore,
  memoryLocalCache,
  type Firestore,
} from 'firebase/firestore';
import { getStorage, type FirebaseStorage } from 'firebase/storage';
import type { FirebaseConfig } from '../types';

export const DEFAULT_FIREBASE_CONFIG: FirebaseConfig = {
  apiKey: 'AIzaSyDHduWrAR2JDg0DLU4cbp1edlf_OCEJnxY',
  authDomain: 'cbt-mts-nurul-hijrah-baru.firebaseapp.com',
  projectId: 'cbt-mts-nurul-hijrah-baru',
  storageBucket: 'cbt-mts-nurul-hijrah-baru.firebasestorage.app',
  messagingSenderId: '148205198928',
  appId: '1:148205198928:web:589f2dea49c545e84dfb55',
};

const STORAGE_KEY_CONFIG = 'cbt_nh_firebase_config_v1';
const STORAGE_KEY_FORCE_LOCAL = 'cbt_nh_force_local_v1';

let activeApp: FirebaseApp | null = null;
let activeDb: Firestore | null = null;
let activeStorage: FirebaseStorage | null = null;

export function getStoredFirebaseConfig(): FirebaseConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CONFIG);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<FirebaseConfig>;
      if (parsed.apiKey && parsed.projectId && parsed.appId) {
        return {
          apiKey: parsed.apiKey,
          authDomain: parsed.authDomain || `${parsed.projectId}.firebaseapp.com`,
          projectId: parsed.projectId,
          storageBucket: parsed.storageBucket || `${parsed.projectId}.firebasestorage.app`,
          messagingSenderId: parsed.messagingSenderId || '',
          appId: parsed.appId,
        };
      }
    }
  } catch {
    // ignore invalid local JSON
  }
  return DEFAULT_FIREBASE_CONFIG;
}

export function saveStoredFirebaseConfig(config: FirebaseConfig): void {
  localStorage.setItem(STORAGE_KEY_CONFIG, JSON.stringify(config));
}

export function resetStoredFirebaseConfig(): void {
  localStorage.removeItem(STORAGE_KEY_CONFIG);
}

export function isLocalForced(): boolean {
  return localStorage.getItem(STORAGE_KEY_FORCE_LOCAL) === '1';
}

export function setLocalForced(forced: boolean): void {
  if (forced) {
    localStorage.setItem(STORAGE_KEY_FORCE_LOCAL, '1');
  } else {
    localStorage.removeItem(STORAGE_KEY_FORCE_LOCAL);
  }
}

export async function initFirebaseClients(config: FirebaseConfig): Promise<{
  app: FirebaseApp;
  db: Firestore;
  storage: FirebaseStorage;
}> {
  const existing = getApps().find((a) => a.name === 'cbt-nh-main');
  if (existing && activeApp === existing && activeDb && activeStorage) {
    const prevOpts = existing.options;
    if (prevOpts.projectId === config.projectId && prevOpts.apiKey === config.apiKey) {
      return { app: activeApp, db: activeDb, storage: activeStorage };
    }
    await deleteApp(existing);
    activeApp = null;
    activeDb = null;
    activeStorage = null;
  }

  const app = initializeApp(config, 'cbt-nh-main');
  let db: Firestore;
  try {
    // Use memoryLocalCache to prevent stale persistent IndexedDB lock/cache across student phone reloads
    db = initializeFirestore(app, {
      localCache: memoryLocalCache(),
    });
  } catch {
    db = getFirestore(app);
  }
  const storage = getStorage(app);

  activeApp = app;
  activeDb = db;
  activeStorage = storage;

  return { app, db, storage };
}

export function getActiveStorage(): FirebaseStorage | null {
  return activeStorage;
}
