/**
 * Browser/Device Registry Signal Helper (STANSA SECURE FORM)
 *
 * IMPORTANT:
 * - Does NOT collect IMEI, phone serial number, MAC address, Android hardware ID,
 *   contacts, photos, or GPS location.
 * - `device_uid` ("STANSA-" + UUID) stored in localStorage is a simple
 *   browser/device registry signal, NOT a permanent hardware identifier.
 * - Client IP address is NEVER sent from the frontend; it is captured strictly
 *   on the server via $_SERVER['REMOTE_ADDR'].
 */

export const DEVICE_UID_STORAGE_KEY = 'stansa_device_uid';

export type DeviceType = 'mobile' | 'tablet' | 'desktop';

export interface ParsedDeviceMetadata {
  device_type: DeviceType;
  operating_system: string;
  browser: string;
  browser_version: string;
}

export interface DeviceRegistryTelemetry extends ParsedDeviceMetadata {
  device_uid: string;
  screen_width: number;
  screen_height: number;
  user_agent: string;
}

const DEVICE_UID_PATTERN = /^STANSA-[0-9a-f-]{8,64}$/i;

export function isValidDeviceUid(value: unknown): value is string {
  return typeof value === 'string' && DEVICE_UID_PATTERN.test(value.trim());
}

export function generateUuidV4(): string {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID();
  }

  const bytes = new Uint8Array(16);
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.getRandomValues === 'function'
  ) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }

  // RFC 4122 version 4 & variant bits
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function createDeviceUid(): string {
  return `STANSA-${generateUuidV4()}`;
}

export function getOrCreateDeviceUid(): string {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createDeviceUid();
  }

  try {
    const existing = window.localStorage.getItem(DEVICE_UID_STORAGE_KEY);
    if (isValidDeviceUid(existing)) {
      return existing.trim();
    }

    const fresh = createDeviceUid();
    window.localStorage.setItem(DEVICE_UID_STORAGE_KEY, fresh);
    return fresh;
  } catch {
    return createDeviceUid();
  }
}

export function parseUserAgentMetadata(userAgent: string): ParsedDeviceMetadata {
  const ua = typeof userAgent === 'string' ? userAgent : '';

  // 1. Device type
  let device_type: DeviceType = 'desktop';
  if (/iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i.test(ua)) {
    device_type = 'tablet';
  } else if (/Mobile|Android|iPhone|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
    device_type = 'mobile';
  }

  // 2. Operating system
  let operating_system = 'Unknown';
  const androidMatch = ua.match(/Android\s+([0-9.]+)/i);
  const iosMatch = ua.match(/(?:iPhone|iPad|iPod).*OS\s+([0-9_]+)/i);
  if (androidMatch) {
    operating_system = `Android ${androidMatch[1]}`;
  } else if (/Android/i.test(ua)) {
    operating_system = 'Android';
  } else if (iosMatch) {
    operating_system = `iOS ${iosMatch[1].replace(/_/g, '.')}`;
  } else if (/iPhone|iPad|iPod/i.test(ua)) {
    operating_system = 'iOS';
  } else if (/CrOS/i.test(ua)) {
    operating_system = 'ChromeOS';
  } else if (/Windows NT 10\.0/i.test(ua)) {
    operating_system = 'Windows 10/11';
  } else if (/Windows NT/i.test(ua)) {
    operating_system = 'Windows';
  } else if (/Mac OS X\s+([0-9_]+)/i.test(ua)) {
    const macMatch = ua.match(/Mac OS X\s+([0-9_]+)/i);
    operating_system = macMatch
      ? `macOS ${macMatch[1].replace(/_/g, '.')}`
      : 'macOS';
  } else if (/Linux/i.test(ua)) {
    operating_system = 'Linux';
  }

  // 3. Browser & version (order matters: Edge/Opera/Samsung/Chrome before Safari)
  let browser = 'Unknown';
  let browser_version = '';

  const patterns: Array<[string, RegExp]> = [
    ['Edge', /Edg(?:A|iOS)?\/([0-9.]+)/i],
    ['Opera', /(?:OPR|Opera)\/([0-9.]+)/i],
    ['Samsung Internet', /SamsungBrowser\/([0-9.]+)/i],
    ['Firefox', /(?:Firefox|FxiOS)\/([0-9.]+)/i],
    ['Chrome', /(?:Chrome|CriOS)\/([0-9.]+)/i],
    ['Safari', /Version\/([0-9.]+).*Safari/i],
  ];

  for (const [name, regex] of patterns) {
    const match = ua.match(regex);
    if (match) {
      browser = name;
      browser_version = match[1] ?? '';
      break;
    }
  }

  return {
    device_type,
    operating_system,
    browser,
    browser_version,
  };
}

export function collectDeviceTelemetry(): DeviceRegistryTelemetry {
  const user_agent =
    typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string'
      ? navigator.userAgent.slice(0, 500)
      : '';
  const screen_width =
    typeof window !== 'undefined' &&
    window.screen &&
    Number.isFinite(window.screen.width)
      ? Math.max(0, Math.round(window.screen.width))
      : 0;
  const screen_height =
    typeof window !== 'undefined' &&
    window.screen &&
    Number.isFinite(window.screen.height)
      ? Math.max(0, Math.round(window.screen.height))
      : 0;

  return {
    device_uid: getOrCreateDeviceUid(),
    ...parseUserAgentMetadata(user_agent),
    screen_width,
    screen_height,
    user_agent,
  };
}
