import { useEffect, useRef, type MutableRefObject } from 'react';
import {
  GLOBAL_SECURITY_POLICY,
  resolveEffectiveSecurityConfig,
  type ExamConfig,
} from '../utils/examConfig';
import { isDocumentFullscreen, saveTabSwitchEvent } from '../utils/examMode';
import {
  EXIT_EVENT_COOLDOWN_MS,
  FOCUS_POLL_INTERVAL_MS,
  IDLE_BLUR_SETTLE_DELAY_MS,
  SCREEN_TIMEOUT_IDLE_MS,
  VIOLATION_DEBOUNCE_MS,
  classifyFocusLossEvent,
  classifyNativeLifecycleEvent,
  evaluateIncidentCorrelation,
  evaluateNavigationTarget,
  evaluateSecurityKeydown,
  evaluateViewportTransition,
  hasAnyActiveSecurity,
  isViolationTypeEnabled,
  logSecurityDebug,
  shouldAllowFullscreenExitAfterScreenOff,
  type IncidentCorrelationState,
  type ViolationEventInput,
  type ViolationType,
  type ViewportDimensions,
} from '../utils/examSecurity';
import { primeSecurityAudio } from '../utils/securityAlert';

// Google Form is cross-origin.
// Parent page cannot access or modify the iframe DOM.
// Security controls apply to the STANSA wrapper/browser-level events
// that are available to the page.
//
// Browser-based security is deterrence and detection only.
// Websites cannot block OS Home/Recent Apps buttons, OS screenshots,
// screen recording, external devices, or read Android app/package names
// of external overlays. External overlay monitoring uses only genuine
// browser-observable focus, visibility, fullscreen, PiP, and viewport signals.

interface UseExamSecurityOptions {
  config: ExamConfig;
  isExamStarted: boolean;
  isMobile: boolean;
  isLocked?: boolean;
  /** Timestamp ref (ms) until which internal Google Form iframe reload is guarded as ALLOW */
  internalReloadGuardUntilRef?: MutableRefObject<number>;
  onViolation: (input: ViolationEventInput) => void;
  onReturnFromLeave?: (type: ViolationType) => void;
  onFullscreenChange?: (active: boolean) => void;
}

const BLUR_SETTLE_DELAY_MS = 80;

function readNativeScreenOffFlag(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as unknown as { __STANSA_SCREEN_OFF__?: boolean })
      .__STANSA_SCREEN_OFF__
  );
}

function readCurrentViewportDimensions(): ViewportDimensions {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  const width =
    vv && Number.isFinite(vv.width) && vv.width > 0
      ? Math.round(vv.width)
      : window.innerWidth;
  const height =
    vv && Number.isFinite(vv.height) && vv.height > 0
      ? Math.round(vv.height)
      : window.innerHeight;
  const scale =
    vv && typeof vv.scale === 'number' && Number.isFinite(vv.scale) && vv.scale > 0
      ? vv.scale
      : 1;
  const devicePixelRatio =
    typeof window.devicePixelRatio === 'number' &&
    Number.isFinite(window.devicePixelRatio) &&
    window.devicePixelRatio > 0
      ? window.devicePixelRatio
      : 1;

  return {
    width,
    height,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    scale,
    devicePixelRatio,
    outerWidth: window.outerWidth,
    outerHeight: window.outerHeight,
    screenAvailWidth: window.screen?.availWidth,
    screenAvailHeight: window.screen?.availHeight,
  };
}

function getActiveElementMeta(): {
  tagName: string | null;
  isContentEditable: boolean;
} {
  const active = document.activeElement as HTMLElement | null;
  return {
    tagName: active?.tagName ?? null,
    isContentEditable: Boolean(active?.isContentEditable),
  };
}

