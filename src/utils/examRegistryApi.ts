import type { ExamConfig, StudentEntryInput } from './examConfig';
import {
  generateUuidV4,
  type DeviceRegistryTelemetry,
  type DeviceType,
} from './deviceRegistry';

/**
 * Frontend client for STANSA SECURE FORM PHP/MySQL Registry API (PATCH 5B).
 *
 * Uses the exact headers expected by existing api/bootstrap.php:
 * - Content-Type: application/json
 * - X-STANSA-SESSION-TOKEN (student session endpoints)
 * - X-STANSA-ADMIN-KEY (admin monitoring & unblock endpoints)
 *
 * Client IP address is NEVER sent from frontend; PHP reads $_SERVER['REMOTE_ADDR'].
 */

export const REGISTER_SESSION_ENDPOINT = '/api/exam/register-session.php';
export const EXAM_STATUS_ENDPOINT = '/api/exam/status.php';
export const EXAM_VIOLATION_ENDPOINT = '/api/exam/violation.php';
export const ADMIN_LIST_SESSIONS_ENDPOINT = '/api/admin/list-sessions.php';
export const ADMIN_UNBLOCK_ENDPOINT = '/api/admin/unblock.php';
export const HEALTH_CHECK_ENDPOINT = '/api/admin/health.php';

export interface RegisterSessionRequest {
  exam_code: string;
  exam_name: string;
  subject: string;
  class_name: string;
  google_form_url: string;
  duration_minutes: number;
  warning_limit: number;
  block_limit: number;
  student_number: string;
  name: string;
  device_uid: string;
  device_type: DeviceType;
  os: string;
  operating_system: string;
  browser: string;
  browser_version: string;
  screen_width: number;
  screen_height: number;
  user_agent: string;
}

export type RegisterSessionOutcome =
  | {
      outcome: 'ACTIVE';
      sessionUuid: string;
      sessionToken?: string;
      startedAt: string;
      serverBacked: boolean;
      resumed: boolean;
      violationCount: number;
      warningLimit: number;
      blockLimit: number;
    }
  | {
      outcome: 'BLOCKED';
      message: string;
      sessionUuid?: string;
      blockedAt?: string;
      blockReason?: string;
      violationCount?: number;
      warningLimit?: number;
      blockLimit?: number;
      serverBacked: true;
    }
  | {
      outcome: 'EXPIRED';
      message: string;
      sessionUuid?: string;
      serverBacked: true;
    }
  | {
      outcome: 'ERROR';
      message: string;
      serverBacked: true;
    };

export type ExamSessionStatusOutcome =
  | {
      outcome: 'OK';
      status: 'READY' | 'ACTIVE' | 'EXPIRED' | 'BLOCKED' | 'FINISHED';
      sessionUuid: string;
      violationCount: number;
      warningLimit: number;
      blockLimit: number;
      remainingSeconds?: number;
      blockedAt?: string;
      blockReason?: string;
      serverBacked: true;
    }
  | {
      outcome: 'UNBLOCKED_OR_INVALID';
      error: string;
      serverBacked: true;
    }
  | {
      outcome: 'OFFLINE';
      serverBacked: false;
    };

export type ReportViolationOutcome =
  | {
      outcome: 'RECORDED';
      status: 'ACTIVE' | 'BLOCKED' | 'EXPIRED' | 'FINISHED';
      blocked: boolean;
      deduplicated: boolean;
      violationCount: number;
      warningLimit: number;
      blockLimit: number;
      blockReason?: string;
      message?: string;
      serverBacked: true;
    }
  | {
      outcome: 'UNAVAILABLE';
      serverBacked: false;
    };

export interface AdminSessionRecord {
  session_uuid: string;
  status: 'READY' | 'ACTIVE' | 'EXPIRED' | 'BLOCKED' | 'FINISHED';
  violation_count: number;
  warning_limit: number;
  block_limit: number;
  exam_code: string;
  exam_name: string;
  duration_minutes: number;
  student_number: string | null;
  student_name: string;
  class_name: string | null;
  device_uid: string | null;
  device_type: string | null;
  os: string | null;
  browser: string | null;
  ip_address: string | null;
  started_at: string | null;
  ended_at: string | null;
  last_heartbeat_at: string | null;
  blocked_at: string | null;
  block_reason: string | null;
}

