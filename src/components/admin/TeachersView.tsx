import React, { useMemo, useRef, useState } from 'react';
import { Download, Edit2, Plus, Printer, Search, Trash2, Upload, X } from 'lucide-react';
import * as XLSX from 'xlsx';
import { useCbtStore } from '../../services/cbtStore';
import { downloadTextFile, parseCsvString, toCsvString } from '../../utils/csvAndExport';
import {
  getTeacherSubjectIds,
  getTeacherSubjectLabel,
  getTeacherSubjects,
} from '../../utils/teacherScope';
import type { Role, Subject, UserAccount } from '../../types';
import { StatusBadge } from '../common/StatusBadge';

function resolveImportedSubjectIds(rawMapel: string, subjects: Subject[]): {
  mapelIds: string[];
  mapelAmpuan: string;
} {
  const tokens = rawMapel
    .split(/[,;/|]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0) {
    return { mapelIds: [], mapelAmpuan: '' };
  }
  const matched = subjects.filter((subj) => {
    const nama = subj.nama.trim().toLowerCase();
    const kode = subj.kode.trim().toLowerCase();
    return tokens.some(
      (tok) => nama === tok || kode === tok || nama.includes(tok) || tok.includes(nama)
    );
  });
  if (matched.length === 0) {
    return { mapelIds: [], mapelAmpuan: rawMapel.trim() };
  }
  return {
    mapelIds: matched.map((s) => s.id),
    mapelAmpuan: matched.map((s) => s.nama).join(', '),
  };
}

