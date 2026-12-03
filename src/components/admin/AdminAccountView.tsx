import React, { useEffect, useState } from 'react';
import { Save, Shield } from 'lucide-react';
import { useCbtStore } from '../../services/cbtStore';
import type { UserAccount } from '../../types';

interface AdminAccountViewProps {
  currentUser: UserAccount;
  onUserUpdated: (updated: UserAccount) => void;
}

export const AdminAccountView: React.FC<AdminAccountViewProps> = ({
  currentUser,
  onUserUpdated,
}) => {
  const { upsertUser } = useCbtStore();
  const [nama, setNama] = useState(currentUser.nama);
  const [username, setUsername] = useState(currentUser.username);
  const [password, setPassword] = useState(currentUser.password);
  const [savedMsg, setSavedMsg] = useState('');

  useEffect(() => {
    setNama(currentUser.nama);
    setUsername(currentUser.username);
    setPassword(currentUser.password);
  }, [currentUser.nama, currentUser.password, currentUser.username]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nama.trim() || !username.trim() || !password.trim()) return;
    const updated: UserAccount = {
      ...currentUser,
      nama: nama.trim(),
      username: username.trim(),
      password: password.trim(),
    };
    await upsertUser(updated);
    onUserUpdated(updated);
    setSavedMsg('Profil dan password akun berhasil diperbarui.');
  };

  return (
    <section className="max-w-xl rounded-xl bg-white border border-slate-200 shadow-sm p-6">
      <div className="flex items-center gap-2.5 border-b border-slate-100 pb-4">
        <Shield className="h-5 w-5 text-emerald-700" aria-hidden="true" />
        <div>
          <h2 className="text-base font-bold text-slate-900">Pengaturan Akun Admin</h2>
          <p className="text-xs text-slate-500">
            Ubah nama tampilan, username, atau password login Anda.
          </p>
        </div>
      </div>

      <form onSubmit={handleSave} className="mt-5 space-y-4">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Tampilan</label>
          <input
            type="text"
            required
            value={nama}
            onChange={(e) => setNama(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Username</label>
          <input
            type="text"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm font-mono"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Password</label>
          <input
            type="text"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm font-mono"
          />
        </div>

        {savedMsg && (
          <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2 text-xs font-medium text-emerald-900">
            {savedMsg}
          </div>
        )}

        <button
          type="submit"
          className="inline-flex items-center gap-2 rounded-lg bg-[#047857] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#065f46]"
        >
          <Save className="h-4 w-4" aria-hidden="true" />
          <span>Simpan Perubahan Akun</span>
        </button>
      </form>
    </section>
  );
};
