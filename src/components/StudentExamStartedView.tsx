import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  LogOut,
  Maximize,
  RefreshCw,
  ShieldAlert,
  ShieldOff,
} from 'lucide-react';
import { SchoolLogo } from './SchoolLogo';
import { useExamSecurity } from '../hooks/useExamSecurity';
import { useExamTimer } from '../hooks/useExamTimer';
import {
  SCHOOL_INFO,
  resolveEffectiveSecurityConfig,
  toGoogleFormEmbedUrl,
  type ExamConfig,
} from '../utils/examConfig';
import {
  exitAppFullscreen,
  isDocumentFullscreen,
  isFullscreenSupported,
  requestAppFullscreen,
} from '../utils/examMode';
import {
  GOOGLE_FORM_IFRAME_SANDBOX,
  IFRAME_LOAD_TIMEOUT_MS,
  INTERNAL_IFRAME_RELOAD_GRACE_MS,
  VIOLATION_LABELS,
  appendViolationRecord,
  getEscalatingWarningContent,
  hasAnyActiveSecurity,
  isMobileDevice,
  loadViolationHistory,
  saveViolationHistory,
  shouldLockExamOnViolation,
  type ViolationEventInput,
  type ViolationHistory,
  type ViolationType,
} from '../utils/examSecurity';
import {
  canShowExitButton,
  getTimerWarningContent,
  resolveExamControlStatus,
  type TimerVisualStatus,
} from '../utils/examTimer';
import {
  triggerSecurityWarning,
  type SecurityAlertState,
} from '../utils/securityAlert';
import type { StudentExamSession } from '../utils/studentSession';

// Admin access is intentionally separated from the student exam interface.
// Admin panel tidak ditautkan dari halaman ujian siswa.
//
// STANSA SECURE FORM is a browser-based exam wrapper.
// Security controls are deterrence and session controls,
// not a replacement for OS-level kiosk/device management.
//
// Google Form is cross-origin.
// Parent page cannot access or modify the iframe DOM.
// Security controls and exam timer apply to the STANSA wrapper/browser-level
// events that are available to the page.
//
// STANSA SECURE FORM controls the exam session in the browser using
// timestamp-based timing and sessionStorage. It does not auto-submit Google Form
// or claim absolute OS-level lock.

interface StudentExamStartedViewProps {
  config: ExamConfig;
  session: StudentExamSession;
  initialFullscreenFailed: boolean;
}

function getTimerBadgeClasses(status: TimerVisualStatus): string {
  switch (status) {
    case 'LAST_MINUTE':
      return 'bg-red-600/30 text-red-100 ring-1 ring-red-400/70';
    case 'CRITICAL':
      return 'bg-orange-600/25 text-orange-200 ring-1 ring-orange-400/60';
    case 'WARNING':
      return 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/50';
    case 'EXPIRED':
      return 'bg-red-700/40 text-red-100 ring-1 ring-red-400/70';
    case 'NORMAL':
    default:
      return 'bg-slate-800 text-white ring-1 ring-slate-700';
  }
}

