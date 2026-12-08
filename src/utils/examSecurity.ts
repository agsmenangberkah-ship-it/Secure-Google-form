import type { SecurityConfig, ViolationAction } from './examConfig';

// Google Form is cross-origin.
// Parent page cannot access or modify the iframe DOM.
// Security controls apply to the STANSA wrapper/browser-level events
// that are available to the page.
//
// Browser-based security is deterrence and detection only.
// Websites cannot block OS Home/Recent Apps buttons, OS screenshots,
// screen recording, external devices, or detect which external app was opened.

// External overlays (AI assistants, floating windows, chat bubbles, search overlays)
// cannot be identified by app or package name from a web browser. Detection relies
// strictly on real browser-observable signals: focus loss (document.hasFocus()),
// window blur, visibilitychange, pagehide, fullscreenchange, Picture-in-Picture,
// and non-keyboard viewport/multi-window changes.

export type ViolationType =
  | 'APP_SWITCH'
  | 'TAB_SWITCH'
  | 'WINDOW_BLUR'
  | 'EXTERNAL_OVERLAY'
  | 'EXTERNAL_NAVIGATION'
  | 'SPLIT_SCREEN'
  | 'FULLSCREEN_EXIT'
  | 'COPY'
  | 'PASTE'
  | 'CUT'
  | 'CONTEXT_MENU'
  | 'TEXT_SELECTION'
  | 'DEVTOOLS_ATTEMPT'
  | 'PRINT_ATTEMPT';

export type SecuritySignalEvent =
  | 'TAB_SWITCH'
  | 'WINDOW_BLUR'
  | 'DOCUMENT_HIDDEN'
  | 'FULLSCREEN_EXIT'
  | 'EXTERNAL_OVERLAY'
  | 'PAGE_HIDDEN'
  | 'SUSPICIOUS_VIEWPORT_CHANGE';

export type ViolationSource = 'browser_signal' | 'user_action';
export type ViolationSeverity = 'low' | 'medium' | 'high';

export type ExamLockStatus = 'ACTIVE' | 'LOCKED';

export interface ViolationRecord {
  type: ViolationType;
  reason?: string;
  timestamp: number;
  source?: ViolationSource;
  severity?: ViolationSeverity;
}

export interface ViolationHistory {
  examId: string;
  count: number;
  violationCount: number;
  examStatus: ExamLockStatus;
  violations: ViolationRecord[];
}

export interface LastViolationState {
  type: ViolationType | null;
  timestamp: number;
}

export interface ViolationEventInput {
  type: ViolationType;
  reason?: string;
}

export interface KeydownEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey?: boolean;
  isComposing?: boolean;
}

export interface KeydownSecurityDecision {
  block: boolean;
  violationType: ViolationType | null;
}

export interface EscalatingWarningContent {
  title: string;
  primaryMessage: string;
  secondaryMessage: string;
  warningFooter?: string;
  isFullscreenExit: boolean;
}

export const VIOLATION_DEBOUNCE_MS = 1000;
export const EXIT_EVENT_COOLDOWN_MS = 2000;
export const KEYBOARD_VIEWPORT_MIN_DELTA_PX = 100;
export const KEYBOARD_WIDTH_TOLERANCE_PX = 24;
export const KEYBOARD_TRANSITION_GRACE_MS = 900;
export const FOCUS_POLL_INTERVAL_MS = 400;
export const SCREEN_TIMEOUT_IDLE_MS = 15_000;
export const IDLE_BLUR_SETTLE_DELAY_MS = 260;
export const SCREEN_OFF_FULLSCREEN_GRACE_MS = 4_000;
export const INTERNAL_IFRAME_RELOAD_GRACE_MS = 2_500;
export const IFRAME_LOAD_TIMEOUT_MS = 15_000;
export const ZOOM_SCALE_EPSILON = 0.02;
export const ZOOM_DPR_EPSILON = 0.05;

/**
 * Restrictive HTML5 iframe sandbox for embedded Google Forms:
 * - ALLOWS: form input, multi-section scripts, same-origin CSRF/session handling, and submit.
 * - BLOCKS: top-level navigation (no allow-top-navigation*), popups/new tabs (no allow-popups*),
 *   and external account switch windows ("Ganti akun" / external links inside Google Form)
 *   without touching cross-origin DOM or overlaying the iframe.
 */
export const GOOGLE_FORM_IFRAME_SANDBOX =
  'allow-forms allow-scripts allow-same-origin';

export const GOOGLE_FORM_IFRAME_FORBIDDEN_SANDBOX_TOKENS: readonly string[] = [
  'allow-top-navigation',
  'allow-top-navigation-by-user-activation',
  'allow-top-navigation-to-custom-protocols',
  'allow-popups',
  'allow-popups-to-escape-sandbox',
];

export function isSafeGoogleFormIframeSandbox(sandboxAttr: string): boolean {
  const tokens = sandboxAttr
    .trim()
    .split(/\s+/)
    .map((token) => token.toLowerCase())
    .filter(Boolean);
  const hasRequired =
    tokens.includes('allow-forms') &&
    tokens.includes('allow-scripts') &&
    tokens.includes('allow-same-origin');
  const hasForbidden = GOOGLE_FORM_IFRAME_FORBIDDEN_SANDBOX_TOKENS.some((bad) =>
    tokens.includes(bad)
  );
  return hasRequired && !hasForbidden;
}

export const EXIT_VIOLATION_TYPES: readonly ViolationType[] = [
  'APP_SWITCH',
  'TAB_SWITCH',
  'WINDOW_BLUR',
  'EXTERNAL_OVERLAY',
  'EXTERNAL_NAVIGATION',
  'SPLIT_SCREEN',
  'FULLSCREEN_EXIT',
];

export const VALID_VIOLATION_TYPES: readonly ViolationType[] = [
  'APP_SWITCH',
  'TAB_SWITCH',
  'WINDOW_BLUR',
  'EXTERNAL_OVERLAY',
  'EXTERNAL_NAVIGATION',
  'SPLIT_SCREEN',
  'FULLSCREEN_EXIT',
  'COPY',
  'PASTE',
  'CUT',
  'CONTEXT_MENU',
  'TEXT_SELECTION',
  'DEVTOOLS_ATTEMPT',
  'PRINT_ATTEMPT',
];

