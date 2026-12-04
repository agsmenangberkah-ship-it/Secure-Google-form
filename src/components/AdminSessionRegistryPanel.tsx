import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  X,
} from 'lucide-react';
import {
  fetchAdminSessions,
  unblockAdminSession,
  type AdminSessionRecord,
  type AdminSessionsSummary,
} from '../utils/examRegistryApi';

type StatusFilter = 'BLOCKED' | 'ACTIVE' | 'ALL';

function getStatusBadgeClasses(status: AdminSessionRecord['status']): string {
  switch (status) {
    case 'BLOCKED':
      return 'bg-red-100 text-red-800 border-red-200';
    case 'ACTIVE':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'EXPIRED':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'FINISHED':
      return 'bg-slate-100 text-slate-700 border-slate-200';
    case 'READY':
    default:
      return 'bg-blue-100 text-blue-800 border-blue-200';
  }
}

export function AdminSessionRegistryPanel() {
  // Admin API key is held strictly in component memory — never saved in localStorage or source code.
  const [adminKey, setAdminKey] = useState('');
  const [adminActor, setAdminActor] = useState('Admin / Pengawas');
  const [isConnected, setIsConnected] = useState(false);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('BLOCKED');
  const [searchQuery, setSearchQuery] = useState('');

  const [sessions, setSessions] = useState<AdminSessionRecord[]>([]);
  const [summary, setSummary] = useState<AdminSessionsSummary | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);

  // In-app confirmation modal state for BUKA BLOKIR
  const [pendingUnblock, setPendingUnblock] =
    useState<AdminSessionRecord | null>(null);
  const [unblockReason, setUnblockReason] = useState(
    'Verifikasi pengawas ruang — izinkan lanjut ujian'
  );
  const [isUnblocking, setIsUnblocking] = useState(false);

  const loadSessions = async (
    keyOverride?: string,
    filterOverride?: StatusFilter,
    searchOverride?: string
  ) => {
    const activeKey = (keyOverride ?? adminKey).trim();
    if (!activeKey) {
      setFeedbackError('Masukkan Admin API Key terlebih dahulu.');
      return;
    }

    setIsLoading(true);
    setFeedbackError(null);

    const activeFilter = filterOverride ?? statusFilter;
    const activeSearch = searchOverride ?? searchQuery;

    const result = await fetchAdminSessions(activeKey, {
      status: activeFilter,
      search: activeSearch,
      limit: 150,
    });

    setIsLoading(false);

    if (result.outcome === 'OK') {
      setIsConnected(true);
      setSummary(result.summary);
      setSessions(result.sessions);
      return;
    }

    if (result.outcome === 'UNAUTHORIZED') {
      setIsConnected(false);
      setSessions([]);
      setSummary(null);
      setFeedbackError(result.message);
      return;
    }

    setFeedbackError(result.message);
  };

  const handleConnectSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFeedbackSuccess(null);
    void loadSessions();
  };

  const handleFilterChange = (nextFilter: StatusFilter) => {
    setStatusFilter(nextFilter);
    setFeedbackSuccess(null);
    if (isConnected) {
      void loadSessions(adminKey, nextFilter, searchQuery);
    }
  };

  const handleSearchSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isConnected) {
      void loadSessions(adminKey, statusFilter, searchQuery);
    }
  };

  const handleDisconnect = () => {
    setAdminKey('');
    setIsConnected(false);
    setSessions([]);
    setSummary(null);
    setFeedbackError(null);
    setFeedbackSuccess(null);
    setPendingUnblock(null);
  };

  const handleConfirmUnblock = async () => {
    if (!pendingUnblock || isUnblocking) return;

    setIsUnblocking(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);

    const result = await unblockAdminSession(adminKey.trim(), {
      session_uuid: pendingUnblock.session_uuid,
      admin_actor: adminActor.trim() || 'Admin / Pengawas',
      reason: unblockReason.trim() || 'Buka blokir oleh Admin/Pengawas',
    });

    setIsUnblocking(false);

    if (result.outcome === 'OK') {
      setPendingUnblock(null);
      setFeedbackSuccess(result.message);
      await loadSessions(adminKey, statusFilter, searchQuery);
      return;
    }

    if (result.outcome === 'UNAUTHORIZED') {
      setPendingUnblock(null);
      setIsConnected(false);
      setFeedbackError(result.message);
      return;
    }

    setFeedbackError(result.message);
  };

  return (
    <section
      aria-labelledby="session-registry-heading"
      data-testid="admin-registry-panel"
      className="mt-8 rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6"
    >
      <div className="flex flex-col justify-between gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-700">
            <ShieldAlert className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2
              id="session-registry-heading"
              className="text-lg font-extrabold tracking-normal text-slate-900"
            >
              MONITORING SESI &amp; BUKA BLOKIR
            </h2>
            <p className="mt-0.5 text-sm text-slate-500">
              Pantau peserta yang terblokir di server MySQL dan buka blokir
              secara aman tanpa menghapus riwayat pelanggaran.
            </p>
          </div>
        </div>

        {isConnected && (
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void loadSessions()}
              disabled={isLoading}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              MUAT ULANG
            </button>
            <button
              type="button"
              onClick={handleDisconnect}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-200"
            >
              TUTUP SESI ADMIN
            </button>
          </div>
        )}
      </div>

      {/* Admin Key Connection Form (key stays in memory only) */}
      {!isConnected && (
        <form
          onSubmit={handleConnectSubmit}
          className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-12 md:items-end"
          aria-label="Otentikasi Admin API Key"
        >
          <div className="md:col-span-5">
            <label
              htmlFor="admin-api-key-input"
              className="block text-xs font-bold text-slate-700"
            >
              Admin API Key (X-STANSA-ADMIN-KEY)
            </label>
            <div className="relative mt-1.5">
              <KeyRound
                className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400"
                aria-hidden="true"
              />
              <input
                id="admin-api-key-input"
                type="password"
                value={adminKey}
                onChange={(e) => setAdminKey(e.target.value)}
                placeholder="Masukkan kunci admin dari api/config.php"
                autoComplete="off"
                className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3.5 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
          </div>

          <div className="md:col-span-4">
            <label
              htmlFor="admin-actor-input"
              className="block text-xs font-bold text-slate-700"
            >
              Nama Pengawas / Admin (untuk Log Audit)
            </label>
            <input
              id="admin-actor-input"
              type="text"
              value={adminActor}
              onChange={(e) => setAdminActor(e.target.value)}
              placeholder="Contoh: Panitia Ruang 01"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          <div className="md:col-span-3">
            <button
              type="submit"
              disabled={isLoading || !adminKey.trim()}
              className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-extrabold tracking-wide text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-500 whitespace-nowrap"
            >
              {isLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              )}
              MUAT DATA SERVER
            </button>
          </div>
        </form>
      )}

      {feedbackError && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-800"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-red-600"
            aria-hidden="true"
          />
          <span>{feedbackError}</span>
        </div>
      )}

      {feedbackSuccess && (
        <div
          role="status"
          className="mt-4 flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800"
        >
          <CheckCircle2
            className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600"
            aria-hidden="true"
          />
          <span>{feedbackSuccess}</span>
        </div>
      )}

      {/* Connected Monitoring Dashboard */}
      {isConnected && summary && (
        <div className="mt-5 space-y-4">
          {/* Summary Counters */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-red-200 bg-red-50/70 px-3.5 py-2.5">
              <p className="text-[11px] font-bold tracking-wider text-red-700">
                TERBLOKIR
              </p>
              <p className="mt-0.5 text-xl font-extrabold text-red-900 tabular-nums">
                {summary.blocked}
              </p>
            </div>
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5">
              <p className="text-[11px] font-bold tracking-wider text-emerald-700">
                AKTIF
              </p>
              <p className="mt-0.5 text-xl font-extrabold text-emerald-900 tabular-nums">
                {summary.active}
              </p>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5">
              <p className="text-[11px] font-bold tracking-wider text-amber-700">
                WAKTU HABIS
              </p>
              <p className="mt-0.5 text-xl font-extrabold text-amber-900 tabular-nums">
                {summary.expired}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
              <p className="text-[11px] font-bold tracking-wider text-slate-600">
                SELESAI / TOTAL
              </p>
              <p className="mt-0.5 text-xl font-extrabold text-slate-900 tabular-nums">
                {summary.finished} / {summary.total}
              </p>
            </div>
          </div>

          {/* Filter & Search Bar */}
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div
              role="group"
              aria-label="Filter status sesi"
              className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1"
            >
              {(
                [
                  ['BLOCKED', `Terblokir (${summary.blocked})`],
                  ['ACTIVE', `Aktif (${summary.active})`],
                  ['ALL', `Semua (${summary.total})`],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => handleFilterChange(value)}
                  className={`rounded-md px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                    statusFilter === value
                      ? 'bg-blue-700 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <form
              onSubmit={handleSearchSubmit}
              className="flex w-full gap-2 sm:w-auto"
            >
              <div className="relative flex-1 sm:w-64">
                <Search
                  className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari nama, NIS, kelas, ujian..."
                  className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>
              <button
                type="submit"
                disabled={isLoading}
                className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                Cari
              </button>
            </form>
          </div>

          {/* Sessions Table */}
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-bold tracking-wider text-slate-600">
                <tr>
                  <th className="px-3.5 py-3">PESERTA</th>
                  <th className="px-3.5 py-3">UJIAN</th>
                  <th className="px-3.5 py-3">PELANGGARAN</th>
                  <th className="px-3.5 py-3">PERANGKAT &amp; IP</th>
                  <th className="px-3.5 py-3">STATUS</th>
                  <th className="px-3.5 py-3 text-right">AKSI</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {sessions.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-8 text-center text-sm text-slate-500"
                    >
                      {statusFilter === 'BLOCKED'
                        ? 'Tidak ada peserta berstatus BLOCKED saat ini.'
                        : 'Tidak ada data sesi ujian yang sesuai filter.'}
                    </td>
                  </tr>
                ) : (
                  sessions.map((item) => (
                    <tr
                      key={item.session_uuid}
                      className="hover:bg-slate-50/70"
                    >
                      <td className="px-3.5 py-3 align-top">
                        <p className="font-bold text-slate-900">
                          {item.student_name}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                          NIS: {item.student_number || '-'} · Kelas:{' '}
                          <strong className="font-semibold text-slate-700">
                            {item.class_name || '-'}
                          </strong>
                        </p>
                      </td>
                      <td className="px-3.5 py-3 align-top">
                        <p className="font-semibold text-slate-900">
                          {item.exam_name}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                          {item.exam_code}
                        </p>
                      </td>
                      <td className="px-3.5 py-3 align-top tabular-nums">
                        <p
                          className={`font-extrabold ${
                            item.status === 'BLOCKED'
                              ? 'text-red-700'
                              : 'text-slate-900'
                          }`}
                        >
                          {item.violation_count} / {item.block_limit}
                        </p>
                        {item.block_reason && (
                          <p className="mt-0.5 max-w-[200px] truncate text-[11px] text-slate-500" title={item.block_reason}>
                            {item.block_reason}
                          </p>
                        )}
                      </td>
                      <td className="px-3.5 py-3 align-top">
                        <p
                          className="max-w-[160px] truncate font-mono text-[11px] text-slate-700"
                          title={item.device_uid || '-'}
                        >
                          {item.device_uid || '-'}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {[item.os, item.browser].filter(Boolean).join(' · ') ||
                            item.device_type ||
                            '-'}
                        </p>
                        {item.ip_address && (
                          <p className="mt-0.5 font-mono text-[10px] text-slate-400">
                            IP: {item.ip_address}
                          </p>
                        )}
                      </td>
                      <td className="px-3.5 py-3 align-top">
                        <span
                          className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-extrabold tracking-wide ${getStatusBadgeClasses(item.status)}`}
                        >
                          {item.status}
                        </span>
                        {item.blocked_at && item.status === 'BLOCKED' && (
                          <p className="mt-1 text-[10px] text-slate-500 tabular-nums">
                            {item.blocked_at}
                          </p>
                        )}
                      </td>
                      <td className="px-3.5 py-3 text-right align-top">
                        {item.status === 'BLOCKED' ? (
                          <button
                            type="button"
                            onClick={() => {
                              setFeedbackError(null);
                              setFeedbackSuccess(null);
                              setPendingUnblock(item);
                            }}
                            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-[11px] font-extrabold tracking-wide text-white transition-colors hover:bg-blue-800 whitespace-nowrap"
                          >
                            <Unlock
                              className="h-3.5 w-3.5 shrink-0"
                              aria-hidden="true"
                            />
                            BUKA BLOKIR
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Confirmation Modal for BUKA BLOKIR */}
      {pendingUnblock && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-unblock-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
        >
          <div className="w-[min(94vw,440px)] rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                  <Unlock className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h3
                    id="confirm-unblock-title"
                    className="text-base font-extrabold text-slate-950"
                  >
                    Konfirmasi Buka Blokir
                  </h3>
                  <p className="text-xs text-slate-500">
                    Sesi lama diubah ke FINISHED &amp; riwayat tetap tersimpan.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isUnblocking}
                onClick={() => setPendingUnblock(null)}
                aria-label="Tutup dialog"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs">
              <p>
                Peserta:{' '}
                <strong className="font-bold text-slate-900">
                  {pendingUnblock.student_name}
                </strong>{' '}
                ({pendingUnblock.student_number || '-'} ·{' '}
                {pendingUnblock.class_name || '-'})
              </p>
              <p>
                Ujian:{' '}
                <strong className="font-bold text-slate-900">
                  {pendingUnblock.exam_name}
                </strong>
              </p>
              <p className="tabular-nums">
                Pelanggaran:{' '}
                <strong className="font-extrabold text-red-700">
                  {pendingUnblock.violation_count} / {pendingUnblock.block_limit}
                </strong>
              </p>
            </div>

            <div className="mt-4">
              <label
                htmlFor="unblock-reason-input"
                className="block text-xs font-bold text-slate-700"
              >
                Catatan / Alasan Buka Blokir
              </label>
              <input
                id="unblock-reason-input"
                type="text"
                value={unblockReason}
                onChange={(e) => setUnblockReason(e.target.value)}
                placeholder="Contoh: Sudah diverifikasi pengawas ruang"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>

            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isUnblocking}
                onClick={() => setPendingUnblock(null)}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                BATAL
              </button>
              <button
                type="button"
                disabled={isUnblocking}
                onClick={() => void handleConfirmUnblock()}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-extrabold text-white hover:bg-blue-800 disabled:opacity-60"
              >
                {isUnblocking ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                YA, BUKA BLOKIR
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
