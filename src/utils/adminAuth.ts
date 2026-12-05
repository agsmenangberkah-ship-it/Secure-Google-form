const ADMIN_AUTH_STORAGE_KEY = 'stansa_bro_admin_auth_session';

export const ADMIN_USERNAME = 'stansa';
export const ADMIN_PASSWORD = 'stansajuara';

export const WELCOME_COUNTDOWN_SECONDS = 5;

export function verifyAdminCredentials(
  username: string,
  password: string
): boolean {
  return (
    username.trim() === ADMIN_USERNAME &&
    password === ADMIN_PASSWORD
  );
}

export function loadAdminAuthSession(): boolean {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return false;
  }
  try {
    return window.sessionStorage.getItem(ADMIN_AUTH_STORAGE_KEY) === 'authenticated';
  } catch {
    return false;
  }
}

export function saveAdminAuthSession(): boolean {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return false;
  }
  try {
    window.sessionStorage.setItem(ADMIN_AUTH_STORAGE_KEY, 'authenticated');
    return true;
  } catch {
    return false;
  }
}

export function clearAdminAuthSession(): void {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return;
  }
  try {
    window.sessionStorage.removeItem(ADMIN_AUTH_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function getNextCountdownValue(currentSeconds: number): number {
  if (!Number.isFinite(currentSeconds) || currentSeconds <= 1) {
    return 0;
  }
  return Math.floor(currentSeconds) - 1;
}