export const VIOLATION_LABELS: Record<ViolationType, string> = {
  APP_SWITCH: 'MENINGGALKAN HALAMAN UJIAN (APP_SWITCH)',
  TAB_SWITCH: 'PINDAH TAB (TAB_SWITCH)',
  WINDOW_BLUR: 'KELUAR JENDELA UJIAN (WINDOW_BLUR)',
  EXTERNAL_OVERLAY: 'OVERLAY / AKTIVITAS LUAR TERDETEKSI (EXTERNAL_OVERLAY)',
  EXTERNAL_NAVIGATION: 'AKSES / NAVIGASI EKSTERNAL TERDETEKSI (EXTERNAL_NAVIGATION)',
  SPLIT_SCREEN: 'INDIKASI SPLIT SCREEN / MULTI WINDOW (SPLIT_SCREEN)',
  FULLSCREEN_EXIT: 'KELUAR LAYAR PENUH (FULLSCREEN_EXIT)',
  COPY: 'COPY',
  PASTE: 'PASTE',
  CUT: 'CUT',
  CONTEXT_MENU: 'KLIK KANAN (CONTEXT_MENU)',
  TEXT_SELECTION: 'SELEKSI TEKS (TEXT_SELECTION)',
  DEVTOOLS_ATTEMPT: 'DEVTOOLS / INSPECT (DEVTOOLS_ATTEMPT)',
  PRINT_ATTEMPT: 'CETAK HALAMAN (PRINT_ATTEMPT)',
};

const VIOLATION_STORAGE_PREFIX = 'stansa_secure_violation_';

export function isSecurityDebugEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  const globalFlag = (
    window as unknown as { __STANSA_SECURITY_DEBUG__?: boolean }
  ).__STANSA_SECURITY_DEBUG__;
  if (typeof globalFlag === 'boolean') {
    return globalFlag;
  }
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('stansaDebug') === '1') {
      return true;
    }
  } catch {
    // Ignore restricted URL contexts
  }
  // Safe dev-only check (silent in production builds)
  const metaEnv = (
    import.meta as unknown as { env?: { DEV?: boolean } }
  )?.env;
  return Boolean(metaEnv?.DEV);
}

export function logSecurityDebug(message: string, details?: unknown): void {
  if (!isSecurityDebugEnabled()) return;
  if (typeof details !== 'undefined') {
    console.debug(`[STANSA SECURITY] ${message}`, details);
  } else {
    console.debug(`[STANSA SECURITY] ${message}`);
  }
}

export function getViolationMetadata(type: ViolationType): {
  source: ViolationSource;
  severity: ViolationSeverity;
} {
  switch (type) {
    case 'EXTERNAL_OVERLAY':
    case 'EXTERNAL_NAVIGATION':
    case 'SPLIT_SCREEN':
    case 'APP_SWITCH':
    case 'TAB_SWITCH':
    case 'FULLSCREEN_EXIT':
      return { source: 'browser_signal', severity: 'high' };
    case 'WINDOW_BLUR':
      return { source: 'browser_signal', severity: 'medium' };
    case 'DEVTOOLS_ATTEMPT':
      return { source: 'user_action', severity: 'high' };
    case 'COPY':
    case 'PASTE':
    case 'CUT':
    case 'PRINT_ATTEMPT':
    case 'CONTEXT_MENU':
    case 'TEXT_SELECTION':
    default:
      return { source: 'user_action', severity: 'medium' };
  }
}

export function getViolationStorageKey(examId: string): string {
  return `${VIOLATION_STORAGE_PREFIX}${examId}`;
}

export function isMobileDevice(
  userAgent?: string,
  hasCoarsePointer?: boolean
): boolean {
  const ua =
    typeof userAgent === 'string'
      ? userAgent
      : typeof navigator !== 'undefined'
        ? navigator.userAgent
        : '';

  const mobileUaMatch = /Android|iPhone|iPad|iPod/i.test(ua);

  const coarsePointer =
    typeof hasCoarsePointer === 'boolean'
      ? hasCoarsePointer
      : typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function'
        ? window.matchMedia('(pointer: coarse)').matches
        : false;

  return mobileUaMatch || coarsePointer;
}

export function isExitViolationType(type: ViolationType): boolean {
  return EXIT_VIOLATION_TYPES.includes(type);
}

export function hasAnyActiveSecurity(security: SecurityConfig): boolean {
  return Boolean(
    security.fullscreen ||
      security.blockCopy ||
      security.blockPaste ||
      security.blockCut ||
      security.blockContextMenu ||
      security.blockSelection ||
      security.detectTabSwitch ||
      security.detectFullscreenExit ||
      security.ultraSensitiveMode ||
      security.detectExternalOverlay
  );
}

export function isViolationTypeEnabled(
  type: ViolationType,
  security: SecurityConfig
): boolean {
  switch (type) {
    case 'COPY':
      return security.blockCopy;
    case 'PASTE':
      return security.blockPaste;
    case 'CUT':
      return security.blockCut;
    case 'CONTEXT_MENU':
      return security.blockContextMenu;
    case 'TEXT_SELECTION':
      return security.blockSelection;
    case 'APP_SWITCH':
    case 'TAB_SWITCH':
    case 'WINDOW_BLUR':
      return Boolean(security.detectTabSwitch || security.ultraSensitiveMode);
    case 'EXTERNAL_OVERLAY':
      return Boolean(
        security.detectExternalOverlay || security.ultraSensitiveMode
      );
    case 'EXTERNAL_NAVIGATION':
      return Boolean(
        security.detectTabSwitch ||
          security.detectExternalOverlay ||
          security.ultraSensitiveMode
      );
    case 'SPLIT_SCREEN':
      return Boolean(security.ultraSensitiveMode);
    case 'FULLSCREEN_EXIT':
      return security.fullscreen && security.detectFullscreenExit;
    case 'DEVTOOLS_ATTEMPT':
    case 'PRINT_ATTEMPT':
      return hasAnyActiveSecurity(security);
    default:
      return false;
  }
}

