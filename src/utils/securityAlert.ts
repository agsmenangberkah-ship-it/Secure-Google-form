// Centralized Security Alert Feedback (Audio + Vibration + Cooldown Deduplication)
//
// Autoplay-safe: AudioContext is primed on user interaction (e.g. MULAI UJIAN click / first tap)
// and every audio/vibration call is feature-detected and wrapped safely so unsupported devices,
// muted browsers, or strict autoplay policies NEVER throw errors or crash the exam.

export const SECURITY_ALERT_COOLDOWN_MS = 2500;
export const WARNING_VIBRATION_PATTERN: readonly number[] = [200, 100, 200];

export interface SecurityAlertState {
  lastAlertAtMs: number;
  alertCount: number;
}

export interface SecurityAlertCooldownResult {
  allowAlert: boolean;
  nextState: SecurityAlertState;
}

export interface TriggerSecurityWarningOptions {
  alertState: SecurityAlertState;
  nowMs?: number;
  cooldownMs?: number;
  playSound?: () => boolean;
  vibrate?: () => boolean;
  showVisualWarning?: () => void;
}

export interface TriggerSecurityWarningResult {
  triggered: boolean;
  soundPlayed: boolean;
  vibrated: boolean;
  nextState: SecurityAlertState;
}

interface NativeAlertBridge {
  playWarningSound?: () => void;
  vibrate?: (pattern: number[]) => void;
}

let sharedAudioContext: AudioContext | null = null;

function getNativeAlertBridge(): NativeAlertBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (
    window as unknown as { __STANSA_NATIVE_ALERT__?: NativeAlertBridge }
  ).__STANSA_NATIVE_ALERT__;
  return bridge && typeof bridge === 'object' ? bridge : null;
}

function getAudioContextConstructor(): (new () => AudioContext) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

/**
 * Pure cooldown evaluator ensuring one security incident triggers strictly
 * 1 visual warning + 1 short sound + 1 short vibration (never continuous or stacked).
 */
export function evaluateSecurityAlertCooldown(
  state: SecurityAlertState,
  nowMs: number,
  cooldownMs: number = SECURITY_ALERT_COOLDOWN_MS
): SecurityAlertCooldownResult {
  if (
    state.lastAlertAtMs > 0 &&
    nowMs - state.lastAlertAtMs < cooldownMs
  ) {
    return {
      allowAlert: false,
      nextState: state,
    };
  }

  return {
    allowAlert: true,
    nextState: {
      lastAlertAtMs: nowMs,
      alertCount: state.alertCount + 1,
    },
  };
}

/**
 * Must be called safely on a user gesture (e.g. MULAI UJIAN click, first tap/key)
 * so Web Audio is unlocked under browser autoplay policies before any incident occurs.
 */
export function primeSecurityAudio(): boolean {
  try {
    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) return false;

    if (!sharedAudioContext) {
      sharedAudioContext = new AudioCtx();
    }

    if (sharedAudioContext.state === 'suspended') {
      void sharedAudioContext.resume().catch(() => {
        // Autoplay policy blocked resume — remain completely silent and crash-free
      });
    }

    return true;
  } catch {
    return false;
  }
}

/**
 * Plays a short, clear, non-intrusive two-tone warning beep (~360ms total).
 * Uses optional native Android WebView bridge when present, otherwise Web Audio API.
 * Never throws or crashes if blocked by autoplay policy or unsupported.
 */
export function playWarningSound(): boolean {
  const nativeBridge = getNativeAlertBridge();
  if (nativeBridge && typeof nativeBridge.playWarningSound === 'function') {
    try {
      nativeBridge.playWarningSound();
      return true;
    } catch {
      // Fallback to Web Audio API below
    }
  }

  try {
    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) return false;

    if (!sharedAudioContext) {
      sharedAudioContext = new AudioCtx();
    }

    const ctx = sharedAudioContext;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // Blocked by autoplay policy — safely degrade to visual + vibration
      });
    }

    if (ctx.state === 'closed') {
      sharedAudioContext = new AudioCtx();
    }

    const activeCtx = sharedAudioContext;
    const now = activeCtx.currentTime;

    const scheduleTone = (startOffsetSec: number, frequencyHz: number, durationSec: number) => {
      const oscillator = activeCtx.createOscillator();
      const gainNode = activeCtx.createGain();

      oscillator.type = 'triangle';
      oscillator.frequency.setValueAtTime(frequencyHz, now + startOffsetSec);

      gainNode.gain.setValueAtTime(0.0001, now + startOffsetSec);
      gainNode.gain.exponentialRampToValueAtTime(0.18, now + startOffsetSec + 0.015);
      gainNode.gain.exponentialRampToValueAtTime(
        0.0001,
        now + startOffsetSec + durationSec
      );

      oscillator.connect(gainNode);
      gainNode.connect(activeCtx.destination);

      oscillator.start(now + startOffsetSec);
      oscillator.stop(now + startOffsetSec + durationSec + 0.02);
    };

    // Short crisp 2-pulse alert: beep (140ms) -> pause (80ms) -> beep (140ms)
    scheduleTone(0, 880, 0.14);
    scheduleTone(0.22, 660, 0.14);
    return true;
  } catch {
    return false;
  }
}

/**
 * Triggers a short double vibration ([200ms vibrate, 100ms pause, 200ms vibrate])
 * using native Android WebView bridge if present, or standard navigator.vibrate().
 * Feature-detected and crash-free on devices/browsers without Vibration API.
 */
export function triggerWarningVibration(
  pattern: readonly number[] = WARNING_VIBRATION_PATTERN
): boolean {
  const mutablePattern = [...pattern];

  const nativeBridge = getNativeAlertBridge();
  if (nativeBridge && typeof nativeBridge.vibrate === 'function') {
    try {
      nativeBridge.vibrate(mutablePattern);
      return true;
    } catch {
      // Fallback to Web Vibration API below
    }
  }

  try {
    if (
      typeof navigator !== 'undefined' &&
      'vibrate' in navigator &&
      typeof navigator.vibrate === 'function'
    ) {
      return Boolean(navigator.vibrate(mutablePattern));
    }
  } catch {
    // Ignore restricted/unsupported vibration contexts
  }

  return false;
}

/**
 * Single centralized security warning coordinator:
 * Handles deduplication cooldown + warning sound + short vibration + visual warning callback.
 */
export function triggerSecurityWarning(
  options: TriggerSecurityWarningOptions
): TriggerSecurityWarningResult {
  const {
    alertState,
    nowMs = Date.now(),
    cooldownMs = SECURITY_ALERT_COOLDOWN_MS,
    playSound = playWarningSound,
    vibrate = () => triggerWarningVibration(WARNING_VIBRATION_PATTERN),
    showVisualWarning,
  } = options;

  const cooldown = evaluateSecurityAlertCooldown(alertState, nowMs, cooldownMs);
  if (!cooldown.allowAlert) {
    return {
      triggered: false,
      soundPlayed: false,
      vibrated: false,
      nextState: cooldown.nextState,
    };
  }

  const soundPlayed = playSound();
  const vibrated = vibrate();
  showVisualWarning?.();

  return {
    triggered: true,
    soundPlayed,
    vibrated,
    nextState: cooldown.nextState,
  };
}