export interface AdminSessionsSummary {
  total: number;
  blocked: number;
  active: number;
  ready: number;
  expired: number;
  finished: number;
}

export type AdminListSessionsOutcome =
  | {
      outcome: 'OK';
      summary: AdminSessionsSummary;
      sessions: AdminSessionRecord[];
    }
  | {
      outcome: 'UNAUTHORIZED';
      message: string;
    }
  | {
      outcome: 'UNAVAILABLE';
      message: string;
    }
  | {
      outcome: 'ERROR';
      message: string;
    };

export type AdminUnblockOutcome =
  | {
      outcome: 'OK';
      sessionUuid: string;
      status: 'FINISHED';
      message: string;
    }
  | {
      outcome: 'UNAUTHORIZED';
      message: string;
    }
  | {
      outcome: 'ERROR';
      message: string;
    };

export function buildRegisterSessionPayload(
  config: ExamConfig,
  student: StudentEntryInput,
  device: DeviceRegistryTelemetry
): RegisterSessionRequest {
  const blockLimit = Math.max(1, Math.round(config.maxViolations));
  const warningLimit = Math.max(1, blockLimit - 1);

  return {
    exam_code: config.examId.trim(),
    exam_name: config.examName.trim(),
    subject: config.examName.trim(),
    class_name: student.selectedClass.trim(),
    google_form_url: config.googleFormUrl.trim(),
    duration_minutes: Math.max(1, Math.round(config.durationMinutes)),
    warning_limit: warningLimit,
    block_limit: blockLimit,
    student_number: student.studentId.trim(),
    name: student.fullName.trim(),
    device_uid: device.device_uid,
    device_type: device.device_type,
    os: device.operating_system,
    operating_system: device.operating_system,
    browser: device.browser,
    browser_version: device.browser_version,
    screen_width: device.screen_width,
    screen_height: device.screen_height,
    user_agent: device.user_agent,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isJsonResponse(response: Response): boolean {
  const contentType = response.headers.get('content-type') || '';
  return contentType.toLowerCase().includes('application/json');
}

export function parseRegisterSessionResponse(
  data: unknown,
  fallbackBlockLimit: number
): RegisterSessionOutcome {
  if (!isPlainObject(data)) {
    return {
      outcome: 'ERROR',
      message: 'Respons server tidak valid. Silakan coba lagi.',
      serverBacked: true,
    };
  }

  const ok = data.ok === true;
  const status = typeof data.status === 'string' ? data.status.toUpperCase() : '';
  const message =
    typeof data.message === 'string' && data.message.trim().length > 0
      ? data.message.trim()
      : '';

  if (!ok && status === 'BLOCKED') {
    return {
      outcome: 'BLOCKED',
      message: message || 'Akses ujian diblokir. Hubungi Pengawas.',
      sessionUuid:
        typeof data.session_uuid === 'string' ? data.session_uuid : undefined,
      blockedAt:
        typeof data.blocked_at === 'string' ? data.blocked_at : undefined,
      blockReason:
        typeof data.block_reason === 'string' ? data.block_reason : undefined,
      violationCount:
        typeof data.violation_count === 'number'
          ? data.violation_count
          : undefined,
      warningLimit:
        typeof data.warning_limit === 'number' ? data.warning_limit : undefined,
      blockLimit:
        typeof data.block_limit === 'number'
          ? data.block_limit
          : fallbackBlockLimit,
      serverBacked: true,
    };
  }

  if (!ok && status === 'EXPIRED') {
    return {
      outcome: 'EXPIRED',
      message: message || 'Waktu ujian untuk sesi Anda telah habis.',
      sessionUuid:
        typeof data.session_uuid === 'string' ? data.session_uuid : undefined,
      serverBacked: true,
    };
  }

  if (ok && status === 'ACTIVE') {
    const sessionUuid =
      typeof data.session_uuid === 'string' && data.session_uuid.trim().length > 0
        ? data.session_uuid.trim()
        : generateUuidV4();
    const sessionToken =
      typeof data.session_token === 'string' && data.session_token.trim().length > 0
        ? data.session_token.trim()
        : undefined;
    const startedAt =
      typeof data.started_at === 'string' && data.started_at.trim().length > 0
        ? data.started_at.trim()
        : new Date().toISOString();
    const blockLimit =
      typeof data.block_limit === 'number' && data.block_limit > 0
        ? data.block_limit
        : fallbackBlockLimit;
    const warningLimit =
      typeof data.warning_limit === 'number' && data.warning_limit > 0
        ? data.warning_limit
        : Math.max(1, blockLimit - 1);
    const violationCount =
      typeof data.violation_count === 'number' && data.violation_count >= 0
        ? Math.round(data.violation_count)
        : 0;

    return {
      outcome: 'ACTIVE',
      sessionUuid,
      sessionToken,
      startedAt,
      serverBacked: true,
      resumed: data.resumed === true,
      violationCount,
      warningLimit,
      blockLimit,
    };
  }

  return {
    outcome: 'ERROR',
    message: message || 'Gagal mendaftarkan sesi ujian. Silakan coba lagi.',
    serverBacked: true,
  };
}

export function parseViolationResponse(
  data: unknown,
  fallbackBlockLimit: number
): ReportViolationOutcome {
  if (!isPlainObject(data) || data.ok !== true) {
    return { outcome: 'UNAVAILABLE', serverBacked: false };
  }

  const rawStatus =
    typeof data.status === 'string' ? data.status.toUpperCase() : 'ACTIVE';
  const status: 'ACTIVE' | 'BLOCKED' | 'EXPIRED' | 'FINISHED' =
    rawStatus === 'BLOCKED' ||
    rawStatus === 'EXPIRED' ||
    rawStatus === 'FINISHED'
      ? rawStatus
      : 'ACTIVE';
  const blockLimit =
    typeof data.block_limit === 'number' && data.block_limit > 0
      ? data.block_limit
      : fallbackBlockLimit;
  const warningLimit =
    typeof data.warning_limit === 'number' && data.warning_limit > 0
      ? data.warning_limit
      : Math.max(1, blockLimit - 1);
  const violationCount =
    typeof data.violation_count === 'number' && data.violation_count >= 0
      ? Math.round(data.violation_count)
      : 0;

  return {
    outcome: 'RECORDED',
    status,
    blocked: data.blocked === true || status === 'BLOCKED',
    deduplicated: data.deduplicated === true,
    violationCount,
    warningLimit,
    blockLimit,
    blockReason:
      typeof data.block_reason === 'string' ? data.block_reason : undefined,
    message: typeof data.message === 'string' ? data.message : undefined,
    serverBacked: true,
  };
}

export async function registerExamSession(
  payload: RegisterSessionRequest,
  timeoutMs: number = 8000
): Promise<RegisterSessionOutcome> {
  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller !== null
      ? window.setTimeout(() => controller.abort(), timeoutMs)
      : null;

  try {
    const response = await fetch(REGISTER_SESSION_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      cache: 'no-store',
      signal: controller?.signal,
    });

    if (!isJsonResponse(response)) {
      return {
        outcome: 'ACTIVE',
        sessionUuid: generateUuidV4(),
        startedAt: new Date().toISOString(),
        serverBacked: false,
        resumed: false,
        violationCount: 0,
        warningLimit: payload.warning_limit,
        blockLimit: payload.block_limit,
      };
    }

    const data: unknown = await response.json();
    return parseRegisterSessionResponse(data, payload.block_limit);
  } catch {
    return {
      outcome: 'ACTIVE',
      sessionUuid: generateUuidV4(),
      startedAt: new Date().toISOString(),
      serverBacked: false,
      resumed: false,
      violationCount: 0,
      warningLimit: payload.warning_limit,
      blockLimit: payload.block_limit,
    };
  } finally {
    if (timeoutId !== null) {
      window.clearTimeout(timeoutId);
    }
  }
}

export async function fetchExamSessionStatus(
  sessionToken: string,
  options?: { markFinished?: boolean; timeoutMs?: number }
): Promise<ExamSessionStatusOutcome> {
  const timeoutMs = options?.timeoutMs ?? 6000;
  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller !== null
      ? window.setTimeout(() => controller.abort(), timeoutMs)
      : null;

  try {
    const isPost = options?.markFinished === true;
    const response = await fetch(EXAM_STATUS_ENDPOINT, {
      method: isPost ? 'POST' : 'GET',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-STANSA-SESSION-TOKEN': sessionToken,
      },
      body: isPost ? JSON.stringify({ mark_finished: true }) : undefined,
      cache: 'no-store',
      signal: controller?.signal,
    });

    if (!isJsonResponse(response)) {
      return { outcome: 'OFFLINE', serverBacked: false };
    }

    const data: unknown = await response.json();
    if (!isPlainObject(data)) {
      return { outcome: 'OFFLINE', serverBacked: false };
    }

    if (response.status === 404 || response.status === 401) {
      return {
        outcome: 'UNBLOCKED_OR_INVALID',
        error: typeof data.error === 'string' ? data.error : 'session_not_found',
        serverBacked: true,
      };
    }

    if (data.ok !== true || typeof data.status !== 'string') {
      return { outcome: 'OFFLINE', serverBacked: false };
    }

    const rawStatus = data.status.toUpperCase();
    const status: 'READY' | 'ACTIVE' | 'EXPIRED' | 'BLOCKED' | 'FINISHED' =
      rawStatus === 'READY' ||
      rawStatus === 'ACTIVE' ||
      rawStatus === 'EXPIRED' ||
      rawStatus === 'BLOCKED' ||
      rawStatus === 'FINISHED'
        ? rawStatus
        : 'ACTIVE';

    return {
      outcome: 'OK',
      status,
      sessionUuid:
        typeof data.session_uuid === 'string' ? data.session_uuid : '',
      violationCount:
        typeof data.violation_count === 'number' ? data.violation_count : 0,
      warningLimit:
        typeof data.warning_limit === 'number' ? data.warning_limit : 2,
      blockLimit: typeof data.block_limit === 'number' ? data.block_limit : 3,
      remainingSeconds:
        typeof data.remaining_seconds === 'number'
          ? data.remaining_seconds
          : undefined,
      blockedAt:
        typeof data.blocked_at === 'string' ? data.blocked_at : undefined,
      blockReason:
        typeof data.block_reason === 'string' ? data.block_reason : undefined,
      serverBacked: true,
    };
  } catch {
    return { outcome: 'OFFLINE', serverBacked: false };
  } finally {
    if (timeoutId !== null) {
      window.clearTimeout(timeoutId);
    }
  }
}

