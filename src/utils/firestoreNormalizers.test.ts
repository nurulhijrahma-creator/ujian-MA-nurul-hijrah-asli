import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBank, normalizeSchedule, normalizeSession } from './firestoreNormalizers';

test('normalizes legacy lowercase schedule status and missing fields safely', () => {
  const sch = normalizeSchedule(
    {
      judul: 'Sumatif Akhir Semester - Matematika',
      mapelNama: 'Matematika',
      status: 'aktif',
    },
    'doc_sch_1'
  );
  assert.equal(sch.id, 'doc_sch_1');
  assert.equal(sch.status, 'Aktif');
  assert.equal(sch.batasPelanggaranTab, 3);
  assert.equal(sch.modeKamera, 'off');
});

test('normalizes legacy session fields without undefined values', () => {
  const ses = normalizeSession(
    {
      mapelNama: 'Matematika',
      kelasNama: 'X IPA 1',
      status: 'selesai',
      extraMinutes: 10,
      answers: { q1: { pg: 'A' }, q2: { isian: '42' } },
    },
    'ses_legacy_1'
  );
  assert.equal(ses.id, 'ses_legacy_1');
  assert.equal(ses.status, 'Selesai');
  assert.equal(ses.namaSiswa, 'Peserta CBT');
  assert.equal(ses.tabViolations, 0);
  assert.equal(ses.answeredCount, 2);
  assert.equal(ses.extraMinutes, 10);
});

test('preserves Semua level in question bank normalization', () => {
  const bank = normalizeBank(
    {
      judul: 'Bank Umum',
      tingkat: 'Semua',
    },
    'bank_all'
  );
  assert.equal(bank.tingkat, 'Semua');
});
