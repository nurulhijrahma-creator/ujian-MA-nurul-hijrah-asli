import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Plus, Printer, Search, Trash2, Upload } from 'lucide-react';
import { useCbtStore } from '../../services/cbtStore';
import { downloadTextFile, parseCsvString, toCsvString } from '../../utils/csvAndExport';
import { paginateItems } from '../../utils/syncOptimization';
import type { ClassRoom, StudentParticipant } from '../../types';
import { PaginationBar } from '../common/PaginationBar';
import { StatusBadge } from '../common/StatusBadge';

export const ClassesStudentsView: React.FC = () => {
  const {
    classes,
    students,
    upsertClass,
    deleteClass,
    upsertStudent,
    deleteStudent,
    bulkImportStudents,
  } = useCbtStore();

  const [className, setClassName] = useState('');
  const [tingkat, setTingkat] = useState<ClassRoom['tingkat']>('X');
  const [jurusan, setJurusan] = useState('IPA');

  const [stuNama, setStuNama] = useState('');
  const [stuNo, setStuNo] = useState('');
  const [stuKelasId, setStuKelasId] = useState(classes[0]?.id ?? '');
  const [stuGender, setStuGender] = useState<'L' | 'P'>('L');
  const [search, setSearch] = useState('');
  const [filterKelas, setFilterKelas] = useState('');
  const [page, setPage] = useState(1);
  const [feedback, setFeedback] = useState('');
  const csvRef = useRef<HTMLInputElement | null>(null);

  const selectedKelasId = classes.some((c) => c.id === stuKelasId)
    ? stuKelasId
    : classes[0]?.id ?? '';

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students.filter(
      (s) =>
        (!filterKelas || s.kelasId === filterKelas) &&
        (!q || s.nama.toLowerCase().includes(q) || s.noPeserta.toLowerCase().includes(q))
    );
  }, [filterKelas, search, students]);

  const paginatedStudents = useMemo(() => paginateItems(filteredStudents, page, 25), [filteredStudents, page]);

  useEffect(() => {
    setPage(1);
  }, [filterKelas, search]);

  const handleAddClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!className.trim()) return;
    await upsertClass({
      id: `kls_${Date.now().toString(36)}`,
      nama: className.trim(),
      tingkat,
      jurusan: jurusan.trim(),
    });
    setClassName('');
  };

  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stuNama.trim() || !stuNo.trim()) return;
    const cls = classes.find((c) => c.id === selectedKelasId);
    if (!cls) return;
    await upsertStudent({
      id: `sis_${Date.now().toString(36)}`,
      nama: stuNama.trim(),
      noPeserta: stuNo.trim(),
      kelasId: cls.id,
      kelasNama: cls.nama,
      jenisKelamin: stuGender,
      aktif: true,
    });
    setStuNama('');
    setStuNo('');
    setFeedback('Peserta berhasil ditambahkan.');
  };

  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const rows = parseCsvString(text);
      const imported: StudentParticipant[] = [];
      for (let i = 0; i < rows.length; i++) {
        const norm: Record<string, string> = {};
        Object.entries(rows[i]).forEach(([k, v]) => {
          norm[k.toLowerCase().trim()] = v.trim();
        });
        const nama = norm.nama || norm['nama lengkap'] || '';
        const noPeserta = norm.no_peserta || norm['no peserta'] || norm.nisn || '';
        const klsName = norm.kelas || '';
        if (!nama || !noPeserta) continue;
        const matchedClass =
          classes.find((c) => c.nama.toLowerCase() === klsName.toLowerCase()) ?? classes[0];
        if (!matchedClass) continue;
        imported.push({
          id: `sis_imp_${Date.now().toString(36)}_${i}`,
          nama,
          noPeserta,
          kelasId: matchedClass.id,
          kelasNama: matchedClass.nama,
          jenisKelamin: norm.jk?.toUpperCase() === 'P' ? 'P' : 'L',
          aktif: true,
        });
      }
      if (imported.length > 0) {
        await bulkImportStudents(imported);
        setFeedback(`Berhasil mengimpor ${imported.length} peserta ujian.`);
      } else {
        setFeedback('Format CSV tidak cocok (butuh kolom Nama, No_Peserta, Kelas).');
      }
    } finally {
      e.target.value = '';
    }
  };

  const handleExportCsv = () => {
    const csv = toCsvString(
      ['No_Peserta', 'Nama', 'Kelas', 'JK', 'Status'],
      filteredStudents.map((s) => [
        s.noPeserta,
        s.nama,
        s.kelasNama,
        s.jenisKelamin ?? 'L',
        s.aktif ? 'Aktif' : 'Nonaktif',
      ])
    );
    downloadTextFile('daftar-peserta-cbt-nurul-hijrah.csv', csv);
  };

  return (
    <div className="space-y-6">
      {/* Classes Management */}
      <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-5">
        <h2 className="text-base font-bold text-slate-900">Daftar Kelas (Tingkat X, XI, XII)</h2>
        <form onSubmit={handleAddClass} className="mt-4 flex flex-wrap gap-3 items-end no-print">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Tingkat</label>
            <select
              value={tingkat}
              onChange={(e) => setTingkat(e.target.value as ClassRoom['tingkat'])}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="X">Kelas X</option>
              <option value="XI">Kelas XI</option>
              <option value="XII">Kelas XII</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Jurusan</label>
            <input
              type="text"
              value={jurusan}
              onChange={(e) => setJurusan(e.target.value)}
              placeholder="IPA / IPS / Agama"
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm w-36"
            />
          </div>
          <div className="flex-1 min-w-[180px]">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Kelas</label>
            <input
              type="text"
              required
              value={className}
              onChange={(e) => setClassName(e.target.value)}
              placeholder="Contoh: XII IPA 2"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] px-4 py-2 text-sm font-semibold text-white hover:bg-[#065f46]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Tambah Kelas</span>
          </button>
        </form>

        <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
          {classes.map((c) => {
            const count = students.filter((s) => s.kelasId === c.id).length;
            return (
              <div
                key={c.id}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900 truncate">{c.nama}</p>
                  <p className="text-xs text-slate-500 tabular-nums">{count} siswa</p>
                </div>
                <button
                  type="button"
                  aria-label={`Hapus kelas ${c.nama}`}
                  onClick={() => void deleteClass(c.id)}
                  className="text-rose-600 hover:text-rose-800 p-1 no-print"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Students & Exam Cards */}
      <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900">Daftar Peserta Ujian &amp; Kartu Peserta</h2>
          <div className="flex flex-wrap gap-2 no-print">
            <input ref={csvRef} type="file" accept=".csv" className="hidden" onChange={handleImportCsv} />
            <button
              type="button"
              onClick={() => csvRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Upload className="h-3.5 w-3.5" /> Import CSV
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" /> Export CSV
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] px-3 py-2 text-xs font-semibold text-white hover:bg-[#065f46]"
            >
              <Printer className="h-3.5 w-3.5" /> Cetak Kartu Peserta
            </button>
          </div>
        </div>

        <form onSubmit={handleAddStudent} className="mt-4 grid grid-cols-1 sm:grid-cols-5 gap-2.5 no-print">
          <input
            type="text"
            required
            value={stuNama}
            onChange={(e) => setStuNama(e.target.value)}
            placeholder="Nama Lengkap Siswa"
            className="sm:col-span-2 rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            type="text"
            required
            value={stuNo}
            onChange={(e) => setStuNo(e.target.value)}
            placeholder="No. Peserta (NH-2026-...)"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
          />
          <div className="flex gap-2">
            <select
              value={selectedKelasId}
              onChange={(e) => setStuKelasId(e.target.value)}
              className="flex-1 rounded-lg border border-slate-300 px-2.5 py-2 text-sm"
            >
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nama}
                </option>
              ))}
            </select>
            <select
              value={stuGender}
              onChange={(e) => setStuGender(e.target.value as 'L' | 'P')}
              className="rounded-lg border border-slate-300 px-2.5 py-2 text-sm"
            >
              <option value="L">L</option>
              <option value="P">P</option>
            </select>
          </div>
          <button
            type="submit"
            className="rounded-lg bg-[#047857] px-4 py-2 text-sm font-semibold text-white hover:bg-[#065f46]"
          >
            + Tambah Peserta
          </button>
        </form>

        {feedback && (
          <p className="mt-3 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
            {feedback}
          </p>
        )}

        <div className="mt-4 flex flex-wrap gap-3 no-print">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama atau no. peserta..."
              className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm"
            />
          </div>
          <select
            value={filterKelas}
            onChange={(e) => setFilterKelas(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="">Semua Kelas</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nama}
              </option>
            ))}
          </select>
        </div>

        <div className="mt-4 overflow-x-auto no-print">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600">
                <th className="py-2.5 px-3">No. Peserta</th>
                <th className="py-2.5 px-3">Nama Peserta</th>
                <th className="py-2.5 px-3">Kelas</th>
                <th className="py-2.5 px-3">L/P</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paginatedStudents.items.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50">
                  <td className="py-2.5 px-3 font-mono text-xs font-semibold text-emerald-900">
                    {s.noPeserta}
                  </td>
                  <td className="py-2.5 px-3 font-semibold text-slate-900">{s.nama}</td>
                  <td className="py-2.5 px-3 text-slate-700">{s.kelasNama}</td>
                  <td className="py-2.5 px-3 text-slate-700">{s.jenisKelamin ?? 'L'}</td>
                  <td className="py-2.5 px-3">
                    <StatusBadge tone="green" label="Terdaftar" />
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => void deleteStudent(s.id)}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Hapus
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <PaginationBar
            page={paginatedStudents.page}
            totalPages={paginatedStudents.totalPages}
            totalItems={paginatedStudents.totalItems}
            startIndex={paginatedStudents.startIndex}
            endIndex={paginatedStudents.endIndex}
            itemLabel="peserta"
            onPageChange={setPage}
            testIdPrefix="students-pagination"
          />
        </div>

        {/* Printable Participant Exam Cards */}
        <div className="hidden print-only mt-6">
          <h3 className="text-lg font-bold text-center mb-4">KARTU PESERTA UJIAN - MA NURUL HIJRAH</h3>
          <div className="grid grid-cols-2 gap-4">
            {filteredStudents.map((s) => (
              <div key={s.id} className="border border-slate-400 rounded-lg p-3 text-xs space-y-1">
                <div className="font-bold border-b border-slate-300 pb-1 text-emerald-900">
                  CBT MA NURUL HIJRAH
                </div>
                <div>Nama: <strong>{s.nama}</strong></div>
                <div>No. Peserta: <span className="font-mono font-bold">{s.noPeserta}</span></div>
                <div>Kelas: {s.kelasNama}</div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
};