export const TeachersView: React.FC = () => {
  const { users, subjects, upsertUser, deleteUser, bulkImportUsers } = useCbtStore();
  const [search, setSearch] = useState('');
  const [filterMapelId, setFilterMapelId] = useState('');
  const [editing, setEditing] = useState<UserAccount | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [feedback, setFeedback] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [nama, setNama] = useState('');
  const [selectedMapelIds, setSelectedMapelIds] = useState<string[]>([]);
  const [mapelAmpuan, setMapelAmpuan] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('guru');
  const [aktif, setAktif] = useState(true);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (u.role === 'super_admin') return false;
      if (filterMapelId) {
        if (u.role !== 'guru') return false;
        const ids = getTeacherSubjectIds(u, subjects);
        if (!ids.includes(filterMapelId)) return false;
      }
      if (!q) return true;
      const subjectLabel = getTeacherSubjectLabel(u, subjects).toLowerCase();
      return (
        u.nama.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        (u.mapelAmpuan ?? '').toLowerCase().includes(q) ||
        subjectLabel.includes(q)
      );
    });
  }, [filterMapelId, search, subjects, users]);

  const openAdd = () => {
    const defaultSubject = subjects[0];
    setEditing(null);
    setNama('');
    setSelectedMapelIds(defaultSubject ? [defaultSubject.id] : []);
    setMapelAmpuan(defaultSubject?.nama ?? '');
    setUsername('');
    setPassword('guru123');
    setRole('guru');
    setAktif(true);
    setModalOpen(true);
  };

  const openEdit = (u: UserAccount) => {
    const resolvedIds = getTeacherSubjectIds(u, subjects);
    const resolvedNames = subjects
      .filter((s) => resolvedIds.includes(s.id))
      .map((s) => s.nama)
      .join(', ');
    setEditing(u);
    setNama(u.nama);
    setSelectedMapelIds(resolvedIds);
    setMapelAmpuan(resolvedNames || u.mapelAmpuan || '');
    setUsername(u.username);
    setPassword(u.password);
    setRole(u.role);
    setAktif(u.aktif);
    setModalOpen(true);
  };

  const toggleSubjectSelection = (subjectId: string) => {
    setSelectedMapelIds((prev) => {
      const next = prev.includes(subjectId)
        ? prev.filter((id) => id !== subjectId)
        : [...prev, subjectId];
      const label = subjects
        .filter((s) => next.includes(s.id))
        .map((s) => s.nama)
        .join(', ');
      setMapelAmpuan(label);
      return next;
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nama.trim() || !username.trim() || !password.trim()) return;

    const assignedNames =
      role === 'guru'
        ? subjects
            .filter((s) => selectedMapelIds.includes(s.id))
            .map((s) => s.nama)
            .join(', ') || mapelAmpuan.trim()
        : mapelAmpuan.trim() || 'Operator Ujian';

    const item: UserAccount = {
      id: editing?.id ?? `usr_${Date.now().toString(36)}`,
      nama: nama.trim(),
      username: username.trim(),
      password: password.trim(),
      role,
      mapelIds: role === 'guru' ? selectedMapelIds : [],
      mapelAmpuan: assignedNames,
      aktif,
      createdAt: editing?.createdAt ?? Date.now(),
    };
    await upsertUser(item);
    setModalOpen(false);
    setFeedback(
      role === 'guru'
        ? `Akun ${item.nama} disimpan dengan mapel: ${assignedNames || 'Belum ditugaskan'}.`
        : `Akun ${item.nama} berhasil disimpan.`
    );
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      let rows: Record<string, string>[] = [];
      if (file.name.toLowerCase().endsWith('.csv')) {
        const text = await file.text();
        rows = parseCsvString(text);
      } else {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        rows = XLSX.utils.sheet_to_json<Record<string, string>>(ws, { defval: '' });
      }
      const imported: UserAccount[] = rows
        .map((r, i): UserAccount | null => {
          const norm: Record<string, string> = {};
          Object.entries(r).forEach(([k, v]) => {
            norm[k.toLowerCase().trim()] = String(v ?? '').trim();
          });
          const namaVal = norm.nama || norm['nama guru'] || norm.name || '';
          const userVal = norm.username || norm.user || '';
          if (!namaVal || !userVal) return null;
          const rowRole = (norm.role === 'operator' ? 'operator' : 'guru') as Role;
          const rawMapel = norm.mapel || norm['mapel ampuan'] || '';
          const resolved =
            rowRole === 'guru'
              ? resolveImportedSubjectIds(rawMapel, subjects)
              : { mapelIds: [], mapelAmpuan: rawMapel || 'Operator Ujian' };
          return {
            id: `usr_imp_${Date.now().toString(36)}_${i}`,
            nama: namaVal,
            username: userVal,
            password: norm.password || 'guru123',
            role: rowRole,
            mapelIds: resolved.mapelIds,
            mapelAmpuan: resolved.mapelAmpuan,
            aktif: norm.status?.toLowerCase() !== 'nonaktif',
            createdAt: Date.now() + i,
          };
        })
        .filter((x): x is UserAccount => Boolean(x));

      if (imported.length > 0) {
        await bulkImportUsers(imported);
        setFeedback(`Berhasil mengimpor ${imported.length} akun guru/operator.`);
      } else {
        setFeedback('Tidak ada baris valid (butuh kolom Nama dan Username).');
      }
    } finally {
      e.target.value = '';
    }
  };

  const handleExportCsv = () => {
    const csv = toCsvString(
      ['Nama Guru', 'Peran', 'Mapel Ampuan', 'Username', 'Password', 'Status'],
      filtered.map((u) => [
        u.nama,
        u.role === 'operator' ? 'Operator' : 'Guru',
        u.role === 'guru' ? getTeacherSubjectLabel(u, subjects) : u.mapelAmpuan ?? 'Operator Ujian',
        u.username,
        u.password,
        u.aktif ? 'Aktif' : 'Nonaktif',
      ])
    );
    downloadTextFile('data-akun-guru-cbt-nurul-hijrah.csv', csv);
  };

  return (
    <div className="space-y-5">
      <div className="rounded-xl bg-white border border-slate-200 shadow-sm p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama guru, mapel, username..."
                className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-[#047857] focus:outline-none"
              />
            </div>

            <select
              aria-label="Filter Mata Pelajaran"
              value={filterMapelId}
              onChange={(e) => setFilterMapelId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-700"
            >
              <option value="">Semua Mapel</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nama}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2 no-print">
            <button
              type="button"
              onClick={openAdd}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] px-3.5 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#065f46]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>+ Tambah Guru</span>
            </button>

            <input
              ref={fileRef}
              type="file"
              accept=".csv,.xlsx,.xls"
              className="hidden"
              onChange={handleImportFile}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>Import Guru (Excel/CSV)</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Unduh CSV</span>
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              <span>Cetak Data Akun Guru</span>
            </button>
          </div>
        </div>

        {feedback && (
          <div className="mt-3 rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2 text-xs font-medium text-emerald-800">
            {feedback}
          </div>
        )}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600">
                <th className="py-3 px-3">Nama Guru</th>
                <th className="py-3 px-3">Mapel Ampuan</th>
                <th className="py-3 px-3">Username</th>
                <th className="py-3 px-3">Password</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3 text-right no-print">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    Belum ada data akun guru yang cocok.
                  </td>
                </tr>
              ) : (
                filtered.map((u) => {
                  const assignedSubjects = u.role === 'guru' ? getTeacherSubjects(u, subjects) : [];
                  return (
                    <tr key={u.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-3 font-semibold text-slate-900">
                        {u.nama}
                        <span className="ml-2 text-xs font-normal text-slate-500">
                          ({u.role === 'operator' ? 'Operator' : 'Guru'})
                        </span>
                      </td>
                      <td className="py-3 px-3 text-slate-700">
                        {u.role === 'operator' ? (
                          <span className="text-xs text-slate-500">{u.mapelAmpuan || 'Operator Ujian'}</span>
                        ) : assignedSubjects.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {assignedSubjects.map((subj) => (
                              <span
                                key={subj.id}
                                className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-900"
                              >
                                {subj.nama}
                              </span>
                            ))}
                          </div>
                        ) : u.mapelAmpuan ? (
                          <span className="text-xs font-medium text-slate-700">{u.mapelAmpuan}</span>
                        ) : (
                          <StatusBadge tone="yellow" label="Belum ada mapel" showIcon={false} />
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono text-xs text-slate-800">{u.username}</td>
                      <td className="py-3 px-3 font-mono text-xs text-slate-700">{u.password}</td>
                      <td className="py-3 px-3">
                        <StatusBadge
                          tone={u.aktif ? 'green' : 'red'}
                          label={u.aktif ? 'Aktif' : 'Nonaktif'}
                        />
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap no-print">
                        <button
                          type="button"
                          aria-label={`Edit ${u.nama}`}
                          onClick={() => openEdit(u)}
                          className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Hapus ${u.nama}`}
                          onClick={() => void deleteUser(u.id)}
                          className="ml-1 inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Hapus</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl border border-slate-200 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">
                {editing ? 'Edit Akun Guru / Operator' : 'Tambah Guru / Operator'}
              </h3>
              <button
                type="button"
                aria-label="Tutup"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Lengkap</label>
                <input
                  type="text"
                  required
                  value={nama}
                  onChange={(e) => setNama(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Peran</label>
                  <select
                    value={role}
                    onChange={(e) => {
                      const nextRole = e.target.value as Role;
                      setRole(nextRole);
                      if (nextRole === 'guru' && selectedMapelIds.length === 0 && subjects[0]) {
                        setSelectedMapelIds([subjects[0].id]);
                        setMapelAmpuan(subjects[0].nama);
                      }
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="guru">Guru Mapel</option>
                    <option value="operator">Operator</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Status</label>
                  <select
                    value={aktif ? 'aktif' : 'nonaktif'}
                    onChange={(e) => setAktif(e.target.value === 'aktif')}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="aktif">Aktif</option>
                    <option value="nonaktif">Nonaktif</option>
                  </select>
                </div>
              </div>

              {role === 'guru' ? (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-semibold text-slate-700">
                      Mata Pelajaran Ampuan (Portal Guru)
                    </label>
                    <span className="text-[11px] text-slate-500">
                      {selectedMapelIds.length} dipilih
                    </span>
                  </div>
                  {subjects.length > 0 ? (
                    <div className="grid grid-cols-1 gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 max-h-40 overflow-y-auto">
                      {subjects.map((subj) => {
                        const checked = selectedMapelIds.includes(subj.id);
                        return (
                          <label
                            key={subj.id}
                            className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs cursor-pointer transition-colors ${
                              checked
                                ? 'border-emerald-400 bg-emerald-50 text-emerald-950 font-semibold'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleSubjectSelection(subj.id)}
                                className="rounded text-[#047857]"
                              />
                              <span className="truncate">{subj.nama}</span>
                            </span>
                            <span className="font-mono text-[10px] text-slate-500 shrink-0">
                              {subj.kode}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <input
                      type="text"
                      value={mapelAmpuan}
                      onChange={(e) => setMapelAmpuan(e.target.value)}
                      placeholder="Misal: Pendidikan Agama Islam"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  )}
                  <p className="mt-1 text-[11px] text-slate-500">
                    Portal guru otomatis hanya menampilkan bank soal, jadwal, nilai, dan pemantauan untuk mapel yang dipilih.
                  </p>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Keterangan Tugas</label>
                  <input
                    type="text"
                    value={mapelAmpuan}
                    onChange={(e) => setMapelAmpuan(e.target.value)}
                    placeholder="Misal: Operator Ujian"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Username</label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Password</label>
                  <input
                    type="text"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="pt-2 flex gap-2.5">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="flex-1 rounded-lg border border-slate-300 py-2 text-sm font-semibold text-slate-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="flex-1 rounded-lg bg-[#047857] py-2 text-sm font-semibold text-white hover:bg-[#065f46]"
                >
                  Simpan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
