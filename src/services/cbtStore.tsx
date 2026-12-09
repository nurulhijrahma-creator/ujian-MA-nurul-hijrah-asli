import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getDocsFromServer,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  ClassRoom,
  DatabaseStatusInfo,
  ExamSchedule,
  ExamSession,
  FirebaseConfig,
  GlobalSyncBroadcast,
  GlobalSyncEventType,
  GoogleSheetsConfig,
  ProctorWarning,
  QuestionBank,
  Role,
  StudentFeedback,
  StudentParticipant,
  Subject,
  SurveillanceMedia,
  UserAccount,
  WebRtcSignal,
} from '../types';
import {
  DEFAULT_FIREBASE_CONFIG,
  getStoredFirebaseConfig,
  initFirebaseClients,
  isLocalForced,
  resetStoredFirebaseConfig,
  saveStoredFirebaseConfig,
  setLocalForced,
} from './firebaseConfig';
import {
  DEFAULT_SHEETS_CONFIG,
  SEED_BANKS,
  SEED_CLASSES,
  SEED_SCHEDULES,
  SEED_STUDENTS,
  SEED_SUBJECTS,
  SEED_USERS,
} from './seedData';
import { deleteSurveillanceStorageFile, SEVEN_DAYS_MS } from './surveillanceService';
import {
  normalizeBank,
  normalizeClass,
  normalizeSchedule,
  normalizeSession,
  normalizeStudent,
  normalizeStudentFeedback,
  normalizeSubject,
  normalizeUser,
} from '../utils/firestoreNormalizers';
import { appendProctorWarning, createProctorWarning } from '../utils/proctorWarnings';
import { clampAlarmVolumeBoost } from './alarmAudioService';
import { resolveSessionScore } from '../utils/scoring';
import {
  applyPendingOpsToCollection,
  buildCanonicalSessionId,
  canApplySessionPatch,
  enqueueCoalescedPendingOp,
  findMatchingStudentSessions,
  normalizeParticipantNumber,
  type PendingWriteOp,
} from '../utils/sessionLifecycle';
import {
  areSyncScopesEqual,
  compactSnapshotForLocalStorage,
  resolveSyncSubscriptions,
  type SyncScope,
} from '../utils/syncOptimization';

const LOCAL_STORE_KEY = 'cbt_nh_local_db_v1';
const BROADCAST_CHANNEL_NAME = 'cbt_nh_realtime_sync';

interface LocalSnapshot {
  users: UserAccount[];
  subjects: Subject[];
  classes: ClassRoom[];
  students: StudentParticipant[];
  banks: QuestionBank[];
  schedules: ExamSchedule[];
  sessions: ExamSession[];
  feedbacks: StudentFeedback[];
  surveillance: SurveillanceMedia[];
  webrtcSignals: WebRtcSignal[];
  sheetsConfig: GoogleSheetsConfig;
  lastBroadcast?: GlobalSyncBroadcast | null;
  syncVersion: number;
}

function getInitialLocalSnapshot(): LocalSnapshot {
  try {
    const raw = localStorage.getItem(LOCAL_STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalSnapshot>;
      if (Array.isArray(parsed.users) && parsed.users.length > 0) {
        return {
          users: parsed.users.map((u, idx) =>
            normalizeUser(u as unknown as Record<string, unknown>, (u as { id?: string })?.id || `usr_${idx}`)
          ),
          subjects: Array.isArray(parsed.subjects)
            ? parsed.subjects.map((s, idx) =>
                normalizeSubject(s as unknown as Record<string, unknown>, (s as { id?: string })?.id || `sub_${idx}`)
              )
            : SEED_SUBJECTS,
          classes: Array.isArray(parsed.classes)
            ? parsed.classes.map((c, idx) =>
                normalizeClass(c as unknown as Record<string, unknown>, (c as { id?: string })?.id || `cls_${idx}`)
              )
            : SEED_CLASSES,
          students: Array.isArray(parsed.students)
            ? parsed.students.map((st, idx) =>
                normalizeStudent(st as unknown as Record<string, unknown>, (st as { id?: string })?.id || `stu_${idx}`)
              )
            : SEED_STUDENTS,
          banks: Array.isArray(parsed.banks)
            ? parsed.banks.map((b, idx) =>
                normalizeBank(b as unknown as Record<string, unknown>, (b as { id?: string })?.id || `bnk_${idx}`)
              )
            : SEED_BANKS,
          schedules: Array.isArray(parsed.schedules)
            ? parsed.schedules.map((sch, idx) =>
                normalizeSchedule(sch as unknown as Record<string, unknown>, (sch as { id?: string })?.id || `sch_${idx}`)
              )
            : SEED_SCHEDULES,
          sessions: Array.isArray(parsed.sessions)
            ? parsed.sessions.map((ses, idx) =>
                normalizeSession(ses as unknown as Record<string, unknown>, (ses as { id?: string })?.id || `ses_${idx}`)
              )
            : [],
          feedbacks: Array.isArray(parsed.feedbacks)
            ? parsed.feedbacks.map((fb, idx) =>
                normalizeStudentFeedback(fb as unknown as Record<string, unknown>, (fb as { id?: string })?.id || `fb_${idx}`)
              )
            : [],
          surveillance: Array.isArray(parsed.surveillance) ? parsed.surveillance : [],
          webrtcSignals: Array.isArray(parsed.webrtcSignals) ? parsed.webrtcSignals : [],
          sheetsConfig: parsed.sheetsConfig ?? DEFAULT_SHEETS_CONFIG,
          lastBroadcast: parsed.lastBroadcast ?? null,
          syncVersion: parsed.syncVersion ?? 1,
        };
      }
    }
  } catch {
    // ignore corrupted local snapshot
  }

  const seeded: LocalSnapshot = {
    users: SEED_USERS,
    subjects: SEED_SUBJECTS,
    classes: SEED_CLASSES,
    students: SEED_STUDENTS,
    banks: SEED_BANKS,
    schedules: SEED_SCHEDULES,
    sessions: [],
    feedbacks: [],
    surveillance: [],
    webrtcSignals: [],
    sheetsConfig: DEFAULT_SHEETS_CONFIG,
    lastBroadcast: null,
    syncVersion: 1,
  };
  try {
    localStorage.setItem(LOCAL_STORE_KEY, JSON.stringify(seeded));
  } catch {
    // ignore quota error
  }
  return seeded;
}

function saveLocalSnapshot(snap: LocalSnapshot): void {
  try {
    const compacted = compactSnapshotForLocalStorage(snap, {
      preserveMediaForLocalMode: isLocalForced(),
    });
    localStorage.setItem(LOCAL_STORE_KEY, JSON.stringify(compacted));
  } catch {
    // ignore quota error
  }
}

interface CbtStoreValue {
  loading: boolean;
  dbStatus: DatabaseStatusInfo;
  firebaseConfig: FirebaseConfig;
  globalBroadcast: GlobalSyncBroadcast | null;
  syncScope: SyncScope;
  setSyncScope: (scope: SyncScope) => void;
  lookupStudentSessions: (scheduleId: string, noPeserta: string) => Promise<ExamSession[]>;
  ensureBankLoaded: (bankId: string) => Promise<QuestionBank | undefined>;
  users: UserAccount[];
  subjects: Subject[];
  classes: ClassRoom[];
  students: StudentParticipant[];
  banks: QuestionBank[];
  schedules: ExamSchedule[];
  sessions: ExamSession[];
  feedbacks: StudentFeedback[];
  surveillance: SurveillanceMedia[];
  webrtcSignals: WebRtcSignal[];
  sheetsConfig: GoogleSheetsConfig;
  refreshFromServer: () => Promise<void>;
  flushPendingWrites: () => Promise<boolean>;
  isSessionRemoteConfirmed: (id: string) => boolean;
  hasPendingSessionWrite: (id: string) => boolean;
  broadcastGlobalUpdate: (
    eventType: GlobalSyncEventType,
    summary: string,
    actorName?: string
  ) => Promise<void>;
  testAndSaveFirebaseConfig: (cfg: FirebaseConfig) => Promise<{ ok: boolean; message: string }>;
  forceLocalMode: (forced: boolean) => Promise<void>;
  resetToDefaultFirebaseConfig: () => Promise<{ ok: boolean; message: string }>;
  upsertUser: (user: UserAccount) => Promise<void>;
  deleteUser: (id: string) => Promise<void>;
  bulkImportUsers: (items: UserAccount[]) => Promise<void>;
  upsertSubject: (subj: Subject) => Promise<void>;
  deleteSubject: (id: string) => Promise<void>;
  upsertClass: (cls: ClassRoom) => Promise<void>;
  deleteClass: (id: string) => Promise<void>;
  upsertStudent: (stu: StudentParticipant) => Promise<void>;
  deleteStudent: (id: string) => Promise<void>;
  bulkImportStudents: (items: StudentParticipant[]) => Promise<void>;
  upsertBank: (bank: QuestionBank) => Promise<void>;
  deleteBank: (id: string) => Promise<void>;
  upsertSchedule: (schedule: ExamSchedule) => Promise<void>;
  deleteSchedule: (id: string) => Promise<void>;
  upsertSession: (session: ExamSession) => Promise<boolean>;
  patchSession: (
    id: string,
    partial: Partial<ExamSession>,
    options?: { broadcastSummary?: string }
  ) => Promise<boolean>;
  sendProctorWarning: (
    sessionId: string,
    payload: { message: string; senderName: string; senderRole: Role }
  ) => Promise<ProctorWarning | null>;
  sendBulkProctorWarnings: (
    sessionIds: string[],
    payload: { message: string; senderName: string; senderRole: Role }
  ) => Promise<{ sentCount: number }>;
  setStudentVolumeBoost: (
    sessionId: string,
    volumeBoost: number,
    actorName: string
  ) => Promise<boolean>;
  setBulkStudentVolumeBoost: (
    sessionIds: string[],
    volumeBoost: number,
    actorName: string
  ) => Promise<{ updatedCount: number }>;
  deleteSession: (id: string) => Promise<void>;
  submitStudentFeedback: (feedback: StudentFeedback) => Promise<boolean>;
  markFeedbackRead: (feedbackId: string, role: Role) => Promise<void>;
  replyToFeedback: (feedbackId: string, balasan: string, actor: UserAccount) => Promise<void>;
  deleteFeedback: (feedbackId: string) => Promise<void>;
  addSurveillanceMedia: (item: SurveillanceMedia) => Promise<void>;
  cleanupOldSurveillance: (maxAgeMs?: number) => Promise<number>;
  upsertWebRtcSignal: (signal: WebRtcSignal) => Promise<void>;
  deleteWebRtcSignal: (id: string) => Promise<void>;
  saveSheetsConfig: (cfg: GoogleSheetsConfig) => Promise<void>;
  syncResultsToGoogleSheets: (
    targetSessions?: ExamSession[]
  ) => Promise<{ ok: boolean; message: string }>;
}

const CbtStoreContext = createContext<CbtStoreValue | null>(null);

const COLLECTIONS = {
  users: 'cbt_users',
  subjects: 'cbt_subjects',
  classes: 'cbt_classes',
  students: 'cbt_students',
  banks: 'cbt_banks',
  schedules: 'cbt_schedules',
  sessions: 'cbt_sessions',
  feedback: 'cbt_feedback',
  surveillance: 'cbt_surveillance',
  webrtc: 'cbt_webrtc',
  settings: 'cbt_settings',
} as const;

