import type {
  ClassRoom,
  ExamSchedule,
  ExamSession,
  GlobalSyncBroadcast,
  GlobalSyncEventType,
  GoogleSheetsConfig,
  QuestionBank,
  StudentFeedback,
  StudentParticipant,
  Subject,
  SurveillanceMedia,
  UserAccount,
  WebRtcSignal,
} from '../types';

export type SyncRouteKind =
  | 'landing'
  | 'student_login'
  | 'student_exam'
  | 'admin_login'
  | 'admin_portal';

export interface SyncScope {
  route: SyncRouteKind;
  sessionId?: string;
  scheduleId?: string;
  bankId?: string;
}

export interface SyncSubscriptionPlan {
  listenUsers: boolean;
  listenSubjects: boolean;
  listenClasses: boolean;
  listenStudents: boolean;
  listenAllBanks: boolean;
  targetBankId?: string;
  listenAllSchedules: boolean;
  targetScheduleId?: string;
  listenAllSessions: boolean;
  targetSessionId?: string;
  listenAllFeedback: boolean;
  feedbackSessionId?: string;
  listenSurveillance: boolean;
  listenAllWebrtc: boolean;
  webrtcSessionId?: string;
  listenSettings: boolean;
}

export function resolveSyncSubscriptions(scope: SyncScope): SyncSubscriptionPlan {
  switch (scope.route) {
    case 'landing':
      return {
        listenUsers: false,
        listenSubjects: true,
        listenClasses: false,
        listenStudents: false,
        listenAllBanks: false,
        listenAllSchedules: true,
        listenAllSessions: false,
        listenAllFeedback: false,
        listenSurveillance: false,
        listenAllWebrtc: false,
        listenSettings: true,
      };
    case 'admin_login':
      return {
        listenUsers: true,
        listenSubjects: true,
        listenClasses: false,
        listenStudents: false,
        listenAllBanks: false,
        listenAllSchedules: false,
        listenAllSessions: false,
        listenAllFeedback: false,
        listenSurveillance: false,
        listenAllWebrtc: false,
        listenSettings: true,
      };
    case 'student_login':
      return {
        listenUsers: false,
        listenSubjects: true,
        listenClasses: true,
        listenStudents: false,
        listenAllBanks: false,
        targetBankId: scope.bankId,
        listenAllSchedules: true,
        listenAllSessions: false,
        listenAllFeedback: false,
        listenSurveillance: false,
        listenAllWebrtc: false,
        listenSettings: true,
      };
    case 'student_exam':
      return {
        listenUsers: false,
        listenSubjects: true,
        listenClasses: false,
        listenStudents: false,
        listenAllBanks: false,
        targetBankId: scope.bankId,
        listenAllSchedules: !scope.scheduleId,
        targetScheduleId: scope.scheduleId,
        listenAllSessions: false,
        targetSessionId: scope.sessionId,
        listenAllFeedback: false,
        feedbackSessionId: scope.sessionId,
        listenSurveillance: false,
        listenAllWebrtc: false,
        webrtcSessionId: scope.sessionId,
        listenSettings: true,
      };
    case 'admin_portal':
    default:
      return {
        listenUsers: true,
        listenSubjects: true,
        listenClasses: true,
        listenStudents: true,
        listenAllBanks: true,
        listenAllSchedules: true,
        listenAllSessions: true,
        listenAllFeedback: true,
        listenSurveillance: true,
        listenAllWebrtc: true,
        listenSettings: true,
      };
  }
}

export function areSyncScopesEqual(a: SyncScope, b: SyncScope): boolean {
  return (
    a.route === b.route &&
    (a.sessionId ?? '') === (b.sessionId ?? '') &&
    (a.scheduleId ?? '') === (b.scheduleId ?? '') &&
    (a.bankId ?? '') === (b.bankId ?? '')
  );
}

export function shouldBroadcastGlobalEvent(
  eventType: GlobalSyncEventType,
  initiatedBy: 'admin' | 'student'
): boolean {
  if (initiatedBy === 'student') {
    return false;
  }
  return (
    eventType === 'user_update' ||
    eventType === 'bank_update' ||
    eventType === 'schedule_update' ||
    eventType === 'settings_update' ||
    eventType === 'session_control' ||
    eventType === 'feedback_update' ||
    eventType === 'manual_sync'
  );
}

export interface CompactableLocalSnapshot {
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

export function compactSnapshotForLocalStorage(
  snap: CompactableLocalSnapshot,
  options: { preserveMediaForLocalMode?: boolean; maxBytes?: number } = {}
): CompactableLocalSnapshot {
  const preserveMedia = Boolean(options.preserveMediaForLocalMode);
  const maxBytes = options.maxBytes ?? 2_000_000;

  const compactSurveillance = preserveMedia
    ? snap.surveillance.slice(0, 40)
    : snap.surveillance.slice(0, 20).map((item) => ({
        ...item,
        url: item.url.startsWith('data:') ? '' : item.url,
      }));

  const base: CompactableLocalSnapshot = {
    ...snap,
    surveillance: compactSurveillance,
    webrtcSignals: preserveMedia ? snap.webrtcSignals.slice(0, 60) : [],
  };

  try {
    if (JSON.stringify(base).length <= maxBytes) {
      return base;
    }
    // Trim transient session snapshots/logs first if snapshot still exceeds budget
    const trimmedSessions = base.sessions.map((s) => ({
      ...s,
      lastSnapshotUrl:
        s.lastSnapshotUrl && s.lastSnapshotUrl.startsWith('data:') ? undefined : s.lastSnapshotUrl,
    }));
    const medium: CompactableLocalSnapshot = {
      ...base,
      surveillance: [],
      webrtcSignals: [],
      sessions: trimmedSessions,
    };
    if (JSON.stringify(medium).length <= maxBytes) {
      return medium;
    }
    // Preserve active/recent sessions within budget if massive multi-exam history exists locally
    return {
      ...medium,
      sessions: trimmedSessions.slice(-150),
      feedbacks: base.feedbacks.slice(0, 150),
    };
  } catch {
    return base;
  }
}

export interface PaginatedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
}

export function paginateItems<T>(items: T[], page: number, pageSize: number): PaginatedResult<T> {
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const safePage = Math.min(totalPages, Math.max(1, Math.floor(page) || 1));
  const startIndex = totalItems === 0 ? 0 : (safePage - 1) * safePageSize;
  const sliced = items.slice(startIndex, startIndex + safePageSize);
  const endIndex = startIndex + sliced.length;

  return {
    items: sliced,
    page: safePage,
    pageSize: safePageSize,
    totalItems,
    totalPages,
    startIndex,
    endIndex,
  };
}

export function selectActivePeerSessionIds(
  visibleSessionIds: string[],
  offeredSessionIds: ReadonlySet<string> | string[],
  maxPeers = 12
): string[] {
  const cap = Math.max(0, Math.floor(maxPeers));
  if (cap === 0) return [];
  const offeredSet =
    offeredSessionIds instanceof Set ? offeredSessionIds : new Set(offeredSessionIds);
  const picked: string[] = [];
  const seen = new Set<string>();
  for (const id of visibleSessionIds) {
    if (picked.length >= cap) break;
    if (!seen.has(id) && offeredSet.has(id)) {
      seen.add(id);
      picked.push(id);
    }
  }
  return picked;
}

export async function runInChunks<T>(
  items: T[],
  chunkSize: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  const size = Math.max(1, Math.floor(chunkSize));
  for (let i = 0; i < items.length; i += size) {
    const chunk = items.slice(i, i + size);
    await Promise.allSettled(chunk.map((item) => worker(item)));
  }
}