export function useExamSecurity({
  config,
  isExamStarted,
  isMobile,
  isLocked = false,
  internalReloadGuardUntilRef,
  onViolation,
  onReturnFromLeave,
  onFullscreenChange,
}: UseExamSecurityOptions): void {
  const onViolationRef = useRef(onViolation);
  const onReturnFromLeaveRef = useRef(onReturnFromLeave);
  const onFullscreenChangeRef = useRef(onFullscreenChange);
  const correlationRef = useRef<IncidentCorrelationState>({
    lastExitEventAtMs: 0,
    lastViolation: { type: null, timestamp: 0 },
  });
  const leftPageRef = useRef<boolean>(false);
  const pendingReturnTypeRef = useRef<ViolationType | null>(null);
  const wasFullscreenRef = useRef<boolean>(isDocumentFullscreen());
  const keyboardOpenRef = useRef<boolean>(false);
  const lastKeyboardTransitionAtRef = useRef<number>(0);
  const lastUserInteractionAtRef = useRef<number>(Date.now());
  const nativeScreenOffRef = useRef<boolean>(false);
  const lastAllowedScreenOffAtRef = useRef<number>(0);
  const audioPrimedRef = useRef<boolean>(false);
  const baselineViewportRef = useRef<ViewportDimensions | null>(null);
  const hadWindowFocusRef = useRef<boolean>(true);

  useEffect(() => {
    onViolationRef.current = onViolation;
  }, [onViolation]);

  useEffect(() => {
    onReturnFromLeaveRef.current = onReturnFromLeave;
  }, [onReturnFromLeave]);

  useEffect(() => {
    onFullscreenChangeRef.current = onFullscreenChange;
  }, [onFullscreenChange]);

  const { examId, security } = config;
  const {
    fullscreen,
    blockCopy,
    blockPaste,
    blockCut,
    blockContextMenu,
    blockSelection,
    detectTabSwitch,
    detectFullscreenExit,
    timer,
    ultraSensitiveMode,
    detectExternalOverlay,
  } = security;

  useEffect(() => {
    // Security only runs after YA, MULAI UJIAN and stops once exam is LOCKED
    if (!isExamStarted || isLocked) return;

    // Always merge exam link config with current Global Security Policy at runtime
    // so BOTH legacy/old exam links and new exam links run the latest Security Engine.
    const activeSecurityConfig = resolveEffectiveSecurityConfig(
      {
        fullscreen,
        blockCopy,
        blockPaste,
        blockCut,
        blockContextMenu,
        blockSelection,
        detectTabSwitch,
        detectFullscreenExit,
        timer,
        ultraSensitiveMode,
        detectExternalOverlay,
      },
      GLOBAL_SECURITY_POLICY
    );

    const anySecurityActive = hasAnyActiveSecurity(activeSecurityConfig);
    const focusMonitorEnabled = Boolean(
      activeSecurityConfig.detectTabSwitch ||
        activeSecurityConfig.detectVisibilityChange ||
        activeSecurityConfig.detectFocusLoss ||
        activeSecurityConfig.detectExternalOverlay ||
        activeSecurityConfig.ultraSensitiveMode
    );
    const overlayMonitorEnabled = Boolean(
      activeSecurityConfig.detectExternalOverlay ||
        activeSecurityConfig.ultraSensitiveMode
    );

    logSecurityDebug('Security Engine: ACTIVE');
    logSecurityDebug('Global Policy: ACTIVE');
    logSecurityDebug('Effective Config Loaded:', activeSecurityConfig);

    wasFullscreenRef.current = isDocumentFullscreen();
    baselineViewportRef.current = readCurrentViewportDimensions();
    keyboardOpenRef.current = false;
    lastUserInteractionAtRef.current = Date.now();
    nativeScreenOffRef.current = readNativeScreenOffFlag();
    lastAllowedScreenOffAtRef.current = 0;
    hadWindowFocusRef.current =
      typeof document.hasFocus === 'function' ? document.hasFocus() : true;

    let pendingBlurTimer: number | null = null;
    let focusPollInterval: number | null = null;

    const isInternalReloadActive = () =>
      Boolean(
        internalReloadGuardUntilRef &&
          Date.now() <= internalReloadGuardUntilRef.current
      );

    const markUserInteraction = () => {
      lastUserInteractionAtRef.current = Date.now();
    };

    const markUserGestureAndPrimeAudio = () => {
      lastUserInteractionAtRef.current = Date.now();
      if (!audioPrimedRef.current) {
        audioPrimedRef.current = primeSecurityAudio();
      }
    };

    const handleNativeScreenOff = () => {
      nativeScreenOffRef.current = true;
      lastAllowedScreenOffAtRef.current = Date.now();
      logSecurityDebug('Native screen-off signal received: ALLOWED');
    };

    const handleNativeScreenOn = () => {
      nativeScreenOffRef.current = false;
      lastUserInteractionAtRef.current = Date.now();
      logSecurityDebug('Native screen-on signal received');
    };

    const clearPendingBlur = () => {
      if (pendingBlurTimer !== null) {
        window.clearTimeout(pendingBlurTimer);
        pendingBlurTimer = null;
      }
    };

    /**
     * Single Violation Coordinator:
     * Priority order: visibilitychange -> pagehide -> blur / focus_poll / pip -> fullscreenchange -> split_screen.
     * - Exit/focus/overlay/fullscreen/split-screen events share a single 2000ms cooldown
     *   so one Home / Recent Apps / External Overlay / Fullscreen Exit incident firing
     *   blur + visibilitychange + pagehide + fullscreenchange counts strictly as +1.
     * - Action events (COPY, PASTE, CUT, etc.) use a 1000ms same-type debounce
     *   so keydown + clipboard event counts strictly as +1.
     */
    const registerViolation = ({ type, reason }: ViolationEventInput) => {
      if (!isExamStarted || isLocked) return;
      if (!isViolationTypeEnabled(type, activeSecurityConfig)) return;

      const now = Date.now();
      const correlation = evaluateIncidentCorrelation(
        correlationRef.current,
        type,
        now,
        {
          exitCooldownMs: EXIT_EVENT_COOLDOWN_MS,
          debounceMs: VIOLATION_DEBOUNCE_MS,
        }
      );

      if (!correlation.allowRecord) {
        logSecurityDebug(`Duplicate suppressed for incident: ${type}`);
        return;
      }

      correlationRef.current = correlation.nextState;
      logSecurityDebug(`Incident: ${type}`);
      logSecurityDebug('Violation registered: YES', { type, reason });
      onViolationRef.current({ type, reason });
    };

    const handleCopy = (event: ClipboardEvent) => {
      if (!isExamStarted || !activeSecurityConfig.blockCopy) return;
      event.preventDefault();
      event.stopPropagation();
      registerViolation({ type: 'COPY', reason: 'Copy action blocked' });
    };

    const handlePaste = (event: ClipboardEvent) => {
      if (!isExamStarted || !activeSecurityConfig.blockPaste) return;
      event.preventDefault();
      event.stopPropagation();
      registerViolation({ type: 'PASTE', reason: 'Paste action blocked' });
    };

    const handleCut = (event: ClipboardEvent) => {
      if (!isExamStarted || !activeSecurityConfig.blockCut) return;
      event.preventDefault();
      event.stopPropagation();
      registerViolation({ type: 'CUT', reason: 'Cut action blocked' });
    };

    const handleBeforeInput = (event: InputEvent) => {
      if (!isExamStarted || !activeSecurityConfig.blockPaste) return;
      if (
        event.inputType === 'insertFromPaste' ||
        event.inputType === 'insertFromPasteAsQuotation'
      ) {
        event.preventDefault();
        event.stopPropagation();
        registerViolation({ type: 'PASTE', reason: 'Paste input blocked' });
      }
    };

    const handleContextMenu = (event: MouseEvent) => {
      if (!isExamStarted || !activeSecurityConfig.blockContextMenu) return;
      event.preventDefault();
      event.stopPropagation();
      registerViolation({
        type: 'CONTEXT_MENU',
        reason: 'Context menu blocked',
      });
    };

    const handleSelectStart = (event: Event) => {
      if (!isExamStarted || !activeSecurityConfig.blockSelection) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'IFRAME' ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isExamStarted || !anySecurityActive) return;

      const decision = evaluateSecurityKeydown(event, activeSecurityConfig);
      if (!decision.block) return;

      event.preventDefault();
      event.stopPropagation();

      if (decision.violationType) {
        registerViolation({
          type: decision.violationType,
          reason: `Blocked shortcut: ${event.key}`,
        });
      }
    };

    // Android virtual keyboard & split-screen viewport monitor
    // Virtual keyboard open/close -> ALLOW (zero warning, zero violation)
    // Portrait <-> Landscape rotation -> ALLOW + recalibrate baseline
    // Horizontal / non-keyboard split-screen -> SPLIT_SCREEN violation (when ultraSensitiveMode enabled)
    const handleViewportChange = () => {
      if (!isExamStarted || isLocked) return;

      const current = readCurrentViewportDimensions();
      const baseline = baselineViewportRef.current ?? current;
      const activeMeta = getActiveElementMeta();

      const decision = evaluateViewportTransition({
        baseline,
        current,
        documentVisible: document.visibilityState === 'visible',
        documentHasFocus:
          typeof document.hasFocus === 'function' ? document.hasFocus() : true,
        isMobile,
        activeElementTag: activeMeta.tagName,
        isContentEditable: activeMeta.isContentEditable,
        wasKeyboardOpen: keyboardOpenRef.current,
        ultraSensitiveMode: activeSecurityConfig.ultraSensitiveMode,
      });

      keyboardOpenRef.current = decision.keyboardOpen;

      if (
        decision.reason === 'KEYBOARD_OPEN' ||
        decision.reason === 'KEYBOARD_CLOSE'
      ) {
        lastKeyboardTransitionAtRef.current = Date.now();
        lastUserInteractionAtRef.current = Date.now();
        logSecurityDebug(`Keyboard detected: ALLOWED (${decision.reason})`);
      } else if (decision.reason === 'ZOOM_CHANGE') {
        lastUserInteractionAtRef.current = Date.now();
        logSecurityDebug('Zoom detected: ALLOWED', {
          scale: current.scale,
          dpr: current.devicePixelRatio,
        });
      }

      if (decision.shouldRecalibrateBaseline) {
        baselineViewportRef.current = current;
      }

      if (decision.action === 'VIOLATION' && decision.violationType) {
        logSecurityDebug('Event: SUSPICIOUS_VIEWPORT_CHANGE', current);
        registerViolation({
          type: decision.violationType,
          reason: 'Split-screen or multi-window resize indication detected',
        });
      }
    };

    const handleOrientationChange = () => {
      keyboardOpenRef.current = false;
      window.setTimeout(() => {
        baselineViewportRef.current = readCurrentViewportDimensions();
      }, 250);
    };

    // Priority 1: visibilitychange (distinguishes Screen Timeout / Auto Sleep from App/Tab Switch)
    const handleVisibilityChange = () => {
      if (!isExamStarted || !focusMonitorEnabled) return;

      if (document.visibilityState === 'hidden') {
        logSecurityDebug('Event: DOCUMENT_HIDDEN');
        clearPendingBlur();
        hadWindowFocusRef.current = false;
        const now = Date.now();
        const activeMeta = getActiveElementMeta();
        const decision = classifyFocusLossEvent({
          trigger: 'visibility_hidden',
          documentVisible: false,
          documentHasFocus: false,
          isMobile,
          activeElementTag: activeMeta.tagName,
          isContentEditable: activeMeta.isContentEditable,
          keyboardOpen: keyboardOpenRef.current,
          msSinceKeyboardTransition: now - lastKeyboardTransitionAtRef.current,
          msSinceLastInteraction: now - lastUserInteractionAtRef.current,
          nativeScreenOff:
            nativeScreenOffRef.current || readNativeScreenOffFlag(),
          isInternalIframeReload: isInternalReloadActive(),
          security: activeSecurityConfig,
        });

        if (decision.action === 'ALLOW' && decision.isScreenTimeout) {
          lastAllowedScreenOffAtRef.current = now;
          logSecurityDebug(
            `Screen timeout / auto sleep allowed: ${decision.reason}`
          );
        } else if (decision.action === 'VIOLATION' && decision.violationType) {
          leftPageRef.current = true;
          pendingReturnTypeRef.current = decision.violationType;
          saveTabSwitchEvent(examId);
          registerViolation({
            type: decision.violationType,
            reason: decision.reason,
          });
        }
      } else if (document.visibilityState === 'visible') {
        nativeScreenOffRef.current = false;
        lastUserInteractionAtRef.current = Date.now();
        hadWindowFocusRef.current =
          typeof document.hasFocus === 'function' ? document.hasFocus() : true;
        if (leftPageRef.current) {
          const returnType =
            pendingReturnTypeRef.current ??
            (isMobile ? 'APP_SWITCH' : 'TAB_SWITCH');
          leftPageRef.current = false;
          pendingReturnTypeRef.current = null;
          onReturnFromLeaveRef.current?.(returnType);
        }
      }
    };

    // Priority 2: pagehide / pageshow (mobile BFCache & browser background transitions)
    const handlePageHide = () => {
      if (!isExamStarted || !focusMonitorEnabled) return;
      logSecurityDebug('Event: PAGE_HIDDEN');
      clearPendingBlur();
      hadWindowFocusRef.current = false;
      const now = Date.now();
      const activeMeta = getActiveElementMeta();
      const decision = classifyFocusLossEvent({
        trigger: 'pagehide',
        documentVisible: false,
        documentHasFocus: false,
        isMobile,
        activeElementTag: activeMeta.tagName,
        isContentEditable: activeMeta.isContentEditable,
        keyboardOpen: keyboardOpenRef.current,
        msSinceKeyboardTransition: now - lastKeyboardTransitionAtRef.current,
        msSinceLastInteraction: now - lastUserInteractionAtRef.current,
        nativeScreenOff:
          nativeScreenOffRef.current || readNativeScreenOffFlag(),
        isInternalIframeReload: isInternalReloadActive(),
        security: activeSecurityConfig,
      });

      if (decision.action === 'ALLOW' && decision.isScreenTimeout) {
        lastAllowedScreenOffAtRef.current = now;
        logSecurityDebug(
          `Screen timeout / auto sleep allowed on pagehide: ${decision.reason}`
        );
      } else if (decision.action === 'VIOLATION' && decision.violationType) {
        leftPageRef.current = true;
        pendingReturnTypeRef.current = decision.violationType;
        saveTabSwitchEvent(examId);
        registerViolation({
          type: decision.violationType,
          reason: decision.reason,
        });
      }
    };

    const handlePageShow = () => {
      if (!isExamStarted || !focusMonitorEnabled) return;
      nativeScreenOffRef.current = false;
      lastUserInteractionAtRef.current = Date.now();
      hadWindowFocusRef.current =
        typeof document.hasFocus === 'function' ? document.hasFocus() : true;
      if (leftPageRef.current && document.visibilityState === 'visible') {
        const returnType =
          pendingReturnTypeRef.current ??
          (isMobile ? 'APP_SWITCH' : 'TAB_SWITCH');
        leftPageRef.current = false;
        pendingReturnTypeRef.current = null;
        onReturnFromLeaveRef.current?.(returnType);
      }
    };

    // Priority 3: window blur / focus
    // Flow: WINDOW BLUR -> CHECK INTERNAL IFRAME RELOAD, KEYBOARD & IFRAME FOCUS (document.hasFocus())
    //   YES (internal reload / typing / Android keyboard / clicking inside Google Form) => ALLOW
    //   NO  (!document.hasFocus() while visible: external overlay / AI assistant / chat bubble / floating window) => EXTERNAL_OVERLAY
    const handleWindowBlur = () => {
      if (!isExamStarted || !focusMonitorEnabled) return;
      if (document.visibilityState === 'hidden') return;
      logSecurityDebug('Event: WINDOW_BLUR');

      clearPendingBlur();
      const settleDelayMs =
        Date.now() - lastUserInteractionAtRef.current >= SCREEN_TIMEOUT_IDLE_MS
          ? IDLE_BLUR_SETTLE_DELAY_MS
          : BLUR_SETTLE_DELAY_MS;
      pendingBlurTimer = window.setTimeout(() => {
        pendingBlurTimer = null;
        if (document.visibilityState === 'hidden') return;

        const now = Date.now();
        const activeMeta = getActiveElementMeta();
        const hasFocus =
          typeof document.hasFocus === 'function' ? document.hasFocus() : false;

        const decision = classifyFocusLossEvent({
          trigger: 'blur',
          documentVisible: true,
          documentHasFocus: hasFocus,
          isMobile,
          activeElementTag: activeMeta.tagName,
          isContentEditable: activeMeta.isContentEditable,
          keyboardOpen: keyboardOpenRef.current,
          msSinceKeyboardTransition: now - lastKeyboardTransitionAtRef.current,
          msSinceLastInteraction: now - lastUserInteractionAtRef.current,
          nativeScreenOff:
            nativeScreenOffRef.current || readNativeScreenOffFlag(),
          isInternalIframeReload: isInternalReloadActive(),
          security: activeSecurityConfig,
        });

        if (decision.action === 'ALLOW') {
          logSecurityDebug(`Window blur allowed: ${decision.reason}`);
        } else if (decision.violationType) {
          hadWindowFocusRef.current = false;
          leftPageRef.current = true;
          pendingReturnTypeRef.current = decision.violationType;
          registerViolation({
            type: decision.violationType,
            reason: decision.reason,
          });
        }
      }, settleDelayMs);
    };

    const handleWindowFocus = () => {
      clearPendingBlur();
      nativeScreenOffRef.current = false;
      hadWindowFocusRef.current = true;
      if (leftPageRef.current && document.visibilityState === 'visible') {
        const returnType =
          pendingReturnTypeRef.current ??
          (overlayMonitorEnabled
            ? 'EXTERNAL_OVERLAY'
            : isMobile
              ? 'APP_SWITCH'
              : 'WINDOW_BLUR');
        leftPageRef.current = false;
        pendingReturnTypeRef.current = null;
        onReturnFromLeaveRef.current?.(returnType);
      }
    };

    // Picture-in-Picture attempt listener (best-effort browser signal)
    const handleEnterPiP = () => {
      if (!isExamStarted || !overlayMonitorEnabled) return;
      const activeMeta = getActiveElementMeta();
      const decision = classifyFocusLossEvent({
        trigger: 'pip',
        documentVisible: document.visibilityState === 'visible',
        documentHasFocus:
          typeof document.hasFocus === 'function' ? document.hasFocus() : true,
        isMobile,
        activeElementTag: activeMeta.tagName,
        isContentEditable: activeMeta.isContentEditable,
        keyboardOpen: keyboardOpenRef.current,
        msSinceKeyboardTransition:
          Date.now() - lastKeyboardTransitionAtRef.current,
        security: activeSecurityConfig,
      });

      if (decision.action === 'VIOLATION' && decision.violationType) {
        registerViolation({
          type: decision.violationType,
          reason: decision.reason,
        });
      }
    };

    // Priority 4: fullscreenchange (deduplicated with exit cooldown against Home/visibilitychange/overlay)
    const handleFullscreenChange = () => {
      const active = isDocumentFullscreen();
      onFullscreenChangeRef.current?.(active);

      if (active) {
        wasFullscreenRef.current = true;
        // Recalibrate baseline viewport once fullscreen finishes settling
        window.setTimeout(() => {
          if (!keyboardOpenRef.current) {
            baselineViewportRef.current = readCurrentViewportDimensions();
          }
        }, 200);
      } else if (wasFullscreenRef.current) {
        wasFullscreenRef.current = false;
        const allowDueToScreenOff = shouldAllowFullscreenExitAfterScreenOff({
          lastAllowedScreenOffAtMs: lastAllowedScreenOffAtRef.current,
          nowMs: Date.now(),
          documentVisible: document.visibilityState === 'visible',
          nativeScreenOff:
            nativeScreenOffRef.current || readNativeScreenOffFlag(),
        });

        if (allowDueToScreenOff) {
          logSecurityDebug(
            'Fullscreen exit caused by automatic screen timeout: ALLOWED'
          );
          return;
        }

        logSecurityDebug('Event: FULLSCREEN_EXIT');
        if (
          activeSecurityConfig.fullscreen &&
          activeSecurityConfig.detectFullscreenExit
        ) {
          registerViolation({
            type: 'FULLSCREEN_EXIT',
            reason: 'Fullscreen mode exited',
          });
        }
      }
    };

    // External navigation interception (parent links, window.open popups, and optional native Android WebView bridge).
    // Strictly obeys Same-Origin Policy: NEVER accesses iframe.contentWindow.document and NEVER overlays the iframe.
    const handleExternalLinkClick = (event: MouseEvent) => {
      if (!isExamStarted || isLocked || !focusMonitorEnabled) return;
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute('href');
      const decision = evaluateNavigationTarget(href, window.location.origin);
      if (!decision.allowed) {
        event.preventDefault();
        event.stopPropagation();
        logSecurityDebug('Event: EXTERNAL_NAVIGATION (anchor blocked)', href);
        registerViolation({
          type: 'EXTERNAL_NAVIGATION',
          reason: decision.reason,
        });
      }
    };

    const handleNativeExternalNavigation = (event: Event) => {
      if (!isExamStarted || isLocked || !focusMonitorEnabled) return;
      const detail = (
        event as CustomEvent<{ url?: string; reason?: string; blocked?: boolean }>
      ).detail;
      const url = detail?.url;
      const decision = url
        ? evaluateNavigationTarget(url, window.location.origin)
        : {
            allowed: false,
            reason:
              detail?.reason ??
              'External navigation or account switch intercepted by device WebView',
          };

      if (!decision.allowed || detail?.blocked) {
        logSecurityDebug('Event: EXTERNAL_NAVIGATION (native WebView)', detail);
        registerViolation({
          type: 'EXTERNAL_NAVIGATION',
          reason: detail?.reason ?? decision.reason,
        });
      }
    };

    const handleNativeSecurityEvent = (event: Event) => {
      if (!isExamStarted || isLocked) return;
      const detail = (
        event as CustomEvent<{ type?: string; reason?: string }>
      ).detail;
      const decision = classifyNativeLifecycleEvent(
        detail?.type,
        activeSecurityConfig
      );
      if (decision.isScreenTimeout) {
        nativeScreenOffRef.current = true;
        lastAllowedScreenOffAtRef.current = Date.now();
        logSecurityDebug('Native lifecycle SCREEN_OFF: ALLOWED');
        return;
      }
      if (String(detail?.type ?? '').trim().toUpperCase() === 'SCREEN_ON') {
        nativeScreenOffRef.current = false;
        lastUserInteractionAtRef.current = Date.now();
        return;
      }
      if (decision.action === 'VIOLATION' && decision.violationType) {
        logSecurityDebug('Event: NATIVE_ANDROID_LIFECYCLE', detail);
        registerViolation({
          type: decision.violationType,
          reason: detail?.reason ?? decision.reason,
        });
      }
    };

    const originalWindowOpen = window.open;
    let windowOpenGuarded = false;
    if (focusMonitorEnabled && typeof originalWindowOpen === 'function') {
      try {
        window.open = ((
          url?: string | URL,
          target?: string,
          features?: string
        ) => {
          const decision = evaluateNavigationTarget(url, window.location.origin);
          if (!decision.allowed) {
            logSecurityDebug('Event: EXTERNAL_NAVIGATION (window.open blocked)', url);
            registerViolation({
              type: 'EXTERNAL_NAVIGATION',
              reason: decision.reason,
            });
            return null;
          }
          return originalWindowOpen.call(window, url, target, features);
        }) as typeof window.open;
        windowOpenGuarded = true;
      } catch {
        // Ignore read-only window.open environments safely
      }
    }

    // Passive user-activity, autoplay-safe audio priming & optional Android WebView/Capacitor listeners
    window.addEventListener('pointerdown', markUserGestureAndPrimeAudio, { passive: true });
    window.addEventListener('pointermove', markUserInteraction, { passive: true });
    window.addEventListener('touchstart', markUserGestureAndPrimeAudio, { passive: true });
    window.addEventListener('touchmove', markUserInteraction, { passive: true });
    window.addEventListener('mousedown', markUserGestureAndPrimeAudio, { passive: true });
    window.addEventListener('keydown', markUserGestureAndPrimeAudio, { passive: true });
    window.addEventListener('wheel', markUserInteraction, { passive: true });
    window.addEventListener('scroll', markUserInteraction, { passive: true });
    window.addEventListener('stansa:screen-off', handleNativeScreenOff);
    window.addEventListener('stansa:screen-on', handleNativeScreenOn);
    window.addEventListener(
      'stansa:external-navigation',
      handleNativeExternalNavigation
    );
    window.addEventListener(
      'stansa:native-security-event',
      handleNativeSecurityEvent
    );
    if (focusMonitorEnabled) {
      document.addEventListener('click', handleExternalLinkClick, true);
    }

    // Attach listeners once (strictly using merged Global Security Policy config)
    if (activeSecurityConfig.blockCopy) {
      document.addEventListener('copy', handleCopy, true);
    }
    if (activeSecurityConfig.blockPaste) {
      document.addEventListener('paste', handlePaste, true);
      document.addEventListener('beforeinput', handleBeforeInput, true);
    }
    if (activeSecurityConfig.blockCut) {
      document.addEventListener('cut', handleCut, true);
    }
    if (activeSecurityConfig.blockContextMenu) {
      document.addEventListener('contextmenu', handleContextMenu, true);
    }
    if (activeSecurityConfig.blockSelection) {
      document.addEventListener('selectstart', handleSelectStart, true);
    }
    if (anySecurityActive) {
      document.addEventListener('keydown', handleKeyDown, true);
    }
    if (focusMonitorEnabled) {
      document.addEventListener('visibilitychange', handleVisibilityChange);
      window.addEventListener('pagehide', handlePageHide);
      window.addEventListener('pageshow', handlePageShow);
      window.addEventListener('blur', handleWindowBlur);
      window.addEventListener('focus', handleWindowFocus);
    }
    if (overlayMonitorEnabled) {
      document.addEventListener('enterpictureinpicture', handleEnterPiP, true);
      window.addEventListener('resize', handleViewportChange);
      window.addEventListener('orientationchange', handleOrientationChange);
      window.visualViewport?.addEventListener('resize', handleViewportChange);

      // Lightweight OS-focus monitor: catches external / AI overlays that steal focus
      // while student focus was already inside the cross-origin Google Form iframe
      // (where Chrome Android may not fire a second window.blur on the parent window).
      // Virtual keyboards keep document.hasFocus() === true, so typing is never flagged.
      focusPollInterval = window.setInterval(() => {
        if (!isExamStarted || isLocked) return;
        if (document.visibilityState !== 'visible') return;
        if (typeof document.hasFocus !== 'function') return;

        const currentlyFocused = document.hasFocus();
        if (hadWindowFocusRef.current && !currentlyFocused) {
          hadWindowFocusRef.current = false;
          const now = Date.now();
          const activeMeta = getActiveElementMeta();
          const decision = classifyFocusLossEvent({
            trigger: 'focus_poll',
            documentVisible: true,
            documentHasFocus: false,
            isMobile,
            activeElementTag: activeMeta.tagName,
            isContentEditable: activeMeta.isContentEditable,
            keyboardOpen: keyboardOpenRef.current,
            msSinceKeyboardTransition: now - lastKeyboardTransitionAtRef.current,
            msSinceLastInteraction: now - lastUserInteractionAtRef.current,
            nativeScreenOff:
              nativeScreenOffRef.current || readNativeScreenOffFlag(),
            isInternalIframeReload: isInternalReloadActive(),
            security: activeSecurityConfig,
          });

          if (decision.action === 'VIOLATION' && decision.violationType) {
            leftPageRef.current = true;
            pendingReturnTypeRef.current = decision.violationType;
            registerViolation({
              type: decision.violationType,
              reason: decision.reason,
            });
          }
        } else if (!hadWindowFocusRef.current && currentlyFocused) {
          hadWindowFocusRef.current = true;
          if (leftPageRef.current) {
            const returnType =
              pendingReturnTypeRef.current ?? 'EXTERNAL_OVERLAY';
            leftPageRef.current = false;
            pendingReturnTypeRef.current = null;
            onReturnFromLeaveRef.current?.(returnType);
          }
        }
      }, FOCUS_POLL_INTERVAL_MS);
    }
    if (activeSecurityConfig.fullscreen) {
      document.addEventListener('fullscreenchange', handleFullscreenChange);
      document.addEventListener(
        'webkitfullscreenchange',
        handleFullscreenChange
      );
    }

    return () => {
      clearPendingBlur();
      if (focusPollInterval !== null) {
        window.clearInterval(focusPollInterval);
        focusPollInterval = null;
      }
      if (windowOpenGuarded) {
        try {
          window.open = originalWindowOpen;
        } catch {
          // Ignore restore failure
        }
      }
      window.removeEventListener('pointerdown', markUserGestureAndPrimeAudio);
      window.removeEventListener('pointermove', markUserInteraction);
      window.removeEventListener('touchstart', markUserGestureAndPrimeAudio);
      window.removeEventListener('touchmove', markUserInteraction);
      window.removeEventListener('mousedown', markUserGestureAndPrimeAudio);
      window.removeEventListener('keydown', markUserGestureAndPrimeAudio);
      window.removeEventListener('wheel', markUserInteraction);
      window.removeEventListener('scroll', markUserInteraction);
      window.removeEventListener('stansa:screen-off', handleNativeScreenOff);
      window.removeEventListener('stansa:screen-on', handleNativeScreenOn);
      window.removeEventListener(
        'stansa:external-navigation',
        handleNativeExternalNavigation
      );
      window.removeEventListener(
        'stansa:native-security-event',
        handleNativeSecurityEvent
      );
      if (focusMonitorEnabled) {
        document.removeEventListener('click', handleExternalLinkClick, true);
      }
      if (activeSecurityConfig.blockCopy) {
        document.removeEventListener('copy', handleCopy, true);
      }
      if (activeSecurityConfig.blockPaste) {
        document.removeEventListener('paste', handlePaste, true);
        document.removeEventListener('beforeinput', handleBeforeInput, true);
      }
      if (activeSecurityConfig.blockCut) {
        document.removeEventListener('cut', handleCut, true);
      }
      if (activeSecurityConfig.blockContextMenu) {
        document.removeEventListener('contextmenu', handleContextMenu, true);
      }
      if (activeSecurityConfig.blockSelection) {
        document.removeEventListener('selectstart', handleSelectStart, true);
      }
      if (anySecurityActive) {
        document.removeEventListener('keydown', handleKeyDown, true);
      }
      if (focusMonitorEnabled) {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        window.removeEventListener('pagehide', handlePageHide);
        window.removeEventListener('pageshow', handlePageShow);
        window.removeEventListener('blur', handleWindowBlur);
        window.removeEventListener('focus', handleWindowFocus);
      }
      if (overlayMonitorEnabled) {
        document.removeEventListener(
          'enterpictureinpicture',
          handleEnterPiP,
          true
        );
        window.removeEventListener('resize', handleViewportChange);
        window.removeEventListener('orientationchange', handleOrientationChange);
        window.visualViewport?.removeEventListener(
          'resize',
          handleViewportChange
        );
      }
      if (activeSecurityConfig.fullscreen) {
        document.removeEventListener('fullscreenchange', handleFullscreenChange);
        document.removeEventListener(
          'webkitfullscreenchange',
          handleFullscreenChange
        );
      }
    };
  }, [
    isExamStarted,
    isMobile,
    isLocked,
    examId,
    fullscreen,
    blockCopy,
    blockPaste,
    blockCut,
    blockContextMenu,
    blockSelection,
    detectTabSwitch,
    detectFullscreenExit,
    timer,
    ultraSensitiveMode,
    detectExternalOverlay,
  ]);
}
