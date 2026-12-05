import { useState, type FormEvent } from 'react';
import { AlertCircle, Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { Header } from './Header';
import { SchoolLogo } from './SchoolLogo';
import { SCHOOL_INFO } from '../utils/examConfig';
import {
  saveAdminAuthSession,
  verifyAdminCredentials,
} from '../utils/adminAuth';

interface AdminLoginViewProps {
  onSuccess: () => void;
  onNavigate: (path: string) => void;
}

export function AdminLoginView({
  onSuccess,
  onNavigate,
}: AdminLoginViewProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    if (!username.trim() || !password) {
      setErrorMessage('Username dan Password wajib diisi.');
      return;
    }

    if (!verifyAdminCredentials(username, password)) {
      setErrorMessage('Username atau Password salah. Silakan coba kembali.');
      return;
    }

    setErrorMessage(null);
    saveAdminAuthSession();
    onSuccess();
  };

  return (
    <div
      data-testid="admin-login-view"
      className="flex min-h-screen flex-col bg-slate-50 text-slate-900"
    >
      <Header variant="admin" onNavigate={onNavigate} />

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-10 sm:px-6">
        <section
          aria-labelledby="admin-login-heading"
          className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8"
        >
          <div className="flex flex-col items-center text-center">
            <SchoolLogo size="md" />
            <p className="mt-4 text-xs font-bold tracking-wider text-blue-700">
              {SCHOOL_INFO.appName} SYSTEM
            </p>
            <h1
              id="admin-login-heading"
              className="mt-1 text-xl font-extrabold tracking-tight text-slate-950 sm:text-2xl"
            >
              LOGIN ADMIN / PANITIA
            </h1>
            <p className="mt-1.5 text-xs text-slate-500 sm:text-sm">
              Masuk untuk mengelola pembuatan Secure Exam Link &amp; QR Code.
            </p>
          </div>

          <form
            onSubmit={handleSubmit}
            noValidate
            className="mt-6 space-y-4"
            aria-label="Formulir login admin"
          >
            {errorMessage && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-xs font-semibold text-red-700 sm:text-sm"
              >
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-red-600"
                  aria-hidden="true"
                />
                <span>{errorMessage}</span>
              </div>
            )}

            <div>
              <label
                htmlFor="admin-username-input"
                className="block text-sm font-semibold text-slate-800"
              >
                Username
              </label>
              <input
                id="admin-username-input"
                type="text"
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
                placeholder="Masukkan username admin"
                autoComplete="username"
                aria-required="true"
                className="mt-1.5 min-h-[46px] w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>

            <div>
              <label
                htmlFor="admin-password-input"
                className="block text-sm font-semibold text-slate-800"
              >
                Password
              </label>
              <div className="relative mt-1.5">
                <input
                  id="admin-password-input"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (errorMessage) setErrorMessage(null);
                  }}
                  placeholder="Masukkan password admin"
                  autoComplete="current-password"
                  aria-required="true"
                  className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-4 pr-11 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={
                    showPassword
                      ? 'Sembunyikan password'
                      : 'Tampilkan password'
                  }
                  className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              className="mt-2 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-3 text-sm font-extrabold tracking-wide text-white shadow-xs transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 whitespace-nowrap"
            >
              <Lock className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
              MASUK PANEL ADMIN
            </button>
          </form>

          <div className="mt-5 flex items-center justify-center gap-1.5 border-t border-slate-100 pt-4 text-xs text-slate-500">
            <ShieldCheck className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />
            <span>{SCHOOL_INFO.subtitle}</span>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-center px-4 py-4 text-xs text-slate-500 sm:px-6">
          <p>
            {SCHOOL_INFO.schoolNameTitle}, {SCHOOL_INFO.location} ·{' '}
            {SCHOOL_INFO.appName}
          </p>
        </div>
      </footer>
    </div>
  );
}
