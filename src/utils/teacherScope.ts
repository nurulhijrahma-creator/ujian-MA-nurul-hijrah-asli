import type {
  ExamSchedule,
  ExamSession,
  QuestionBank,
  StudentFeedback,
  Subject,
  SurveillanceMedia,
  UserAccount,
} from '../types';

function normalizeToken(val: string | undefined): string {
  return (val ?? '').trim().toLowerCase();
}

function splitAmpuanNames(mapelAmpuan: string | undefined): string[] {
  return (mapelAmpuan ?? '')
    .split(/[,;/|]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => Boolean(s) && s !== 'semua mata pelajaran' && s !== 'operator ujian');
}

export function getTeacherSubjectIds(user: UserAccount, subjects: Subject[]): string[] {
  if (user.role !== 'guru') {
    return subjects.map((s) => s.id);
  }

  const validSubjectIds = new Set(subjects.map((s) => s.id));
  const resolved = new Set<string>();

  for (const id of user.mapelIds ?? []) {
    if (validSubjectIds.has(id)) {
      resolved.add(id);
    }
  }

  const ampuanTokens = splitAmpuanNames(user.mapelAmpuan);
  if (ampuanTokens.length > 0) {
    for (const subj of subjects) {
      const subjName = normalizeToken(subj.nama);
      const subjCode = normalizeToken(subj.kode);
      if (
        ampuanTokens.some(
          (tok) =>
            subjName === tok ||
            subjCode === tok ||
            subjName.includes(tok) ||
            tok.includes(subjName)
        )
      ) {
        resolved.add(subj.id);
      }
    }
  }

  return Array.from(resolved);
}

export function getTeacherSubjects(user: UserAccount, subjects: Subject[]): Subject[] {
  if (user.role !== 'guru') return subjects;
  const ids = new Set(getTeacherSubjectIds(user, subjects));
  return subjects.filter((s) => ids.has(s.id));
}

export function getTeacherSubjectLabel(user: UserAccount, subjects: Subject[]): string {
  if (user.role !== 'guru') return user.mapelAmpuan || 'Semua Mata Pelajaran';
  const assigned = getTeacherSubjects(user, subjects);
  if (assigned.length > 0) {
    return assigned.map((s) => s.nama).join(', ');
  }
  return user.mapelAmpuan?.trim() || 'Belum Ada Mapel Ditugaskan';
}

export function matchesTeacherSubject(
  user: UserAccount,
  subjects: Subject[],
  itemMapelId?: string,
  itemMapelNama?: string
): boolean {
  if (user.role !== 'guru') return true;

  const assignedIds = getTeacherSubjectIds(user, subjects);
  const assignedSubjects = subjects.filter((s) => assignedIds.includes(s.id));

  if (itemMapelId && assignedIds.includes(itemMapelId)) {
    return true;
  }

  const targetName = normalizeToken(itemMapelNama);
  if (targetName) {
    if (
      assignedSubjects.some((s) => {
        const sn = normalizeToken(s.nama);
        return sn === targetName || sn.includes(targetName) || targetName.includes(sn);
      })
    ) {
      return true;
    }

    const ampuanTokens = splitAmpuanNames(user.mapelAmpuan);
    if (
      ampuanTokens.some(
        (tok) => tok === targetName || tok.includes(targetName) || targetName.includes(tok)
      )
    ) {
      return true;
    }
  }

  return false;
}

export function filterBanksForUser(
  banks: QuestionBank[],
  user: UserAccount,
  subjects: Subject[]
): QuestionBank[] {
  if (user.role !== 'guru') return banks;
  const assignedIds = getTeacherSubjectIds(user, subjects);
  const hasExplicitAssignment =
    assignedIds.length > 0 || splitAmpuanNames(user.mapelAmpuan).length > 0;

  return banks.filter((b) => {
    if (matchesTeacherSubject(user, subjects, b.mapelId, b.mapelNama)) {
      return true;
    }
    return !hasExplicitAssignment && b.guruId === user.id;
  });
}

export function filterSchedulesForUser(
  schedules: ExamSchedule[],
  user: UserAccount,
  subjects: Subject[]
): ExamSchedule[] {
  if (user.role !== 'guru') return schedules;
  return schedules.filter((sch) =>
    matchesTeacherSubject(user, subjects, sch.mapelId, sch.mapelNama)
  );
}

export function filterSessionsForUser(
  sessions: ExamSession[],
  schedules: ExamSchedule[],
  user: UserAccount,
  subjects: Subject[]
): ExamSession[] {
  if (user.role !== 'guru') return sessions;
  const scheduleMap = new Map(schedules.map((s) => [s.id, s]));
  return sessions.filter((ses) => {
    const sch = scheduleMap.get(ses.scheduleId);
    if (sch) {
      return matchesTeacherSubject(user, subjects, sch.mapelId, sch.mapelNama);
    }
    return matchesTeacherSubject(user, subjects, undefined, ses.mapelNama);
  });
}

export function filterSurveillanceForUser(
  surveillance: SurveillanceMedia[],
  schedules: ExamSchedule[],
  user: UserAccount,
  subjects: Subject[]
): SurveillanceMedia[] {
  if (user.role !== 'guru') return surveillance;
  const allowedScheduleIds = new Set(
    filterSchedulesForUser(schedules, user, subjects).map((s) => s.id)
  );
  return surveillance.filter((m) => allowedScheduleIds.has(m.scheduleId));
}

export function filterFeedbacksForUser(
  feedbacks: StudentFeedback[],
  schedules: ExamSchedule[],
  user: UserAccount,
  subjects: Subject[]
): StudentFeedback[] {
  if (user.role !== 'guru') return feedbacks;
  const scheduleMap = new Map(schedules.map((s) => [s.id, s]));
  return feedbacks.filter((fb) => {
    if (fb.tujuan === 'admin') return false;
    const sch = scheduleMap.get(fb.scheduleId);
    if (sch) {
      return matchesTeacherSubject(user, subjects, sch.mapelId, sch.mapelNama);
    }
    return matchesTeacherSubject(user, subjects, fb.mapelId, fb.mapelNama);
  });
}
