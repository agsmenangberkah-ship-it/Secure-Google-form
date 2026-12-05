export const WELCOME_COUNTDOWN_SECONDS = 5;

export interface WelcomeCountdownStep {
  nextSeconds: number;
  completed: boolean;
}

export function getNextWelcomeCountdown(
  currentSeconds: number
): WelcomeCountdownStep {
  if (!Number.isFinite(currentSeconds) || currentSeconds <= 1) {
    return { nextSeconds: 0, completed: true };
  }
  return { nextSeconds: Math.floor(currentSeconds) - 1, completed: false };
}

export type InitialStudentFlowState = 'WELCOME' | 'EXAM_STARTED';

export function resolveInitialStudentFlowState(options: {
  hasExistingSession: boolean;
  hasPersistedTimer: boolean;
  isPersistedExpired: boolean;
  isLocked: boolean;
}): InitialStudentFlowState {
  if (
    options.hasExistingSession ||
    options.hasPersistedTimer ||
    options.isPersistedExpired ||
    options.isLocked
  ) {
    return 'EXAM_STARTED';
  }
  return 'WELCOME';
}
