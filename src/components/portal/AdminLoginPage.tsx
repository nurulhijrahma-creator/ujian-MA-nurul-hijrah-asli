import React, { useState } from 'react';
import { ArrowLeft, Eye, EyeOff, Lock, User } from 'lucide-react';
import { SchoolLogo } from '../common/SchoolLogo';
import { useCbtStore } from '../../services/cbtStore';
import type { UserAccount } from '../../types';

interface AdminLoginPageProps {
  onBack: () => void;
  onLoginSuccess: (user: UserAccount) => void;
}

export const AdminLoginPage: React.FC<AdminLoginPageProps> = ({
  onBack,
  onLoginSuccess,
}) => {
  const { users } = useCbtStore();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const trimmedUser = username.trim();
    if (!trimmedUser || !password) {
      setError('Username dan password wajib diisi.');
      return;
    }

    const found = users.find(
      (u) => u.username.toLowerCase() === trimmedUser.toLowerCase() && u.password === password
    );

    if (!found) {
      setError('Username atau password tidak sesuai.');
      return;
    }

    if (!found.aktif) {
      setError('Akun ini sedang dinonaktifkan oleh Super Admin.');
      return;
    }

    onLoginSuccess(found);
  };

  return (
    <div className="min-h-screen bg-[#064e3b] flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md">
        <button
          type="button"
          onClick={onBack}
          className="mb-4 inline-flex items-center gap-2 rounded-lg bg-white/10 hover:bg-white/20 px-3.5 py-2 text-sm font-medium text-white transition-colors min-h-[44px]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Kembali</span>
        </button>

        <div className="rounded-xl bg-white p-6 sm:p-8 shadow-xl border border-emerald-900/10">
          <div className="flex flex-col items-center text-center">
            <SchoolLogo size="lg" />
            <h1 className="mt-4 text-xl font-bold text-slate-900">
              CBT MA Nurul Hijrah
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              Masuk Portal Guru, Operator, atau Super Admin
            </p>
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm font-medium text-rose-800"
              >
                {error}
              </div>
            )}

            <div>
              <label htmlFor="admin-username" className="block text-sm font-semibold text-slate-700 mb-1.5">
                Username
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  id="admin-username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Masukkan username"
                  className="w-full rounded-lg border border-slate-300 bg-white pl-10 pr-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#047857] focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
              </div>
            </div>

            <div>
              <label htmlFor="admin-password" className="block text-sm font-semibold text-slate-700 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  id="admin-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Masukkan password"
                  className="w-full rounded-lg border border-slate-300 bg-white pl-10 pr-11 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#047857] focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Sembunyikan password' : 'Lihat password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              className="w-full rounded-lg bg-[#047857] py-3 text-sm font-semibold text-white shadow-sm hover:bg-[#065f46] active:scale-[0.99] transition-all min-h-[46px]"
            >
              Masuk
            </button>
          </form>

          <div className="mt-5 rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-600">
            Akun awal Super Admin: <span className="font-mono font-semibold text-slate-800">admin</span> /{' '}
            <span className="font-mono font-semibold text-slate-800">admin123</span> (dapat diubah di menu Pengaturan Akun Admin).
          </div>
        </div>
      </div>
    </div>
  );
};
