import React, { useMemo, useRef, useState } from 'react';
import { Download, Edit2, Plus, Printer, Search, Trash2, Upload, X } from 'lucide-react';
import * as XLSX from 'xlsx';
import { useCbtStore } from '../../services/cbtStore';
import { downloadTextFile, parseCsvString, toCsvString } from '../../utils/csvAndExport';
import type { Role, UserAccount } from '../../types';
import { StatusBadge } from '../common/StatusBadge';

export const TeachersView: React.FC = () => {
  const { users, subjects, upsertUser, deleteUser, bulkImportUsers } = useCbtStore();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<UserAccount | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [feedback, setFeedback] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [nama, setNama] = useState('');
  const [mapelAmpuan, setMapelAmpuan] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('guru');
  const [aktif, setAktif] = useState(true);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter(
      (u) =>
        u.role !== 'super_admin' &&
        (!q ||
          u.nama.toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q) ||
          (u.mapelAmpuan ?? '').toLowerCase().includes(q))
    );
  }, [search, users]);

  const openAdd = () => {
    setEditing(null);
    setNama('');
    setMapelAmpuan(subjects[0]?.nama ?? '');
    setUsername('');
    setPassword('guru123');
    setRole('guru');
    setAktif(true);
    setModalOpen(true);
  };

  const openEdit = (u: UserAccount) => {
    setEditing(u);
    setNama(u.nama);
    setMapelAmpuan(u.mapelAmpuan ?? '');
    setUsername(u.username);
    setPassword(u.password);
    setRole(u.role);
    setAktif(u.aktif);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nama.trim() || !username.trim() || !password.trim()) return;
    const item: UserAccount = {
      id: editing?.id ?? `usr_${Date.now().toString(36)}`,
      nama: nama.trim(),
      username: username.trim(),
      password: password.trim(),
      role,
      mapelAmpuan: mapelAmpuan.trim(),
      aktif,
      createdAt: editing?.createdAt ?? Date.now(),
    };
    await upsertUser(item);
    setModalOpen(false);
    setFeedback(`Akun ${item.nama} berhasil disimpan.`);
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
          return {
            id: `usr_imp_${Date.now().toString(36)}_${i}`,
            nama: namaVal,
            username: userVal,
            password: norm.password || 'guru123',
            role: (norm.role === 'operator' ? 'operator' : 'guru') as Role,
            mapelAmpuan: norm.mapel || norm['mapel ampuan'] || '',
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
        u.mapelAmpuan ?? '-',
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
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama guru, mapel, username..."
              className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-[#047857] focus:outline-none"
            />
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
                filtered.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/80">
                    <td className="py-3 px-3 font-semibold text-slate-900">
                      {u.nama}
                      <span className="ml-2 text-xs font-normal text-slate-500">
                        ({u.role === 'operator' ? 'Operator' : 'Guru'})
                      </span>
                    </td>
                    <td className="py-3 px-3 text-slate-700">{u.mapelAmpuan || '-'}</td>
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
                ))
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
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl border border-slate-200">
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
                    onChange={(e) => setRole(e.target.value as Role)}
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

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Mapel Ampuan</label>
                <input
                  type="text"
                  value={mapelAmpuan}
                  onChange={(e) => setMapelAmpuan(e.target.value)}
                  placeholder="Misal: Pendidikan Agama Islam"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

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