export function StudentExamStartedView({
  config,
  session,
  initialFullscreenFailed,
}: StudentExamStartedViewProps) {
  const isMobile = useMemo(() => isMobileDevice(), []);
  const effectiveSecurity = useMemo(
    () => resolveEffectiveSecurityConfig(config.security),
    [config.security]
  );

  // Load persisted violation & lock state synchronously from sessionStorage
  const [violationHistory, setViolationHistory] = useState<ViolationHistory>(
    () => {
      const loaded = loadViolationHistory(config.examId);
      const mustBeLocked =
        loaded.examStatus === 'LOCKED' ||
        shouldLockExamOnViolation({
          violationCount: loaded.count,
          maxViolations: config.maxViolations,
          violationAction: config.violationAction,
          isMobile,
        });
      if (mustBeLocked && loaded.examStatus !== 'LOCKED') {
        const lockedState: ViolationHistory = {
          ...loaded,
          examStatus: 'LOCKED',
        };
        saveViolationHistory(config.examId, lockedState);
        return lockedState;
      }
      return loaded;
    }
  );

  // Mirror ref so sessionStorage writes happen synchronously even on pagehide/hidden
  const violationHistoryRef = useRef<ViolationHistory>(violationHistory);
  violationHistoryRef.current = violationHistory;

  const securityLocked = violationHistory.examStatus === 'LOCKED';
  const violationCount = violationHistory.count;

  // Centralized Timestamp-Based Exam Timer (primary source of truth for exit control)
  const timer = useExamTimer({
    examId: config.examId,
    durationMinutes: config.durationMinutes,
    enabled: true,
    isLocked: securityLocked,
  });

  // Strict Status Priority: EXAM_FINISHED (only after expiry) -> EXAM_EXPIRED -> EXAM_LOCKED -> EXAM_STARTED
  const controlStatus = resolveExamControlStatus({
    isExpired: timer.isExpired,
    isLocked: securityLocked,
    isStarted: true,
    isFinished: timer.isFinished,
  });
  const isFinished = controlStatus === 'EXAM_FINISHED';
  const isExpired = controlStatus === 'EXAM_EXPIRED';
  const isLocked = controlStatus === 'EXAM_LOCKED';
  const isTerminated = isExpired || isLocked || isFinished;
  const isExitAllowed = isExpired || isFinished;
  const showExitButton = canShowExitButton(controlStatus);

  const isTerminatedRef = useRef<boolean>(isTerminated);
  isTerminatedRef.current = isTerminated;

  const isExitAllowedRef = useRef<boolean>(isExitAllowed);
  isExitAllowedRef.current = isExitAllowed;

  const isLockedRef = useRef<boolean>(isLocked);
  isLockedRef.current = isLocked;

  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    isDocumentFullscreen()
  );
  const [fullscreenFailed, setFullscreenFailed] = useState<boolean>(
    () =>
      !isTerminated &&
      effectiveSecurity.fullscreen &&
      !isDocumentFullscreen() &&
      initialFullscreenFailed
  );
  const [backNavigationWarning, setBackNavigationWarning] =
    useState<boolean>(false);
  const [fullscreenAttempts, setFullscreenAttempts] = useState<number>(
    initialFullscreenFailed ? 1 : 0
  );
  const [activeViolationType, setActiveViolationType] =
    useState<ViolationType | null>(null);

  const [iframeState, setIframeState] = useState<
    'loading' | 'loaded' | 'timeout' | 'fallback'
  >('loading');
  const [iframeReloadKey, setIframeReloadKey] = useState<number>(0);
  const [iframeReloadCount, setIframeReloadCount] = useState<number>(0);
  const [alertCount, setAlertCount] = useState<number>(0);
  // Protect initial Google Form iframe load and manual MUAT ULANG FORM reloads from false positives
  const internalReloadGuardUntilRef = useRef<number>(
    Date.now() + INTERNAL_IFRAME_RELOAD_GRACE_MS
  );
  const securityAlertStateRef = useRef<SecurityAlertState>({
    lastAlertAtMs: 0,
    alertCount: 0,
  });

  const embedUrl = toGoogleFormEmbedUrl(config.googleFormUrl);
  const fullscreenSupported = isFullscreenSupported();
  const secureModeActive = hasAnyActiveSecurity(effectiveSecurity);

  // Centralized Security Warning Coordinator:
  // Triggered ONLY by valid, deduplicated security incidents (NEVER by zoom, keyboard,
  // screen timeout/auto sleep, normal input, or MUAT ULANG FORM).
  const handleViolation = useCallback(
    ({ type, reason }: ViolationEventInput) => {
      if (isTerminatedRef.current) return;

      const current = violationHistoryRef.current;
      if (current.examStatus === 'LOCKED') return;

      const nextCount = current.count + 1;
      const shouldLock = shouldLockExamOnViolation({
        violationCount: nextCount,
        maxViolations: config.maxViolations,
        violationAction: config.violationAction,
        isMobile,
      });

      const next = appendViolationRecord(current, type, Date.now(), {
        examId: config.examId,
        reason,
        lockExam: shouldLock,
      });

      // Persist synchronously immediately (critical for mobile Home / pagehide)
      violationHistoryRef.current = next;
      saveViolationHistory(config.examId, next);
      setViolationHistory(next);

      // Single centralized alert call: cooldown deduplication + warning sound + short vibration + visual warning
      const alertResult = triggerSecurityWarning({
        alertState: securityAlertStateRef.current,
        showVisualWarning: () => {
          if (shouldLock) {
            setActiveViolationType(null);
            setFullscreenFailed(false);
            setBackNavigationWarning(false);
          } else {
            setActiveViolationType(type);
          }
        },
      });

      securityAlertStateRef.current = alertResult.nextState;
      if (alertResult.triggered) {
        setAlertCount(alertResult.nextState.alertCount);
      } else if (shouldLock) {
        setActiveViolationType(null);
        setFullscreenFailed(false);
        setBackNavigationWarning(false);
      } else {
        setActiveViolationType(type);
      }
    },
    [config.examId, config.maxViolations, config.violationAction, isMobile]
  );

  // Ensure student sees the warning immediately upon returning from another app/tab
  const handleReturnFromLeave = useCallback((type: ViolationType) => {
    if (isTerminatedRef.current) return;
    const current = violationHistoryRef.current;
    if (current.examStatus === 'LOCKED') return;
    if (current.count > 0) {
      setActiveViolationType((prev) => prev ?? type);
    }
  }, []);

  const handleFullscreenStateChange = useCallback((active: boolean) => {
    setIsFullscreen(active);
    if (active) {
      setFullscreenFailed(false);
      setActiveViolationType((prev) =>
        prev === 'FULLSCREEN_EXIT' ? null : prev
      );
    }
  }, []);

  // Centralized Security Engine — active strictly inside EXAM_STARTED while not locked/expired
  useExamSecurity({
    config,
    isExamStarted: true,
    isMobile,
    isLocked: isTerminated,
    internalReloadGuardUntilRef,
    onViolation: handleViolation,
    onReturnFromLeave: handleReturnFromLeave,
    onFullscreenChange: handleFullscreenStateChange,
  });

  // Google Form load timeout detector (no infinite auto-reload; surfaces manual MUAT ULANG FORM)
  useEffect(() => {
    if (isTerminated || iframeState !== 'loading') return;
    const timeoutId = window.setTimeout(() => {
      setIframeState((current) => (current === 'loading' ? 'timeout' : current));
    }, IFRAME_LOAD_TIMEOUT_MS);

    return () => window.clearTimeout(timeoutId);
  }, [iframeState, iframeReloadKey, isTerminated]);

  // Lock outer viewport scrollbars while Exam Mode is mounted
  useEffect(() => {
    document.documentElement.classList.add('exam-mode-active');
    document.body.classList.add('exam-mode-active');
    return () => {
      document.documentElement.classList.remove('exam-mode-active');
      document.body.classList.remove('exam-mode-active');
    };
  }, []);

  // Browser Back & Page Leave Control (active while exam time is running, including EXAM_LOCKED)
  // Releases cleanly once EXAM_EXPIRED or EXAM_FINISHED is reached.
  useEffect(() => {
    if (isExitAllowedRef.current) return;

    try {
      window.history.pushState(
        { stansaExamGuard: true },
        '',
        window.location.href
      );
    } catch {
      // Ignore restricted history API contexts
    }

    const handlePopState = () => {
      if (isExitAllowedRef.current) return;

      try {
        window.history.pushState(
          { stansaExamGuard: true },
          '',
          window.location.href
        );
      } catch {
        // Ignore restricted history API contexts
      }

      if (!isLockedRef.current) {
        setBackNavigationWarning(true);
      }
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isExitAllowedRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, []);

  const handleRequestFullscreen = async () => {
    setFullscreenAttempts((count) => count + 1);
    const entered = await requestAppFullscreen();
    if (entered) {
      setIsFullscreen(true);
      setFullscreenFailed(false);
      setActiveViolationType((prev) =>
        prev === 'FULLSCREEN_EXIT' ? null : prev
      );
    } else {
      setIsFullscreen(false);
      setFullscreenFailed(true);
    }
  };

  // Internal Google Form iframe reload ONLY: never reloads window, never resets timer/session/violations
  const handleRetryIframe = () => {
    internalReloadGuardUntilRef.current =
      Date.now() + INTERNAL_IFRAME_RELOAD_GRACE_MS;
    setIframeReloadCount((count) => count + 1);
    setIframeState('loading');
    setIframeReloadKey((key) => key + 1);
  };

  const handleExitExam = async () => {
    if (!canShowExitButton(controlStatus)) return;
    await exitAppFullscreen();
    timer.markExamFinished();
  };

  // PRIORITY 0: EXAM_FINISHED VIEW — Shown only after student clicks KELUAR DARI UJIAN upon EXAM_EXPIRED
  if (isFinished) {
    return (
      <div
        data-testid="exam-finished-view"
        data-exam-state="EXAM_FINISHED"
        data-exam-status="EXAM_FINISHED"
        data-violation-count={String(violationCount)}
        className="exam-mode fixed inset-0 z-30 flex flex-col bg-slate-950 text-white"
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-800 bg-slate-900 px-3.5 py-2.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <SchoolLogo
              size="sm"
              className="h-8 w-8 rounded-lg ring-0 sm:h-9 sm:w-9"
            />
            <div className="min-w-0">
              <p className="truncate text-xs font-extrabold tracking-normal text-white sm:text-sm">
                {SCHOOL_INFO.appName}
              </p>
              <p className="truncate text-[11px] font-semibold text-amber-300 sm:text-xs">
                {config.examName}
              </p>
            </div>
          </div>

          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-emerald-600/20 px-2.5 py-1 text-[11px] font-extrabold tracking-wider text-emerald-300 ring-1 ring-emerald-500/40 whitespace-nowrap">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            SESI SELESAI
          </span>
        </header>

        <main className="flex flex-1 items-center justify-center overflow-y-auto p-4">
          <section
            role="status"
            aria-labelledby="exam-finished-title"
            className="w-[min(92vw,440px)] rounded-2xl border border-emerald-500/30 bg-white p-6 text-center text-slate-900 shadow-2xl sm:p-8"
          >
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
              <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
            </div>

            <p className="mt-4 text-xs font-extrabold tracking-wider text-emerald-700">
              KELUAR DARI SISTEM UJIAN
            </p>

            <h1
              id="exam-finished-title"
              className="mt-1.5 text-xl font-extrabold tracking-normal text-slate-950 sm:text-2xl"
            >
              SESI UJIAN SELESAI
            </h1>

            <p className="mt-3 text-sm font-semibold text-slate-800">
              Anda telah keluar dari sistem ujian.
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
              Anda dapat menutup tab atau jendela browser ini sekarang.
            </p>

            <div className="mt-5 space-y-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3.5 text-left text-xs sm:text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-600">Status</span>
                <strong className="font-extrabold text-emerald-700">
                  SELESAI
                </strong>
              </div>
              <div className="border-t border-slate-200 pt-2 text-slate-700">
                <p className="truncate">
                  Peserta:{' '}
                  <strong className="font-bold text-slate-900">
                    {session.studentName}
                  </strong>
                </p>
                <p className="mt-0.5 tabular-nums">
                  NIS/NISN/NO-PESERTA:{' '}
                  <strong className="font-mono font-bold text-slate-900">
                    {session.studentId}
                  </strong>{' '}
                  · Kelas:{' '}
                  <strong className="font-bold text-slate-900">
                    {session.studentClass}
                  </strong>
                </p>
              </div>
            </div>
          </section>
        </main>
      </div>
    );
  }

  // PRIORITY 1: EXAM_EXPIRED VIEW — Persistent time-expired lock, Google Form unmounted, KELUAR DARI UJIAN enabled
  if (isExpired) {
    return (
      <div
        data-testid="exam-expired-view"
        data-exam-state="EXAM_EXPIRED"
        data-exam-status="EXAM_EXPIRED"
        data-violation-count={String(violationCount)}
        className="exam-mode fixed inset-0 z-30 flex flex-col bg-slate-950 text-white"
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-800 bg-slate-900 px-3.5 py-2.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <SchoolLogo
              size="sm"
              className="h-8 w-8 rounded-lg ring-0 sm:h-9 sm:w-9"
            />
            <div className="min-w-0">
              <p className="truncate text-xs font-extrabold tracking-normal text-white sm:text-sm">
                {SCHOOL_INFO.appName}
              </p>
              <p className="truncate text-[11px] font-semibold text-amber-300 sm:text-xs">
                {config.examName}
              </p>
            </div>
          </div>

          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-red-600/20 px-2.5 py-1 text-[11px] font-extrabold tracking-wider text-red-300 ring-1 ring-red-500/40 whitespace-nowrap">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            WAKTU HABIS
          </span>
        </header>

        <main className="flex flex-1 items-center justify-center overflow-y-auto p-4">
          <section
            role="alert"
            aria-labelledby="exam-expired-title"
            className="w-[min(92vw,440px)] rounded-2xl border border-red-500/30 bg-white p-6 text-center text-slate-900 shadow-2xl sm:p-8"
          >
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-600">
              <Clock className="h-7 w-7" aria-hidden="true" />
            </div>

            <p className="mt-4 text-xs font-extrabold tracking-wider text-red-600">
              UJIAN TELAH BERAKHIR
            </p>

            <h1
              id="exam-expired-title"
              className="mt-1.5 text-xl font-extrabold tracking-normal text-slate-950 sm:text-2xl"
            >
              WAKTU UJIAN TELAH HABIS
            </h1>

            <p className="mt-3 text-sm font-semibold text-slate-800">
              Waktu pengerjaan Anda telah selesai.
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
              Silakan keluar dari sistem ujian.
            </p>

            <div className="mt-5 space-y-2 rounded-xl border border-red-200 bg-red-50/70 px-4 py-3.5 text-left text-xs sm:text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-600">Status</span>
                <strong className="inline-flex items-center gap-1 font-extrabold text-red-700">
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  WAKTU HABIS
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2 tabular-nums">
                <span className="font-medium text-slate-600">Durasi Ujian</span>
                <strong className="font-bold text-slate-900">
                  {config.durationMinutes} Menit
                </strong>
              </div>
              <div className="border-t border-red-200/70 pt-2 text-slate-700">
                <p className="truncate">
                  Peserta:{' '}
                  <strong className="font-bold text-slate-900">
                    {session.studentName}
                  </strong>
                </p>
                <p className="mt-0.5 tabular-nums">
                  NIS/NISN/NO-PESERTA:{' '}
                  <strong className="font-mono font-bold text-slate-900">
                    {session.studentId}
                  </strong>{' '}
                  · Kelas:{' '}
                  <strong className="font-bold text-slate-900">
                    {session.studentClass}
                  </strong>
                </p>
              </div>
            </div>

            {showExitButton && (
              <button
                type="button"
                data-testid="exit-exam-button"
                onClick={handleExitExam}
                className="mt-6 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-3 text-sm font-extrabold tracking-wide text-white shadow-xs transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 whitespace-nowrap"
              >
                <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                KELUAR DARI UJIAN
              </button>
            )}
          </section>
        </main>
      </div>
    );
  }

  // PRIORITY 2: EXAM_LOCKED VIEW — Persistent security lock screen, Google Form unmounted,
  // timer keeps running until 00:00 -> automatic transition to EXAM_EXPIRED. No exit button here.
  if (isLocked) {
    return (
      <div
        data-testid="exam-locked-view"
        data-exam-state="EXAM_LOCKED"
        data-exam-status="LOCKED"
        data-violation-count={String(violationCount)}
        className="exam-mode fixed inset-0 z-30 flex flex-col bg-slate-950 text-white"
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-800 bg-slate-900 px-3.5 py-2.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <SchoolLogo
              size="sm"
              className="h-8 w-8 rounded-lg ring-0 sm:h-9 sm:w-9"
            />
            <div className="min-w-0">
              <p className="truncate text-xs font-extrabold tracking-normal text-white sm:text-sm">
                {SCHOOL_INFO.appName}
              </p>
              <p className="truncate text-[11px] font-semibold text-amber-300 sm:text-xs">
                {config.examName}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span
              data-testid="locked-header-timer"
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-mono text-xs font-extrabold tracking-tight tabular-nums whitespace-nowrap ${getTimerBadgeClasses(timer.status)}`}
            >
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {timer.formattedTime}
            </span>

            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-red-600/20 px-2.5 py-1 text-[11px] font-extrabold tracking-wider text-red-300 ring-1 ring-red-500/40 whitespace-nowrap">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              UJIAN DIKUNCI
            </span>
          </div>
        </header>

        <main className="flex flex-1 items-center justify-center overflow-y-auto p-4">
          <section
            role="alert"
            aria-labelledby="exam-locked-title"
            className="w-[min(92vw,440px)] rounded-2xl border border-red-500/30 bg-white p-6 text-center text-slate-900 shadow-2xl sm:p-8"
          >
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-600">
              <ShieldOff className="h-7 w-7" aria-hidden="true" />
            </div>

            <p className="mt-4 text-xs font-extrabold tracking-wider text-red-600">
              PERINGATAN {config.maxViolations}
            </p>

            <h1
              id="exam-locked-title"
              className="mt-1.5 text-xl font-extrabold tracking-normal text-slate-950 sm:text-2xl"
            >
              UJIAN DIKUNCI
            </h1>

            <p className="mt-3 text-sm font-semibold text-slate-800">
              Sesi ujian Anda telah dikunci karena batas pelanggaran telah
              tercapai.
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
              Silakan menunggu sampai waktu ujian berakhir.
            </p>

            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-900 px-4 py-3 text-white">
              <p className="text-[11px] font-bold tracking-wider text-slate-300">
                SISA WAKTU UJIAN
              </p>
              <p
                data-testid="locked-exam-timer"
                className="mt-1 font-mono text-2xl font-extrabold tracking-tight text-amber-300 tabular-nums"
              >
                {timer.formattedTime}
              </p>
            </div>

            <div className="mt-4 space-y-2 rounded-xl border border-red-200 bg-red-50/70 px-4 py-3.5 text-left text-xs sm:text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-600">Status</span>
                <strong className="font-extrabold text-red-700">
                  UJIAN DIKUNCI
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2 tabular-nums">
                <span className="font-medium text-slate-600">Pelanggaran</span>
                <strong className="font-extrabold text-red-700">
                  {violationCount} / {config.maxViolations}
                </strong>
              </div>
              <div className="border-t border-red-200/70 pt-2 text-slate-700">
                <p className="truncate">
                  Peserta:{' '}
                  <strong className="font-bold text-slate-900">
                    {session.studentName}
                  </strong>
                </p>
                <p className="mt-0.5 tabular-nums">
                  NIS/NISN/NO-PESERTA:{' '}
                  <strong className="font-mono font-bold text-slate-900">
                    {session.studentId}
                  </strong>{' '}
                  · Kelas:{' '}
                  <strong className="font-bold text-slate-900">
                    {session.studentClass}
                  </strong>
                </p>
              </div>
            </div>
          </section>
        </main>
      </div>
    );
  }

  const activeWarningContent = activeViolationType
    ? getEscalatingWarningContent({
        violationCount,
        maxViolations: config.maxViolations,
        violationType: activeViolationType,
      })
    : null;

  const activeTimerWarningContent =
    timer.activeWarning !== null
      ? getTimerWarningContent(timer.activeWarning)
      : null;

  return (
    <div
      data-testid="exam-started-view"
      data-exam-state="EXAM_STARTED"
      data-exam-status="ACTIVE"
      data-mobile-strict={isMobile ? 'true' : 'false'}
      data-global-policy="true"
      data-ultra-sensitive={effectiveSecurity.ultraSensitiveMode ? 'true' : 'false'}
      data-fullscreen={isFullscreen ? 'true' : 'false'}
      data-violation-count={String(violationCount)}
      data-alert-count={String(alertCount)}
      className={`exam-mode fixed inset-0 z-20 flex flex-col bg-white text-slate-900 ${
        effectiveSecurity.blockSelection ? 'exam-security-wrapper' : ''
      }`}
    >
      {/* Minimal Sticky Top Exam Header (compact for max Google Form area on HP & Desktop) */}
      <header className="sticky top-0 z-30 flex w-full max-w-full shrink-0 flex-col gap-1.5 border-b border-slate-800 bg-slate-900 px-2.5 py-2 text-white sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-3 sm:gap-y-1.5 sm:px-5 sm:py-2.5">
        {/* Row 1 on Mobile (Left block on Desktop): Logo + Exam/Student Info + Mobile Timer */}
        <div className="flex min-w-0 w-full items-center justify-between gap-2 sm:w-auto sm:flex-1 sm:justify-start">
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5">
            <SchoolLogo
              size="sm"
              className="h-7 w-7 shrink-0 rounded-lg ring-0 sm:h-9 sm:w-9"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <span className="shrink-0 text-xs font-extrabold tracking-normal text-white sm:text-sm">
                  {SCHOOL_INFO.appName}
                </span>
                <span className="text-slate-500" aria-hidden="true">
                  ·
                </span>
                <h1 className="truncate text-[11px] font-bold text-amber-300 sm:text-sm">
                  {config.examName}
                </h1>
              </div>
              <div className="flex items-center gap-x-1.5 text-[11px] text-slate-300 sm:gap-x-2 sm:text-xs">
                <span className="truncate">
                  <span className="hidden sm:inline">Nama: </span>
                  <strong className="font-semibold text-white">
                    {session.studentName}
                  </strong>
                </span>
                <span
                  className="hidden text-slate-500 sm:inline"
                  aria-hidden="true"
                >
                  ·
                </span>
                <span className="hidden shrink-0 tabular-nums sm:inline">
                  NIS:{' '}
                  <strong className="font-mono font-semibold text-white">
                    {session.studentId}
                  </strong>
                </span>
                <span className="shrink-0 text-slate-500" aria-hidden="true">
                  ·
                </span>
                <span className="shrink-0">
                  <span className="hidden sm:inline">Kelas: </span>
                  <strong className="font-semibold text-white">
                    {session.studentClass}
                  </strong>
                </span>
              </div>
            </div>
          </div>

          {/* Timer on Mobile Top-Right for instant visibility without crowding action row */}
          {effectiveSecurity.timer && (
            <span
              data-testid="exam-timer-mobile"
              data-timer-status={timer.status}
              className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 font-mono text-xs font-extrabold tracking-tight tabular-nums whitespace-nowrap sm:hidden ${getTimerBadgeClasses(timer.status)}`}
            >
              <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
              {timer.formattedTime}
            </span>
          )}
        </div>

        {/* Row 2 on Mobile (Right block on Desktop): Security Status + Reload Form + Fullscreen */}
        <div className="flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-t border-slate-800/90 pt-1.5 sm:w-auto sm:shrink-0 sm:justify-end sm:gap-3 sm:border-t-0 sm:pt-0">
          <div className="flex items-center gap-2 sm:gap-3">
            {secureModeActive && (
              <span
                data-testid="security-mode-badge"
                className="inline-flex items-center gap-1 text-[10px] font-bold tracking-wider text-amber-300 whitespace-nowrap sm:text-[11px]"
              >
                <Lock className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
                <span className="sm:hidden">KETAT</span>
                <span className="hidden sm:inline">
                  {isMobile
                    ? 'MODE UJIAN KETAT'
                    : effectiveSecurity.ultraSensitiveMode
                      ? 'ULTRA SENSITIVE'
                      : 'SECURE MODE'}
                </span>
              </span>
            )}

            {effectiveSecurity.timer && (
              <span
                data-testid="exam-timer"
                data-timer-status={timer.status}
                className={`hidden items-center gap-1.5 rounded-md px-2.5 py-1 font-mono text-xs font-extrabold tracking-tight tabular-nums whitespace-nowrap sm:inline-flex sm:text-sm ${getTimerBadgeClasses(timer.status)}`}
              >
                <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {timer.formattedTime}
              </span>
            )}

            {isFullscreen && (
              <span className="hidden items-center gap-1 text-[11px] font-bold tracking-wider text-emerald-300 md:inline-flex whitespace-nowrap">
                <Maximize className="h-3.5 w-3.5" aria-hidden="true" />
                FULLSCREEN
              </span>
            )}

            {secureModeActive && (
              <span
                data-testid="violation-counter"
                className="text-[11px] font-semibold text-slate-200 tabular-nums whitespace-nowrap sm:text-xs"
              >
                <span className="sm:hidden">Pel: </span>
                <span className="hidden sm:inline">Pelanggaran: </span>
                <strong className="font-bold text-white">
                  {violationCount} / {config.maxViolations}
                </strong>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              data-testid="reload-form-button"
              onClick={handleRetryIframe}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-blue-400/50 bg-blue-600/25 px-2.5 py-1 text-[11px] font-extrabold text-white transition-colors hover:bg-blue-600/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 sm:min-h-[34px] sm:gap-1.5 sm:px-3 sm:py-1.5 sm:text-xs whitespace-nowrap"
            >
              <RefreshCw className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
              MUAT ULANG FORM
            </button>

            {effectiveSecurity.fullscreen && !isFullscreen && (
              <button
                type="button"
                onClick={handleRequestFullscreen}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-blue-600 px-2 py-1 text-[11px] font-bold text-white transition-colors hover:bg-blue-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 sm:min-h-[34px] sm:gap-1.5 sm:px-3 sm:py-1.5 sm:text-xs whitespace-nowrap"
              >
                <Maximize className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
                LAYAR PENUH
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Full-Area Google Form Container (never unmounted by warnings) */}
      <main className="relative min-h-0 flex-1 w-full overflow-hidden bg-white">
        {iframeState === 'fallback' ? (
          <div
            role="alert"
            data-testid="iframe-fallback-view"
            className="flex h-full w-full flex-col items-center justify-center px-6 text-center"
          >
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
              <AlertTriangle className="h-7 w-7" aria-hidden="true" />
            </div>
            <h2 className="mt-5 text-lg font-extrabold tracking-normal text-slate-950 sm:text-xl">
              FORM BELUM TAMPIL
            </h2>
            <p className="mt-2.5 max-w-md text-sm leading-relaxed text-slate-600">
              Google Form belum dapat dimuat atau memerlukan pengaturan akses
              login Google. Jangan keluar dari halaman STANSA.
            </p>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-600 sm:text-sm">
              Tekan tombol <strong>MUAT ULANG FORM</strong> di bawah. Jika
              formulir meminta login akun Google, batas 1 respons, atau upload
              file, segera hubungi pengawas/admin untuk menyesuaikan pengaturan
              Google Form.
            </p>
            <button
              type="button"
              data-testid="fallback-reload-form-button"
              onClick={handleRetryIframe}
              className="mt-6 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-blue-700 px-6 py-2.5 text-sm font-bold text-white transition-colors hover:bg-blue-800 whitespace-nowrap"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              MUAT ULANG FORM
            </button>
            {iframeReloadCount > 0 && (
              <p className="mt-3 text-xs text-slate-500">
                Muat ulang form ({iframeReloadCount}x) · Timer &amp; sesi ujian
                tetap berjalan aman.
              </p>
            )}
          </div>
        ) : (
          <>
            {iframeState === 'loading' && (
              <div
                role="status"
                aria-live="polite"
                data-testid="iframe-loading-overlay"
                className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-white/95 px-6 text-center"
              >
                <Loader2
                  className="h-8 w-8 animate-spin text-blue-700"
                  aria-hidden="true"
                />
                <p className="text-sm font-bold text-slate-800">
                  Google Form sedang dimuat...
                </p>
                <p className="max-w-sm text-xs leading-relaxed text-slate-500">
                  Tetap berada di halaman STANSA. Jika formulir meminta login
                  akun Google atau tidak tampil, hubungi pengawas.
                </p>
              </div>
            )}

            {iframeState === 'timeout' && (
              <div
                role="alert"
                data-testid="iframe-timeout-overlay"
                className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-white/95 px-6 text-center"
              >
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
                  <AlertTriangle className="h-7 w-7" aria-hidden="true" />
                </div>
                <h2 className="mt-4 text-lg font-extrabold tracking-normal text-slate-950 sm:text-xl">
                  FORM BELUM TAMPIL
                </h2>
                <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-600">
                  Koneksi atau Google Form membutuhkan waktu lebih lama.
                </p>
                <p className="mt-1 text-sm font-semibold text-slate-800">
                  Silakan tekan MUAT ULANG FORM.
                </p>
                <p className="mt-2 max-w-md text-xs leading-relaxed text-slate-500">
                  Info Pengawas/Admin: STANSA tidak membypass autentikasi
                  Google. Pastikan pengaturan Google Form tidak mewajibkan
                  login akun, batas 1 respons, email terverifikasi, atau upload
                  file.
                </p>
                <button
                  type="button"
                  data-testid="timeout-reload-form-button"
                  onClick={handleRetryIframe}
                  className="mt-5 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-blue-700 px-6 py-2.5 text-sm font-bold text-white transition-colors hover:bg-blue-800 whitespace-nowrap"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  MUAT ULANG FORM
                </button>
                {iframeReloadCount > 0 && (
                  <p className="mt-3 text-xs text-slate-500">
                    Muat ulang form ({iframeReloadCount}x) · Timer &amp; sesi
                    ujian tetap aman.
                  </p>
                )}
              </div>
            )}

            <iframe
              key={iframeReloadKey}
              data-testid="exam-form-iframe"
              data-reload-key={String(iframeReloadKey)}
              src={embedUrl}
              title="Form Ujian"
              sandbox={GOOGLE_FORM_IFRAME_SANDBOX}
              className="exam-frame"
              referrerPolicy="no-referrer-when-downgrade"
              onLoad={() => setIframeState('loaded')}
              onError={() => setIframeState('fallback')}
            />
          </>
        )}
      </main>

      {/* Escalating Security Violation Warning Overlay (z-index: 999999, above iframe) */}
      {activeViolationType && activeWarningContent && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="violation-warning-title"
          data-testid="violation-overlay"
          className="fixed inset-0 z-[999999] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
        >
          <div className="w-[min(92vw,420px)] rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-2xl sm:p-7">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
              <ShieldAlert className="h-6 w-6" aria-hidden="true" />
            </div>

            <h2
              id="violation-warning-title"
              className="mt-4 text-lg font-extrabold tracking-normal text-slate-950"
            >
              {activeWarningContent.title}
            </h2>

            <p className="mt-2.5 text-sm font-semibold text-slate-800">
              {activeWarningContent.primaryMessage}
            </p>
            <p className="mt-1 text-sm leading-relaxed text-slate-600">
              {activeWarningContent.secondaryMessage}
            </p>

            <div className="mt-4 space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
              <p className="text-xs text-slate-600 sm:text-sm">
                Jenis:{' '}
                <strong className="font-bold text-slate-900">
                  {VIOLATION_LABELS[activeViolationType]}
                </strong>
              </p>
              <p className="text-slate-600 tabular-nums">
                Pelanggaran:{' '}
                <strong className="font-extrabold text-amber-800">
                  {violationCount} / {config.maxViolations}
                </strong>
              </p>
            </div>

            {activeWarningContent.warningFooter && (
              <p className="mt-3 text-xs font-bold text-red-700">
                {activeWarningContent.warningFooter}
              </p>
            )}

            {activeWarningContent.isFullscreenExit ? (
              <div className="mt-6 space-y-2.5">
                <button
                  type="button"
                  onClick={handleRequestFullscreen}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-3 text-sm font-extrabold text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 whitespace-nowrap"
                >
                  <Maximize className="h-4 w-4" aria-hidden="true" />
                  KEMBALI KE LAYAR PENUH
                </button>
                {(!fullscreenSupported || fullscreenAttempts >= 2) && (
                  <button
                    type="button"
                    onClick={() => setActiveViolationType(null)}
                    className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-50"
                  >
                    KEMBALI KE UJIAN
                  </button>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setActiveViolationType(null)}
                className="mt-6 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-blue-700 px-5 py-3 text-sm font-extrabold text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 whitespace-nowrap"
              >
                KEMBALI KE UJIAN
              </button>
            )}
          </div>
        </div>
      )}

      {/* Initial Fullscreen Failed Overlay (when fullscreen=true & browser blocked auto request) */}
      {!activeViolationType && fullscreenFailed && effectiveSecurity.fullscreen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="overlay-fullscreen-failed-title"
          className="fixed inset-0 z-[999999] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
        >
          <div className="w-[min(92vw,420px)] rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-2xl sm:p-7">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
              <Maximize className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2
              id="overlay-fullscreen-failed-title"
              className="mt-4 text-lg font-extrabold tracking-normal text-slate-950"
            >
              MODE LAYAR PENUH TIDAK AKTIF
            </h2>
            <p className="mt-2.5 text-sm font-semibold text-slate-800">
              {isMobile
                ? 'Browser HP Anda tidak mengizinkan mode layar penuh otomatis.'
                : 'Mode layar penuh tidak berhasil diaktifkan.'}
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
              Klik tombol di bawah untuk mengaktifkan layar penuh dan
              melanjutkan ujian.
            </p>

            <button
              type="button"
              onClick={handleRequestFullscreen}
              className="mt-6 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-3 text-sm font-extrabold text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 whitespace-nowrap"
            >
              <Maximize className="h-4 w-4" aria-hidden="true" />
              {isMobile ? 'AKTIFKAN LAYAR PENUH' : 'MASUK LAYAR PENUH'}
            </button>

            {(!fullscreenSupported || fullscreenAttempts >= 2) && (
              <button
                type="button"
                onClick={() => setFullscreenFailed(false)}
                className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-50"
              >
                Lanjutkan Tanpa Layar Penuh
              </button>
            )}
          </div>
        </div>
      )}

      {/* Browser Back Navigation Warning Overlay */}
      {!activeViolationType && !fullscreenFailed && backNavigationWarning && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="overlay-back-nav-title"
          data-testid="back-navigation-warning"
          className="fixed inset-0 z-[999999] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
        >
          <div className="w-[min(92vw,420px)] rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-2xl sm:p-7">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
              <AlertTriangle className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2
              id="overlay-back-nav-title"
              className="mt-4 text-lg font-extrabold tracking-normal text-slate-950"
            >
              UJIAN MASIH BERLANGSUNG
            </h2>
            <p className="mt-2.5 text-sm font-semibold text-slate-800">
              Anda tidak dapat keluar dari halaman ujian sebelum waktu berakhir.
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
              Silakan kembali ke halaman ujian.
            </p>
            <button
              type="button"
              onClick={() => setBackNavigationWarning(false)}
              className="mt-6 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-blue-700 px-5 py-3 text-sm font-extrabold text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 whitespace-nowrap"
            >
              KEMBALI KE UJIAN
            </button>
          </div>
        </div>
      )}

      {/* One-Time Timer Threshold Warning Overlay (15m / 5m / 1m) */}
      {!activeViolationType &&
        !fullscreenFailed &&
        !backNavigationWarning &&
        activeTimerWarningContent && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="timer-warning-title"
            data-testid="timer-warning-overlay"
            data-warning-threshold={String(activeTimerWarningContent.threshold)}
            className="fixed inset-0 z-[999999] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
          >
            <div className="w-[min(92vw,420px)] rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-2xl sm:p-7">
              <div
                className={`mx-auto flex h-12 w-12 items-center justify-center rounded-xl ${
                  activeTimerWarningContent.severity === 'last-minute'
                    ? 'bg-red-50 text-red-600'
                    : 'bg-amber-50 text-amber-700'
                }`}
              >
                <Clock className="h-6 w-6" aria-hidden="true" />
              </div>

              <h2
                id="timer-warning-title"
                className="mt-4 text-lg font-extrabold tracking-normal text-slate-950"
              >
                {activeTimerWarningContent.title}
              </h2>

              <p className="mt-2.5 text-sm font-semibold text-slate-800">
                {activeTimerWarningContent.primaryMessage}
              </p>
              <p className="mt-1 text-sm leading-relaxed text-slate-600">
                {activeTimerWarningContent.secondaryMessage}
              </p>

              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                <p className="text-xs font-semibold text-slate-500">
                  Sisa Waktu Saat Ini
                </p>
                <p
                  className={`mt-0.5 font-mono text-xl font-extrabold tabular-nums ${
                    activeTimerWarningContent.severity === 'last-minute'
                      ? 'text-red-600'
                      : 'text-amber-700'
                  }`}
                >
                  {timer.formattedTime}
                </p>
              </div>

              <button
                type="button"
                onClick={timer.dismissWarning}
                className="mt-6 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-blue-700 px-5 py-3 text-sm font-extrabold text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 whitespace-nowrap"
              >
                MENGERTI, LANJUTKAN UJIAN
              </button>
            </div>
          </div>
        )}
    </div>
  );
}
