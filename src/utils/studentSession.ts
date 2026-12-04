import type { StudentEntryInput } from './examConfig';

export interface StudentExamSession {
  examId: string;
  studentName: string;
  studentId: string;
  studentClass: string;
  startedAt: string;
  sessionUuid?: string;
  sessionToken?: string;
  deviceUid?: string;
  registryBacked?: boolean;
  blockLimit?: number;
  warningLimit?: number;
}

const SESSION_KEY_PREFIX = 'stansa_exam_session_';

export function getStudentSessionStorageKey(examId: string): string {
  return `${SESSION_KEY_PREFIX}${examId}`;
}

export function createStudentSession(
  examId: string,
  input: StudentEntryInput,
  startedAt: string = new Date().toISOString(),
  registryMeta?: {
    sessionUuid?: string;
    sessionToken?: string;
    deviceUid?: string;
    registryBacked?: boolean;
    blockLimit?: number;
    warningLimit?: number;
  }
): StudentExamSession {
  const session: StudentExamSession = {
    examId,
    studentName: input.fullName.trim(),
    studentId: input.studentId.trim(),
    studentClass: input.selectedClass,
    startedAt,
  };

  if (registryMeta?.sessionUuid && registryMeta.sessionUuid.trim().length > 0) {
    session.sessionUuid = registryMeta.sessionUuid.trim();
  }
  if (registryMeta?.sessionToken && registryMeta.sessionToken.trim().length > 0) {
    session.sessionToken = registryMeta.sessionToken.trim();
  }
  if (registryMeta?.deviceUid && registryMeta.deviceUid.trim().length > 0) {
    session.deviceUid = registryMeta.deviceUid.trim();
  }
  if (typeof registryMeta?.registryBacked === 'boolean') {
    session.registryBacked = registryMeta.registryBacked;
  }
  if (
    typeof registryMeta?.blockLimit === 'number' &&
    Number.isFinite(registryMeta.blockLimit) &&
    registryMeta.blockLimit >= 1
  ) {
    session.blockLimit = Math.round(registryMeta.blockLimit);
  }
  if (
    typeof registryMeta?.warningLimit === 'number' &&
    Number.isFinite(registryMeta.warningLimit) &&
    registryMeta.warningLimit >= 1
  ) {
    session.warningLimit = Math.round(registryMeta.warningLimit);
  }

  return session;
}

export function parseStudentSession(
  raw: string | null,
  expectedExamId: string,
  allowedClasses: readonly string[]
): StudentExamSession | null {
  if (!raw) return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }

    const record = parsed as Record<string, unknown>;
    const {
      examId,
      studentName,
      studentId,
      studentClass,
      startedAt,
      sessionUuid,
      sessionToken,
      deviceUid,
      registryBacked,
      blockLimit,
      warningLimit,
    } = record;

    if (
      typeof examId !== 'string' ||
      examId !== expectedExamId ||
      typeof studentName !== 'string' ||
      !studentName.trim() ||
      typeof studentId !== 'string' ||
      !studentId.trim() ||
      typeof studentClass !== 'string' ||
      !allowedClasses.includes(studentClass) ||
      typeof startedAt !== 'string' ||
      !startedAt.trim()
    ) {
      return null;
    }

    const session: StudentExamSession = {
      examId,
      studentName: studentName.trim(),
      studentId: studentId.trim(),
      studentClass,
      startedAt,
    };

    if (typeof sessionUuid === 'string' && sessionUuid.trim().length > 0) {
      session.sessionUuid = sessionUuid.trim();
    }
    if (typeof sessionToken === 'string' && sessionToken.trim().length > 0) {
      session.sessionToken = sessionToken.trim();
    }
    if (typeof deviceUid === 'string' && deviceUid.trim().length > 0) {
      session.deviceUid = deviceUid.trim();
    }
    if (typeof registryBacked === 'boolean') {
      session.registryBacked = registryBacked;
    }
    if (typeof blockLimit === 'number' && Number.isFinite(blockLimit) && blockLimit >= 1) {
      session.blockLimit = Math.round(blockLimit);
    }
    if (
      typeof warningLimit === 'number' &&
      Number.isFinite(warningLimit) &&
      warningLimit >= 1
    ) {
      session.warningLimit = Math.round(warningLimit);
    }

    return session;
  } catch {
    return null;
  }
}

export function saveStudentSession(session: StudentExamSession): boolean {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return false;
  }
  try {
    window.sessionStorage.setItem(
      getStudentSessionStorageKey(session.examId),
      JSON.stringify(session)
    );
    return true;
  } catch {
    return false;
  }
}

export function loadStudentSession(
  examId: string,
  allowedClasses: readonly string[]
): StudentExamSession | null {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return null;
  }
  try {
    const raw = window.sessionStorage.getItem(getStudentSessionStorageKey(examId));
    return parseStudentSession(raw, examId, allowedClasses);
  } catch {
    return null;
  }
}

export function clearStudentSession(examId: string): void {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return;
  }
  try {
    window.sessionStorage.removeItem(getStudentSessionStorageKey(examId));
  } catch {
    // Ignore storage removal errors
  }
}
