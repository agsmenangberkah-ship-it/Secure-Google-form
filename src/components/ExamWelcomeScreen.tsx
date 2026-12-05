import { useEffect, useState } from 'react';
import { SchoolLogo } from './SchoolLogo';
import { SCHOOL_INFO } from '../utils/examConfig';
import {
  WELCOME_COUNTDOWN_SECONDS,
  getNextWelcomeCountdown,
} from '../utils/examWelcome';

interface ExamWelcomeScreenProps {
  onComplete: () => void;
}

export function ExamWelcomeScreen({ onComplete }: ExamWelcomeScreenProps) {
  const [secondsLeft, setSecondsLeft] = useState<number>(
    WELCOME_COUNTDOWN_SECONDS
  );

  useEffect(() => {
    const timerId = window.setTimeout(() => {
      const step = getNextWelcomeCountdown(secondsLeft);
      if (step.completed) {
        onComplete();
      } else {
        setSecondsLeft(step.nextSeconds);
      }
    }, 1000);

    return () => window.clearTimeout(timerId);
  }, [secondsLeft, onComplete]);

  const progressPercent =
    ((WELCOME_COUNTDOWN_SECONDS - secondsLeft + 1) / WELCOME_COUNTDOWN_SECONDS) *
    100;

  return (
    <div
      data-testid="exam-welcome-screen"
      className="mx-auto flex w-full max-w-[540px] flex-1 flex-col justify-center px-4 py-10 sm:px-6"
    >
      <section
        role="status"
        aria-live="polite"
        aria-labelledby="welcome-system-title"
        className="rounded-2xl border border-slate-200 bg-white px-6 py-10 text-center shadow-xs sm:px-10 sm:py-12"
      >
        <div className="mx-auto flex justify-center">
          <SchoolLogo size="lg" />
        </div>

        <p className="mt-6 text-sm font-semibold text-slate-500 sm:text-base">
          Selamat Datang Di
        </p>

        <h1
          id="welcome-system-title"
          className="mt-1.5 text-2xl font-extrabold tracking-tight text-slate-950 sm:text-3xl"
        >
          STANSA-BRO SYSTEM
        </h1>

        <p className="mt-1.5 text-sm font-semibold text-blue-700 sm:text-base">
          {SCHOOL_INFO.subtitle}
        </p>

        <div className="mt-8 border-t border-slate-100 pt-7">
          <p className="text-sm font-medium text-slate-600">
            Mempersiapkan ujian...
          </p>

          <div
            data-testid="welcome-countdown-value"
            className="mx-auto mt-4 flex h-20 w-20 items-center justify-center rounded-2xl border border-blue-100 bg-blue-50/70 font-mono text-4xl font-extrabold text-blue-700 tabular-nums"
          >
            {secondsLeft}
          </div>

          <div
            className="mx-auto mt-6 h-1.5 w-48 overflow-hidden rounded-full bg-slate-100"
            aria-hidden="true"
          >
            <div
              className="h-full rounded-full bg-blue-700 transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(0, progressPercent))}%` }}
            />
          </div>
        </div>
      </section>
    </div>
  );
}
