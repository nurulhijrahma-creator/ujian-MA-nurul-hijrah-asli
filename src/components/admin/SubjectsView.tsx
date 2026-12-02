import React, { useState } from 'react';
import { Edit2, Plus, Trash2 } from 'lucide-react';
import { useCbtStore } from '../../services/cbtStore';
import type { Subject } from '../../types';

export const SubjectsView: React.FC = () => {
  const { subjects, upsertSubject, deleteSubject } = useCbtStore();
  const [editing, setEditing] = useState<Subject | null>(null);
  const [kode, setKode] = useState('');
  const [nama, setNama] = useState('');
  const [kkm, setKkm] = useState(75);
  const [deskripsi, setDeskripsi] = useState('');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kode.trim() || !nama.trim()) return;
    await upsertSubject({
      id: editing?.id ?? `mapel_${Date.now().toString(36)}`,
      kode: kode.trim().toUpperCase(),
      nama: nama.trim(),
      kkm: Math.min(100, Math.max(0, Number(kkm) || 75)),
      deskripsi: deskripsi.trim(),
    });
    setEditing(null);
    setKode('');
    setNama('');
    setKkm(75);
    setDeskripsi('');
  };

  const startEdit = (s: Subject) => {
    setEditing(s);
    setKode(s.kode);
    setNama(s.nama);
    setKkm(s.kkm);
    setDeskripsi(s.deskripsi ?? '');
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <section className="lg:col-span-4 rounded-xl bg-white border border-slate-200 shadow-sm p-5">
        <h2 className="text-base font-bold text-slate-900">
          {editing ? 'Edit Mata Pelajaran' : 'Tambah Mata Pelajaran'}
        </h2>
        <form onSubmit={handleSave} className="mt-4 space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Kode Mapel</label>
            <input
              type="text"
              required
              value={kode}
              onChange={(e) => setKode(e.target.value)}
              placeholder="Contoh: PAI-01"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Mata Pelajaran</label>
            <input
              type="text"
              required
              value={nama}
              onChange={(e) => setNama(e.target.value)}
              placeholder="Contoh: Fiqih"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nilai KKM</label>
            <input
              type="number"
              min={0}
              max={100}
              value={kkm}
              onChange={(e) => setKkm(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Keterangan</label>
            <input
              type="text"
              value={deskripsi}
              onChange={(e) => setDeskripsi(e.target.value)}
              placeholder="Opsional"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex gap-2">
            {editing && (
              <button
                type="button"
                onClick={() => {
                  setEditing(null);
                  setKode('');
                  setNama('');
                  setKkm(75);
                  setDeskripsi('');
                }}
                className="flex-1 rounded-lg border border-slate-300 py-2 text-sm font-semibold text-slate-700"
              >
                Batal
              </button>
            )}
            <button
              type="submit"
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#047857] py-2 text-sm font-semibold text-white hover:bg-[#065f46]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{editing ? 'Simpan Perubahan' : 'Simpan Mapel'}</span>
            </button>
          </div>
        </form>
      </section>

      <section className="lg:col-span-8 rounded-xl bg-white border border-slate-200 shadow-sm p-5">
        <h2 className="text-base font-bold text-slate-900 mb-4">Daftar Mata Pelajaran</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600">
                <th className="py-2.5 px-3">Kode</th>
                <th className="py-2.5 px-3">Nama Mata Pelajaran</th>
                <th className="py-2.5 px-3">KKM</th>
                <th className="py-2.5 px-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {subjects.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50">
                  <td className="py-3 px-3 font-mono text-xs font-semibold text-emerald-800">{s.kode}</td>
                  <td className="py-3 px-3">
                    <div className="font-semibold text-slate-900">{s.nama}</div>
                    {s.deskripsi && <div className="text-xs text-slate-500">{s.deskripsi}</div>}
                  </td>
                  <td className="py-3 px-3 font-mono font-bold tabular-nums text-slate-800">{s.kkm}</td>
                  <td className="py-3 px-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => startEdit(s)}
                      className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <Edit2 className="h-3.5 w-3.5" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteSubject(s.id)}
                      className="ml-1 inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Hapus
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