export function evaluateSecurityKeydown(
  event: KeydownEventLike,
  security: SecurityConfig
): KeydownSecurityDecision {
  if (!hasAnyActiveSecurity(security)) {
    return { block: false, violationType: null };
  }

  const rawKey = typeof event.key === 'string' ? event.key : '';
  // Always allow Android/IME composition keys so virtual keyboards never trigger false positives
  if (
    event.isComposing ||
    rawKey === 'Process' ||
    rawKey === 'Unidentified'
  ) {
    return { block: false, violationType: null };
  }

  const key = rawKey.toLowerCase();
  const ctrlOrMeta = Boolean(event.ctrlKey || event.metaKey);
  const shift = Boolean(event.shiftKey);
  const alt = Boolean(event.altKey);

  // Developer Tools shortcuts (checked before Ctrl+C so Ctrl+Shift+C maps to DEVTOOLS_ATTEMPT)
  if (rawKey === 'F12' || key === 'f12') {
    return { block: true, violationType: 'DEVTOOLS_ATTEMPT' };
  }

  if (ctrlOrMeta && shift && (key === 'i' || key === 'j' || key === 'c')) {
    return { block: true, violationType: 'DEVTOOLS_ATTEMPT' };
  }

  if (ctrlOrMeta && !shift && !alt && key === 'u') {
    return { block: true, violationType: 'DEVTOOLS_ATTEMPT' };
  }

  // Print shortcut
  if (ctrlOrMeta && !shift && !alt && key === 'p') {
    return { block: true, violationType: 'PRINT_ATTEMPT' };
  }

  // Save page shortcut (prevent saving HTML cleanly without blocking normal typing)
  if (ctrlOrMeta && !shift && !alt && key === 's') {
    return { block: true, violationType: null };
  }

  // Clipboard & selection shortcuts (strictly controlled by per-feature admin config)
  if (
    security.blockCopy &&
    ctrlOrMeta &&
    !shift &&
    !alt &&
    (key === 'c' || key === 'insert')
  ) {
    return { block: true, violationType: 'COPY' };
  }

  if (
    security.blockPaste &&
    !alt &&
    ((ctrlOrMeta && !shift && key === 'v') ||
      (!ctrlOrMeta && shift && key === 'insert'))
  ) {
    return { block: true, violationType: 'PASTE' };
  }

  if (
    security.blockCut &&
    !alt &&
    ((ctrlOrMeta && !shift && key === 'x') ||
      (!ctrlOrMeta && shift && key === 'delete'))
  ) {
    return { block: true, violationType: 'CUT' };
  }

  if (security.blockSelection && ctrlOrMeta && !shift && !alt && key === 'a') {
    return { block: true, violationType: 'TEXT_SELECTION' };
  }

  return { block: false, violationType: null };
}

export function shouldDebounceViolation(
  last: LastViolationState,
  type: ViolationType,
  nowMs: number,
  intervalMs: number = VIOLATION_DEBOUNCE_MS
): boolean {
  if (last.type === null || last.timestamp <= 0) return false;
  return last.type === type && nowMs - last.timestamp < intervalMs;
}

/**
 * Shared cooldown across leave-page / focus / overlay / fullscreen-exit events
 * so one Home / Recent Apps / External Overlay / Fullscreen Exit action firing
 * visibilitychange + blur + pagehide + fullscreenchange counts strictly as +1.
 */
export function shouldSuppressExitEvent(
  lastExitEventAtMs: number,
  nowMs: number,
  cooldownMs: number = EXIT_EVENT_COOLDOWN_MS
): boolean {
  if (lastExitEventAtMs <= 0) return false;
  return nowMs - lastExitEventAtMs < cooldownMs;
}

export interface IncidentCorrelationState {
  lastExitEventAtMs: number;
  lastViolation: LastViolationState;
}

export interface IncidentCorrelationResult {
  allowRecord: boolean;
  nextState: IncidentCorrelationState;
}

/**
 * Unified single-incident correlator:
 * Ensures rapid compound signals (blur + hidden + pagehide + fullscreenchange)
 * from a single user/overlay gesture produce strictly ONE violation.
 */
export function evaluateIncidentCorrelation(
  state: IncidentCorrelationState,
  type: ViolationType,
  nowMs: number,
  options?: {
    exitCooldownMs?: number;
    debounceMs?: number;
  }
): IncidentCorrelationResult {
  const exitCooldownMs = options?.exitCooldownMs ?? EXIT_EVENT_COOLDOWN_MS;
  const debounceMs = options?.debounceMs ?? VIOLATION_DEBOUNCE_MS;

  if (isExitViolationType(type)) {
    if (shouldSuppressExitEvent(state.lastExitEventAtMs, nowMs, exitCooldownMs)) {
      return { allowRecord: false, nextState: state };
    }
    return {
      allowRecord: true,
      nextState: {
        lastExitEventAtMs: nowMs,
        lastViolation: { type, timestamp: nowMs },
      },
    };
  }

  if (shouldDebounceViolation(state.lastViolation, type, nowMs, debounceMs)) {
    return { allowRecord: false, nextState: state };
  }

  return {
    allowRecord: true,
    nextState: {
      lastExitEventAtMs: state.lastExitEventAtMs,
      lastViolation: { type, timestamp: nowMs },
    },
  };
}

export function isEditableElementInfo(
  tagName?: string | null,
  isContentEditable?: boolean
): boolean {
  if (isContentEditable) return true;
  if (!tagName) return false;
  const upper = tagName.toUpperCase();
  return (
    upper === 'INPUT' ||
    upper === 'TEXTAREA' ||
    upper === 'SELECT' ||
    upper === 'IFRAME'
  );
}

export interface ViewportDimensions {
  width: number;
  height: number;
  innerWidth?: number;
  innerHeight?: number;
  scale?: number;
  devicePixelRatio?: number;
  outerWidth?: number;
  outerHeight?: number;
  screenAvailWidth?: number;
  screenAvailHeight?: number;
}

export interface ViewportTransitionInput {
  baseline: ViewportDimensions;
  current: ViewportDimensions;
  documentVisible: boolean;
  documentHasFocus: boolean;
  isMobile: boolean;
  activeElementTag: string | null;
  isContentEditable: boolean;
  wasKeyboardOpen: boolean;
  ultraSensitiveMode: boolean;
}

export interface ViewportTransitionDecision {
  action: 'ALLOW' | 'VIOLATION';
  reason:
    | 'KEYBOARD_OPEN'
    | 'KEYBOARD_CLOSE'
    | 'ZOOM_CHANGE'
    | 'ORIENTATION_CHANGE'
    | 'NORMAL_RESIZE'
    | 'SPLIT_SCREEN_INDICATION';
  violationType: ViolationType | null;
  keyboardOpen: boolean;
  shouldRecalibrateBaseline: boolean;
}

