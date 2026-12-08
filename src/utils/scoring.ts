import type {
  ExamSession,
  OptionLetter,
  QuestionBank,
  QuestionItem,
  StudentAnswerValue,
} from '../types';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function shuffleWithSeed<T>(items: T[], seedStr: string): T[] {
  const arr = [...items];
  const rand = mulberry32(hashSeed(seedStr));
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function generateQuestionAndOptionOrders(
  questions: QuestionItem[],
  jumlahSoal: number,
  acakSoal: boolean,
  acakOpsi: boolean,
  seedKey: string
): {
  questionOrder: string[];
  optionOrders: Record<string, OptionLetter[]>;
} {
  const selected = acakSoal
    ? shuffleWithSeed(questions, `${seedKey}:questions`).slice(0, Math.min(jumlahSoal, questions.length))
    : questions.slice(0, Math.min(jumlahSoal, questions.length));

  const questionOrder = selected.map((q) => q.id);
  const optionOrders: Record<string, OptionLetter[]> = {};

  for (const q of selected) {
    if ((q.tipe === 'PG' || q.tipe === 'PG_KOMPLEKS') && (q.opsi || q.opsiImages)) {
      const letters = (['A', 'B', 'C', 'D', 'E'] as OptionLetter[]).filter(
        (l) => Boolean(q.opsi?.[l]?.trim() || q.opsiImages?.[l])
      );
      optionOrders[q.id] = acakOpsi
        ? shuffleWithSeed(letters, `${seedKey}:opt:${q.id}`)
        : letters;
    }
  }

  return { questionOrder, optionOrders };
}

export function isQuestionAnswered(q: QuestionItem, ans?: StudentAnswerValue): boolean {
  if (!ans) return false;
  switch (q.tipe) {
    case 'PG':
      return Boolean(ans.pg && String(ans.pg).trim());
    case 'PG_KOMPLEKS':
      return Array.isArray(ans.kompleks) && ans.kompleks.length > 0;
    case 'BENAR_SALAH': {
      const normalized = typeof ans.benarSalah === 'string' ? ans.benarSalah.trim().toUpperCase() : '';
      return normalized === 'BENAR' || normalized === 'SALAH';
    }
    case 'MENJODOHKAN':
      return Boolean(
        ans.menjodohkan &&
          q.pasangan &&
          q.pasangan.length > 0 &&
          Object.keys(ans.menjodohkan).length === q.pasangan.length
      );
    case 'ISIAN':
      return Boolean(ans.isian && ans.isian.trim().length > 0);
    case 'URAIAN':
      return Boolean(ans.uraian && ans.uraian.trim().length > 0);
    default:
      return false;
  }
}

export function gradeQuestionScore(
  q: QuestionItem,
  ans?: StudentAnswerValue
): { earned: number; max: number; isAutoGraded: boolean; isCorrect: boolean } {
  const max = q.bobot > 0 ? q.bobot : 1;
  if (!ans) {
    return { earned: 0, max, isAutoGraded: q.tipe !== 'URAIAN', isCorrect: false };
  }

  if (q.tipe === 'PG') {
    const given = typeof ans.pg === 'string' ? ans.pg.trim().toUpperCase() : '';
    const key = typeof q.kunciPG === 'string' ? q.kunciPG.trim().toUpperCase() : '';
    const correct = Boolean(given && key && given === key);
    return { earned: correct ? max : 0, max, isAutoGraded: true, isCorrect: correct };
  }

  if (q.tipe === 'PG_KOMPLEKS') {
    const expected = new Set(
      (q.kunciKompleks ?? []).map((x) => String(x).trim().toUpperCase()).filter(Boolean)
    );
    const picked = new Set(
      (ans.kompleks ?? []).map((x) => String(x).trim().toUpperCase()).filter(Boolean)
    );
    if (expected.size === 0 || picked.size === 0) {
      return { earned: 0, max, isAutoGraded: true, isCorrect: false };
    }
    let truePos = 0;
    let falsePos = 0;
    for (const p of picked) {
      if (expected.has(p)) truePos++;
      else falsePos++;
    }
    const exact = truePos === expected.size && falsePos === 0;
    const ratio = Math.max(0, (truePos - falsePos * 0.5) / expected.size);
    return {
      earned: exact ? max : Number((max * ratio).toFixed(2)),
      max,
      isAutoGraded: true,
      isCorrect: exact,
    };
  }

  if (q.tipe === 'BENAR_SALAH') {
    const given = typeof ans.benarSalah === 'string' ? ans.benarSalah.trim().toUpperCase() : '';
    const key = typeof q.kunciBenarSalah === 'string' ? q.kunciBenarSalah.trim().toUpperCase() : '';
    const correct = Boolean(given && key && given === key);
    return { earned: correct ? max : 0, max, isAutoGraded: true, isCorrect: correct };
  }

  if (q.tipe === 'MENJODOHKAN') {
    const pairs = q.pasangan ?? [];
    if (pairs.length === 0 || !ans.menjodohkan) {
      return { earned: 0, max, isAutoGraded: true, isCorrect: false };
    }
    let matches = 0;
    for (const pair of pairs) {
      if ((ans.menjodohkan[pair.id] || '').trim().toLowerCase() === pair.kanan.trim().toLowerCase()) {
        matches++;
      }
    }
    const exact = matches === pairs.length;
    return {
      earned: Number(((matches / pairs.length) * max).toFixed(2)),
      max,
      isAutoGraded: true,
      isCorrect: exact,
    };
  }

  if (q.tipe === 'ISIAN') {
    const accepted = (q.kunciIsian ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean);
    const given = (ans.isian ?? '').trim().toLowerCase();
    if (accepted.length === 0) {
      return { earned: 0, max, isAutoGraded: false, isCorrect: false };
    }
    const correct = accepted.includes(given);
    return { earned: correct ? max : 0, max, isAutoGraded: true, isCorrect: correct };
  }

  // URAIAN requires manual grading
  return { earned: 0, max, isAutoGraded: false, isCorrect: false };
}

export function calculateSessionScore(
  questions: QuestionItem[],
  questionOrder: string[] = [],
  answers: Record<string, StudentAnswerValue> = {},
  skorManual: Record<string, number> = {}
): {
  skorOtomatis: number;
  nilaiAkhir: number;
  perluKoreksiEsai: boolean;
  answeredCount: number;
} {
  const safeQuestions = Array.isArray(questions) ? questions : [];
  const safeOrder = Array.isArray(questionOrder) ? questionOrder : [];
  const safeAnswers = answers && typeof answers === 'object' ? answers : {};
  const safeManual = skorManual && typeof skorManual === 'object' ? skorManual : {};

  const map = new Map(safeQuestions.map((q) => [q.id, q]));
  const effectiveOrder =
    safeOrder.length > 0
      ? safeOrder
      : Object.keys(safeAnswers).filter((id) => map.has(id));

  let totalMax = 0;
  let autoEarned = 0;
  let manualEarned = 0;
  let needsEssay = false;
  let answeredCount = 0;

  for (const qId of effectiveOrder) {
    const q = map.get(qId);
    if (!q) continue;
    const ans = safeAnswers[qId];
    if (isQuestionAnswered(q, ans)) answeredCount++;

    const res = gradeQuestionScore(q, ans);
    totalMax += res.max;
    if (res.isAutoGraded) {
      autoEarned += res.earned;
    } else {
      if (typeof safeManual[qId] === 'number') {
        manualEarned += Math.min(res.max, Math.max(0, safeManual[qId]));
      } else {
        needsEssay = true;
      }
    }
  }

  const pct = totalMax > 0 ? Math.round(((autoEarned + manualEarned) / totalMax) * 100) : 0;
  const autoPct = totalMax > 0 ? Math.round((autoEarned / totalMax) * 100) : 0;

  return {
    skorOtomatis: autoPct,
    nilaiAkhir: pct,
    perluKoreksiEsai: needsEssay,
    answeredCount,
  };
}

export function resolveSessionScore(
  session: ExamSession,
  bank?: QuestionBank | null
): {
  skorOtomatis: number;
  nilaiAkhir: number;
  perluKoreksiEsai: boolean;
  answeredCount: number;
  needsSyncUpdate: boolean;
} {
  const safeOrder = Array.isArray(session.questionOrder) ? session.questionOrder : [];
  const safeAnswers =
    session.answers && typeof session.answers === 'object' ? session.answers : {};
  const safeManual =
    session.skorManual && typeof session.skorManual === 'object' ? session.skorManual : {};
  const fallbackAuto = typeof session.skorOtomatis === 'number' ? session.skorOtomatis : 0;
  const fallbackFinal = typeof session.nilaiAkhir === 'number' ? session.nilaiAkhir : 0;
  const fallbackAnswered =
    typeof session.answeredCount === 'number'
      ? session.answeredCount
      : Object.keys(safeAnswers).length;

  if (!bank || !Array.isArray(bank.questions) || bank.questions.length === 0) {
    return {
      skorOtomatis: fallbackAuto,
      nilaiAkhir: fallbackFinal,
      perluKoreksiEsai: Boolean(session.perluKoreksiEsai),
      answeredCount: fallbackAnswered,
      needsSyncUpdate: false,
    };
  }

  const map = new Map(bank.questions.map((q) => [q.id, q]));
  const hasMappedQuestion =
    safeOrder.some((id) => map.has(id)) ||
    Object.keys(safeAnswers).some((id) => map.has(id));

  if (!hasMappedQuestion) {
    return {
      skorOtomatis: fallbackAuto,
      nilaiAkhir: fallbackFinal,
      perluKoreksiEsai: Boolean(session.perluKoreksiEsai),
      answeredCount: fallbackAnswered,
      needsSyncUpdate: false,
    };
  }

  const calc = calculateSessionScore(
    bank.questions,
    safeOrder,
    safeAnswers,
    safeManual
  );

  const needsSyncUpdate =
    calc.nilaiAkhir !== fallbackFinal ||
    calc.skorOtomatis !== fallbackAuto ||
    calc.answeredCount !== fallbackAnswered ||
    calc.perluKoreksiEsai !== Boolean(session.perluKoreksiEsai);

  return {
    ...calc,
    needsSyncUpdate,
  };
}

export interface ItemAnalysisRow {
  questionId: string;
  nomor: number;
  pertanyaan: string;
  tipe: QuestionItem['tipe'];
  attempts: number;
  correctCount: number;
  difficultyIndex: number;
  kategori: 'Mudah' | 'Sedang' | 'Sukar';
}

export function analyzeExamItems(
  questions: QuestionItem[],
  sessions: ExamSession[]
): ItemAnalysisRow[] {
  const safeQuestions = Array.isArray(questions) ? questions : [];
  const safeSessions = Array.isArray(sessions) ? sessions : [];
  const finished = safeSessions.filter((s) => s.status === 'Selesai' || s.status === 'Dikeluarkan');
  return safeQuestions.map((q, idx) => {
    let attempts = 0;
    let correctCount = 0;

    for (const s of finished) {
      const sOrder = Array.isArray(s.questionOrder) ? s.questionOrder : [];
      const sAnswers = s.answers && typeof s.answers === 'object' ? s.answers : {};
      if (!sOrder.includes(q.id) && !(sOrder.length === 0 && q.id in sAnswers)) continue;
      attempts++;
      const res = gradeQuestionScore(q, sAnswers[q.id]);
      if (q.tipe === 'URAIAN') {
        const manual = s.skorManual?.[q.id] ?? 0;
        if (manual >= res.max * 0.6) correctCount++;
      } else if (res.isCorrect) {
        correctCount++;
      }
    }

    const p = attempts > 0 ? Number((correctCount / attempts).toFixed(2)) : 0;
    const kategori: ItemAnalysisRow['kategori'] =
      p > 0.7 ? 'Mudah' : p >= 0.3 ? 'Sedang' : 'Sukar';

    return {
      questionId: q.id,
      nomor: idx + 1,
      pertanyaan: q.pertanyaan,
      tipe: q.tipe,
      attempts,
      correctCount,
      difficultyIndex: p,
      kategori,
    };
  });
}