function stripUndefinedDeep<T>(val: T): T {
  if (Array.isArray(val)) {
    return val.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return val;
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} (timeout ${ms}ms)`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const CbtStoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialLocal = useRef<LocalSnapshot>(getInitialLocalSnapshot());
  const [loading, setLoading] = useState(true);
  const [firebaseConfig, setFirebaseConfig] = useState<FirebaseConfig>(() => getStoredFirebaseConfig());
  const [users, setUsers] = useState<UserAccount[]>(initialLocal.current.users);
  const [subjects, setSubjects] = useState<Subject[]>(initialLocal.current.subjects);
  const [classes, setClasses] = useState<ClassRoom[]>(initialLocal.current.classes);
  const [students, setStudents] = useState<StudentParticipant[]>(initialLocal.current.students);
  const [banks, setBanks] = useState<QuestionBank[]>(initialLocal.current.banks);
  const [schedules, setSchedules] = useState<ExamSchedule[]>(initialLocal.current.schedules);
  const [sessions, setSessions] = useState<ExamSession[]>(initialLocal.current.sessions);
  const [feedbacks, setFeedbacks] = useState<StudentFeedback[]>(initialLocal.current.feedbacks);
  const [surveillance, setSurveillance] = useState<SurveillanceMedia[]>(initialLocal.current.surveillance);
  const [webrtcSignals, setWebrtcSignals] = useState<WebRtcSignal[]>(initialLocal.current.webrtcSignals);
  const [sheetsConfig, setSheetsConfig] = useState<GoogleSheetsConfig>(initialLocal.current.sheetsConfig);
  const [globalBroadcast, setGlobalBroadcast] = useState<GlobalSyncBroadcast | null>(
    initialLocal.current.lastBroadcast ?? null
  );
  const [dbStatus, setDbStatus] = useState<DatabaseStatusInfo>({
    mode: isLocalForced() ? 'local_forced' : 'firebase',
    label: isLocalForced() ? 'Mode Lokal (Dipaksa)' : 'Menghubungkan Firebase Firestore...',
    projectId: firebaseConfig.projectId,
    lastCheckedAt: Date.now(),
    syncVersion: initialLocal.current.syncVersion,
    lastBroadcast: initialLocal.current.lastBroadcast ?? null,
  });

  const [syncScope, setSyncScopeState] = useState<SyncScope>({ route: 'landing' });

  const firestoreRef = useRef<Firestore | null>(null);
  const activeConfigRef = useRef<FirebaseConfig>(firebaseConfig);
  activeConfigRef.current = firebaseConfig;
  const syncScopeRef = useRef<SyncScope>(syncScope);
  const unsubsRef = useRef<Unsubscribe[]>([]);
  const broadcastRef = useRef<BroadcastChannel | null>(null);
  const lastSeenBroadcastRevRef = useRef<number>(
    initialLocal.current.lastBroadcast?.revision ?? 0
  );
  const pendingOpsRef = useRef<PendingWriteOp[]>([]);
  const inFlightOpsRef = useRef<Map<string, { op: PendingWriteOp; token: symbol }>>(new Map());
  const deletedSessionIdsRef = useRef<Set<string>>(new Set());
  const remoteConfirmedSessionIdsRef = useRef<Set<string>>(new Set());
  const lastReconnectAttemptRef = useRef<number>(0);
  const hasSeedCheckedRef = useRef(false);
  const localSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bumpVersionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const broadcastWriteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingBroadcastPayloadRef = useRef<GlobalSyncBroadcast | null>(null);
  const lastBroadcastWriteAtRef = useRef<number>(0);

  const GLOBAL_BROADCAST_DOC_ID = 'global_broadcast';
  const PENDING_OPS_KEY = 'cbt_nh_pending_ops_v1';

  useEffect(() => {
    try {
      const raw = localStorage.getItem(PENDING_OPS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) pendingOpsRef.current = parsed as PendingWriteOp[];
      }
    } catch {
      // ignore
    }
  }, []);

  const savePendingOps = useCallback(() => {
    try {
      localStorage.setItem(PENDING_OPS_KEY, JSON.stringify(pendingOpsRef.current));
    } catch {
      // ignore
    }
  }, []);

  const queuePendingOp = useCallback(
    (op: PendingWriteOp) => {
      pendingOpsRef.current = enqueueCoalescedPendingOp(pendingOpsRef.current, op);
      savePendingOps();
    },
    [savePendingOps]
  );

  const getEffectivePendingOps = useCallback((): PendingWriteOp[] => {
    let combined = [...pendingOpsRef.current];
    for (const entry of inFlightOpsRef.current.values()) {
      combined = enqueueCoalescedPendingOp(combined, entry.op);
    }
    return combined;
  }, []);

  const isSessionRemoteConfirmed = useCallback(
    (id: string) => remoteConfirmedSessionIdsRef.current.has(id),
    []
  );

  const hasPendingSessionWrite = useCallback(
    (id: string) =>
      inFlightOpsRef.current.has(`${COLLECTIONS.sessions}::${id}`) ||
      pendingOpsRef.current.some(
        (op) => op.colName === COLLECTIONS.sessions && op.id === id
      ),
    []
  );

  const stateRef = useRef<LocalSnapshot>(initialLocal.current);

  const scheduleLocalSave = useCallback((snap: LocalSnapshot, immediate = false) => {
    stateRef.current = snap;
    if (immediate) {
      if (localSaveTimerRef.current) {
        clearTimeout(localSaveTimerRef.current);
        localSaveTimerRef.current = null;
      }
      saveLocalSnapshot(snap);
      return;
    }
    if (localSaveTimerRef.current) return;
    localSaveTimerRef.current = setTimeout(() => {
      localSaveTimerRef.current = null;
      saveLocalSnapshot(stateRef.current);
    }, 900);
  }, []);

  const updateLocalSnapshotKey = useCallback(
    <K extends keyof LocalSnapshot>(key: K, value: LocalSnapshot[K]) => {
      const next: LocalSnapshot = {
        ...stateRef.current,
        [key]: value,
        syncVersion: stateRef.current.syncVersion + 1,
      };
      scheduleLocalSave(next, isLocalForced());
    },
    [scheduleLocalSave]
  );

  useEffect(() => {
    const snap: LocalSnapshot = {
      users,
      subjects,
      classes,
      students,
      banks,
      schedules,
      sessions,
      feedbacks,
      surveillance,
      webrtcSignals,
      sheetsConfig,
      lastBroadcast: globalBroadcast,
      syncVersion: dbStatus.syncVersion,
    };
    scheduleLocalSave(snap, isLocalForced());
  }, [users, subjects, classes, students, banks, schedules, sessions, feedbacks, surveillance, webrtcSignals, sheetsConfig, globalBroadcast, dbStatus.syncVersion, scheduleLocalSave]);

  useEffect(() => {
    const flushLocal = () => {
      if (localSaveTimerRef.current) {
        clearTimeout(localSaveTimerRef.current);
        localSaveTimerRef.current = null;
        saveLocalSnapshot(stateRef.current);
      }
    };
    window.addEventListener('pagehide', flushLocal);
    window.addEventListener('beforeunload', flushLocal);
    return () => {
      window.removeEventListener('pagehide', flushLocal);
      window.removeEventListener('beforeunload', flushLocal);
      flushLocal();
    };
  }, []);

  const notifyBroadcast = useCallback(() => {
    try {
      broadcastRef.current?.postMessage({ type: 'SYNC_UPDATED', ts: Date.now() });
    } catch {
      // ignore
    }
  }, []);

  const clearListeners = useCallback(() => {
    unsubsRef.current.forEach((u) => {
      try {
        u();
      } catch {
        // ignore
      }
    });
    unsubsRef.current = [];
  }, []);

  const seedFirestoreIfEmpty = useCallback(async (db: Firestore) => {
    const usersSnap = await getDocsFromServer(
      query(collection(db, COLLECTIONS.users), limit(1))
    );
    if (!usersSnap.empty) return;

    const batch = writeBatch(db);
    for (const u of SEED_USERS) batch.set(doc(db, COLLECTIONS.users, u.id), stripUndefinedDeep(u));
    for (const s of SEED_SUBJECTS) batch.set(doc(db, COLLECTIONS.subjects, s.id), stripUndefinedDeep(s));
    for (const c of SEED_CLASSES) batch.set(doc(db, COLLECTIONS.classes, c.id), stripUndefinedDeep(c));
    for (const st of SEED_STUDENTS) batch.set(doc(db, COLLECTIONS.students, st.id), stripUndefinedDeep(st));
    for (const b of SEED_BANKS) batch.set(doc(db, COLLECTIONS.banks, b.id), stripUndefinedDeep(b));
    for (const sch of SEED_SCHEDULES) batch.set(doc(db, COLLECTIONS.schedules, sch.id), stripUndefinedDeep(sch));
    batch.set(doc(db, COLLECTIONS.settings, 'google_sheets'), stripUndefinedDeep(DEFAULT_SHEETS_CONFIG));
    await batch.commit();
  }, []);


  const scheduleBumpVersion = useCallback((projectId?: string) => {
    if (bumpVersionTimerRef.current) return;
    bumpVersionTimerRef.current = setTimeout(() => {
      bumpVersionTimerRef.current = null;
      setDbStatus((prev) => ({
        ...prev,
        mode: 'firebase',
        label: 'Mode Online (Firebase Firestore)',
        projectId: projectId ?? activeConfigRef.current.projectId,
        lastCheckedAt: Date.now(),
        syncVersion: prev.syncVersion + 1,
        errorMessage: undefined,
      }));
    }, 250);
  }, []);

  const attachScopedListeners = useCallback(
    (db: Firestore, scope: SyncScope, projectId?: string) => {
      clearListeners();
      const plan = resolveSyncSubscriptions(scope);

      const handleSnapshotError = (err: Error) => {
        setDbStatus((prev) => ({
          ...prev,
          lastCheckedAt: Date.now(),
          errorMessage: err.message,
        }));
      };

      const unsubs: Unsubscribe[] = [];

      if (plan.listenUsers) {
        unsubs.push(
          onSnapshot(
            collection(db, COLLECTIONS.users),
            (snap) => {
              const rawList = snap.docs.map((d) =>
                normalizeUser(d.data() as Record<string, unknown>, d.id)
              );
              const list = applyPendingOpsToCollection(
                COLLECTIONS.users,
                rawList,
                getEffectivePendingOps(),
                normalizeUser
              );
              setUsers(list.length > 0 ? list : SEED_USERS);
              scheduleBumpVersion(projectId);
            },
            handleSnapshotError
          )
        );
      }

      if (plan.listenSubjects) {
        unsubs.push(
          onSnapshot(
            collection(db, COLLECTIONS.subjects),
            (snap) => {
              const list = applyPendingOpsToCollection(
                COLLECTIONS.subjects,
                snap.docs.map((d) => normalizeSubject(d.data() as Record<string, unknown>, d.id)),
                getEffectivePendingOps(),
                normalizeSubject
              );
              setSubjects(list);
              scheduleBumpVersion(projectId);
            },
            handleSnapshotError
          )
        );
      }

      if (plan.listenClasses) {
        unsubs.push(
          onSnapshot(
            collection(db, COLLECTIONS.classes),
            (snap) => {
              const list = applyPendingOpsToCollection(
                COLLECTIONS.classes,
                snap.docs.map((d) => normalizeClass(d.data() as Record<string, unknown>, d.id)),
                getEffectivePendingOps(),
                normalizeClass
              );
              setClasses(list);
              scheduleBumpVersion(projectId);
            },
            handleSnapshotError
          )
        );
      }

      if (plan.listenStudents) {
        unsubs.push(
          onSnapshot(
            collection(db, COLLECTIONS.students),
            (snap) => {
              const list = applyPendingOpsToCollection(
                COLLECTIONS.students,
                snap.docs.map((d) => normalizeStudent(d.data() as Record<string, unknown>, d.id)),
                getEffectivePendingOps(),
                normalizeStudent
              );
              setStudents(list);
              scheduleBumpVersion(projectId);
            },
            handleSnapshotError
          )
        );
      }

      if (plan.listenAllBanks) {
        unsubs.push(
          onSnapshot(
            collection(db, COLLECTIONS.banks),
            (snap) => {
              const list = applyPendingOpsToCollection(
                COLLECTIONS.banks,
                snap.docs.map((d) => normalizeBank(d.data() as Record<string, unknown>, d.id)),
                getEffectivePendingOps(),
                normalizeBank
              );
              setBanks(list);
              scheduleBumpVersion(projectId);
            },
            handleSnapshotError
          )
        );
      } else if (plan.targetBankId) {
        const bankId = plan.targetBankId;
        unsubs.push(
          onSnapshot(
            doc(db, COLLECTIONS.banks, bankId),
            (snap) => {
              if (!snap.exists()) return;
              const norm = normalizeBank(snap.data() as Record<string, unknown>, bankId);
              const applied = applyPendingOpsToCollection(
                COLLECTIONS.banks,
                [norm],
                getEffectivePendingOps().filter(
                  (op) => op.colName === COLLECTIONS.banks && op.id === bankId
                ),
                normalizeBank
              );
              if (applied.length > 0) {
                setBanks((prev) => {
                  const idx = prev.findIndex((b) => b.id === bankId);
                  return idx >= 0
                    ? prev.map((b) => (b.id === bankId ? applied[0] : b))
                    : [...prev, applied[0]];
                });
              }
              scheduleBumpVersion(projectId);
            },
            handleSnapshotError
          )
        );
      }

      if (plan.listenAllSchedules) {
        unsubs.push(
          onSnapshot(
            collection(db, COLLECTIONS.schedules),
            (snap) => {
              const list = applyPendingOpsToCollection(
                COLLECTIONS.schedules,
                snap.docs.map((d) => normalizeSchedule(d.data() as Record<string, unknown>, d.id)),
                getEffectivePendingOps(),
                normalizeSchedule
              );
              setSchedules(list);
              scheduleBumpVersion(projectId);
            },
            handleSnapshotError
          )
        );
      } else if (plan.targetScheduleId) {
        const schId = plan.targetScheduleId;
        unsubs.push(
          onSnapshot(
            doc(db, COLLECTIONS.schedules, schId),
            (snap) => {
              if (!snap.exists()) return;
              const norm = normalizeSchedule(snap.data() as Record<string, unknown>, schId);
              const applied = applyPendingOpsToCollection(
                COLLECTIONS.schedules,
                [norm],
                getEffectivePendingOps().filter(
                  (op) => op.colName === COLLECTIONS.schedules && op.id === schId
                ),
                normalizeSchedule
              );
              if (applied.length > 0) {
                setSchedules((prev) => {
                  const idx = prev.findIndex((sc) => sc.id === schId);
                  return idx >= 0
                    ? prev.map((sc) => (sc.id === schId ? applied[0] : sc))
                    : [...prev, applied[0]];
                });
              }
              scheduleBumpVersion(projectId);
            },
            handleSnapshotError
          )
        );
      }

      if (plan.listenAllSessions) {
        unsubs.push(
          onSnapshot(
            collection(db, COLLECTIONS.sessions),
            (snap) => {
              snap.docs.forEach((d) => {
                remoteConfirmedSessionIdsRef.current.add(d.id);
              });
              const list = applyPendingOpsToCollection(
                COLLECTIONS.sessions,
                snap.docs.map((d) => normalizeSession(d.data() as Record<string, unknown>, d.id)),
                getEffectivePendingOps(),
                normalizeSession
              );
              setSessions(list);
              scheduleBumpVersion(projectId);
            },
            handleSnapshotError
          )
        );
      } else if (plan.targetSessionId) {
        const sid = plan.targetSessionId;
        unsubs.push(
          onSnapshot(
            doc(db, COLLECTIONS.sessions, sid),
            (snap) => {
              const relevantOps = getEffectivePendingOps().filter(
                (op) => op.colName === COLLECTIONS.sessions && op.id === sid
              );
              if (snap.exists()) {
                remoteConfirmedSessionIdsRef.current.add(sid);
                const norm = normalizeSession(snap.data() as Record<string, unknown>, sid);
                const applied = applyPendingOpsToCollection(
                  COLLECTIONS.sessions,
                  [norm],
                  relevantOps,
                  normalizeSession
                );
                setSessions((prev) => {
                  const without = prev.filter((x) => x.id !== sid);
                  return [...without, ...applied];
                });
              } else {
                const applied = applyPendingOpsToCollection(
                  COLLECTIONS.sessions,
                  [],
                  relevantOps,
                  normalizeSession
                );
                setSessions((prev) => {
                  const without = prev.filter((x) => x.id !== sid);
                  return applied.length > 0 ? [...without, ...applied] : without;
                });
              }
              scheduleBumpVersion(projectId);
            },
            handleSnapshotError
          )
        );
      }

      if (plan.listenAllFeedback) {
        unsubs.push(
          onSnapshot(
            collection(db, COLLECTIONS.feedback),
            (snap) => {
              const list = applyPendingOpsToCollection(
                COLLECTIONS.feedback,
                snap.docs.map((d) =>
                  normalizeStudentFeedback(d.data() as Record<string, unknown>, d.id)
                ),
                getEffectivePendingOps(),
                normalizeStudentFeedback
              ).sort((a, b) => b.updatedAt - a.updatedAt);
              setFeedbacks(list);
              scheduleBumpVersion(projectId);
            },
            handleSnapshotError
          )
        );
      } else if (plan.feedbackSessionId) {
        const fbSid = plan.feedbackSessionId;
        unsubs.push(
          onSnapshot(
            query(collection(db, COLLECTIONS.feedback), where('sessionId', '==', fbSid)),
            (snap) => {
              const rawDocs = snap.docs.map((d) =>
                normalizeStudentFeedback(d.data() as Record<string, unknown>, d.id)
              );
              const applied = applyPendingOpsToCollection(
                COLLECTIONS.feedback,
                rawDocs,
                getEffectivePendingOps().filter(
                  (op) => op.colName === COLLECTIONS.feedback
                ),
                normalizeStudentFeedback
              );
              setFeedbacks((prev) => {
                const others = prev.filter((f) => f.sessionId !== fbSid);
                return [...others, ...applied].sort((a, b) => b.updatedAt - a.updatedAt);
              });
              scheduleBumpVersion(projectId);
            },
            handleSnapshotError
          )
        );
      }

      if (plan.listenSurveillance) {
        unsubs.push(
          onSnapshot(
            collection(db, COLLECTIONS.surveillance),
            (snap) => {
              setSurveillance(snap.docs.map((d) => d.data() as SurveillanceMedia));
              scheduleBumpVersion(projectId);
            },
            handleSnapshotError
          )
        );
      }

      if (plan.listenAllWebrtc) {
        unsubs.push(
          onSnapshot(
            collection(db, COLLECTIONS.webrtc),
            (snap) => {
              setWebrtcSignals(snap.docs.map((d) => d.data() as WebRtcSignal));
              scheduleBumpVersion(projectId);
            },
            handleSnapshotError
          )
        );
      } else if (plan.webrtcSessionId) {
        const rtcSid = plan.webrtcSessionId;
        unsubs.push(
          onSnapshot(
            query(collection(db, COLLECTIONS.webrtc), where('sessionId', '==', rtcSid)),
            (snap) => {
              const scoped = snap.docs.map((d) => d.data() as WebRtcSignal);
              setWebrtcSignals((prev) => {
                const others = prev.filter((w) => w.sessionId !== rtcSid);
                return [...others, ...scoped];
              });
              scheduleBumpVersion(projectId);
            },
            handleSnapshotError
          )
        );
      }

      if (plan.listenSettings) {
        unsubs.push(
          onSnapshot(
            doc(db, COLLECTIONS.settings, 'google_sheets'),
            (snap) => {
              if (snap.exists()) {
                setSheetsConfig(snap.data() as GoogleSheetsConfig);
              }
              scheduleBumpVersion(projectId);
            },
            handleSnapshotError
          ),
          onSnapshot(
            doc(db, COLLECTIONS.settings, GLOBAL_BROADCAST_DOC_ID),
            (snap) => {
              if (!snap.exists()) return;
              const data = snap.data() as Partial<GlobalSyncBroadcast>;
              const rev =
                typeof data.revision === 'number' ? data.revision : Number(data.updatedAt ?? 0);
              const broadcast: GlobalSyncBroadcast = {
                id: GLOBAL_BROADCAST_DOC_ID,
                revision: rev,
                eventType: (data.eventType as GlobalSyncEventType) ?? 'manual_sync',
                summary:
                  typeof data.summary === 'string' && data.summary.trim()
                    ? data.summary
                    : 'Pembaruan sistem real-time diterima',
                updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
                ...(typeof data.actorName === 'string' ? { actorName: data.actorName } : {}),
              };
              if (rev > 0 && rev !== lastSeenBroadcastRevRef.current) {
                lastSeenBroadcastRevRef.current = rev;
                setGlobalBroadcast(broadcast);
                setDbStatus((prev) => ({
                  ...prev,
                  mode: 'firebase',
                  label: 'Mode Online (Firebase Firestore)',
                  lastCheckedAt: Date.now(),
                  syncVersion: prev.syncVersion + 1,
                  lastBroadcast: broadcast,
                }));
                notifyBroadcast();
              }
            },
            handleSnapshotError
          )
        );
      }

      unsubsRef.current = unsubs;
    },
    [clearListeners, getEffectivePendingOps, notifyBroadcast, scheduleBumpVersion]
  );

  const connectToDatabase = useCallback(
    async (cfg: FirebaseConfig): Promise<{ ok: boolean; message: string }> => {
      clearListeners();
      if (isLocalForced()) {
        firestoreRef.current = null;
        const local = getInitialLocalSnapshot();
        setUsers(local.users);
        setSubjects(local.subjects);
        setClasses(local.classes);
        setStudents(local.students);
        setBanks(local.banks);
        setSchedules(local.schedules);
        setSessions(local.sessions);
        setFeedbacks(local.feedbacks);
        setSurveillance(local.surveillance);
        setWebrtcSignals(local.webrtcSignals);
        setSheetsConfig(local.sheetsConfig);
        setDbStatus((prev) => ({
          mode: 'local_forced',
          label: 'Mode Lokal (Dipaksa)',
          projectId: cfg.projectId,
          lastCheckedAt: Date.now(),
          syncVersion: prev.syncVersion + 1,
        }));
        setLoading(false);
        return { ok: true, message: 'Berjalan dalam Mode Lokal (Dipaksa).' };
      }

      try {
        const { db } = await withTimeout(
          initFirebaseClients(cfg),
          5000,
          'Inisialisasi Firebase Client'
        );
        firestoreRef.current = db;
        attachScopedListeners(db, syncScopeRef.current, cfg.projectId);

        setDbStatus((prev) => ({
          mode: 'firebase',
          label: 'Mode Online (Firebase Firestore)',
          projectId: cfg.projectId,
          lastCheckedAt: Date.now(),
          syncVersion: prev.syncVersion + 1,
          errorMessage: undefined,
        }));
        setLoading(false);

        // Non-blocking background seed verification once per session so initial render never hangs
        if (!hasSeedCheckedRef.current) {
          hasSeedCheckedRef.current = true;
          void withTimeout(seedFirestoreIfEmpty(db), 8000, 'seedCheck').catch(() => {
            hasSeedCheckedRef.current = false;
          });
        }

        return { ok: true, message: `Terhubung ke Firebase Firestore (${cfg.projectId}).` };
      } catch (err) {
        firestoreRef.current = null;
        const msg = err instanceof Error ? err.message : String(err);
        setDbStatus((prev) => ({
          mode: 'local_fallback',
          label: 'Mode Lokal (Fallback Otomatis)',
          projectId: cfg.projectId,
          lastCheckedAt: Date.now(),
          syncVersion: prev.syncVersion + 1,
          errorMessage: msg,
        }));
        setLoading(false);
        return {
          ok: false,
          message: `Firestore tidak dapat diakses (${msg}). Menggunakan Mode Lokal otomatis.`,
        };
      }
    },
    [attachScopedListeners, clearListeners, seedFirestoreIfEmpty]
  );

  const setSyncScope = useCallback(
    (nextScope: SyncScope) => {
      if (areSyncScopesEqual(syncScopeRef.current, nextScope)) return;
      syncScopeRef.current = nextScope;
      setSyncScopeState(nextScope);
      if (firestoreRef.current && !isLocalForced()) {
        attachScopedListeners(
          firestoreRef.current,
          nextScope,
          activeConfigRef.current.projectId
        );
      }
    },
    [attachScopedListeners]
  );

  const flushPendingOps = useCallback(async (): Promise<boolean> => {
    const db = firestoreRef.current;
    if (!db) return pendingOpsRef.current.length === 0;
    if (pendingOpsRef.current.length === 0) return true;

    const queue = [...pendingOpsRef.current];
    const remaining: PendingWriteOp[] = [];
    for (let i = 0; i < queue.length; i++) {
      const op = queue[i];
      try {
        if (op.type === 'delete') {
          await withTimeout(deleteDoc(doc(db, op.colName, op.id)), 4500, 'deleteDoc');
          if (op.colName === COLLECTIONS.sessions) {
            remoteConfirmedSessionIdsRef.current.delete(op.id);
          }
        } else if (op.type === 'merge') {
          const cleaned = stripUndefinedDeep(op.data) as Record<string, unknown>;
          try {
            await withTimeout(updateDoc(doc(db, op.colName, op.id), cleaned), 4500, 'updateDoc');
          } catch (mergeErr) {
            const errCode = (mergeErr as { code?: string })?.code;
            if (errCode === 'not-found') {
              if (op.colName === COLLECTIONS.sessions) {
                const isDeleted =
                  deletedSessionIdsRef.current.has(op.id) ||
                  queue.some(
                    (qOp) =>
                      qOp.colName === COLLECTIONS.sessions &&
                      qOp.id === op.id &&
                      qOp.type === 'delete'
                  );
                const fullSession = !isDeleted
                  ? stateRef.current.sessions.find((s) => s.id === op.id)
                  : undefined;
                if (fullSession) {
                  const healed = stripUndefinedDeep({
                    ...fullSession,
                    ...cleaned,
                  }) as Record<string, unknown>;
                  await withTimeout(setDoc(doc(db, op.colName, op.id), healed), 4500, 'setDoc(heal)');
                  remoteConfirmedSessionIdsRef.current.add(op.id);
                }
              } else {
                await withTimeout(
                  setDoc(doc(db, op.colName, op.id), cleaned, { merge: true }),
                  4500,
                  'setDoc(merge)'
                );
              }
            } else {
              throw mergeErr;
            }
          }
        } else {
          await withTimeout(
            setDoc(doc(db, op.colName, op.id), stripUndefinedDeep(op.data) as Record<string, unknown>),
            4500,
            'setDoc'
          );
          if (op.colName === COLLECTIONS.sessions) {
            remoteConfirmedSessionIdsRef.current.add(op.id);
          }
        }
      } catch {
        remaining.push(...queue.slice(i));
        break;
      }
    }
    pendingOpsRef.current = remaining;
    savePendingOps();
    if (remaining.length === 0) {
      setDbStatus((prev) => ({
        ...prev,
        lastCheckedAt: Date.now(),
        syncVersion: prev.syncVersion + 1,
      }));
    }
    return remaining.length === 0;
  }, [savePendingOps]);

  const refreshFromServer = useCallback(async () => {
    let db = firestoreRef.current;
    if (!db && !isLocalForced() && (typeof navigator === 'undefined' || navigator.onLine)) {
      const res = await connectToDatabase(firebaseConfig);
      if (res.ok) {
        db = firestoreRef.current;
      }
    }
    if (!db) {
      const fresh = getInitialLocalSnapshot();
      setUsers(fresh.users);
      setSubjects(fresh.subjects);
      setClasses(fresh.classes);
      setStudents(fresh.students);
      setBanks(fresh.banks);
      setSchedules(fresh.schedules);
      setSessions(fresh.sessions);
      setFeedbacks(fresh.feedbacks);
      setSurveillance(fresh.surveillance);
      setWebrtcSignals(fresh.webrtcSignals);
      setSheetsConfig(fresh.sheetsConfig);
      setDbStatus((prev) => ({ ...prev, lastCheckedAt: Date.now(), syncVersion: prev.syncVersion + 1 }));
      return;
    }

    await flushPendingOps();

    const plan = resolveSyncSubscriptions(syncScopeRef.current);
    const tasks: Array<Promise<void>> = [];

    if (plan.listenUsers) {
      tasks.push(
        withTimeout(getDocsFromServer(collection(db, COLLECTIONS.users)), 6000, 'users').then((snap) => {
          if (!snap.empty) {
            setUsers(
              applyPendingOpsToCollection(
                COLLECTIONS.users,
                snap.docs.map((d) => normalizeUser(d.data() as Record<string, unknown>, d.id)),
                getEffectivePendingOps(),
                normalizeUser
              )
            );
          }
        })
      );
    }

    if (plan.listenSubjects) {
      tasks.push(
        withTimeout(getDocsFromServer(collection(db, COLLECTIONS.subjects)), 6000, 'subjects').then(
          (snap) => {
            setSubjects(
              applyPendingOpsToCollection(
                COLLECTIONS.subjects,
                snap.docs.map((d) => normalizeSubject(d.data() as Record<string, unknown>, d.id)),
                getEffectivePendingOps(),
                normalizeSubject
              )
            );
          }
        )
      );
    }

    if (plan.listenClasses) {
      tasks.push(
        withTimeout(getDocsFromServer(collection(db, COLLECTIONS.classes)), 6000, 'classes').then(
          (snap) => {
            setClasses(
              applyPendingOpsToCollection(
                COLLECTIONS.classes,
                snap.docs.map((d) => normalizeClass(d.data() as Record<string, unknown>, d.id)),
                getEffectivePendingOps(),
                normalizeClass
              )
            );
          }
        )
      );
    }

    if (plan.listenStudents) {
      tasks.push(
        withTimeout(getDocsFromServer(collection(db, COLLECTIONS.students)), 6000, 'students').then(
          (snap) => {
            setStudents(
              applyPendingOpsToCollection(
                COLLECTIONS.students,
                snap.docs.map((d) => normalizeStudent(d.data() as Record<string, unknown>, d.id)),
                getEffectivePendingOps(),
                normalizeStudent
              )
            );
          }
        )
      );
    }

    if (plan.listenAllBanks) {
      tasks.push(
        withTimeout(getDocsFromServer(collection(db, COLLECTIONS.banks)), 6000, 'banks').then((snap) => {
          setBanks(
            applyPendingOpsToCollection(
              COLLECTIONS.banks,
              snap.docs.map((d) => normalizeBank(d.data() as Record<string, unknown>, d.id)),
              getEffectivePendingOps(),
              normalizeBank
            )
          );
        })
      );
    } else if (plan.targetBankId) {
      const bankId = plan.targetBankId;
      tasks.push(
        withTimeout(getDoc(doc(db, COLLECTIONS.banks, bankId)), 6000, 'bankDoc').then((snap) => {
          if (!snap.exists()) return;
          const norm = normalizeBank(snap.data() as Record<string, unknown>, bankId);
          setBanks((prev) => {
            const idx = prev.findIndex((b) => b.id === bankId);
            return idx >= 0 ? prev.map((b) => (b.id === bankId ? norm : b)) : [...prev, norm];
          });
        })
      );
    }

    if (plan.listenAllSchedules) {
      tasks.push(
        withTimeout(getDocsFromServer(collection(db, COLLECTIONS.schedules)), 6000, 'schedules').then(
          (snap) => {
            setSchedules(
              applyPendingOpsToCollection(
                COLLECTIONS.schedules,
                snap.docs.map((d) => normalizeSchedule(d.data() as Record<string, unknown>, d.id)),
                getEffectivePendingOps(),
                normalizeSchedule
              )
            );
          }
        )
      );
    } else if (plan.targetScheduleId) {
      const schId = plan.targetScheduleId;
      tasks.push(
        withTimeout(getDoc(doc(db, COLLECTIONS.schedules, schId)), 6000, 'scheduleDoc').then((snap) => {
          if (!snap.exists()) return;
          const norm = normalizeSchedule(snap.data() as Record<string, unknown>, schId);
          setSchedules((prev) => {
            const idx = prev.findIndex((sc) => sc.id === schId);
            return idx >= 0 ? prev.map((sc) => (sc.id === schId ? norm : sc)) : [...prev, norm];
          });
        })
      );
    }

    if (plan.listenAllSessions) {
      tasks.push(
        withTimeout(getDocsFromServer(collection(db, COLLECTIONS.sessions)), 6000, 'sessions').then(
          (snap) => {
            snap.docs.forEach((d) => {
              remoteConfirmedSessionIdsRef.current.add(d.id);
            });
            setSessions(
              applyPendingOpsToCollection(
                COLLECTIONS.sessions,
                snap.docs.map((d) => normalizeSession(d.data() as Record<string, unknown>, d.id)),
                getEffectivePendingOps(),
                normalizeSession
              )
            );
          }
        )
      );
    } else if (plan.targetSessionId) {
      const sid = plan.targetSessionId;
      tasks.push(
        withTimeout(getDoc(doc(db, COLLECTIONS.sessions, sid)), 6000, 'sessionDoc').then((snap) => {
          if (!snap.exists()) return;
          remoteConfirmedSessionIdsRef.current.add(sid);
          const norm = normalizeSession(snap.data() as Record<string, unknown>, sid);
          const applied = applyPendingOpsToCollection(
            COLLECTIONS.sessions,
            [norm],
            getEffectivePendingOps().filter(
              (op) => op.colName === COLLECTIONS.sessions && op.id === sid
            ),
            normalizeSession
          );
          if (applied.length > 0) {
            setSessions((prev) => [...prev.filter((x) => x.id !== sid), applied[0]]);
          }
        })
      );
    }

    if (plan.listenAllFeedback) {
      tasks.push(
        withTimeout(getDocsFromServer(collection(db, COLLECTIONS.feedback)), 6000, 'feedback').then(
          (snap) => {
            setFeedbacks(
              applyPendingOpsToCollection(
                COLLECTIONS.feedback,
                snap.docs.map((d) =>
                  normalizeStudentFeedback(d.data() as Record<string, unknown>, d.id)
                ),
                getEffectivePendingOps(),
                normalizeStudentFeedback
              ).sort((a, b) => b.updatedAt - a.updatedAt)
            );
          }
        )
      );
    } else if (plan.feedbackSessionId) {
      const fbSid = plan.feedbackSessionId;
      tasks.push(
        withTimeout(
          getDocsFromServer(query(collection(db, COLLECTIONS.feedback), where('sessionId', '==', fbSid))),
          6000,
          'feedbackScoped'
        ).then((snap) => {
          const applied = applyPendingOpsToCollection(
            COLLECTIONS.feedback,
            snap.docs.map((d) =>
              normalizeStudentFeedback(d.data() as Record<string, unknown>, d.id)
            ),
            getEffectivePendingOps().filter((op) => op.colName === COLLECTIONS.feedback),
            normalizeStudentFeedback
          );
          setFeedbacks((prev) =>
            [...prev.filter((f) => f.sessionId !== fbSid), ...applied].sort(
              (a, b) => b.updatedAt - a.updatedAt
            )
          );
        })
      );
    }

    if (plan.listenSurveillance) {
      tasks.push(
        withTimeout(getDocsFromServer(collection(db, COLLECTIONS.surveillance)), 6000, 'surveillance').then(
          (snap) => {
            setSurveillance(snap.docs.map((d) => d.data() as SurveillanceMedia));
          }
        )
      );
    }

    if (plan.listenAllWebrtc) {
      tasks.push(
        withTimeout(getDocsFromServer(collection(db, COLLECTIONS.webrtc)), 6000, 'webrtc').then((snap) => {
          setWebrtcSignals(snap.docs.map((d) => d.data() as WebRtcSignal));
        })
      );
    } else if (plan.webrtcSessionId) {
      const rtcSid = plan.webrtcSessionId;
      tasks.push(
        withTimeout(
          getDocsFromServer(query(collection(db, COLLECTIONS.webrtc), where('sessionId', '==', rtcSid))),
          6000,
          'webrtcScoped'
        ).then((snap) => {
          const scoped = snap.docs.map((d) => d.data() as WebRtcSignal);
          setWebrtcSignals((prev) => [...prev.filter((w) => w.sessionId !== rtcSid), ...scoped]);
        })
      );
    }

    if (plan.listenSettings) {
      tasks.push(
        withTimeout(getDocsFromServer(collection(db, COLLECTIONS.settings)), 6000, 'settings').then(
          (snap) => {
            const sheetsDoc = snap.docs.find((d) => d.id === 'google_sheets');
            if (sheetsDoc) {
              setSheetsConfig(sheetsDoc.data() as GoogleSheetsConfig);
            }
            const broadcastDoc = snap.docs.find((d) => d.id === GLOBAL_BROADCAST_DOC_ID);
            if (broadcastDoc) {
              const b = broadcastDoc.data() as Partial<GlobalSyncBroadcast>;
              const rev = typeof b.revision === 'number' ? b.revision : Number(b.updatedAt ?? 0);
              if (rev >= lastSeenBroadcastRevRef.current) {
                lastSeenBroadcastRevRef.current = rev;
                const parsed: GlobalSyncBroadcast = {
                  id: GLOBAL_BROADCAST_DOC_ID,
                  revision: rev,
                  eventType: (b.eventType as GlobalSyncEventType) ?? 'manual_sync',
                  summary: typeof b.summary === 'string' ? b.summary : 'Sinkronisasi server selesai',
                  updatedAt: typeof b.updatedAt === 'number' ? b.updatedAt : Date.now(),
                  ...(typeof b.actorName === 'string' ? { actorName: b.actorName } : {}),
                };
                setGlobalBroadcast(parsed);
                setDbStatus((prev) => ({ ...prev, lastBroadcast: parsed }));
              }
            }
          }
        )
      );
    }

    await Promise.allSettled(tasks);
    setDbStatus((prev) => ({ ...prev, lastCheckedAt: Date.now(), syncVersion: prev.syncVersion + 1 }));
  }, [connectToDatabase, firebaseConfig, flushPendingOps, getEffectivePendingOps]);

  const lookupStudentSessions = useCallback(
    async (scheduleId: string, noPeserta: string): Promise<ExamSession[]> => {
      const localMatches = findMatchingStudentSessions(stateRef.current.sessions, scheduleId, noPeserta);
      const db = firestoreRef.current;
      if (!db || isLocalForced()) {
        return localMatches;
      }

      const canonicalNo = normalizeParticipantNumber(noPeserta);
      if (!canonicalNo) return localMatches;
      const canonicalId = buildCanonicalSessionId(scheduleId, canonicalNo);

      try {
        const [canonicalSnap, byNoSnap] = await Promise.all([
          withTimeout(getDoc(doc(db, COLLECTIONS.sessions, canonicalId)), 4500, 'lookupCanonicalSession'),
          withTimeout(
            getDocs(query(collection(db, COLLECTIONS.sessions), where('noPeserta', '==', canonicalNo))),
            4500,
            'lookupStudentSessionsByNo'
          ),
        ]);

        const fetchedDocs: ExamSession[] = [];
        const seenIds = new Set<string>();
        if (canonicalSnap.exists()) {
          remoteConfirmedSessionIdsRef.current.add(canonicalSnap.id);
          seenIds.add(canonicalSnap.id);
          fetchedDocs.push(
            normalizeSession(canonicalSnap.data() as Record<string, unknown>, canonicalSnap.id)
          );
        }
        byNoSnap.docs.forEach((d) => {
          remoteConfirmedSessionIdsRef.current.add(d.id);
          if (!seenIds.has(d.id)) {
            seenIds.add(d.id);
            fetchedDocs.push(normalizeSession(d.data() as Record<string, unknown>, d.id));
          }
        });

        const relevantOps = getEffectivePendingOps().filter(
          (op) => op.colName === COLLECTIONS.sessions
        );
        const mergedFetched = applyPendingOpsToCollection(
          COLLECTIONS.sessions,
          fetchedDocs,
          relevantOps,
          normalizeSession
        );
        const mergedIds = new Set(mergedFetched.map((s) => s.id));
        const nextAll = [
          ...stateRef.current.sessions.filter((s) => !mergedIds.has(s.id)),
          ...mergedFetched,
        ];
        updateLocalSnapshotKey('sessions', nextAll);
        setSessions(nextAll);
        return findMatchingStudentSessions(nextAll, scheduleId, canonicalNo);
      } catch {
        return localMatches;
      }
    },
    [getEffectivePendingOps, updateLocalSnapshotKey]
  );

  const ensureBankLoaded = useCallback(
    async (bankId: string): Promise<QuestionBank | undefined> => {
      if (!bankId) return undefined;
      const existing = stateRef.current.banks.find((b) => b.id === bankId);
      const db = firestoreRef.current;
      if (!db || isLocalForced()) {
        return existing;
      }
      if (existing && existing.questions.length > 0 && resolveSyncSubscriptions(syncScopeRef.current).listenAllBanks) {
        return existing;
      }
      try {
        const snap = await withTimeout(getDoc(doc(db, COLLECTIONS.banks, bankId)), 4500, 'ensureBankLoaded');
        if (!snap.exists()) return existing;
        const norm = normalizeBank(snap.data() as Record<string, unknown>, bankId);
        const nextBanks = stateRef.current.banks.some((b) => b.id === bankId)
          ? stateRef.current.banks.map((b) => (b.id === bankId ? norm : b))
          : [...stateRef.current.banks, norm];
        updateLocalSnapshotKey('banks', nextBanks);
        setBanks(nextBanks);
        return norm;
      } catch {
        return existing;
      }
    },
    [updateLocalSnapshotKey]
  );

  useEffect(() => {
    void connectToDatabase(firebaseConfig).then((res) => {
      if (res.ok) void flushPendingOps();
    });

    const applyLocalFromStorage = () => {
      const fresh = getInitialLocalSnapshot();
      if (fresh.lastBroadcast && fresh.lastBroadcast.revision > lastSeenBroadcastRevRef.current) {
        lastSeenBroadcastRevRef.current = fresh.lastBroadcast.revision;
        setGlobalBroadcast(fresh.lastBroadcast);
      }
      if (!firestoreRef.current) {
        setUsers(fresh.users);
        setSubjects(fresh.subjects);
        setClasses(fresh.classes);
        setStudents(fresh.students);
        setBanks(fresh.banks);
        setSchedules(fresh.schedules);
        setSessions(fresh.sessions);
        setFeedbacks(fresh.feedbacks);
        setSurveillance(fresh.surveillance);
        setWebrtcSignals(fresh.webrtcSignals);
        setSheetsConfig(fresh.sheetsConfig);
        setDbStatus((prev) => ({
          ...prev,
          lastCheckedAt: Date.now(),
          syncVersion: prev.syncVersion + 1,
          lastBroadcast: fresh.lastBroadcast ?? prev.lastBroadcast,
        }));
      }
    };

    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      broadcastRef.current = bc;
      bc.onmessage = applyLocalFromStorage;
    }

    const onStorage = (ev: StorageEvent) => {
      if (ev.key === LOCAL_STORE_KEY) applyLocalFromStorage();
    };
    const onOnline = () => {
      if (firestoreRef.current) {
        void refreshFromServer();
      } else if (!isLocalForced()) {
        void connectToDatabase(firebaseConfig).then((res) => {
          if (res.ok) void flushPendingOps();
        });
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (firestoreRef.current) {
          void flushPendingOps();
        } else {
          applyLocalFromStorage();
        }
      }
    };

    // Automatic background retry for pending writes AND automatic recovery from local_fallback
    const retryTimer = setInterval(() => {
      if (isLocalForced()) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (firestoreRef.current) {
        if (pendingOpsRef.current.length > 0) {
          void flushPendingOps();
        }
      } else {
        const now = Date.now();
        if (now - lastReconnectAttemptRef.current >= 12_000) {
          lastReconnectAttemptRef.current = now;
          void connectToDatabase(firebaseConfig).then((res) => {
            if (res.ok) void flushPendingOps();
          });
        }
      }
    }, 4000);

    window.addEventListener('storage', onStorage);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      clearInterval(retryTimer);
      if (bumpVersionTimerRef.current) {
        clearTimeout(bumpVersionTimerRef.current);
        bumpVersionTimerRef.current = null;
      }
      if (broadcastWriteTimerRef.current) {
        clearTimeout(broadcastWriteTimerRef.current);
        broadcastWriteTimerRef.current = null;
      }
      clearListeners();
      broadcastRef.current?.close();
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [clearListeners, connectToDatabase, firebaseConfig, flushPendingOps, refreshFromServer]);

  const testAndSaveFirebaseConfig = useCallback(
    async (cfg: FirebaseConfig) => {
      setLocalForced(false);
      saveStoredFirebaseConfig(cfg);
      setFirebaseConfig(cfg);
      return connectToDatabase(cfg);
    },
    [connectToDatabase]
  );

  const forceLocalMode = useCallback(
    async (forced: boolean) => {
      setLocalForced(forced);
      await connectToDatabase(firebaseConfig);
    },
    [connectToDatabase, firebaseConfig]
  );

  const resetToDefaultFirebaseConfig = useCallback(async () => {
    setLocalForced(false);
    resetStoredFirebaseConfig();
    setFirebaseConfig(DEFAULT_FIREBASE_CONFIG);
    return connectToDatabase(DEFAULT_FIREBASE_CONFIG);
  }, [connectToDatabase]);

  const persistDoc = useCallback(
    async (colName: string, id: string, data: unknown, merge = false): Promise<boolean> => {
      notifyBroadcast();
      const cleaned = stripUndefinedDeep(data) as Record<string, unknown>;
      const db = firestoreRef.current;
      if (db) {
        const flightKey = `${colName}::${id}`;
        const existingFlight = inFlightOpsRef.current.get(flightKey)?.op;
        const incomingOp: PendingWriteOp = {
          type: merge ? 'merge' : 'set',
          colName,
          id,
          data: cleaned,
          updatedAt: Date.now(),
        };
        const coalescedFlight = existingFlight
          ? enqueueCoalescedPendingOp([existingFlight], incomingOp)[0]
          : incomingOp;
        const flightToken = Symbol();
        inFlightOpsRef.current.set(flightKey, { op: coalescedFlight, token: flightToken });

        try {
          if (merge) {
            try {
              await withTimeout(updateDoc(doc(db, colName, id), cleaned), 4500, 'updateDoc');
            } catch (mergeErr) {
              const errCode = (mergeErr as { code?: string })?.code;
              if (errCode === 'not-found') {
                if (colName === COLLECTIONS.sessions) {
                  const isExplicitlyDeleted =
                    deletedSessionIdsRef.current.has(id) ||
                    pendingOpsRef.current.some(
                      (op) => op.colName === COLLECTIONS.sessions && op.id === id && op.type === 'delete'
                    );
                  const fullSession = !isExplicitlyDeleted
                    ? stateRef.current.sessions.find((s) => s.id === id)
                    : undefined;
                  if (fullSession) {
                    const healed = stripUndefinedDeep({
                      ...fullSession,
                      ...cleaned,
                    }) as Record<string, unknown>;
                    await withTimeout(setDoc(doc(db, colName, id), healed), 4500, 'setDoc(heal)');
                    remoteConfirmedSessionIdsRef.current.add(id);
                  } else {
                    return false;
                  }
                } else {
                  await withTimeout(
                    setDoc(doc(db, colName, id), cleaned, { merge: true }),
                    4500,
                    'setDoc(merge)'
                  );
                }
              } else {
                throw mergeErr;
              }
            }
          } else {
            await withTimeout(setDoc(doc(db, colName, id), cleaned), 4500, 'setDoc');
            if (colName === COLLECTIONS.sessions) {
              remoteConfirmedSessionIdsRef.current.add(id);
            }
          }
          setDbStatus((prev) => ({
            ...prev,
            lastCheckedAt: Date.now(),
            syncVersion: prev.syncVersion + 1,
          }));
          return true;
        } catch {
          queuePendingOp(incomingOp);
          return false;
        } finally {
          if (inFlightOpsRef.current.get(flightKey)?.token === flightToken) {
            inFlightOpsRef.current.delete(flightKey);
          }
        }
      }

      if (!isLocalForced()) {
        queuePendingOp({
          type: merge ? 'merge' : 'set',
          colName,
          id,
          data: cleaned,
        });
      }
      return false;
    },
    [notifyBroadcast, queuePendingOp]
  );

  const removeDoc = useCallback(
    async (colName: string, id: string) => {
      notifyBroadcast();
      if (colName === COLLECTIONS.sessions) {
        remoteConfirmedSessionIdsRef.current.delete(id);
        deletedSessionIdsRef.current.add(id);
      }
      const db = firestoreRef.current;
      if (db) {
        const flightKey = `${colName}::${id}`;
        const flightToken = Symbol();
        inFlightOpsRef.current.set(flightKey, {
          op: { type: 'delete', colName, id, updatedAt: Date.now() },
          token: flightToken,
        });
        try {
          await withTimeout(deleteDoc(doc(db, colName, id)), 4500, 'deleteDoc');
          setDbStatus((prev) => ({
            ...prev,
            lastCheckedAt: Date.now(),
            syncVersion: prev.syncVersion + 1,
          }));
        } catch {
          queuePendingOp({ type: 'delete', colName, id });
        } finally {
          if (inFlightOpsRef.current.get(flightKey)?.token === flightToken) {
            inFlightOpsRef.current.delete(flightKey);
          }
        }
      } else if (!isLocalForced()) {
        queuePendingOp({ type: 'delete', colName, id });
      }
    },
    [notifyBroadcast, queuePendingOp]
  );

  const broadcastGlobalUpdate = useCallback(
    async (eventType: GlobalSyncEventType, summary: string, actorName?: string) => {
      const now = Date.now();
      const revision = Math.max(now, lastSeenBroadcastRevRef.current + 1);
      lastSeenBroadcastRevRef.current = revision;
      const payload: GlobalSyncBroadcast = {
        id: GLOBAL_BROADCAST_DOC_ID,
        revision,
        eventType,
        summary,
        updatedAt: now,
        ...(actorName ? { actorName } : {}),
      };
      updateLocalSnapshotKey('lastBroadcast', payload);
      setGlobalBroadcast(payload);
      setDbStatus((prev) => ({
        ...prev,
        lastCheckedAt: now,
        syncVersion: prev.syncVersion + 1,
        lastBroadcast: payload,
      }));

      // Coalesce remote global_broadcast writes to >= 1200ms intervals to avoid single-doc hotspot
      pendingBroadcastPayloadRef.current = payload;
      const elapsed = now - lastBroadcastWriteAtRef.current;
      if (elapsed >= 1200 && !broadcastWriteTimerRef.current) {
        lastBroadcastWriteAtRef.current = now;
        pendingBroadcastPayloadRef.current = null;
        await persistDoc(COLLECTIONS.settings, GLOBAL_BROADCAST_DOC_ID, payload);
      } else if (!broadcastWriteTimerRef.current) {
        broadcastWriteTimerRef.current = setTimeout(() => {
          broadcastWriteTimerRef.current = null;
          const queued = pendingBroadcastPayloadRef.current;
          pendingBroadcastPayloadRef.current = null;
          if (queued) {
            lastBroadcastWriteAtRef.current = Date.now();
            void persistDoc(COLLECTIONS.settings, GLOBAL_BROADCAST_DOC_ID, queued);
          }
        }, Math.max(200, 1200 - elapsed));
      }
    },
    [persistDoc, updateLocalSnapshotKey]
  );

  const upsertUser = useCallback(
    async (user: UserAccount) => {
      const next = (() => {
        const prev = stateRef.current.users;
        const idx = prev.findIndex((x) => x.id === user.id);
        return idx >= 0 ? prev.map((x) => (x.id === user.id ? user : x)) : [...prev, user];
      })();
      updateLocalSnapshotKey('users', next);
      setUsers(next);
      await persistDoc(COLLECTIONS.users, user.id, user);
      void broadcastGlobalUpdate('user_update', `Data akun ${user.nama} diperbarui`);
    },
    [broadcastGlobalUpdate, persistDoc, updateLocalSnapshotKey]
  );

  const deleteUser = useCallback(
    async (id: string) => {
      const next = stateRef.current.users.filter((x) => x.id !== id);
      updateLocalSnapshotKey('users', next);
      setUsers(next);
      await removeDoc(COLLECTIONS.users, id);
      void broadcastGlobalUpdate('user_update', 'Akun pengguna dihapus');
    },
    [broadcastGlobalUpdate, removeDoc, updateLocalSnapshotKey]
  );

  const bulkImportUsers = useCallback(
    async (items: UserAccount[]) => {
      const map = new Map(stateRef.current.users.map((x) => [x.id, x]));
      items.forEach((u) => map.set(u.id, u));
      const next = Array.from(map.values());
      updateLocalSnapshotKey('users', next);
      setUsers(next);
      notifyBroadcast();
      const db = firestoreRef.current;
      if (db) {
        try {
          const batch = writeBatch(db);
          items.forEach((u) => batch.set(doc(db, COLLECTIONS.users, u.id), stripUndefinedDeep(u)));
          await withTimeout(batch.commit(), 6000, 'bulkImportUsers');
        } catch {
          items.forEach((u) =>
            queuePendingOp({ type: 'set', colName: COLLECTIONS.users, id: u.id, data: stripUndefinedDeep(u) })
          );
        }
      } else if (!isLocalForced()) {
        items.forEach((u) =>
          queuePendingOp({ type: 'set', colName: COLLECTIONS.users, id: u.id, data: stripUndefinedDeep(u) })
        );
      }
      void broadcastGlobalUpdate('user_update', `${items.length} akun guru/operator diimpor`);
    },
    [broadcastGlobalUpdate, notifyBroadcast, queuePendingOp, updateLocalSnapshotKey]
  );

  const upsertSubject = useCallback(
    async (subj: Subject) => {
      const prev = stateRef.current.subjects;
      const idx = prev.findIndex((x) => x.id === subj.id);
      const next = idx >= 0 ? prev.map((x) => (x.id === subj.id ? subj : x)) : [...prev, subj];
      updateLocalSnapshotKey('subjects', next);
      setSubjects(next);
      await persistDoc(COLLECTIONS.subjects, subj.id, subj);
      void broadcastGlobalUpdate('settings_update', `Mata pelajaran "${subj.nama}" diperbarui`);
    },
    [broadcastGlobalUpdate, persistDoc, updateLocalSnapshotKey]
  );

  const deleteSubject = useCallback(
    async (id: string) => {
      const next = stateRef.current.subjects.filter((x) => x.id !== id);
      updateLocalSnapshotKey('subjects', next);
      setSubjects(next);
      await removeDoc(COLLECTIONS.subjects, id);
      void broadcastGlobalUpdate('settings_update', 'Mata pelajaran dihapus');
    },
    [broadcastGlobalUpdate, removeDoc, updateLocalSnapshotKey]
  );

  const upsertClass = useCallback(
    async (cls: ClassRoom) => {
      const prev = stateRef.current.classes;
      const idx = prev.findIndex((x) => x.id === cls.id);
      const next = idx >= 0 ? prev.map((x) => (x.id === cls.id ? cls : x)) : [...prev, cls];
      updateLocalSnapshotKey('classes', next);
      setClasses(next);
      await persistDoc(COLLECTIONS.classes, cls.id, cls);
      void broadcastGlobalUpdate('settings_update', `Data kelas "${cls.nama}" diperbarui`);
    },
    [broadcastGlobalUpdate, persistDoc, updateLocalSnapshotKey]
  );

  const deleteClass = useCallback(
    async (id: string) => {
      const next = stateRef.current.classes.filter((x) => x.id !== id);
      updateLocalSnapshotKey('classes', next);
      setClasses(next);
      await removeDoc(COLLECTIONS.classes, id);
      void broadcastGlobalUpdate('settings_update', 'Data kelas dihapus');
    },
    [broadcastGlobalUpdate, removeDoc, updateLocalSnapshotKey]
  );

  const upsertStudent = useCallback(
    async (stu: StudentParticipant) => {
      const prev = stateRef.current.students;
      const idx = prev.findIndex((x) => x.id === stu.id);
      const next = idx >= 0 ? prev.map((x) => (x.id === stu.id ? stu : x)) : [...prev, stu];
      updateLocalSnapshotKey('students', next);
      setStudents(next);
      await persistDoc(COLLECTIONS.students, stu.id, stu);
      void broadcastGlobalUpdate('settings_update', `Data peserta "${stu.nama}" diperbarui`);
    },
    [broadcastGlobalUpdate, persistDoc, updateLocalSnapshotKey]
  );

  const deleteStudent = useCallback(
    async (id: string) => {
      const next = stateRef.current.students.filter((x) => x.id !== id);
      updateLocalSnapshotKey('students', next);
      setStudents(next);
      await removeDoc(COLLECTIONS.students, id);
      void broadcastGlobalUpdate('settings_update', 'Data peserta ujian dihapus');
    },
    [broadcastGlobalUpdate, removeDoc, updateLocalSnapshotKey]
  );

  const bulkImportStudents = useCallback(
    async (items: StudentParticipant[]) => {
      const map = new Map(stateRef.current.students.map((x) => [x.id, x]));
      items.forEach((s) => map.set(s.id, s));
      const next = Array.from(map.values());
      updateLocalSnapshotKey('students', next);
      setStudents(next);
      notifyBroadcast();
      const db = firestoreRef.current;
      if (db) {
        try {
          const batch = writeBatch(db);
          items.forEach((s) => batch.set(doc(db, COLLECTIONS.students, s.id), stripUndefinedDeep(s)));
          await withTimeout(batch.commit(), 6000, 'bulkImportStudents');
        } catch {
          items.forEach((s) =>
            queuePendingOp({
              type: 'set',
              colName: COLLECTIONS.students,
              id: s.id,
              data: stripUndefinedDeep(s),
            })
          );
        }
      } else if (!isLocalForced()) {
        items.forEach((s) =>
          queuePendingOp({
            type: 'set',
            colName: COLLECTIONS.students,
            id: s.id,
            data: stripUndefinedDeep(s),
          })
        );
      }
      void broadcastGlobalUpdate('settings_update', `${items.length} data peserta ujian diimpor`);
    },
    [broadcastGlobalUpdate, notifyBroadcast, queuePendingOp, updateLocalSnapshotKey]
  );

  const upsertBank = useCallback(
    async (bank: QuestionBank) => {
      const prev = stateRef.current.banks;
      const idx = prev.findIndex((x) => x.id === bank.id);
      const next = idx >= 0 ? prev.map((x) => (x.id === bank.id ? bank : x)) : [...prev, bank];
      updateLocalSnapshotKey('banks', next);
      setBanks(next);
      await persistDoc(COLLECTIONS.banks, bank.id, bank);
      void broadcastGlobalUpdate('bank_update', `Bank soal "${bank.judul}" diperbarui`);
    },
    [broadcastGlobalUpdate, persistDoc, updateLocalSnapshotKey]
  );

  const deleteBank = useCallback(
    async (id: string) => {
      const next = stateRef.current.banks.filter((x) => x.id !== id);
      updateLocalSnapshotKey('banks', next);
      setBanks(next);
      await removeDoc(COLLECTIONS.banks, id);
      void broadcastGlobalUpdate('bank_update', 'Bank soal dihapus');
    },
    [broadcastGlobalUpdate, removeDoc, updateLocalSnapshotKey]
  );

  const upsertSchedule = useCallback(
    async (schedule: ExamSchedule) => {
      const prev = stateRef.current.schedules;
      const existingSchedule = prev.find((x) => x.id === schedule.id);
      const idx = prev.findIndex((x) => x.id === schedule.id);
      const next =
        idx >= 0 ? prev.map((x) => (x.id === schedule.id ? schedule : x)) : [...prev, schedule];
      updateLocalSnapshotKey('schedules', next);
      setSchedules(next);
      await persistDoc(COLLECTIONS.schedules, schedule.id, schedule);

      // Automatically finalize any orphaned active sessions when a schedule is stopped or finished
      const transitionedToClosed =
        (schedule.status === 'Dihentikan' || schedule.status === 'Selesai') &&
        existingSchedule?.status !== schedule.status;
      if (transitionedToClosed) {
        const activeInSchedule = stateRef.current.sessions.filter(
          (s) => s.scheduleId === schedule.id && s.status === 'Mengerjakan'
        );
        if (activeInSchedule.length > 0) {
          const bank = stateRef.current.banks.find((b) => b.id === schedule.bankId);
          const now = Date.now();
          const finalById = new Map<string, ExamSession>();
          for (const activeSess of activeInSchedule) {
            const scores = resolveSessionScore(activeSess, bank);
            const finishedSess: ExamSession = {
              ...activeSess,
              status: 'Selesai',
              finishedAt: activeSess.finishedAt ?? now,
              answeredCount: scores.answeredCount,
              skorOtomatis: scores.skorOtomatis,
              nilaiAkhir: scores.nilaiAkhir,
              perluKoreksiEsai: scores.perluKoreksiEsai,
              cameraActive: false,
              lastHeartbeat: now,
              violationLogs: [
                ...(activeSess.violationLogs ?? []),
                {
                  timestamp: now,
                  reason:
                    schedule.status === 'Dihentikan'
                      ? 'Jadwal ujian dihentikan oleh pengawas'
                      : 'Jadwal ujian ditutup otomatis',
                },
              ],
            };
            finalById.set(activeSess.id, finishedSess);
          }

          const updatedSessions = stateRef.current.sessions.map((s) => finalById.get(s.id) ?? s);
          updateLocalSnapshotKey('sessions', updatedSessions);
          setSessions(updatedSessions);
          for (const finishedSess of finalById.values()) {
            void persistDoc(
              COLLECTIONS.sessions,
              finishedSess.id,
              {
                id: finishedSess.id,
                status: finishedSess.status,
                finishedAt: finishedSess.finishedAt,
                answeredCount: finishedSess.answeredCount,
                skorOtomatis: finishedSess.skorOtomatis,
                nilaiAkhir: finishedSess.nilaiAkhir,
                perluKoreksiEsai: finishedSess.perluKoreksiEsai,
                cameraActive: false,
                lastHeartbeat: finishedSess.lastHeartbeat,
                violationLogs: finishedSess.violationLogs,
              },
              true
            );
          }
        }
      }

      void broadcastGlobalUpdate(
        'schedule_update',
        `Jadwal "${schedule.judul}" (${schedule.mapelNama}) berstatus ${schedule.status}`
      );
    },
    [broadcastGlobalUpdate, persistDoc, updateLocalSnapshotKey]
  );

  const deleteSchedule = useCallback(
    async (id: string) => {
      const next = stateRef.current.schedules.filter((x) => x.id !== id);
      updateLocalSnapshotKey('schedules', next);
      setSchedules(next);
      await removeDoc(COLLECTIONS.schedules, id);
      void broadcastGlobalUpdate('schedule_update', 'Jadwal ujian dihapus');
    },
    [broadcastGlobalUpdate, removeDoc, updateLocalSnapshotKey]
  );

  const upsertSession = useCallback(
    async (session: ExamSession): Promise<boolean> => {
      const prev = stateRef.current.sessions;
      const existing = prev.find((x) => x.id === session.id);
      deletedSessionIdsRef.current.delete(session.id);
      if (!existing && session.status === 'Mengerjakan') {
        remoteConfirmedSessionIdsRef.current.delete(session.id);
      }

      const normNo = normalizeParticipantNumber(session.noPeserta);
      const isFinalizing = session.status === 'Selesai' || session.status === 'Dikeluarkan';
      const duplicateIdsToRemove = isFinalizing
        ? prev
            .filter(
              (x) =>
                x.id !== session.id &&
                x.scheduleId === session.scheduleId &&
                normalizeParticipantNumber(x.noPeserta) === normNo &&
                x.status === 'Mengerjakan'
            )
            .map((x) => x.id)
        : [];
      const dupSet = new Set(duplicateIdsToRemove);

      const baseNext = existing
        ? prev.map((x) => (x.id === session.id ? session : x))
        : [...prev, session];
      const next = dupSet.size > 0 ? baseNext.filter((x) => !dupSet.has(x.id)) : baseNext;

      updateLocalSnapshotKey('sessions', next);
      setSessions(next);
      const synced = await persistDoc(COLLECTIONS.sessions, session.id, session);
      for (const dupId of duplicateIdsToRemove) {
        void removeDoc(COLLECTIONS.sessions, dupId);
      }
      return synced;
    },
    [persistDoc, removeDoc, updateLocalSnapshotKey]
  );

  const patchSession = useCallback(
    async (
      id: string,
      partial: Partial<ExamSession>,
      options?: { broadcastSummary?: string }
    ): Promise<boolean> => {
      const prev = stateRef.current.sessions;
      const target = prev.find((x) => x.id === id);
      if (!canApplySessionPatch(target, partial)) {
        return false;
      }
      const schedule = stateRef.current.schedules.find((sch) => sch.id === target?.scheduleId);
      if (
        target &&
        target.status === 'Mengerjakan' &&
        schedule &&
        (schedule.status === 'Dihentikan' || schedule.status === 'Selesai') &&
        partial.status !== 'Selesai' &&
        partial.status !== 'Dikeluarkan'
      ) {
        return false;
      }

      const next = prev.map((x) => (x.id === id ? { ...x, ...partial } : x));
      updateLocalSnapshotKey('sessions', next);
      setSessions(next);
      const synced = await persistDoc(COLLECTIONS.sessions, id, { id, ...partial }, true);
      if (options?.broadcastSummary) {
        void broadcastGlobalUpdate('session_control', options.broadcastSummary);
      }
      return synced;
    },
    [broadcastGlobalUpdate, persistDoc, updateLocalSnapshotKey]
  );

  const sendProctorWarning = useCallback(
    async (
      sessionId: string,
      payload: { message: string; senderName: string; senderRole: Role }
    ): Promise<ProctorWarning | null> => {
      const warning = createProctorWarning({
        message: payload.message,
        senderName: payload.senderName,
        senderRole: payload.senderRole,
        scope: 'individual',
      });
      const prev = stateRef.current.sessions;
      const target = prev.find((x) => x.id === sessionId && x.status === 'Mengerjakan');
      if (!target) return null;

      const updatedWarnings = appendProctorWarning(target.proctorWarnings, warning);
      const next = prev.map((x) =>
        x.id === target.id ? { ...x, proctorWarnings: updatedWarnings } : x
      );
      updateLocalSnapshotKey('sessions', next);
      setSessions(next);
      await persistDoc(
        COLLECTIONS.sessions,
        target.id,
        { id: target.id, proctorWarnings: updatedWarnings },
        true
      );
      void broadcastGlobalUpdate(
        'session_control',
        `Teguran dikirim ke "${target.namaSiswa}" (${target.kelasNama})`,
        payload.senderName
      );
      return warning;
    },
    [broadcastGlobalUpdate, persistDoc, updateLocalSnapshotKey]
  );

  const sendBulkProctorWarnings = useCallback(
    async (
      sessionIds: string[],
      payload: { message: string; senderName: string; senderRole: Role }
    ): Promise<{ sentCount: number }> => {
      const warning = createProctorWarning({
        message: payload.message,
        senderName: payload.senderName,
        senderRole: payload.senderRole,
        scope: 'broadcast',
      });
      const targetIdSet = new Set(sessionIds);
      const prev = stateRef.current.sessions;
      const updatedTargets: Array<{ id: string; proctorWarnings: ProctorWarning[] }> = [];

      const next = prev.map((x) => {
        if (!targetIdSet.has(x.id) || x.status !== 'Mengerjakan') return x;
        const updatedWarnings = appendProctorWarning(x.proctorWarnings, warning);
        updatedTargets.push({ id: x.id, proctorWarnings: updatedWarnings });
        return { ...x, proctorWarnings: updatedWarnings };
      });

      if (updatedTargets.length === 0) return { sentCount: 0 };

      updateLocalSnapshotKey('sessions', next);
      setSessions(next);
      notifyBroadcast();

      const db = firestoreRef.current;
      if (db) {
        try {
          const CHUNK_SIZE = 400;
          for (let i = 0; i < updatedTargets.length; i += CHUNK_SIZE) {
            const chunk = updatedTargets.slice(i, i + CHUNK_SIZE);
            const batch = writeBatch(db);
            chunk.forEach((item) => {
              batch.update(
                doc(db, COLLECTIONS.sessions, item.id),
                stripUndefinedDeep({ id: item.id, proctorWarnings: item.proctorWarnings }) as Record<
                  string,
                  unknown
                >
              );
            });
            await withTimeout(batch.commit(), 5000, 'sendBulkProctorWarnings');
          }
          setDbStatus((prevStatus) => ({
            ...prevStatus,
            lastCheckedAt: Date.now(),
            syncVersion: prevStatus.syncVersion + 1,
          }));
        } catch {
          for (const item of updatedTargets) {
            await persistDoc(
              COLLECTIONS.sessions,
              item.id,
              { id: item.id, proctorWarnings: item.proctorWarnings },
              true
            );
          }
        }
      } else if (!isLocalForced()) {
        updatedTargets.forEach((item) => {
          queuePendingOp({
            type: 'merge',
            colName: COLLECTIONS.sessions,
            id: item.id,
            data: stripUndefinedDeep({ id: item.id, proctorWarnings: item.proctorWarnings }),
          });
        });
      }

      void broadcastGlobalUpdate(
        'session_control',
        `Teguran serentak dikirim ke ${updatedTargets.length} peserta aktif`,
        payload.senderName
      );
      return { sentCount: updatedTargets.length };
    },
    [broadcastGlobalUpdate, notifyBroadcast, persistDoc, queuePendingOp, updateLocalSnapshotKey]
  );

  const setStudentVolumeBoost = useCallback(
    async (sessionId: string, volumeBoost: number, actorName: string): Promise<boolean> => {
      const clamped = clampAlarmVolumeBoost(volumeBoost);
      const now = Date.now();
      const prev = stateRef.current.sessions;
      const target = prev.find((x) => x.id === sessionId && x.status === 'Mengerjakan');
      if (!target) return false;

      const next = prev.map((x) =>
        x.id === target.id
          ? {
              ...x,
              remoteVolumeBoost: clamped,
              remoteVolumeUpdatedAt: now,
              remoteVolumeBy: actorName,
            }
          : x
      );
      updateLocalSnapshotKey('sessions', next);
      setSessions(next);
      await persistDoc(
        COLLECTIONS.sessions,
        target.id,
        {
          id: target.id,
          remoteVolumeBoost: clamped,
          remoteVolumeUpdatedAt: now,
          remoteVolumeBy: actorName,
        },
        true
      );
      void broadcastGlobalUpdate(
        'session_control',
        `Volume audio "${target.namaSiswa}" diatur ke ${Math.round(clamped * 100)}%`,
        actorName
      );
      return true;
    },
    [broadcastGlobalUpdate, persistDoc, updateLocalSnapshotKey]
  );

  const setBulkStudentVolumeBoost = useCallback(
    async (
      sessionIds: string[],
      volumeBoost: number,
      actorName: string
    ): Promise<{ updatedCount: number }> => {
      const clamped = clampAlarmVolumeBoost(volumeBoost);
      const now = Date.now();
      const targetIdSet = new Set(sessionIds);
      const prev = stateRef.current.sessions;
      const updatedTargets: Array<{ id: string }> = [];

      const next = prev.map((x) => {
        if (!targetIdSet.has(x.id) || x.status !== 'Mengerjakan') return x;
        updatedTargets.push({ id: x.id });
        return {
          ...x,
          remoteVolumeBoost: clamped,
          remoteVolumeUpdatedAt: now,
          remoteVolumeBy: actorName,
        };
      });

      if (updatedTargets.length === 0) return { updatedCount: 0 };

      updateLocalSnapshotKey('sessions', next);
      setSessions(next);
      notifyBroadcast();

      const patchPayload = {
        remoteVolumeBoost: clamped,
        remoteVolumeUpdatedAt: now,
        remoteVolumeBy: actorName,
      };

      const db = firestoreRef.current;
      if (db) {
        try {
          const CHUNK_SIZE = 400;
          for (let i = 0; i < updatedTargets.length; i += CHUNK_SIZE) {
            const chunk = updatedTargets.slice(i, i + CHUNK_SIZE);
            const batch = writeBatch(db);
            chunk.forEach((item) => {
              batch.update(
                doc(db, COLLECTIONS.sessions, item.id),
                stripUndefinedDeep({ id: item.id, ...patchPayload }) as Record<string, unknown>
              );
            });
            await withTimeout(batch.commit(), 5000, 'setBulkStudentVolumeBoost');
          }
          setDbStatus((prevStatus) => ({
            ...prevStatus,
            lastCheckedAt: Date.now(),
            syncVersion: prevStatus.syncVersion + 1,
          }));
        } catch {
          for (const item of updatedTargets) {
            await persistDoc(
              COLLECTIONS.sessions,
              item.id,
              { id: item.id, ...patchPayload },
              true
            );
          }
        }
      } else if (!isLocalForced()) {
        updatedTargets.forEach((item) => {
          queuePendingOp({
            type: 'merge',
            colName: COLLECTIONS.sessions,
            id: item.id,
            data: stripUndefinedDeep({ id: item.id, ...patchPayload }),
          });
        });
      }

      void broadcastGlobalUpdate(
        'session_control',
        `Volume audio ${updatedTargets.length} peserta aktif diatur ke ${Math.round(clamped * 100)}%`,
        actorName
      );
      return { updatedCount: updatedTargets.length };
    },
    [broadcastGlobalUpdate, notifyBroadcast, persistDoc, queuePendingOp, updateLocalSnapshotKey]
  );

  const deleteSession = useCallback(
    async (id: string) => {
      const target = stateRef.current.sessions.find((x) => x.id === id);
      const normNo = target ? normalizeParticipantNumber(target.noPeserta) : '';
      const relatedIds = target
        ? stateRef.current.sessions
            .filter(
              (x) =>
                x.id === id ||
                (x.scheduleId === target.scheduleId &&
                  normNo !== '' &&
                  normalizeParticipantNumber(x.noPeserta) === normNo)
            )
            .map((x) => x.id)
        : [id];
      const relatedSet = new Set(relatedIds);
      const next = stateRef.current.sessions.filter((x) => !relatedSet.has(x.id));
      updateLocalSnapshotKey('sessions', next);
      setSessions(next);
      for (const delId of relatedSet) {
        await removeDoc(COLLECTIONS.sessions, delId);
      }
      void broadcastGlobalUpdate(
        'session_control',
        target
          ? `Login ujian "${target.namaSiswa}" (${target.noPeserta}) di-reset`
          : 'Sesi ujian peserta di-reset'
      );
    },
    [broadcastGlobalUpdate, removeDoc, updateLocalSnapshotKey]
  );

  const submitStudentFeedback = useCallback(
    async (feedback: StudentFeedback): Promise<boolean> => {
      const prev = stateRef.current.feedbacks;
      const existing = prev.find((x) => x.id === feedback.id);
      const next = existing
        ? prev.map((x) => (x.id === feedback.id ? feedback : x))
        : [feedback, ...prev];
      const sorted = [...next].sort((a, b) => b.updatedAt - a.updatedAt);
      updateLocalSnapshotKey('feedbacks', sorted);
      setFeedbacks(sorted);
      const synced = await persistDoc(COLLECTIONS.feedback, feedback.id, feedback);
      return synced;
    },
    [persistDoc, updateLocalSnapshotKey]
  );

  const markFeedbackRead = useCallback(
    async (feedbackId: string, role: Role) => {
      const readPatch =
        role === 'guru'
          ? { dibacaOlehGuru: true, updatedAt: Date.now() }
          : { dibacaOlehAdmin: true, updatedAt: Date.now() };
      const next = stateRef.current.feedbacks.map((f) =>
        f.id === feedbackId ? { ...f, ...readPatch } : f
      );
      updateLocalSnapshotKey('feedbacks', next);
      setFeedbacks(next);
      await persistDoc(COLLECTIONS.feedback, feedbackId, { id: feedbackId, ...readPatch }, true);
      void broadcastGlobalUpdate('feedback_update', 'Status baca masukan siswa diperbarui');
    },
    [broadcastGlobalUpdate, persistDoc, updateLocalSnapshotKey]
  );

  const replyToFeedback = useCallback(
    async (feedbackId: string, balasan: string, actor: UserAccount) => {
      const trimmed = balasan.trim();
      if (!trimmed) return;
      const now = Date.now();
      const replyPatch: Partial<StudentFeedback> = {
        balasan: trimmed,
        dibalasOleh: actor.nama,
        dibalasRole: actor.role,
        dibalasAt: now,
        updatedAt: now,
        ...(actor.role === 'guru' ? { dibacaOlehGuru: true } : { dibacaOlehAdmin: true }),
      };
      const target = stateRef.current.feedbacks.find((f) => f.id === feedbackId);
      const next = stateRef.current.feedbacks.map((f) =>
        f.id === feedbackId ? { ...f, ...replyPatch } : f
      );
      updateLocalSnapshotKey('feedbacks', next);
      setFeedbacks(next);
      await persistDoc(COLLECTIONS.feedback, feedbackId, { id: feedbackId, ...replyPatch }, true);
      void broadcastGlobalUpdate(
        'feedback_update',
        target
          ? `Tanggapan dikirim untuk masukan "${target.namaSiswa}"`
          : 'Tanggapan masukan siswa diperbarui',
        actor.nama
      );
    },
    [broadcastGlobalUpdate, persistDoc, updateLocalSnapshotKey]
  );

  const deleteFeedback = useCallback(
    async (feedbackId: string) => {
      const next = stateRef.current.feedbacks.filter((f) => f.id !== feedbackId);
      updateLocalSnapshotKey('feedbacks', next);
      setFeedbacks(next);
      await removeDoc(COLLECTIONS.feedback, feedbackId);
      void broadcastGlobalUpdate('feedback_update', 'Masukan siswa dihapus');
    },
    [broadcastGlobalUpdate, removeDoc, updateLocalSnapshotKey]
  );

  const addSurveillanceMedia = useCallback(
    async (item: SurveillanceMedia) => {
      const next = [item, ...stateRef.current.surveillance];
      updateLocalSnapshotKey('surveillance', next);
      setSurveillance(next);
      await persistDoc(COLLECTIONS.surveillance, item.id, item);
    },
    [persistDoc, updateLocalSnapshotKey]
  );

  const cleanupOldSurveillance = useCallback(
    async (maxAgeMs = SEVEN_DAYS_MS): Promise<number> => {
      const cutoff = Date.now() - maxAgeMs;
      const toDelete = stateRef.current.surveillance.filter((m) =>
        maxAgeMs === 0 ? true : m.createdAt < cutoff
      );
      if (toDelete.length === 0) return 0;

      const deleteIds = new Set(toDelete.map((d) => d.id));
      const next = stateRef.current.surveillance.filter((m) => !deleteIds.has(m.id));
      updateLocalSnapshotKey('surveillance', next);
      setSurveillance(next);

      for (const item of toDelete) {
        await deleteSurveillanceStorageFile(item.storagePath);
        await removeDoc(COLLECTIONS.surveillance, item.id);
      }

      return toDelete.length;
    },
    [removeDoc, updateLocalSnapshotKey]
  );

  const upsertWebRtcSignal = useCallback(
    async (signal: WebRtcSignal) => {
      const prev = stateRef.current.webrtcSignals;
      const idx = prev.findIndex((x) => x.id === signal.id);
      const next =
        idx >= 0 ? prev.map((x) => (x.id === signal.id ? signal : x)) : [...prev, signal];
      updateLocalSnapshotKey('webrtcSignals', next);
      setWebrtcSignals(next);
      await persistDoc(COLLECTIONS.webrtc, signal.id, signal);
    },
    [persistDoc, updateLocalSnapshotKey]
  );

  const deleteWebRtcSignal = useCallback(
    async (id: string) => {
      const next = stateRef.current.webrtcSignals.filter((x) => x.id !== id);
      updateLocalSnapshotKey('webrtcSignals', next);
      setWebrtcSignals(next);
      await removeDoc(COLLECTIONS.webrtc, id);
    },
    [removeDoc, updateLocalSnapshotKey]
  );

  const saveSheetsConfig = useCallback(
    async (cfg: GoogleSheetsConfig) => {
      updateLocalSnapshotKey('sheetsConfig', cfg);
      setSheetsConfig(cfg);
      await persistDoc(COLLECTIONS.settings, 'google_sheets', cfg);
      void broadcastGlobalUpdate('settings_update', 'Pengaturan Google Sheets & sistem diperbarui');
    },
    [broadcastGlobalUpdate, persistDoc, updateLocalSnapshotKey]
  );

  const syncResultsToGoogleSheets = useCallback(
    async (targetSessions?: ExamSession[]): Promise<{ ok: boolean; message: string }> => {
      const cfg = stateRef.current.sheetsConfig;
      if (!cfg.webhookUrl.trim()) {
        return { ok: false, message: 'URL Google Apps Script belum diatur.' };
      }

      const rows = (
        targetSessions ??
        stateRef.current.sessions.filter(
          (s) => s.status === 'Selesai' || s.status === 'Dikeluarkan'
        )
      ).map(
        (s) => ({
          noPeserta: s.noPeserta,
          namaSiswa: s.namaSiswa,
          kelas: s.kelasNama,
          mapel: s.mapelNama,
          ujian: s.scheduleJudul,
          nilaiAkhir: s.nilaiAkhir,
          pelanggaranTab: s.tabViolations,
          waktuSelesai: s.finishedAt ? new Date(s.finishedAt).toISOString() : '',
        })
      );

      try {
        await fetch(cfg.webhookUrl.trim(), {
          method: 'POST',
          mode: 'no-cors',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            school: 'MA Nurul Hijrah',
            syncedAt: new Date().toISOString(),
            rows,
          }),
        });
        const updated: GoogleSheetsConfig = {
          ...cfg,
          lastSyncAt: Date.now(),
          lastSyncStatus: `Berhasil mengirim ${rows.length} data nilai`,
        };
        await saveSheetsConfig(updated);
        return { ok: true, message: `Berhasil mengirim ${rows.length} data nilai ke Google Sheets.` };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const updated: GoogleSheetsConfig = {
          ...cfg,
          lastSyncAt: Date.now(),
          lastSyncStatus: `Gagal: ${msg}`,
        };
        await saveSheetsConfig(updated);
        return { ok: false, message: `Gagal sinkronisasi: ${msg}` };
      }
    },
    [saveSheetsConfig]
  );

  return (
    <CbtStoreContext.Provider
      value={{
        loading,
        dbStatus,
        firebaseConfig,
        globalBroadcast,
        syncScope,
        setSyncScope,
        lookupStudentSessions,
        ensureBankLoaded,
        users,
        subjects,
        classes,
        students,
        banks,
        schedules,
        sessions,
        feedbacks,
        surveillance,
        webrtcSignals,
        sheetsConfig,
        refreshFromServer,
        flushPendingWrites: flushPendingOps,
        isSessionRemoteConfirmed,
        hasPendingSessionWrite,
        broadcastGlobalUpdate,
        testAndSaveFirebaseConfig,
        forceLocalMode,
        resetToDefaultFirebaseConfig,
        upsertUser,
        deleteUser,
        bulkImportUsers,
        upsertSubject,
        deleteSubject,
        upsertClass,
        deleteClass,
        upsertStudent,
        deleteStudent,
        bulkImportStudents,
        upsertBank,
        deleteBank,
        upsertSchedule,
        deleteSchedule,
        upsertSession,
        patchSession,
        sendProctorWarning,
        sendBulkProctorWarnings,
        setStudentVolumeBoost,
        setBulkStudentVolumeBoost,
        deleteSession,
        submitStudentFeedback,
        markFeedbackRead,
        replyToFeedback,
        deleteFeedback,
        addSurveillanceMedia,
        cleanupOldSurveillance,
        upsertWebRtcSignal,
        deleteWebRtcSignal,
        saveSheetsConfig,
        syncResultsToGoogleSheets,
      }}
    >
      {children}
    </CbtStoreContext.Provider>
  );
};

export function useCbtStore(): CbtStoreValue {
  const ctx = useContext(CbtStoreContext);
  if (!ctx) throw new Error('useCbtStore must be used inside CbtStoreProvider');
  return ctx;
}