/**
 * Evaluates visualViewport / window resize events with strict exemptions for:
 * - Pinch zoom & browser zoom -> ZOOM_CHANGE (ALLOW, never treated as split-screen or violation).
 * - Portrait <-> Landscape rotation -> ORIENTATION_CHANGE (ALLOW + recalibrate baseline, never treated as zoom).
 * - Android virtual keyboard open/close -> KEYBOARD_OPEN / KEYBOARD_CLOSE (ALLOW).
 * - Horizontal width split shrink or non-keyboard vertical outer window split-screen shrink -> SPLIT_SCREEN (VIOLATION).
 */
export function evaluateViewportTransition(
  input: ViewportTransitionInput
): ViewportTransitionDecision {
  const {
    baseline,
    current,
    documentVisible,
    documentHasFocus,
    isMobile,
    activeElementTag,
    isContentEditable,
    wasKeyboardOpen,
    ultraSensitiveMode,
  } = input;

  if (!documentVisible || baseline.width <= 0 || baseline.height <= 0) {
    return {
      action: 'ALLOW',
      reason: 'NORMAL_RESIZE',
      violationType: null,
      keyboardOpen: wasKeyboardOpen,
      shouldRecalibrateBaseline: false,
    };
  }

  const baselineLayoutWidth =
    typeof baseline.innerWidth === 'number' && baseline.innerWidth > 0
      ? baseline.innerWidth
      : baseline.width;
  const baselineLayoutHeight =
    typeof baseline.innerHeight === 'number' && baseline.innerHeight > 0
      ? baseline.innerHeight
      : baseline.height;
  const currentLayoutWidth =
    typeof current.innerWidth === 'number' && current.innerWidth > 0
      ? current.innerWidth
      : current.width;
  const currentLayoutHeight =
    typeof current.innerHeight === 'number' && current.innerHeight > 0
      ? current.innerHeight
      : current.height;

  const layoutWidthDelta = Math.abs(currentLayoutWidth - baselineLayoutWidth);

  // 1. Detect portrait <-> landscape orientation change first (never misclassify rotation as zoom or split-screen)
  const isOrientationSwap =
    layoutWidthDelta > 80 &&
    Math.abs(currentLayoutWidth - baselineLayoutHeight) <= 110 &&
    Math.abs(currentLayoutHeight - baselineLayoutWidth) <= 110;

  if (isOrientationSwap) {
    return {
      action: 'ALLOW',
      reason: 'ORIENTATION_CHANGE',
      violationType: null,
      keyboardOpen: false,
      shouldRecalibrateBaseline: true,
    };
  }

  const baselineScale =
    typeof baseline.scale === 'number' &&
    Number.isFinite(baseline.scale) &&
    baseline.scale > 0
      ? baseline.scale
      : 1;
  const currentScale =
    typeof current.scale === 'number' &&
    Number.isFinite(current.scale) &&
    current.scale > 0
      ? current.scale
      : 1;

  // Check whether the real layout window width actually split-shrank (independent of pinch zoom)
  const hasRealLayoutHorizontalSplit =
    ultraSensitiveMode &&
    currentLayoutWidth < baselineLayoutWidth * 0.78 &&
    baselineLayoutWidth - currentLayoutWidth >= 100;

  // 2. Pinch zoom in / zoom out (visualViewport.scale !== 1 or scale changed): ALWAYS ALLOW
  //    unless the layout window itself also genuinely entered split-screen.
  const isPinchZoomActive =
    Math.abs(currentScale - 1) > ZOOM_SCALE_EPSILON ||
    Math.abs(currentScale - baselineScale) > ZOOM_SCALE_EPSILON;

  if (isPinchZoomActive && !hasRealLayoutHorizontalSplit) {
    return {
      action: 'ALLOW',
      reason: 'ZOOM_CHANGE',
      violationType: null,
      keyboardOpen: wasKeyboardOpen,
      shouldRecalibrateBaseline: false,
    };
  }

  // 3. Browser page zoom (Ctrl+/Ctrl- or mobile text/browser zoom changing devicePixelRatio
  //    while outer browser window physical width remains unchanged): ALWAYS ALLOW.
  const baselineDpr =
    typeof baseline.devicePixelRatio === 'number' &&
    Number.isFinite(baseline.devicePixelRatio) &&
    baseline.devicePixelRatio > 0
      ? baseline.devicePixelRatio
      : null;
  const currentDpr =
    typeof current.devicePixelRatio === 'number' &&
    Number.isFinite(current.devicePixelRatio) &&
    current.devicePixelRatio > 0
      ? current.devicePixelRatio
      : null;

  if (
    baselineDpr !== null &&
    currentDpr !== null &&
    Math.abs(currentDpr - baselineDpr) > ZOOM_DPR_EPSILON
  ) {
    const outerWidthPreserved =
      typeof current.outerWidth === 'number' &&
      typeof baseline.outerWidth === 'number' &&
      baseline.outerWidth > 0 &&
      Math.abs(current.outerWidth - baseline.outerWidth) <= 40;
    const physicalWidthPreserved =
      Math.abs(current.width * currentDpr - baseline.width * baselineDpr) <= 80;

    if (outerWidthPreserved || physicalWidthPreserved) {
      return {
        action: 'ALLOW',
        reason: 'ZOOM_CHANGE',
        violationType: null,
        keyboardOpen: wasKeyboardOpen,
        shouldRecalibrateBaseline: true,
      };
    }
  }

  const widthDelta = Math.abs(current.width - baseline.width);
  const heightDrop = baseline.height - current.height;

  const isEditableFocused = isEditableElementInfo(
    activeElementTag,
    isContentEditable
  );

  // 4. Android virtual keyboard opens: width stays unchanged, viewport height shrinks vertically while page stays visible
  if (
    widthDelta <= KEYBOARD_WIDTH_TOLERANCE_PX &&
    heightDrop >= KEYBOARD_VIEWPORT_MIN_DELTA_PX
  ) {
    // Check if outer window itself shrank dramatically while NOT interacting with an input/iframe
    // (indicates Android vertical split-screen rather than an IME keyboard).
    const hasNonKeyboardOuterSplitShrink =
      ultraSensitiveMode &&
      isMobile &&
      !isEditableFocused &&
      !documentHasFocus &&
      typeof current.outerHeight === 'number' &&
      typeof baseline.outerHeight === 'number' &&
      baseline.outerHeight > 0 &&
      baseline.outerHeight - current.outerHeight >= 150 &&
      typeof current.screenAvailHeight === 'number' &&
      current.screenAvailHeight > 0 &&
      current.outerHeight / current.screenAvailHeight < 0.72;

    if (hasNonKeyboardOuterSplitShrink) {
      return {
        action: 'VIOLATION',
        reason: 'SPLIT_SCREEN_INDICATION',
        violationType: 'SPLIT_SCREEN',
        keyboardOpen: false,
        shouldRecalibrateBaseline: false,
      };
    }

    return {
      action: 'ALLOW',
      reason: 'KEYBOARD_OPEN',
      violationType: null,
      keyboardOpen: true,
      shouldRecalibrateBaseline: false,
    };
  }

  // 5. Android virtual keyboard closes: width unchanged, viewport height restores back near baseline
  if (
    wasKeyboardOpen &&
    widthDelta <= KEYBOARD_WIDTH_TOLERANCE_PX &&
    heightDrop < KEYBOARD_VIEWPORT_MIN_DELTA_PX / 2
  ) {
    return {
      action: 'ALLOW',
      reason: 'KEYBOARD_CLOSE',
      violationType: null,
      keyboardOpen: false,
      shouldRecalibrateBaseline: false,
    };
  }

  // 6. Horizontal split-screen / multi-window / floating-window resize: width shrinks substantially
  if (
    ultraSensitiveMode &&
    current.width < baseline.width * 0.78 &&
    baseline.width - current.width >= 100
  ) {
    return {
      action: 'VIOLATION',
      reason: 'SPLIT_SCREEN_INDICATION',
      violationType: 'SPLIT_SCREEN',
      keyboardOpen: false,
      shouldRecalibrateBaseline: false,
    };
  }

  // If viewport grew larger (e.g. browser address bar hid or fullscreen entered), safely expand baseline
  const grewLarger =
    !wasKeyboardOpen &&
    widthDelta <= KEYBOARD_WIDTH_TOLERANCE_PX &&
    current.height > baseline.height + 20;

  return {
    action: 'ALLOW',
    reason: 'NORMAL_RESIZE',
    violationType: null,
    keyboardOpen: wasKeyboardOpen,
    shouldRecalibrateBaseline: grewLarger,
  };
}