export async function reportExamViolation(
  sessionToken: string,
  payload: { violation_type: string; description?: string },
  fallbackBlockLimit: number,
  timeoutMs: number = 6000
): Promise<ReportViolationOutcome> {
  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller !== null
      ? window.setTimeout(() => controller.abort(), timeoutMs)
      : null;

  try {
    const response = await fetch(EXAM_VIOLATION_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-STANSA-SESSION-TOKEN': sessionToken,
      },
      body: JSON.stringify(payload),
      cache: 'no-store',
      signal: controller?.signal,
    });

    if (!isJsonResponse(response)) {
      return { outcome: 'UNAVAILABLE', serverBacked: false };
    }

    const data: unknown = await response.json();
    return parseViolationResponse(data, fallbackBlockLimit);
  } catch {
    return { outcome: 'UNAVAILABLE', serverBacked: false };
  } finally {
    if (timeoutId !== null) {
      window.clearTimeout(timeoutId);
    }
  }
}

export async function fetchAdminSessions(
  adminKey: string,
  filters?: { status?: string; search?: string; limit?: number }
): Promise<AdminListSessionsOutcome> {
  const params = new URLSearchParams();
  if (filters?.status && filters.status !== 'ALL') {
    params.set('status', filters.status);
  }
  if (filters?.search && filters.search.trim().length > 0) {
    params.set('search', filters.search.trim());
  }
  if (typeof filters?.limit === 'number') {
    params.set('limit', String(filters.limit));
  }

  const queryString = params.toString();
  const url = queryString
    ? `${ADMIN_LIST_SESSIONS_ENDPOINT}?${queryString}`
    : ADMIN_LIST_SESSIONS_ENDPOINT;

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-STANSA-ADMIN-KEY': adminKey,
      },
      cache: 'no-store',
    });

    if (!isJsonResponse(response)) {
      return {
        outcome: 'UNAVAILABLE',
        message:
          'API PHP belum aktif di lingkungan preview statis ini. Panel ini akan langsung aktif setelah diunggah ke server cPanel PHP/MySQL.',
      };
    }

    const data: unknown = await response.json();
    if (response.status === 401) {
      return {
        outcome: 'UNAUTHORIZED',
        message: 'Kunci Admin (X-STANSA-ADMIN-KEY) tidak valid.',
      };
    }

    if (!isPlainObject(data) || data.ok !== true) {
      return {
        outcome: 'ERROR',
        message:
          isPlainObject(data) && typeof data.message === 'string'
            ? data.message
            : 'Gagal memuat daftar sesi ujian.',
      };
    }

    const rawSummary = isPlainObject(data.summary) ? data.summary : {};
    const summary: AdminSessionsSummary = {
      total: typeof rawSummary.total === 'number' ? rawSummary.total : 0,
      blocked: typeof rawSummary.blocked === 'number' ? rawSummary.blocked : 0,
      active: typeof rawSummary.active === 'number' ? rawSummary.active : 0,
      ready: typeof rawSummary.ready === 'number' ? rawSummary.ready : 0,
      expired: typeof rawSummary.expired === 'number' ? rawSummary.expired : 0,
      finished:
        typeof rawSummary.finished === 'number' ? rawSummary.finished : 0,
    };

    const sessions = Array.isArray(data.sessions)
      ? (data.sessions as AdminSessionRecord[])
      : [];

    return { outcome: 'OK', summary, sessions };
  } catch {
    return {
      outcome: 'UNAVAILABLE',
      message: 'Tidak dapat terhubung ke server API PHP.',
    };
  }
}