export type FocusLossTrigger =
  | 'blur'
  | 'visibility_hidden'
  | 'pagehide'
  | 'focus_poll'
  | 'pip';

export interface FocusLossEventInput {
  trigger: FocusLossTrigger;
  documentVisible: boolean;
  documentHasFocus: boolean;
  isMobile: boolean;
  activeElementTag: string | null;
  isContentEditable: boolean;
  keyboardOpen: boolean;
  msSinceKeyboardTransition: number;
  security: SecurityConfig;
  /** Elapsed ms since last user interaction (touch/pointer/key/scroll). Defaults to 0 (active). */
  msSinceLastInteraction?: number;
  /** Optional native Android WebView / Capacitor screen-off signal when available via feature detection. */
  nativeScreenOff?: boolean;
  /** True while STANSA internal "MUAT ULANG FORM" iframe reload is in progress. */
  isInternalIframeReload?: boolean;
}

export interface FocusLossDecision {
  action: 'ALLOW' | 'VIOLATION';
  violationType: ViolationType | null;
  reason: string;
  isScreenTimeout?: boolean;
}

export interface ScreenTimeoutVerificationInfo {
  status: 'UNKNOWN' | 'VERIFIED';
  message: string;
}

/**
 * Honest platform capability check for Screen Timeout setting.
 * Standard web browsers do NOT expose Android/OS Screen Timeout settings;
 * never claim verification when the platform API does not provide it.
 */
export function getScreenTimeoutVerificationStatus(): ScreenTimeoutVerificationInfo {
  if (typeof window !== 'undefined') {
    const nativeCap = (
      window as unknown as {
        __STANSA_NATIVE_CAPABILITIES__?: {
          screenTimeoutVerified?: boolean;
          screenTimeoutLabel?: string;
        };
      }
    ).__STANSA_NATIVE_CAPABILITIES__;

    if (nativeCap?.screenTimeoutVerified) {
      return {
        status: 'VERIFIED',
        message: nativeCap.screenTimeoutLabel
          ? `Pengaturan layar terdeteksi melalui aplikasi: ${nativeCap.screenTimeoutLabel}.`
          : 'Pengaturan layar terdeteksi melalui aplikasi perangkat.',
      };
    }
  }

  return {
    status: 'UNKNOWN',
    message:
      'Pengaturan Screen Timeout tidak dapat diverifikasi oleh browser ini. Pastikan Screen Off/Sleep diatur ke durasi paling lama.',
  };
}

/**
 * Prevents false FULLSCREEN_EXIT violations when fullscreen was released strictly
 * because the device screen turned off automatically (Screen Timeout / Auto Sleep).
 */
export function shouldAllowFullscreenExitAfterScreenOff(options: {
  lastAllowedScreenOffAtMs: number;
  nowMs: number;
  documentVisible: boolean;
  nativeScreenOff?: boolean;
}): boolean {
  const { lastAllowedScreenOffAtMs, nowMs, documentVisible, nativeScreenOff } =
    options;
  if (nativeScreenOff) return true;
  if (lastAllowedScreenOffAtMs <= 0) return false;
  if (!documentVisible) return true;
  return nowMs - lastAllowedScreenOffAtMs <= SCREEN_OFF_FULLSCREEN_GRACE_MS;
}

/**
 * Classifies browser-observable focus/visibility loss events with explicit event priority:
 *   1. Internal iframe reload ("MUAT ULANG FORM") -> ALLOW
 *   2. Screen Timeout / Automatic Screen Off (native signal OR extended idle auto-sleep on hide) -> ALLOW
 *   3. Keyboard / Google Form iframe focus (document.hasFocus() === true) -> ALLOW
 *   4. Active leave (Home / App Switch / Tab Switch) -> APP_SWITCH / TAB_SWITCH (VIOLATION)
 *   5. External overlay / floating app / PiP while page remains visible (!document.hasFocus()) -> EXTERNAL_OVERLAY (VIOLATION)
 */
export function classifyFocusLossEvent(
  input: FocusLossEventInput
): FocusLossDecision {
  const {
    trigger,
    documentVisible,
    documentHasFocus,
    isMobile,
    activeElementTag,
    isContentEditable,
    keyboardOpen,
    msSinceKeyboardTransition,
    security,
    msSinceLastInteraction = 0,
    nativeScreenOff = false,
    isInternalIframeReload = false,
  } = input;

  if (trigger === 'pip') {
    if (security.detectExternalOverlay || security.ultraSensitiveMode) {
      return {
        action: 'VIOLATION',
        violationType: 'EXTERNAL_OVERLAY',
        reason: 'Picture-in-Picture overlay detected',
      };
    }
    return {
      action: 'ALLOW',
      violationType: null,
      reason: 'External overlay detection disabled',
    };
  }

  if (trigger === 'visibility_hidden' || trigger === 'pagehide') {
    // Screen Off / Auto Sleep = ALLOW (never treat automatic screen timeout as cheating)
    const isLikelyAutoScreenOff =
      nativeScreenOff ||
      (Number.isFinite(msSinceLastInteraction) &&
        msSinceLastInteraction >= SCREEN_TIMEOUT_IDLE_MS);

    if (isLikelyAutoScreenOff) {
      return {
        action: 'ALLOW',
        violationType: null,
        reason: nativeScreenOff
          ? 'Automatic screen off reported by device lifecycle'
          : 'Automatic screen timeout / idle sleep detected',
        isScreenTimeout: true,
      };
    }

    if (security.detectTabSwitch || security.ultraSensitiveMode) {
      return {
        action: 'VIOLATION',
        violationType: isMobile ? 'APP_SWITCH' : 'TAB_SWITCH',
        reason:
          trigger === 'pagehide'
            ? 'Exam page hidden (pagehide)'
            : 'Exam page became hidden',
      };
    }
    if (security.detectExternalOverlay) {
      return {
        action: 'VIOLATION',
        violationType: 'EXTERNAL_OVERLAY',
        reason: 'Exam page lost visibility',
      };
    }
    return {
      action: 'ALLOW',
      violationType: null,
      reason: 'Visibility monitoring disabled',
    };
  }

  if (trigger === 'focus_poll') {
    if (isInternalIframeReload) {
      return {
        action: 'ALLOW',
        violationType: null,
        reason: 'Internal Google Form iframe reload in progress',
      };
    }
    if (nativeScreenOff) {
      return {
        action: 'ALLOW',
        violationType: null,
        reason: 'Automatic screen off reported by device lifecycle',
        isScreenTimeout: true,
      };
    }
    if (!documentVisible || documentHasFocus) {
      return {
        action: 'ALLOW',
        violationType: null,
        reason: 'Exam page retains focus',
      };
    }
    if (security.detectExternalOverlay || security.ultraSensitiveMode) {
      return {
        action: 'VIOLATION',
        violationType: 'EXTERNAL_OVERLAY',
        reason:
          'Browser lost focus while exam page remained visible (possible external or AI overlay)',
      };
    }
    return {
      action: 'ALLOW',
      violationType: null,
      reason: 'External overlay polling disabled',
    };
  }

  // trigger === 'blur'
  if (isInternalIframeReload) {
    return {
      action: 'ALLOW',
      violationType: null,
      reason: 'Internal Google Form iframe reload in progress',
    };
  }

  if (nativeScreenOff) {
    return {
      action: 'ALLOW',
      violationType: null,
      reason: 'Automatic screen off reported by device lifecycle',
      isScreenTimeout: true,
    };
  }

  if (!documentVisible) {
    return {
      action: 'ALLOW',
      violationType: null,
      reason: 'Handled by visibility/pagehide transition',
    };
  }

  const isEditableOrIframe = isEditableElementInfo(
    activeElementTag,
    isContentEditable
  );
  const recentKeyboardTransition =
    msSinceKeyboardTransition >= 0 &&
    msSinceKeyboardTransition <= KEYBOARD_TRANSITION_GRACE_MS;

  // Clicking into Google Form iframe or typing with Android virtual keyboard keeps OS focus
  // inside the browser window (document.hasFocus() === true). Always ALLOW.
  if (
    documentHasFocus &&
    (isEditableOrIframe || keyboardOpen || recentKeyboardTransition)
  ) {
    return {
      action: 'ALLOW',
      violationType: null,
      reason:
        activeElementTag?.toUpperCase() === 'IFRAME'
          ? 'Focus moved into embedded Google Form iframe'
          : 'Virtual keyboard or editable input interaction active',
    };
  }

  // Document still reports OS focus without leaving the window -> no external interruption
  if (documentHasFocus) {
    return {
      action: 'ALLOW',
      violationType: null,
      reason: 'Window retained focus',
    };
  }

  // Document remained visible BUT browser lost OS focus (!documentHasFocus):
  // strong observable indicator of external overlay, AI assistant overlay,
  // chat bubble, floating window, or window switch.
  if (security.detectExternalOverlay || security.ultraSensitiveMode) {
    return {
      action: 'VIOLATION',
      violationType: 'EXTERNAL_OVERLAY',
      reason:
        'External overlay or focus loss detected while exam page remained visible',
    };
  }

  if (security.detectTabSwitch) {
    return {
      action: 'VIOLATION',
      violationType: isMobile ? 'APP_SWITCH' : 'WINDOW_BLUR',
      reason: 'Exam window lost focus',
    };
  }

  return {
    action: 'ALLOW',
    violationType: null,
    reason: 'Focus loss monitoring disabled',
  };
}

export function shouldLockExamOnViolation(options: {
  violationCount: number;
  maxViolations: number;
  violationAction: ViolationAction;
  isMobile: boolean;
}): boolean {
  const { violationCount, maxViolations, violationAction, isMobile } = options;
  if (maxViolations <= 0 || violationCount < maxViolations) {
    return false;
  }
  // Mobile Strict Mode always locks at maxViolations.
  // On desktop, lock when action is 'lock' or 'end' (default is 'lock').
  if (isMobile) {
    return true;
  }
  return violationAction !== 'warn';
}