export async function unblockAdminSession(
  adminKey: string,
  payload: { session_uuid: string; admin_actor?: string; reason?: string }
): Promise<AdminUnblockOutcome> {
  try {
    const response = await fetch(ADMIN_UNBLOCK_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-STANSA-ADMIN-KEY': adminKey,
      },
      body: JSON.stringify(payload),
      cache: 'no-store',
    });

    if (!isJsonResponse(response)) {
      return {
        outcome: 'ERROR',
        message: 'Endpoint PHP unblock tidak tersedia di lingkungan statis.',
      };
    }

    const data: unknown = await response.json();
    if (response.status === 401) {
      return {
        outcome: 'UNAUTHORIZED',
        message: 'Kunci Admin (X-STANSA-ADMIN-KEY) tidak valid.',
      };
    }

    if (!isPlainObject(data) || data.ok !== true) {
      return {
        outcome: 'ERROR',
        message:
          isPlainObject(data) && typeof data.message === 'string'
            ? data.message
            : 'Gagal membuka blokir sesi.',
      };
    }

    return {
      outcome: 'OK',
      sessionUuid:
        typeof data.session_uuid === 'string'
          ? data.session_uuid
          : payload.session_uuid,
      status: 'FINISHED',
      message:
        typeof data.message === 'string'
          ? data.message
          : 'Blokir berhasil dibuka. Siswa kini dapat memulai sesi baru.',
    };
  } catch {
    return {
      outcome: 'ERROR',
      message: 'Gagal menghubungi server saat membuka blokir.',
    };
  }
}