export function getEscalatingWarningContent(options: {
  violationCount: number;
  maxViolations: number;
  violationType: ViolationType;
}): EscalatingWarningContent {
  const { violationCount, maxViolations, violationType } = options;

  if (violationType === 'FULLSCREEN_EXIT') {
    return {
      title: 'ANDA KELUAR DARI MODE LAYAR PENUH',
      primaryMessage: 'Anda keluar dari mode layar penuh ujian.',
      secondaryMessage:
        violationCount === maxViolations - 1
          ? 'Peringatan terakhir akan menyebabkan ujian dikunci.'
          : 'Aktifkan kembali mode layar penuh untuk melanjutkan ujian.',
      isFullscreenExit: true,
    };
  }

  if (violationType === 'EXTERNAL_NAVIGATION') {
    const isPenultimate = violationCount === maxViolations - 1;
    return {
      title: 'PERINGATAN KEAMANAN',
      primaryMessage: 'AKSES EKSTERNAL TERDETEKSI',
      secondaryMessage:
        'Membuka akun, tautan, aplikasi, atau halaman eksternal tidak diperbolehkan selama ujian. Silakan tetap berada di STANSA-BRO SYSTEM.',
      warningFooter: isPenultimate
        ? 'Peringatan terakhir akan menyebabkan ujian dikunci.'
        : undefined,
      isFullscreenExit: false,
    };
  }

  if (
    violationType === 'EXTERNAL_OVERLAY' ||
    violationType === 'SPLIT_SCREEN'
  ) {
    const isPenultimate = violationCount === maxViolations - 1;
    const title =
      violationCount <= 1
        ? 'PERINGATAN 1'
        : violationCount === 2
          ? 'PERINGATAN 2'
          : `PERINGATAN ${violationCount}`;

    return {
      title,
      primaryMessage:
        violationType === 'SPLIT_SCREEN'
          ? 'Indikasi split-screen atau jendela mengambang terdeteksi.'
          : 'Aktivitas di luar halaman ujian terdeteksi.',
      secondaryMessage:
        'Jangan membuka overlay, asisten, atau aplikasi lain selama ujian berlangsung. Silakan kembali fokus ke halaman ujian.',
      warningFooter: isPenultimate
        ? 'Peringatan terakhir akan menyebabkan ujian dikunci.'
        : undefined,
      isFullscreenExit: false,
    };
  }

  const isLeaveEvent =
    violationType === 'APP_SWITCH' ||
    violationType === 'TAB_SWITCH' ||
    violationType === 'WINDOW_BLUR';

  if (isLeaveEvent) {
    if (violationCount <= 1) {
      return {
        title: 'PERINGATAN 1',
        primaryMessage: 'Anda meninggalkan halaman ujian.',
        secondaryMessage:
          'Jangan membuka aplikasi lain selama ujian berlangsung.',
        isFullscreenExit: false,
      };
    }

    const isPenultimate = violationCount === maxViolations - 1;

    if (violationCount === 2) {
      return {
        title: 'PERINGATAN 2',
        primaryMessage: 'Anda kembali meninggalkan halaman ujian.',
        secondaryMessage: 'Ini adalah peringatan kedua.',
        warningFooter: isPenultimate
          ? 'Peringatan terakhir akan menyebabkan ujian dikunci.'
          : undefined,
        isFullscreenExit: false,
      };
    }

    return {
      title: `PERINGATAN ${violationCount}`,
      primaryMessage: 'Anda kembali meninggalkan halaman ujian.',
      secondaryMessage:
        'Jangan membuka aplikasi atau tab lain selama ujian berlangsung.',
      warningFooter: isPenultimate
        ? 'Peringatan terakhir akan menyebabkan ujian dikunci.'
        : undefined,
      isFullscreenExit: false,
    };
  }

  return {
    title: `PERINGATAN ${Math.max(1, violationCount)}`,
    primaryMessage: 'Aktivitas tidak diperbolehkan.',
    secondaryMessage:
      violationCount === maxViolations - 1
        ? 'Peringatan terakhir akan menyebabkan ujian dikunci.'
        : 'Tetap fokus pada halaman ujian hingga selesai.',
    isFullscreenExit: false,
  };
}

export function createEmptyViolationHistory(
  examId: string = ''
): ViolationHistory {
  return {
    examId,
    count: 0,
    violationCount: 0,
    examStatus: 'ACTIVE',
    violations: [],
  };
}

export function appendViolationRecord(
  history: ViolationHistory,
  type: ViolationType,
  timestamp: number = Date.now(),
  options?: {
    examId?: string;
    reason?: string;
    lockExam?: boolean;
    source?: ViolationSource;
    severity?: ViolationSeverity;
  }
): ViolationHistory {
  const defaultMeta = getViolationMetadata(type);
  const nextRecord: ViolationRecord = {
    type,
    ...(options?.reason ? { reason: options.reason } : {}),
    timestamp,
    source: options?.source ?? defaultMeta.source,
    severity: options?.severity ?? defaultMeta.severity,
  };
  const nextViolations = [...history.violations, nextRecord];
  const nextCount = nextViolations.length;
  const nextStatus: ExamLockStatus =
    history.examStatus === 'LOCKED' || options?.lockExam ? 'LOCKED' : 'ACTIVE';

  return {
    examId: options?.examId ?? history.examId,
    count: nextCount,
    violationCount: nextCount,
    examStatus: nextStatus,
    violations: nextViolations,
  };
}

function normalizeTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return null;
}

export function parseViolationHistory(
  raw: string | null,
  examId: string = ''
): ViolationHistory {
  if (!raw) return createEmptyViolationHistory(examId);

  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return createEmptyViolationHistory(examId);
    }

    const record = parsed as Record<string, unknown>;
    const validRecords: ViolationRecord[] = [];

    if (Array.isArray(record.violations)) {
      for (const item of record.violations) {
        if (typeof item !== 'object' || item === null || Array.isArray(item)) {
          continue;
        }
        const entry = item as Record<string, unknown>;
        const timestamp = normalizeTimestamp(entry.timestamp);
        if (
          typeof entry.type === 'string' &&
          VALID_VIOLATION_TYPES.includes(entry.type as ViolationType) &&
          timestamp !== null
        ) {
          const validSource =
            entry.source === 'browser_signal' || entry.source === 'user_action'
              ? entry.source
              : undefined;
          const validSeverity =
            entry.severity === 'low' ||
            entry.severity === 'medium' ||
            entry.severity === 'high'
              ? entry.severity
              : undefined;

          validRecords.push({
            type: entry.type as ViolationType,
            ...(typeof entry.reason === 'string' && entry.reason.trim().length > 0
              ? { reason: entry.reason }
              : {}),
            timestamp,
            ...(validSource ? { source: validSource } : {}),
            ...(validSeverity ? { severity: validSeverity } : {}),
          });
        }
      }
    }

    const storedCount =
      typeof record.violationCount === 'number' &&
      Number.isFinite(record.violationCount)
        ? record.violationCount
        : typeof record.count === 'number' && Number.isFinite(record.count)
          ? record.count
          : 0;
    const resolvedCount = Math.max(validRecords.length, Math.max(0, Math.floor(storedCount)));
    const resolvedStatus: ExamLockStatus =
      record.examStatus === 'LOCKED' ? 'LOCKED' : 'ACTIVE';
    const resolvedExamId =
      typeof record.examId === 'string' && record.examId.trim().length > 0
        ? record.examId
        : examId;

    return {
      examId: resolvedExamId,
      count: resolvedCount,
      violationCount: resolvedCount,
      examStatus: resolvedStatus,
      violations: validRecords,
    };
  } catch {
    return createEmptyViolationHistory(examId);
  }
}

export function loadViolationHistory(examId: string): ViolationHistory {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return createEmptyViolationHistory(examId);
  }
  try {
    const raw = window.sessionStorage.getItem(getViolationStorageKey(examId));
    return parseViolationHistory(raw, examId);
  } catch {
    return createEmptyViolationHistory(examId);
  }
}

export interface NavigationTargetDecision {
  allowed: boolean;
  reason: string;
}

/**
 * Evaluates a navigation target URL (e.g. parent <a> link, window.open, or Android WebView
 * navigation interception) without making fake app-name guesses or touching cross-origin DOM.
 * Allows strictly the current STANSA origin and embedded Google Form paths.
 */
export function evaluateNavigationTarget(
  rawUrl: string | URL | null | undefined,
  currentOrigin: string
): NavigationTargetDecision {
  if (!rawUrl) {
    return { allowed: true, reason: 'Empty navigation target' };
  }

  const trimmed = String(rawUrl).trim();
  if (!trimmed || trimmed.startsWith('#')) {
    return { allowed: true, reason: 'In-page anchor' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, currentOrigin || 'https://stansa.local');
  } catch {
    return { allowed: false, reason: 'Malformed external navigation target' };
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== 'http:' && protocol !== 'https:') {
    return {
      allowed: false,
      reason: `External scheme navigation blocked (${protocol})`,
    };
  }

  if (currentOrigin && parsed.origin === currentOrigin) {
    return { allowed: true, reason: 'Same STANSA exam origin' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    (host === 'docs.google.com' && /^\/forms\/.+/.test(parsed.pathname)) ||
    (host === 'forms.gle' && parsed.pathname.length > 1)
  ) {
    return { allowed: true, reason: 'Embedded Google Form exam URL' };
  }

  return {
    allowed: false,
    reason: `External navigation blocked (${host})`,
  };
}

export type NativeAndroidLifecycleEventType =
  | 'APP_SWITCH'
  | 'HOME'
  | 'RECENT_APPS'
  | 'MULTI_WINDOW'
  | 'SPLIT_SCREEN'
  | 'EXTERNAL_BROWSER'
  | 'EXTERNAL_INTENT'
  | 'EXTERNAL_OVERLAY'
  | 'SCREEN_OFF'
  | 'SCREEN_ON';

/**
 * Maps official Android Activity / WebView lifecycle events (when running inside
 * an Android APK / WebView wrapper) into STANSA's unified security decisions.
 * Never fabricates app/package detection on standard web browsers.
 */
export function classifyNativeLifecycleEvent(
  eventType: string | null | undefined,
  security: SecurityConfig
): FocusLossDecision {
  const normalized = String(eventType ?? '').trim().toUpperCase();

  if (normalized === 'SCREEN_OFF' || normalized === 'SCREEN_ON') {
    return {
      action: 'ALLOW',
      violationType: null,
      reason:
        normalized === 'SCREEN_OFF'
          ? 'Automatic screen off reported by Android lifecycle'
          : 'Screen turned back on',
      isScreenTimeout: normalized === 'SCREEN_OFF',
    };
  }

  if (
    normalized === 'HOME' ||
    normalized === 'RECENT_APPS' ||
    normalized === 'APP_SWITCH'
  ) {
    if (security.detectTabSwitch || security.ultraSensitiveMode) {
      return {
        action: 'VIOLATION',
        violationType: 'APP_SWITCH',
        reason: `Android lifecycle event detected (${normalized})`,
      };
    }
    return {
      action: 'ALLOW',
      violationType: null,
      reason: 'App switch detection disabled',
    };
  }

  if (normalized === 'MULTI_WINDOW' || normalized === 'SPLIT_SCREEN') {
    if (security.ultraSensitiveMode) {
      return {
        action: 'VIOLATION',
        violationType: 'SPLIT_SCREEN',
        reason: `Android multi-window lifecycle event detected (${normalized})`,
      };
    }
    return {
      action: 'ALLOW',
      violationType: null,
      reason: 'Split-screen detection disabled',
    };
  }

  if (normalized === 'EXTERNAL_BROWSER' || normalized === 'EXTERNAL_INTENT') {
    if (
      security.detectTabSwitch ||
      security.detectExternalOverlay ||
      security.ultraSensitiveMode
    ) {
      return {
        action: 'VIOLATION',
        violationType: 'EXTERNAL_NAVIGATION',
        reason: `External browser or intent intercepted (${normalized})`,
      };
    }
    return {
      action: 'ALLOW',
      violationType: null,
      reason: 'External navigation monitoring disabled',
    };
  }

  if (normalized === 'EXTERNAL_OVERLAY') {
    if (security.detectExternalOverlay || security.ultraSensitiveMode) {
      return {
        action: 'VIOLATION',
        violationType: 'EXTERNAL_OVERLAY',
        reason: 'Window focus lost to external overlay (Android lifecycle)',
      };
    }
    return {
      action: 'ALLOW',
      violationType: null,
      reason: 'External overlay detection disabled',
    };
  }

  return {
    action: 'ALLOW',
    violationType: null,
    reason: 'Unknown native lifecycle event ignored',
  };
}

export function saveViolationHistory(
  examId: string,
  history: ViolationHistory
): boolean {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return false;
  }
  try {
    const payload: ViolationHistory = {
      ...history,
      examId,
      count: history.count,
      violationCount: history.count,
    };
    window.sessionStorage.setItem(
      getViolationStorageKey(examId),
      JSON.stringify(payload)
    );
    return true;
  } catch {
    return false;
  }
}
