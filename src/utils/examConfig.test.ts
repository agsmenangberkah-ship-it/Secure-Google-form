import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLASSES_BY_LEVEL,
  DEFAULT_SECURITY_CONFIG,
  GLOBAL_SECURITY_POLICY,
  buildSecureExamLink,
  createExamPayload,
  decodeExamConfig,
  encodeExamConfig,
  isStudentEntryComplete,
  isValidGoogleFormUrl,
  resolveEffectiveSecurityConfig,
  slugifyFileName,
  toGoogleFormEmbedUrl,
  validateExamForm,
  validateStudentEntry,
  type ExamConfig,
  type ExamFormInput,
} from './examConfig';
import {
  WELCOME_COUNTDOWN_SECONDS,
  getNextCountdownValue,
  verifyAdminCredentials,
} from './adminAuth';
import {
  createTabSwitchRecord,
  parseTabSwitchRecord,
  resolveActiveExamOverlay,
} from './examMode';
import {
  GOOGLE_FORM_IFRAME_FORBIDDEN_SANDBOX_TOKENS,
  GOOGLE_FORM_IFRAME_SANDBOX,
  IFRAME_LOAD_TIMEOUT_MS,
  SCREEN_TIMEOUT_IDLE_MS,
  VIOLATION_LABELS,
  appendViolationRecord,
  classifyFocusLossEvent,
  classifyNativeLifecycleEvent,
  createEmptyViolationHistory,
  evaluateIncidentCorrelation,
  evaluateNavigationTarget,
  evaluateSecurityKeydown,
  evaluateViewportTransition,
  getEscalatingWarningContent,
  getScreenTimeoutVerificationStatus,
  getViolationMetadata,
  getViolationStorageKey,
  hasAnyActiveSecurity,
  isExitViolationType,
  isMobileDevice,
  isSafeGoogleFormIframeSandbox,
  isViolationTypeEnabled,
  parseViolationHistory,
  shouldAllowFullscreenExitAfterScreenOff,
  shouldDebounceViolation,
  shouldLockExamOnViolation,
  shouldSuppressExitEvent,
  type IncidentCorrelationState,
} from './examSecurity';
import {
  SECURITY_ALERT_COOLDOWN_MS,
  WARNING_VIBRATION_PATTERN,
  evaluateSecurityAlertCooldown,
  triggerSecurityWarning,
  type SecurityAlertState,
} from './securityAlert';
import { createStudentSession, parseStudentSession } from './studentSession';
import {
  canShowExitButton,
  evaluateNextTimerWarning,
  formatTimeRemaining,
  getTimerVisualStatus,
  getTimerWarningContent,
  isValidExamDuration,
  resolveExamControlStatus,
} from './examTimer';

const validFormInput: ExamFormInput = {
  examName: 'PAS Informatika Semester 1',
  level: 'IX',
  classes: ['IX A', 'IX B', 'IX C'],
  googleFormUrl: 'https://docs.google.com/forms/d/e/1FAIpQLSeDemoForm123456/viewform',
  durationMinutes: 90,
  security: { ...DEFAULT_SECURITY_CONFIG },
  maxViolations: 3,
  violationAction: 'lock',
};

test('isValidGoogleFormUrl accepts standard Google Form URLs and rejects invalid URLs', () => {
  assert.equal(
    isValidGoogleFormUrl('https://docs.google.com/forms/d/e/1FAIpQLSeDemo/viewform'),
    true
  );
  assert.equal(
    isValidGoogleFormUrl('https://docs.google.com/forms/d/1AbCdEfGh/viewform?usp=sf_link'),
    true
  );
  assert.equal(isValidGoogleFormUrl('https://forms.gle/abc123XYZ'), true);

  assert.equal(isValidGoogleFormUrl(''), false);
  assert.equal(isValidGoogleFormUrl('https://example.com/forms/123'), false);
  assert.equal(isValidGoogleFormUrl('https://docs.google.com/spreadsheets/d/123'), false);
  assert.equal(isValidGoogleFormUrl('javascript:alert(1)'), false);
  assert.equal(isValidGoogleFormUrl('not-a-url'), false);
});

test('validateExamForm reports exact error messages for missing or out-of-range fields', () => {
  const emptyErrors = validateExamForm({
    ...validFormInput,
    examName: '   ',
    level: '',
    classes: [],
    googleFormUrl: '',
    durationMinutes: 4,
  });

  assert.equal(emptyErrors.examName, 'Nama ujian wajib diisi.');
  assert.equal(emptyErrors.level, 'Silakan pilih tingkat.');
  assert.equal(emptyErrors.classes, 'Pilih minimal satu kelas.');
  assert.equal(emptyErrors.googleFormUrl, 'Link Google Form wajib diisi.');
  assert.equal(emptyErrors.durationMinutes, 'Durasi minimal 5 menit.');

  const invalidUrlAndMaxDuration = validateExamForm({
    ...validFormInput,
    googleFormUrl: 'https://google.com',
    durationMinutes: 301,
  });

  assert.equal(
    invalidUrlAndMaxDuration.googleFormUrl,
    'Link tidak dikenali sebagai Google Form. Silakan periksa kembali.'
  );
  assert.equal(invalidUrlAndMaxDuration.durationMinutes, 'Durasi maksimal 300 menit.');

  const validErrors = validateExamForm(validFormInput);
  assert.deepEqual(validErrors, {});
});

test('encodeExamConfig and decodeExamConfig perform lossless URL-safe Base64URL round-trip', () => {
  const sample: ExamConfig = {
    examId: 'stansa-ab12cd34ef',
    examName: 'PTS Bahasa Sunda & Informatika — Kelas IX',
    level: 'IX',
    classes: ['IX A', 'IX B', 'IX C'],
    googleFormUrl: 'https://docs.google.com/forms/d/e/1FAIpQLSeDemo/viewform',
    durationMinutes: 90,
    security: { ...DEFAULT_SECURITY_CONFIG, blockCut: false },
    maxViolations: 3,
    violationAction: 'lock',
  };

  const encoded = encodeExamConfig(sample);
  assert.match(encoded, /^[A-Za-z0-9_-]+$/);
  assert.equal(encoded.includes('+'), false);
  assert.equal(encoded.includes('/'), false);
  assert.equal(encoded.includes('='), false);

  const decoded = decodeExamConfig(encoded);
  assert.deepEqual(decoded, sample);
});

test('decodeExamConfig returns null for malformed or tampered payloads', () => {
  assert.equal(decodeExamConfig(''), null);
  assert.equal(decodeExamConfig('not-valid-base64!!!'), null);
  assert.equal(decodeExamConfig('e30'), null); // "{}" missing required fields
});

test('createExamPayload builds dynamic origin link without hardcoding domains', () => {
  const result = createExamPayload(
    validFormInput,
    'https://secure.smpn1tjssmd.sch.id/'
  );

  assert.ok(result.config.examId.startsWith('stansa-'));
  assert.equal(
    result.secureLink,
    `https://secure.smpn1tjssmd.sch.id/exam/${result.encodedConfig}`
  );
  assert.equal(
    buildSecureExamLink('abc123', 'https://secure.smpn1tjssmd.sch.id'),
    'https://secure.smpn1tjssmd.sch.id/exam/abc123'
  );
  assert.deepEqual(decodeExamConfig(result.encodedConfig), result.config);
});

test('slugifyFileName produces clean ASCII filenames', () => {
  assert.equal(slugifyFileName('PAS Informatika Semester 1'), 'pas-informatika-semester-1');
  assert.equal(slugifyFileName('   '), 'ujian');
});

test('CLASSES_BY_LEVEL provides classes A through K for VII, VIII, and IX', () => {
  const suffixes = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'];
  for (const level of ['VII', 'VIII', 'IX'] as const) {
    assert.deepEqual(
      CLASSES_BY_LEVEL[level],
      suffixes.map((letter) => `${level} ${letter}`)
    );
  }
});

test('validateStudentEntry & isStudentEntryComplete enforce Nama, NIS/NISN, Kelas with trim and class allowlist', () => {
  const allowedClasses = ['IX A', 'IX B', 'IX C'];

  // Empty & whitespace-only inputs are rejected
  assert.equal(
    isStudentEntryComplete({ fullName: '', studentId: '', selectedClass: '' }, allowedClasses),
    false
  );
  assert.equal(
    isStudentEntryComplete({ fullName: '   ', studentId: '   ', selectedClass: 'IX A' }, allowedClasses),
    false
  );
  // Name only -> disabled
  assert.equal(
    isStudentEntryComplete({ fullName: 'Andri Ganda Saputra', studentId: '', selectedClass: '' }, allowedClasses),
    false
  );
  // Name + NIS without Class -> disabled
  assert.equal(
    isStudentEntryComplete({ fullName: 'Andri Ganda Saputra', studentId: '123456789', selectedClass: '' }, allowedClasses),
    false
  );
  // Class outside link config -> rejected
  const outsideClassErrors = validateStudentEntry(
    { fullName: 'Andri Ganda Saputra', studentId: '123456789', selectedClass: 'IX D' },
    allowedClasses
  );
  assert.equal(outsideClassErrors.selectedClass, 'Kelas wajib diisi.');
  assert.equal(
    isStudentEntryComplete(
      { fullName: 'Andri Ganda Saputra', studentId: '123456789', selectedClass: 'IX D' },
      allowedClasses
    ),
    false
  );

  // All 3 valid -> enabled
  assert.deepEqual(
    validateStudentEntry(
      { fullName: 'Andri Ganda Saputra', studentId: '123456789', selectedClass: 'IX A' },
      allowedClasses
    ),
    {}
  );
  assert.equal(
    isStudentEntryComplete(
      { fullName: 'Andri Ganda Saputra', studentId: '123456789', selectedClass: 'IX A' },
      allowedClasses
    ),
    true
  );

  // Missing field messages
  const missingErrors = validateStudentEntry(
    { fullName: '  ', studentId: '  ', selectedClass: '' },
    allowedClasses
  );
  assert.equal(missingErrors.fullName, 'Nama Lengkap wajib diisi.');
  assert.equal(missingErrors.studentId, 'NIS/NISN/NO-PESERTA wajib diisi.');
  assert.equal(missingErrors.selectedClass, 'Kelas wajib diisi.');
});

test('toGoogleFormEmbedUrl appends embedded=true for Google Form viewform links', () => {
  assert.equal(
    toGoogleFormEmbedUrl('https://docs.google.com/forms/d/e/1FAIpQLSeDemo/viewform'),
    'https://docs.google.com/forms/d/e/1FAIpQLSeDemo/viewform?embedded=true'
  );
  assert.equal(
    toGoogleFormEmbedUrl('https://docs.google.com/forms/d/e/1FAIpQLSeDemo/viewform?embedded=true'),
    'https://docs.google.com/forms/d/e/1FAIpQLSeDemo/viewform?embedded=true'
  );
  assert.equal(
    toGoogleFormEmbedUrl('https://forms.gle/abc123XYZ'),
    'https://forms.gle/abc123XYZ'
  );
});

test('studentSession creates and validates temporary sessionStorage payload safely', () => {
  const allowedClasses = ['IX A', 'IX B', 'IX C'];
  const session = createStudentSession(
    'stansa-abc123',
    { fullName: '  Andri Ganda Saputra  ', studentId: ' 123456789 ', selectedClass: 'IX A' },
    '2026-11-24T01:00:00.000Z'
  );
  assert.deepEqual(session, {
    examId: 'stansa-abc123',
    studentName: 'Andri Ganda Saputra',
    studentId: '123456789',
    studentClass: 'IX A',
    startedAt: '2026-11-24T01:00:00.000Z',
  });

  const serialized = JSON.stringify(session);
  assert.deepEqual(parseStudentSession(serialized, 'stansa-abc123', allowedClasses), session);
  assert.equal(parseStudentSession(serialized, 'stansa-other', allowedClasses), null);
  assert.equal(parseStudentSession(serialized, 'stansa-abc123', ['IX D']), null);
  assert.equal(parseStudentSession('not-json', 'stansa-abc123', allowedClasses), null);
});

test('examMode tabSwitchRecord creates and validates sessionStorage structure', () => {
  const record = createTabSwitchRecord('2026-11-24T04:30:00.000Z');
  assert.deepEqual(record, {
    tabSwitchDetected: true,
    lastDetectedAt: '2026-11-24T04:30:00.000Z',
  });
  assert.deepEqual(parseTabSwitchRecord(JSON.stringify(record)), record);
  assert.equal(parseTabSwitchRecord(null), null);
  assert.equal(parseTabSwitchRecord('{"tabSwitchDetected":false}'), null);
  assert.equal(parseTabSwitchRecord('invalid-json'), null);
});

test('resolveActiveExamOverlay prioritizes fullscreen exit, fullscreen failed, tab switch, and back warning cleanly', () => {
  assert.equal(
    resolveActiveExamOverlay({
      fullscreenFailed: false,
      fullscreenExited: false,
      tabSwitchWarning: false,
      backNavigationWarning: false,
    }),
    null
  );
  assert.equal(
    resolveActiveExamOverlay({
      fullscreenFailed: true,
      fullscreenExited: true,
      tabSwitchWarning: true,
      backNavigationWarning: true,
    }),
    'fullscreen-exited'
  );
  assert.equal(
    resolveActiveExamOverlay({
      fullscreenFailed: true,
      fullscreenExited: false,
      tabSwitchWarning: true,
      backNavigationWarning: false,
    }),
    'fullscreen-failed'
  );
  assert.equal(
    resolveActiveExamOverlay({
      fullscreenFailed: false,
      fullscreenExited: false,
      tabSwitchWarning: true,
      backNavigationWarning: true,
    }),
    'tab-switch'
  );
  assert.equal(
    resolveActiveExamOverlay({
      fullscreenFailed: false,
      fullscreenExited: false,
      tabSwitchWarning: false,
      backNavigationWarning: true,
    }),
    'back-navigation'
  );
});

test('examSecurity respects per-flag configuration including all-off mode', () => {
  const allOff = {
    fullscreen: false,
    blockCopy: false,
    blockPaste: false,
    blockCut: false,
    blockContextMenu: false,
    blockSelection: false,
    detectTabSwitch: false,
    detectFullscreenExit: false,
    timer: false,
    ultraSensitiveMode: false,
    detectExternalOverlay: false,
  };

  assert.equal(hasAnyActiveSecurity(allOff), false);
  assert.equal(isViolationTypeEnabled('COPY', allOff), false);
  assert.equal(isViolationTypeEnabled('PASTE', allOff), false);
  assert.equal(isViolationTypeEnabled('CUT', allOff), false);
  assert.equal(isViolationTypeEnabled('CONTEXT_MENU', allOff), false);
  assert.equal(isViolationTypeEnabled('TAB_SWITCH', allOff), false);
  assert.equal(isViolationTypeEnabled('WINDOW_BLUR', allOff), false);
  assert.equal(isViolationTypeEnabled('FULLSCREEN_EXIT', allOff), false);

  // fullscreen=false disables FULLSCREEN_EXIT even if detectFullscreenExit=true
  assert.equal(
    isViolationTypeEnabled('FULLSCREEN_EXIT', {
      ...allOff,
      fullscreen: false,
      detectFullscreenExit: true,
    }),
    false
  );

  // Default all-on enables all checks including DEVTOOLS_ATTEMPT and PRINT_ATTEMPT
  assert.equal(hasAnyActiveSecurity(DEFAULT_SECURITY_CONFIG), true);
  assert.equal(isViolationTypeEnabled('COPY', DEFAULT_SECURITY_CONFIG), true);
  assert.equal(isViolationTypeEnabled('FULLSCREEN_EXIT', DEFAULT_SECURITY_CONFIG), true);
  assert.equal(isViolationTypeEnabled('WINDOW_BLUR', DEFAULT_SECURITY_CONFIG), true);
  assert.equal(isViolationTypeEnabled('DEVTOOLS_ATTEMPT', DEFAULT_SECURITY_CONFIG), true);
  assert.equal(isViolationTypeEnabled('PRINT_ATTEMPT', DEFAULT_SECURITY_CONFIG), true);
  assert.equal(isViolationTypeEnabled('DEVTOOLS_ATTEMPT', allOff), false);
  assert.equal(isViolationTypeEnabled('PRINT_ATTEMPT', allOff), false);
});

test('evaluateSecurityKeydown selectively blocks shortcuts while preserving normal typing and respecting config', () => {
  const allOff = {
    fullscreen: false,
    blockCopy: false,
    blockPaste: false,
    blockCut: false,
    blockContextMenu: false,
    blockSelection: false,
    detectTabSwitch: false,
    detectFullscreenExit: false,
    timer: false,
    ultraSensitiveMode: false,
    detectExternalOverlay: false,
  };

  // Clipboard & selection shortcuts
  assert.deepEqual(
    evaluateSecurityKeydown({ key: 'c', ctrlKey: true, metaKey: false, shiftKey: false }, DEFAULT_SECURITY_CONFIG),
    { block: true, violationType: 'COPY' }
  );
  assert.deepEqual(
    evaluateSecurityKeydown({ key: 'v', ctrlKey: false, metaKey: true, shiftKey: false }, DEFAULT_SECURITY_CONFIG),
    { block: true, violationType: 'PASTE' }
  );
  assert.deepEqual(
    evaluateSecurityKeydown({ key: 'x', ctrlKey: true, metaKey: false, shiftKey: false }, DEFAULT_SECURITY_CONFIG),
    { block: true, violationType: 'CUT' }
  );
  assert.deepEqual(
    evaluateSecurityKeydown({ key: 'a', ctrlKey: true, metaKey: false, shiftKey: false }, DEFAULT_SECURITY_CONFIG),
    { block: true, violationType: 'TEXT_SELECTION' }
  );

  // DevTools, View Source, Print, Save shortcuts
  assert.deepEqual(
    evaluateSecurityKeydown({ key: 'F12', ctrlKey: false, metaKey: false, shiftKey: false }, DEFAULT_SECURITY_CONFIG),
    { block: true, violationType: 'DEVTOOLS_ATTEMPT' }
  );
  assert.deepEqual(
    evaluateSecurityKeydown({ key: 'I', ctrlKey: true, metaKey: false, shiftKey: true }, DEFAULT_SECURITY_CONFIG),
    { block: true, violationType: 'DEVTOOLS_ATTEMPT' }
  );
  assert.deepEqual(
    evaluateSecurityKeydown({ key: 'J', ctrlKey: true, metaKey: false, shiftKey: true }, DEFAULT_SECURITY_CONFIG),
    { block: true, violationType: 'DEVTOOLS_ATTEMPT' }
  );
  assert.deepEqual(
    evaluateSecurityKeydown({ key: 'C', ctrlKey: true, metaKey: false, shiftKey: true }, DEFAULT_SECURITY_CONFIG),
    { block: true, violationType: 'DEVTOOLS_ATTEMPT' }
  );
  assert.deepEqual(
    evaluateSecurityKeydown({ key: 'u', ctrlKey: true, metaKey: false, shiftKey: false }, DEFAULT_SECURITY_CONFIG),
    { block: true, violationType: 'DEVTOOLS_ATTEMPT' }
  );
  assert.deepEqual(
    evaluateSecurityKeydown({ key: 'p', ctrlKey: true, metaKey: false, shiftKey: false }, DEFAULT_SECURITY_CONFIG),
    { block: true, violationType: 'PRINT_ATTEMPT' }
  );
  assert.deepEqual(
    evaluateSecurityKeydown({ key: 's', ctrlKey: true, metaKey: false, shiftKey: false }, DEFAULT_SECURITY_CONFIG),
    { block: true, violationType: null }
  );

  // Normal typing & navigation keys are NEVER blocked
  for (const key of ['a', 'C', 'Backspace', 'Enter', ' ', 'ArrowDown', 'Tab']) {
    assert.deepEqual(
      evaluateSecurityKeydown({ key, ctrlKey: false, metaKey: false, shiftKey: key === 'C' }, DEFAULT_SECURITY_CONFIG),
      { block: false, violationType: null }
    );
  }

  // Per-flag disable respected (e.g. blockCopy: false allows Ctrl+C)
  assert.deepEqual(
    evaluateSecurityKeydown(
      { key: 'c', ctrlKey: true, metaKey: false, shiftKey: false },
      { ...DEFAULT_SECURITY_CONFIG, blockCopy: false }
    ),
    { block: false, violationType: null }
  );
  assert.deepEqual(
    evaluateSecurityKeydown(
      { key: 'v', ctrlKey: true, metaKey: false, shiftKey: false },
      { ...DEFAULT_SECURITY_CONFIG, blockPaste: false }
    ),
    { block: false, violationType: null }
  );

  // All security OFF allows everything including F12 & Ctrl+C
  assert.deepEqual(
    evaluateSecurityKeydown({ key: 'F12', ctrlKey: false, metaKey: false, shiftKey: false }, allOff),
    { block: false, violationType: null }
  );
  assert.deepEqual(
    evaluateSecurityKeydown({ key: 'c', ctrlKey: true, metaKey: false, shiftKey: false }, allOff),
    { block: false, violationType: null }
  );
});

test('examSecurity deduplication prevents duplicate same-type violations within 1000ms (e.g. keydown + copy)', () => {
  assert.equal(shouldDebounceViolation({ type: null, timestamp: 0 }, 'COPY', 5000), false);
  // Same type within 1000ms -> ignored
  assert.equal(shouldDebounceViolation({ type: 'COPY', timestamp: 5000 }, 'COPY', 5050), true);
  assert.equal(shouldDebounceViolation({ type: 'COPY', timestamp: 5000 }, 'COPY', 5999), true);
  // Same type at or after 1000ms -> allowed
  assert.equal(shouldDebounceViolation({ type: 'COPY', timestamp: 5000 }, 'COPY', 6000), false);
  // Different violation type -> NOT suppressed
  assert.equal(
    shouldDebounceViolation({ type: 'COPY', timestamp: 5000 }, 'DEVTOOLS_ATTEMPT', 5200),
    false
  );
});

test('examSecurity violation history stores count, violationCount, examStatus, and parses sessionStorage cleanly', () => {
  assert.equal(
    getViolationStorageKey('stansa-123'),
    'stansa_secure_violation_stansa-123'
  );

  const h0 = createEmptyViolationHistory('stansa-123');
  const h1 = appendViolationRecord(h0, 'APP_SWITCH', 1730000000000, {
    examId: 'stansa-123',
    reason: 'Exam page became hidden',
  });
  const h2 = appendViolationRecord(h1, 'DEVTOOLS_ATTEMPT', 1730000005000, {
    examId: 'stansa-123',
    lockExam: true,
  });

  assert.equal(h2.count, 2);
  assert.equal(h2.violationCount, 2);
  assert.equal(h2.examStatus, 'LOCKED');
  assert.deepEqual(h2.violations, [
    {
      type: 'APP_SWITCH',
      reason: 'Exam page became hidden',
      timestamp: 1730000000000,
      source: 'browser_signal',
      severity: 'high',
    },
    {
      type: 'DEVTOOLS_ATTEMPT',
      timestamp: 1730000005000,
      source: 'user_action',
      severity: 'high',
    },
  ]);

  assert.deepEqual(parseViolationHistory(JSON.stringify(h2), 'stansa-123'), h2);

  // Backward compatibility with legacy ISO timestamps
  const legacyParsed = parseViolationHistory(
    JSON.stringify({
      violationCount: 1,
      violations: [{ type: 'COPY', timestamp: '2026-11-24T05:00:00.000Z' }],
    }),
    'stansa-legacy'
  );
  assert.equal(legacyParsed.count, 1);
  assert.equal(legacyParsed.violationCount, 1);
  assert.equal(legacyParsed.examStatus, 'ACTIVE');
  assert.equal(legacyParsed.violations[0].type, 'COPY');
  assert.equal(
    legacyParsed.violations[0].timestamp,
    Date.parse('2026-11-24T05:00:00.000Z')
  );

  assert.deepEqual(
    parseViolationHistory(null, 'stansa-123'),
    createEmptyViolationHistory('stansa-123')
  );
  assert.deepEqual(
    parseViolationHistory('bad-json', 'stansa-123'),
    createEmptyViolationHistory('stansa-123')
  );
});

test('PART 4.2 mobile detection, 2000ms exit cooldown, escalating warnings, and lock thresholds', () => {
  // Mobile detection combines UA + coarse pointer
  assert.equal(isMobileDevice('Mozilla/5.0 (Linux; Android 14; Pixel 8)', false), true);
  assert.equal(isMobileDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)', false), true);
  assert.equal(isMobileDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', true), true);
  assert.equal(isMobileDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', false), false);

  // Exit-group classification & 2000ms cross-event cooldown
  assert.equal(isExitViolationType('APP_SWITCH'), true);
  assert.equal(isExitViolationType('TAB_SWITCH'), true);
  assert.equal(isExitViolationType('WINDOW_BLUR'), true);
  assert.equal(isExitViolationType('FULLSCREEN_EXIT'), true);
  assert.equal(isExitViolationType('COPY'), false);

  assert.equal(shouldSuppressExitEvent(0, 10000), false);
  assert.equal(shouldSuppressExitEvent(10000, 10050), true);
  assert.equal(shouldSuppressExitEvent(10000, 11999), true);
  assert.equal(shouldSuppressExitEvent(10000, 12000), false);

  // Lock thresholds
  assert.equal(
    shouldLockExamOnViolation({
      violationCount: 2,
      maxViolations: 3,
      violationAction: 'lock',
      isMobile: true,
    }),
    false
  );
  assert.equal(
    shouldLockExamOnViolation({
      violationCount: 3,
      maxViolations: 3,
      violationAction: 'lock',
      isMobile: true,
    }),
    true
  );
  assert.equal(
    shouldLockExamOnViolation({
      violationCount: 3,
      maxViolations: 3,
      violationAction: 'warn',
      isMobile: true,
    }),
    true
  );
  assert.equal(
    shouldLockExamOnViolation({
      violationCount: 3,
      maxViolations: 3,
      violationAction: 'warn',
      isMobile: false,
    }),
    false
  );

  // Escalating warning content (PERINGATAN 1 -> PERINGATAN 2 -> Fullscreen Exit)
  const w1 = getEscalatingWarningContent({
    violationCount: 1,
    maxViolations: 3,
    violationType: 'APP_SWITCH',
  });
  assert.equal(w1.title, 'PERINGATAN 1');
  assert.equal(w1.primaryMessage, 'Anda meninggalkan halaman ujian.');

  const w2 = getEscalatingWarningContent({
    violationCount: 2,
    maxViolations: 3,
    violationType: 'APP_SWITCH',
  });
  assert.equal(w2.title, 'PERINGATAN 2');
  assert.equal(w2.primaryMessage, 'Anda kembali meninggalkan halaman ujian.');
  assert.equal(
    w2.warningFooter,
    'Peringatan terakhir akan menyebabkan ujian dikunci.'
  );

  const wf = getEscalatingWarningContent({
    violationCount: 1,
    maxViolations: 3,
    violationType: 'FULLSCREEN_EXIT',
  });
  assert.equal(wf.title, 'ANDA KELUAR DARI MODE LAYAR PENUH');
  assert.equal(wf.isFullscreenExit, true);
});

test('PART 5 formatTimeRemaining, visual status, and duration validation', () => {
  assert.equal(formatTimeRemaining(90 * 60 * 1000), '01:30:00');
  assert.equal(formatTimeRemaining(60 * 60 * 1000), '01:00:00');
  assert.equal(formatTimeRemaining((59 * 60 + 59) * 1000), '59:59');
  assert.equal(formatTimeRemaining((45 * 60 + 30) * 1000), '45:30');
  assert.equal(formatTimeRemaining((10 * 60 + 5) * 1000), '10:05');
  assert.equal(formatTimeRemaining(500), '00:01');
  assert.equal(formatTimeRemaining(0), '00:00');
  assert.equal(formatTimeRemaining(-5000), '00:00');

  assert.equal(getTimerVisualStatus(16 * 60 * 1000), 'NORMAL');
  assert.equal(getTimerVisualStatus(15 * 60 * 1000), 'WARNING');
  assert.equal(getTimerVisualStatus(5 * 60 * 1000), 'CRITICAL');
  assert.equal(getTimerVisualStatus(60 * 1000), 'LAST_MINUTE');
  assert.equal(getTimerVisualStatus(0), 'EXPIRED');

  assert.equal(isValidExamDuration(90), true);
  assert.equal(isValidExamDuration(5), true);
  assert.equal(isValidExamDuration(0), false);
  assert.equal(isValidExamDuration(-10), false);
  assert.equal(isValidExamDuration(Number.NaN), false);
});

test('PART 5 one-time threshold warnings (15m / 5m / 1m) and strict status priority', () => {
  let flags = {
    warning15Shown: false,
    warning5Shown: false,
    warning1Shown: false,
  };

  // Above 15m -> no warning
  const r0 = evaluateNextTimerWarning({
    remainingMs: 20 * 60 * 1000,
    durationMinutes: 90,
    flags,
  });
  assert.equal(r0.triggered, null);

  // Enter <= 15m -> triggers 15 once
  const r15 = evaluateNextTimerWarning({
    remainingMs: 15 * 60 * 1000,
    durationMinutes: 90,
    flags,
  });
  assert.equal(r15.triggered, 15);
  assert.equal(getTimerWarningContent(15).title, 'WAKTU UJIAN TERSISA 15 MENIT');
  flags = r15.nextFlags;

  // Still <= 15m -> does NOT spam again
  const r15Repeat = evaluateNextTimerWarning({
    remainingMs: 14 * 60 * 1000,
    durationMinutes: 90,
    flags,
  });
  assert.equal(r15Repeat.triggered, null);

  // Enter <= 5m -> triggers 5 once
  const r5 = evaluateNextTimerWarning({
    remainingMs: 5 * 60 * 1000,
    durationMinutes: 90,
    flags,
  });
  assert.equal(r5.triggered, 5);
  assert.equal(getTimerWarningContent(5).title, 'PERHATIAN');
  flags = r5.nextFlags;

  // Enter <= 1m -> triggers 1 once
  const r1 = evaluateNextTimerWarning({
    remainingMs: 60 * 1000,
    durationMinutes: 90,
    flags,
  });
  assert.equal(r1.triggered, 1);
  assert.equal(getTimerWarningContent(1).title, 'WAKTU HAMPIR HABIS');
  flags = r1.nextFlags;

  // Short 10-minute exam skips 15m warning at start
  const rShort = evaluateNextTimerWarning({
    remainingMs: 10 * 60 * 1000,
    durationMinutes: 10,
    flags: { warning15Shown: false, warning5Shown: false, warning1Shown: false },
  });
  assert.equal(rShort.triggered, null);

  // Strict status priority: EXAM_EXPIRED > EXAM_LOCKED > EXAM_STARTED > READY
  assert.equal(
    resolveExamControlStatus({ isExpired: true, isLocked: true, isStarted: true }),
    'EXAM_EXPIRED'
  );
  assert.equal(
    resolveExamControlStatus({ isExpired: false, isLocked: true, isStarted: true }),
    'EXAM_LOCKED'
  );
  assert.equal(
    resolveExamControlStatus({ isExpired: false, isLocked: false, isStarted: true }),
    'EXAM_STARTED'
  );
  assert.equal(
    resolveExamControlStatus({ isExpired: false, isLocked: false, isStarted: false }),
    'READY'
  );
});

test('EXIT CONTROL enforces exit button strictly on EXAM_EXPIRED and guards EXAM_FINISHED behind expiry', () => {
  // Exit button ONLY allowed on EXAM_EXPIRED
  assert.equal(canShowExitButton('EXAM_EXPIRED'), true);
  assert.equal(canShowExitButton('EXAM_STARTED'), false);
  assert.equal(canShowExitButton('EXAM_LOCKED'), false);
  assert.equal(canShowExitButton('READY'), false);
  assert.equal(canShowExitButton('EXAM_FINISHED'), false);

  // EXAM_FINISHED cannot bypass an active or locked unexpired exam
  assert.equal(
    resolveExamControlStatus({
      isExpired: false,
      isLocked: false,
      isStarted: true,
      isFinished: true,
    }),
    'EXAM_STARTED'
  );
  assert.equal(
    resolveExamControlStatus({
      isExpired: false,
      isLocked: true,
      isStarted: true,
      isFinished: true,
    }),
    'EXAM_LOCKED'
  );
  // Once expired + exited -> EXAM_FINISHED
  assert.equal(
    resolveExamControlStatus({
      isExpired: true,
      isLocked: true,
      isStarted: true,
      isFinished: true,
    }),
    'EXAM_FINISHED'
  );
});

test('GLOBAL SECURITY POLICY applies latest Security Engine identically to BOTH old exam links and new exam links without regenerating links', () => {
  const toBase64Url = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj), 'utf8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');

  // 1. Old link missing ultraSensitiveMode & detectExternalOverlay
  const oldLinkPayload = {
    examId: 'stansa-legacy01',
    examName: 'PTS IPA Legacy',
    level: 'VIII',
    classes: ['VIII A'],
    googleFormUrl: 'https://docs.google.com/forms/d/e/1FAIpQLSeLegacy/viewform',
    durationMinutes: 60,
    security: {
      fullscreen: true,
      blockCopy: true,
      blockPaste: true,
      blockCut: true,
      blockContextMenu: true,
      blockSelection: true,
      detectTabSwitch: true,
      detectFullscreenExit: true,
      timer: true,
    },
    maxViolations: 3,
    violationAction: 'lock',
  };

  const decodedOld = decodeExamConfig(toBase64Url(oldLinkPayload));
  assert.ok(decodedOld);
  // Omitted properties MUST NOT default to disabled
  assert.equal(decodedOld.security.ultraSensitiveMode, true);
  assert.equal(decodedOld.security.detectExternalOverlay, true);

  const effectiveOld = resolveEffectiveSecurityConfig(
    decodedOld.security,
    GLOBAL_SECURITY_POLICY
  );
  assert.equal(effectiveOld.fullscreen, true);
  assert.equal(effectiveOld.detectTabSwitch, true);
  assert.equal(effectiveOld.detectExternalOverlay, true);
  assert.equal(effectiveOld.ultraSensitiveMode, true);
  assert.equal(effectiveOld.detectVisibilityChange, true);
  assert.equal(effectiveOld.detectFocusLoss, true);
  assert.equal(effectiveOld.preventPrint, true);
  assert.equal(effectiveOld.detectDevTools, true);

  // 2. Even older partial link with legacy alias keys (fullscreen, tabSwitch, copy, paste only)
  const veryOldPartialPayload = {
    examId: 'stansa-legacy02',
    examName: 'UH Matematika Lama',
    level: 'VII',
    classes: ['VII A', 'VII B'],
    googleFormUrl: 'https://docs.google.com/forms/d/e/1FAIpQLSeOldPartial/viewform',
    durationMinutes: 45,
    security: {
      fullscreen: true,
      tabSwitch: true,
      copy: true,
      paste: true,
    },
    maxViolations: 3,
    violationAction: 'lock',
  };

  const decodedVeryOld = decodeExamConfig(toBase64Url(veryOldPartialPayload));
  assert.ok(decodedVeryOld);
  assert.equal(decodedVeryOld.examId, 'stansa-legacy02');
  assert.equal(decodedVeryOld.security.detectTabSwitch, true);
  assert.equal(decodedVeryOld.security.detectExternalOverlay, true);
  assert.equal(decodedVeryOld.security.ultraSensitiveMode, true);

  const effectiveVeryOld = resolveEffectiveSecurityConfig(decodedVeryOld.security);

  // 3. New exam link generated via Admin
  const newResult = createExamPayload(validFormInput, 'https://secure.smpn1tjssmd.sch.id');
  const decodedNew = decodeExamConfig(newResult.encodedConfig);
  assert.ok(decodedNew);
  const effectiveNew = resolveEffectiveSecurityConfig(decodedNew.security);

  // Old link and New link produce IDENTICAL Effective Security Policy!
  assert.deepEqual(effectiveOld, effectiveNew);
  assert.deepEqual(effectiveVeryOld, effectiveNew);

  // 4. Even an old link with some flags set to false inherits Global Security Policy at runtime
  const oldPartialOff = resolveEffectiveSecurityConfig({
    fullscreen: false,
    blockCopy: false,
    detectTabSwitch: false,
    ultraSensitiveMode: false,
    detectExternalOverlay: false,
  });
  assert.equal(oldPartialOff.fullscreen, true);
  assert.equal(oldPartialOff.blockCopy, true);
  assert.equal(oldPartialOff.detectTabSwitch, true);
  assert.equal(oldPartialOff.ultraSensitiveMode, true);
  assert.equal(oldPartialOff.detectExternalOverlay, true);

  // 5. Security Event Log metadata for EXTERNAL_OVERLAY
  assert.deepEqual(getViolationMetadata('EXTERNAL_OVERLAY'), {
    source: 'browser_signal',
    severity: 'high',
  });
  const hist = appendViolationRecord(
    createEmptyViolationHistory('stansa-legacy01'),
    'EXTERNAL_OVERLAY',
    1730000100000,
    { examId: 'stansa-legacy01', reason: 'External overlay focus loss' }
  );
  assert.deepEqual(hist.violations[0], {
    type: 'EXTERNAL_OVERLAY',
    reason: 'External overlay focus loss',
    timestamp: 1730000100000,
    source: 'browser_signal',
    severity: 'high',
  });
});

test('ULTRA SENSITIVE MODE — TEST 01 to TEST 10 mandatory Android keyboard & external overlay scenarios', () => {
  const androidBaseline = {
    width: 390,
    height: 844,
    outerWidth: 390,
    outerHeight: 844,
    screenAvailWidth: 390,
    screenAvailHeight: 844,
  };

  // TEST 01: Student typing normal answers + focusing Google Form iframe -> ALLOW
  const typingKey = evaluateSecurityKeydown(
    { key: 'a', ctrlKey: false, metaKey: false, shiftKey: false },
    DEFAULT_SECURITY_CONFIG
  );
  assert.deepEqual(typingKey, { block: false, violationType: null });

  const iframeFocusDecision = classifyFocusLossEvent({
    trigger: 'blur',
    documentVisible: true,
    documentHasFocus: true,
    isMobile: true,
    activeElementTag: 'IFRAME',
    isContentEditable: false,
    keyboardOpen: false,
    msSinceKeyboardTransition: 5000,
    security: DEFAULT_SECURITY_CONFIG,
  });
  assert.equal(iframeFocusDecision.action, 'ALLOW');
  assert.equal(iframeFocusDecision.violationType, null);

  // TEST 02: Android virtual keyboard opens (vertical viewport shrink while visible) -> ALLOW
  const kbOpen = evaluateViewportTransition({
    baseline: androidBaseline,
    current: { ...androidBaseline, height: 520 },
    documentVisible: true,
    documentHasFocus: true,
    isMobile: true,
    activeElementTag: 'IFRAME',
    isContentEditable: false,
    wasKeyboardOpen: false,
    ultraSensitiveMode: true,
  });
  assert.equal(kbOpen.action, 'ALLOW');
  assert.equal(kbOpen.reason, 'KEYBOARD_OPEN');
  assert.equal(kbOpen.keyboardOpen, true);
  assert.equal(kbOpen.violationType, null);

  // TEST 03: Android virtual keyboard closes (vertical viewport restores while visible) -> ALLOW
  const kbClose = evaluateViewportTransition({
    baseline: androidBaseline,
    current: { ...androidBaseline, height: 844 },
    documentVisible: true,
    documentHasFocus: true,
    isMobile: true,
    activeElementTag: 'IFRAME',
    isContentEditable: false,
    wasKeyboardOpen: true,
    ultraSensitiveMode: true,
  });
  assert.equal(kbClose.action, 'ALLOW');
  assert.equal(kbClose.reason, 'KEYBOARD_CLOSE');
  assert.equal(kbClose.keyboardOpen, false);
  assert.equal(kbClose.violationType, null);

  // TEST 04: Student switches tab -> VIOLATION
  const tabSwitch = classifyFocusLossEvent({
    trigger: 'visibility_hidden',
    documentVisible: false,
    documentHasFocus: false,
    isMobile: false,
    activeElementTag: 'BODY',
    isContentEditable: false,
    keyboardOpen: false,
    msSinceKeyboardTransition: 5000,
    security: DEFAULT_SECURITY_CONFIG,
  });
  assert.equal(tabSwitch.action, 'VIOLATION');
  assert.equal(tabSwitch.violationType, 'TAB_SWITCH');

  // TEST 05: Student exits fullscreen -> VIOLATION enabled & escalating warning ready
  assert.equal(
    isViolationTypeEnabled('FULLSCREEN_EXIT', DEFAULT_SECURITY_CONFIG),
    true
  );
  assert.equal(isExitViolationType('FULLSCREEN_EXIT'), true);

  // TEST 06: Browser loses visibility (Android app switch / Home / Recent Apps) -> VIOLATION
  const appSwitch = classifyFocusLossEvent({
    trigger: 'visibility_hidden',
    documentVisible: false,
    documentHasFocus: false,
    isMobile: true,
    activeElementTag: 'IFRAME',
    isContentEditable: false,
    keyboardOpen: true,
    msSinceKeyboardTransition: 100,
    security: DEFAULT_SECURITY_CONFIG,
  });
  assert.equal(appSwitch.action, 'VIOLATION');
  assert.equal(appSwitch.violationType, 'APP_SWITCH');

  // TEST 07: External overlay (chat bubble / floating window) causes focus loss while page stays visible -> EXTERNAL_OVERLAY
  const externalOverlay = classifyFocusLossEvent({
    trigger: 'blur',
    documentVisible: true,
    documentHasFocus: false,
    isMobile: true,
    activeElementTag: 'IFRAME',
    isContentEditable: false,
    keyboardOpen: false,
    msSinceKeyboardTransition: 3000,
    security: DEFAULT_SECURITY_CONFIG,
  });
  assert.equal(externalOverlay.action, 'VIOLATION');
  assert.equal(externalOverlay.violationType, 'EXTERNAL_OVERLAY');

  // TEST 08: AI assistant overlay steals browser OS focus while student is inside Google Form iframe -> EXTERNAL_OVERLAY
  const aiOverlayPoll = classifyFocusLossEvent({
    trigger: 'focus_poll',
    documentVisible: true,
    documentHasFocus: false,
    isMobile: true,
    activeElementTag: 'IFRAME',
    isContentEditable: false,
    keyboardOpen: true,
    msSinceKeyboardTransition: 1200,
    security: DEFAULT_SECURITY_CONFIG,
  });
  assert.equal(aiOverlayPoll.action, 'VIOLATION');
  assert.equal(aiOverlayPoll.violationType, 'EXTERNAL_OVERLAY');
  assert.equal(
    VIOLATION_LABELS.EXTERNAL_OVERLAY,
    'OVERLAY / AKTIVITAS LUAR TERDETEKSI (EXTERNAL_OVERLAY)'
  );
  const overlayWarning = getEscalatingWarningContent({
    violationCount: 1,
    maxViolations: 3,
    violationType: 'EXTERNAL_OVERLAY',
  });
  assert.equal(overlayWarning.title, 'PERINGATAN 1');
  assert.equal(
    overlayWarning.primaryMessage,
    'Aktivitas di luar halaman ujian terdeteksi.'
  );

  // TEST 09: Keyboard viewport resize while document visible & input focused -> ALLOW (and horizontal split-screen -> SPLIT_SCREEN)
  const kbInputResize = evaluateViewportTransition({
    baseline: androidBaseline,
    current: { ...androidBaseline, height: 500, outerHeight: 844 },
    documentVisible: true,
    documentHasFocus: true,
    isMobile: true,
    activeElementTag: 'INPUT',
    isContentEditable: false,
    wasKeyboardOpen: false,
    ultraSensitiveMode: true,
  });
  assert.equal(kbInputResize.action, 'ALLOW');
  assert.equal(kbInputResize.violationType, null);

  const horizontalSplitScreen = evaluateViewportTransition({
    baseline: { width: 844, height: 390, outerWidth: 844, outerHeight: 390 },
    current: { width: 420, height: 390, outerWidth: 420, outerHeight: 390 },
    documentVisible: true,
    documentHasFocus: true,
    isMobile: true,
    activeElementTag: 'BODY',
    isContentEditable: false,
    wasKeyboardOpen: false,
    ultraSensitiveMode: true,
  });
  assert.equal(horizontalSplitScreen.action, 'VIOLATION');
  assert.equal(horizontalSplitScreen.violationType, 'SPLIT_SCREEN');

  // Portrait <-> Landscape rotation is ALLOWED and recalibrates baseline
  const rotation = evaluateViewportTransition({
    baseline: androidBaseline,
    current: { width: 844, height: 390 },
    documentVisible: true,
    documentHasFocus: true,
    isMobile: true,
    activeElementTag: 'IFRAME',
    isContentEditable: false,
    wasKeyboardOpen: false,
    ultraSensitiveMode: true,
  });
  assert.equal(rotation.action, 'ALLOW');
  assert.equal(rotation.reason, 'ORIENTATION_CHANGE');
  assert.equal(rotation.shouldRecalibrateBaseline, true);

  // TEST 10: blur + hidden + pagehide + fullscreen_exit in one incident -> strictly ONE VIOLATION
  let corrState: IncidentCorrelationState = {
    lastExitEventAtMs: 0,
    lastViolation: { type: null, timestamp: 0 },
  };
  let recordedCount = 0;

  const burstEvents: Array<{ type: 'EXTERNAL_OVERLAY' | 'APP_SWITCH' | 'FULLSCREEN_EXIT'; at: number }> = [
    { type: 'EXTERNAL_OVERLAY', at: 10000 }, // window.blur
    { type: 'APP_SWITCH', at: 10040 },       // visibilitychange (hidden)
    { type: 'APP_SWITCH', at: 10060 },       // pagehide
    { type: 'FULLSCREEN_EXIT', at: 10120 },  // fullscreenchange
  ];

  for (const evt of burstEvents) {
    const res = evaluateIncidentCorrelation(corrState, evt.type, evt.at);
    corrState = res.nextState;
    if (res.allowRecord) recordedCount += 1;
  }
  assert.equal(recordedCount, 1);

  // Separate incident after 2000ms cooldown DOES count as violation #2
  const nextIncident = evaluateIncidentCorrelation(
    corrState,
    'EXTERNAL_OVERLAY',
    12500
  );
  assert.equal(nextIncident.allowRecord, true);
});

test('WELCOME 5-second countdown sequence and Admin Login credentials (stansa / stansajuara)', () => {
  assert.equal(WELCOME_COUNTDOWN_SECONDS, 5);
  const seq: number[] = [];
  let current = WELCOME_COUNTDOWN_SECONDS;
  while (current > 0) {
    seq.push(current);
    current = getNextCountdownValue(current);
  }
  assert.deepEqual(seq, [5, 4, 3, 2, 1]);
  assert.equal(getNextCountdownValue(0), 0);

  assert.equal(verifyAdminCredentials('stansa', 'stansajuara'), true);
  assert.equal(verifyAdminCredentials('  stansa  ', 'stansajuara'), true);
  assert.equal(verifyAdminCredentials('stansa', 'wrongpass'), false);
  assert.equal(verifyAdminCredentials('admin', 'stansajuara'), false);
  assert.equal(verifyAdminCredentials('', ''), false);
});

test('PATCH TEST MATRIX (TEST 1 - TEST 12): Zoom, Keyboard, Screen Timeout, Internal Form Reload, Split Screen, App Switch, External Overlay, Rotation', () => {
  const androidBaseline = {
    width: 390,
    height: 844,
    innerWidth: 390,
    innerHeight: 844,
    scale: 1,
    devicePixelRatio: 3,
    outerWidth: 390,
    outerHeight: 844,
    screenAvailWidth: 390,
    screenAvailHeight: 844,
  };

  // TEST 1a: Mobile pinch zoom in (visualViewport.scale = 2.0 shrinks visual width 390 -> 195 while innerWidth stays 390) -> ALLOW
  const pinchZoomIn = evaluateViewportTransition({
    baseline: androidBaseline,
    current: { ...androidBaseline, width: 195, height: 422, scale: 2.0 },
    documentVisible: true,
    documentHasFocus: true,
    isMobile: true,
    activeElementTag: 'IFRAME',
    isContentEditable: false,
    wasKeyboardOpen: false,
    ultraSensitiveMode: true,
  });
  assert.equal(pinchZoomIn.action, 'ALLOW');
  assert.equal(pinchZoomIn.reason, 'ZOOM_CHANGE');
  assert.equal(pinchZoomIn.violationType, null);

  // TEST 1b: Desktop browser zoom in (100% -> 150%, dpr 1 -> 1.5, innerWidth 1280 -> 853, outerWidth stays 1280) -> ALLOW
  const desktopBaseline = {
    width: 1280,
    height: 800,
    innerWidth: 1280,
    innerHeight: 800,
    scale: 1,
    devicePixelRatio: 1,
    outerWidth: 1280,
    outerHeight: 860,
  };
  const desktopZoomIn = evaluateViewportTransition({
    baseline: desktopBaseline,
    current: {
      ...desktopBaseline,
      width: 853,
      height: 533,
      innerWidth: 853,
      innerHeight: 533,
      devicePixelRatio: 1.5,
    },
    documentVisible: true,
    documentHasFocus: true,
    isMobile: false,
    activeElementTag: 'IFRAME',
    isContentEditable: false,
    wasKeyboardOpen: false,
    ultraSensitiveMode: true,
  });
  assert.equal(desktopZoomIn.action, 'ALLOW');
  assert.equal(desktopZoomIn.reason, 'ZOOM_CHANGE');
  assert.equal(desktopZoomIn.violationType, null);

  // TEST 2: Mobile pinch zoom out (scale 0.8 or returning 2.0 -> 1.0) -> ALLOW
  const pinchZoomOut = evaluateViewportTransition({
    baseline: { ...androidBaseline, width: 195, height: 422, scale: 2.0 },
    current: { ...androidBaseline, width: 390, height: 844, scale: 1.0 },
    documentVisible: true,
    documentHasFocus: true,
    isMobile: true,
    activeElementTag: 'IFRAME',
    isContentEditable: false,
    wasKeyboardOpen: false,
    ultraSensitiveMode: true,
  });
  assert.equal(pinchZoomOut.action, 'ALLOW');
  assert.equal(pinchZoomOut.violationType, null);

  // TEST 3: Android virtual keyboard open -> ALLOW
  const keyboardOpen = evaluateViewportTransition({
    baseline: androidBaseline,
    current: { ...androidBaseline, height: 510, innerHeight: 510 },
    documentVisible: true,
    documentHasFocus: true,
    isMobile: true,
    activeElementTag: 'IFRAME',
    isContentEditable: false,
    wasKeyboardOpen: false,
    ultraSensitiveMode: true,
  });
  assert.equal(keyboardOpen.action, 'ALLOW');
  assert.equal(keyboardOpen.reason, 'KEYBOARD_OPEN');
  assert.equal(keyboardOpen.violationType, null);

  // TEST 4a: Automatic Screen Timeout (idle >= SCREEN_TIMEOUT_IDLE_MS on visibility_hidden) -> ALLOW, NO VIOLATION
  const screenTimeoutIdle = classifyFocusLossEvent({
    trigger: 'visibility_hidden',
    documentVisible: false,
    documentHasFocus: false,
    isMobile: true,
    activeElementTag: 'IFRAME',
    isContentEditable: false,
    keyboardOpen: false,
    msSinceKeyboardTransition: 20_000,
    msSinceLastInteraction: SCREEN_TIMEOUT_IDLE_MS + 1000,
    security: DEFAULT_SECURITY_CONFIG,
  });
  assert.equal(screenTimeoutIdle.action, 'ALLOW');
  assert.equal(screenTimeoutIdle.violationType, null);
  assert.equal(screenTimeoutIdle.isScreenTimeout, true);

  // TEST 4b: Native Android WebView screen-off signal -> ALLOW, NO VIOLATION, and suppresses screen-off fullscreen exit
  const nativeScreenOff = classifyFocusLossEvent({
    trigger: 'pagehide',
    documentVisible: false,
    documentHasFocus: false,
    isMobile: true,
    activeElementTag: 'BODY',
    isContentEditable: false,
    keyboardOpen: false,
    msSinceKeyboardTransition: 500,
    msSinceLastInteraction: 500,
    nativeScreenOff: true,
    security: DEFAULT_SECURITY_CONFIG,
  });
  assert.equal(nativeScreenOff.action, 'ALLOW');
  assert.equal(nativeScreenOff.violationType, null);
  assert.equal(nativeScreenOff.isScreenTimeout, true);
  assert.equal(
    shouldAllowFullscreenExitAfterScreenOff({
      lastAllowedScreenOffAtMs: 100_000,
      nowMs: 101_000,
      documentVisible: false,
    }),
    true
  );
  // Active fullscreen exit while screen is ON and no screen-off occurred -> NOT allowed (remains VIOLATION)
  assert.equal(
    shouldAllowFullscreenExitAfterScreenOff({
      lastAllowedScreenOffAtMs: 0,
      nowMs: 101_000,
      documentVisible: true,
    }),
    false
  );

  // TEST 5: Internal "MUAT ULANG FORM" iframe reload blur/poll -> ALLOW, NO VIOLATION
  const reloadBlur = classifyFocusLossEvent({
    trigger: 'blur',
    documentVisible: true,
    documentHasFocus: false,
    isMobile: true,
    activeElementTag: 'IFRAME',
    isContentEditable: false,
    keyboardOpen: false,
    msSinceKeyboardTransition: 5000,
    isInternalIframeReload: true,
    security: DEFAULT_SECURITY_CONFIG,
  });
  assert.equal(reloadBlur.action, 'ALLOW');
  assert.equal(reloadBlur.violationType, null);

  // TEST 6: Split-screen (scale === 1, genuine horizontal width shrink) -> VIOLATION
  const realSplitScreen = evaluateViewportTransition({
    baseline: {
      width: 844,
      height: 390,
      innerWidth: 844,
      innerHeight: 390,
      scale: 1,
      devicePixelRatio: 3,
      outerWidth: 844,
      outerHeight: 390,
    },
    current: {
      width: 410,
      height: 390,
      innerWidth: 410,
      innerHeight: 390,
      scale: 1,
      devicePixelRatio: 3,
      outerWidth: 410,
      outerHeight: 390,
    },
    documentVisible: true,
    documentHasFocus: true,
    isMobile: true,
    activeElementTag: 'BODY',
    isContentEditable: false,
    wasKeyboardOpen: false,
    ultraSensitiveMode: true,
  });
  assert.equal(realSplitScreen.action, 'VIOLATION');
  assert.equal(realSplitScreen.violationType, 'SPLIT_SCREEN');

  // TEST 7: Active mobile app switch (recent user interaction) -> VIOLATION (APP_SWITCH)
  const activeAppSwitch = classifyFocusLossEvent({
    trigger: 'visibility_hidden',
    documentVisible: false,
    documentHasFocus: false,
    isMobile: true,
    activeElementTag: 'IFRAME',
    isContentEditable: false,
    keyboardOpen: false,
    msSinceKeyboardTransition: 3000,
    msSinceLastInteraction: 400,
    security: DEFAULT_SECURITY_CONFIG,
  });
  assert.equal(activeAppSwitch.action, 'VIOLATION');
  assert.equal(activeAppSwitch.violationType, 'APP_SWITCH');

  // TEST 8: Active desktop tab switch / leave exam -> VIOLATION (TAB_SWITCH)
  const activeLeaveExam = classifyFocusLossEvent({
    trigger: 'pagehide',
    documentVisible: false,
    documentHasFocus: false,
    isMobile: false,
    activeElementTag: 'BODY',
    isContentEditable: false,
    keyboardOpen: false,
    msSinceKeyboardTransition: 3000,
    msSinceLastInteraction: 250,
    security: DEFAULT_SECURITY_CONFIG,
  });
  assert.equal(activeLeaveExam.action, 'VIOLATION');
  assert.equal(activeLeaveExam.violationType, 'TAB_SWITCH');

  // TEST 9: External overlay while page remains visible (even after idle > 15s because screen is ON!) -> VIOLATION
  const overlayWhileIdle = classifyFocusLossEvent({
    trigger: 'blur',
    documentVisible: true,
    documentHasFocus: false,
    isMobile: true,
    activeElementTag: 'IFRAME',
    isContentEditable: false,
    keyboardOpen: false,
    msSinceKeyboardTransition: 20_000,
    msSinceLastInteraction: SCREEN_TIMEOUT_IDLE_MS + 5000,
    security: DEFAULT_SECURITY_CONFIG,
  });
  assert.equal(overlayWhileIdle.action, 'VIOLATION');
  assert.equal(overlayWhileIdle.violationType, 'EXTERNAL_OVERLAY');

  // TEST 10 & 11: Google Form load timeout threshold & honest browser Screen Timeout verification status
  assert.equal(IFRAME_LOAD_TIMEOUT_MS, 15_000);
  const timeoutInfo = getScreenTimeoutVerificationStatus();
  assert.equal(timeoutInfo.status, 'UNKNOWN');
  assert.match(timeoutInfo.message, /tidak dapat diverifikasi/i);

  // TEST 12: Portrait <-> Landscape rotation -> ORIENTATION_CHANGE (never misclassified as zoom or split-screen)
  const rotateToLandscape = evaluateViewportTransition({
    baseline: androidBaseline,
    current: {
      ...androidBaseline,
      width: 844,
      height: 390,
      innerWidth: 844,
      innerHeight: 390,
      scale: 1,
    },
    documentVisible: true,
    documentHasFocus: true,
    isMobile: true,
    activeElementTag: 'IFRAME',
    isContentEditable: false,
    wasKeyboardOpen: false,
    ultraSensitiveMode: true,
  });
  assert.equal(rotateToLandscape.action, 'ALLOW');
  assert.equal(rotateToLandscape.reason, 'ORIENTATION_CHANGE');
  assert.equal(rotateToLandscape.violationType, null);
});

test('SECURITY WARNING PATCH (TEST 1 - TEST 8): External Navigation/Account Switch, Centralized Sound+Vibration+Deduplication, Zero False Positives', () => {
  const origin = 'https://stansa.smpn1tjssmd.sch.id';

  // TEST 1: Account switch navigation (e.g. accounts.google.com/AccountChooser) -> BLOCKED & EXTERNAL_NAVIGATION warning
  const accountSwitchNav = evaluateNavigationTarget(
    'https://accounts.google.com/AccountChooser?continue=https://docs.google.com/forms',
    origin
  );
  assert.equal(accountSwitchNav.allowed, false);
  assert.equal(isViolationTypeEnabled('EXTERNAL_NAVIGATION', DEFAULT_SECURITY_CONFIG), true);
  assert.equal(isExitViolationType('EXTERNAL_NAVIGATION'), true);
  assert.deepEqual(getViolationMetadata('EXTERNAL_NAVIGATION'), {
    source: 'browser_signal',
    severity: 'high',
  });
  const extWarning = getEscalatingWarningContent({
    violationCount: 1,
    maxViolations: 3,
    violationType: 'EXTERNAL_NAVIGATION',
  });
  assert.equal(extWarning.title, 'PERINGATAN KEAMANAN');
  assert.equal(extWarning.primaryMessage, 'AKSES EKSTERNAL TERDETEKSI');

  // TEST 2: External links & external intents -> BLOCKED; STANSA origin & Google Form viewform -> ALLOWED
  assert.equal(evaluateNavigationTarget('https://www.google.com/search?q=jawaban', origin).allowed, false);
  assert.equal(evaluateNavigationTarget('intent://browser#Intent;end', origin).allowed, false);
  assert.equal(evaluateNavigationTarget('mailto:someone@example.com', origin).allowed, false);
  assert.equal(evaluateNavigationTarget(`${origin}/exam/abc123`, origin).allowed, true);
  assert.equal(
    evaluateNavigationTarget('https://docs.google.com/forms/d/e/1FAIpQLSeDemo/viewform?embedded=true', origin).allowed,
    true
  );

  // Centralized triggerSecurityWarning: 1 incident -> 1 sound + 1 short vibration + 1 visual warning, deduplicated within cooldown
  assert.deepEqual(WARNING_VIBRATION_PATTERN, [200, 100, 200]);
  let soundCalls = 0;
  let vibrateCalls = 0;
  let visualCalls = 0;
  let alertState: SecurityAlertState = { lastAlertAtMs: 0, alertCount: 0 };

  const first = triggerSecurityWarning({
    alertState,
    nowMs: 10_000,
    playSound: () => {
      soundCalls += 1;
      return true;
    },
    vibrate: () => {
      vibrateCalls += 1;
      return true;
    },
    showVisualWarning: () => {
      visualCalls += 1;
    },
  });
  alertState = first.nextState;
  assert.equal(first.triggered, true);
  assert.equal(soundCalls, 1);
  assert.equal(vibrateCalls, 1);
  assert.equal(visualCalls, 1);

  // Burst event 300ms later (e.g. compound blur + hidden + pagehide) -> suppressed (NO stacked beep/vibration)
  const duplicate = triggerSecurityWarning({
    alertState,
    nowMs: 10_300,
    playSound: () => {
      soundCalls += 1;
      return true;
    },
    vibrate: () => {
      vibrateCalls += 1;
      return true;
    },
    showVisualWarning: () => {
      visualCalls += 1;
    },
  });
  alertState = duplicate.nextState;
  assert.equal(duplicate.triggered, false);
  assert.equal(soundCalls, 1);
  assert.equal(vibrateCalls, 1);
  assert.equal(visualCalls, 1);

  // Distinct incident after cooldown -> allowed cleanly
  const cooldownCheck = evaluateSecurityAlertCooldown(
    alertState,
    10_000 + SECURITY_ALERT_COOLDOWN_MS
  );
  assert.equal(cooldownCheck.allowAlert, true);
  assert.equal(cooldownCheck.nextState.alertCount, 2);

  // TEST 3 & 4: App switch & split-screen still trigger VIOLATION (which feeds centralized alert)
  assert.equal(
    classifyFocusLossEvent({
      trigger: 'visibility_hidden',
      documentVisible: false,
      documentHasFocus: false,
      isMobile: true,
      activeElementTag: 'IFRAME',
      isContentEditable: false,
      keyboardOpen: false,
      msSinceKeyboardTransition: 4000,
      msSinceLastInteraction: 300,
      security: DEFAULT_SECURITY_CONFIG,
    }).action,
    'VIOLATION'
  );

  // TEST 5, 6, 7, 8: Zoom, Keyboard, Screen Timeout, Internal Form Reload -> ALLOW (never invoke centralized alert)
  assert.equal(
    evaluateViewportTransition({
      baseline: { width: 360, height: 780, innerWidth: 360, innerHeight: 780, scale: 1 },
      current: { width: 180, height: 390, innerWidth: 360, innerHeight: 780, scale: 2 },
      documentVisible: true,
      documentHasFocus: true,
      isMobile: true,
      activeElementTag: 'IFRAME',
      isContentEditable: false,
      wasKeyboardOpen: false,
      ultraSensitiveMode: true,
    }).action,
    'ALLOW'
  );
  assert.equal(
    classifyFocusLossEvent({
      trigger: 'visibility_hidden',
      documentVisible: false,
      documentHasFocus: false,
      isMobile: true,
      activeElementTag: 'IFRAME',
      isContentEditable: false,
      keyboardOpen: false,
      msSinceKeyboardTransition: 20_000,
      msSinceLastInteraction: SCREEN_TIMEOUT_IDLE_MS + 2000,
      security: DEFAULT_SECURITY_CONFIG,
    }).action,
    'ALLOW'
  );
  assert.equal(
    classifyFocusLossEvent({
      trigger: 'blur',
      documentVisible: true,
      documentHasFocus: false,
      isMobile: true,
      activeElementTag: 'IFRAME',
      isContentEditable: false,
      keyboardOpen: false,
      msSinceKeyboardTransition: 5000,
      isInternalIframeReload: true,
      security: DEFAULT_SECURITY_CONFIG,
    }).action,
    'ALLOW'
  );
});

test('HARDENED SECURITY PATCH (TEST A - TEST I): Iframe Sandbox, Copy-Paste IME Safety, Native Lifecycle & Zero False Positives', () => {
  // TEST A & B: Iframe sandbox prevents top-level navigation ("Ganti akun") & external popups without breaking Google Form
  assert.equal(isSafeGoogleFormIframeSandbox(GOOGLE_FORM_IFRAME_SANDBOX), true);
  for (const forbiddenToken of GOOGLE_FORM_IFRAME_FORBIDDEN_SANDBOX_TOKENS) {
    assert.equal(
      GOOGLE_FORM_IFRAME_SANDBOX.split(/\s+/).includes(forbiddenToken),
      false,
      `Sandbox must NEVER include ${forbiddenToken}`
    );
  }
  assert.equal(
    isSafeGoogleFormIframeSandbox(
      'allow-forms allow-scripts allow-same-origin allow-top-navigation'
    ),
    false
  );
  assert.equal(
    isSafeGoogleFormIframeSandbox(
      'allow-forms allow-scripts allow-same-origin allow-popups'
    ),
    false
  );

  // Copy/Paste/Cut shortcuts blocked, while normal keyboard & Android IME composition ALWAYS ALLOWED
  assert.deepEqual(
    evaluateSecurityKeydown(
      { key: 'Insert', ctrlKey: false, metaKey: false, shiftKey: true },
      DEFAULT_SECURITY_CONFIG
    ),
    { block: true, violationType: 'PASTE' }
  );
  assert.deepEqual(
    evaluateSecurityKeydown(
      { key: 'Insert', ctrlKey: true, metaKey: false, shiftKey: false },
      DEFAULT_SECURITY_CONFIG
    ),
    { block: true, violationType: 'COPY' }
  );
  assert.deepEqual(
    evaluateSecurityKeydown(
      { key: 'Delete', ctrlKey: false, metaKey: false, shiftKey: true },
      DEFAULT_SECURITY_CONFIG
    ),
    { block: true, violationType: 'CUT' }
  );
  assert.deepEqual(
    evaluateSecurityKeydown(
      {
        key: 'Process',
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        isComposing: true,
      },
      DEFAULT_SECURITY_CONFIG
    ),
    { block: false, violationType: null }
  );
  assert.deepEqual(
    evaluateSecurityKeydown(
      { key: 'Backspace', ctrlKey: false, metaKey: false, shiftKey: false },
      DEFAULT_SECURITY_CONFIG
    ),
    { block: false, violationType: null }
  );

  // Official Android WebView / APK lifecycle classification (TEST E, F, G, H)
  const nativeScreenOff = classifyNativeLifecycleEvent(
    'SCREEN_OFF',
    DEFAULT_SECURITY_CONFIG
  );
  assert.equal(nativeScreenOff.action, 'ALLOW');
  assert.equal(nativeScreenOff.isScreenTimeout, true);

  const nativeMultiWindow = classifyNativeLifecycleEvent(
    'MULTI_WINDOW',
    DEFAULT_SECURITY_CONFIG
  );
  assert.equal(nativeMultiWindow.action, 'VIOLATION');
  assert.equal(nativeMultiWindow.violationType, 'SPLIT_SCREEN');

  const nativeHome = classifyNativeLifecycleEvent(
    'HOME',
    DEFAULT_SECURITY_CONFIG
  );
  assert.equal(nativeHome.action, 'VIOLATION');
  assert.equal(nativeHome.violationType, 'APP_SWITCH');

  const nativeExternalIntent = classifyNativeLifecycleEvent(
    'EXTERNAL_INTENT',
    DEFAULT_SECURITY_CONFIG
  );
  assert.equal(nativeExternalIntent.action, 'VIOLATION');
  assert.equal(nativeExternalIntent.violationType, 'EXTERNAL_NAVIGATION');

  const nativeOverlay = classifyNativeLifecycleEvent(
    'EXTERNAL_OVERLAY',
    DEFAULT_SECURITY_CONFIG
  );
  assert.equal(nativeOverlay.action, 'VIOLATION');
  assert.equal(nativeOverlay.violationType, 'EXTERNAL_OVERLAY');

  // TEST C, D, E, I: Zoom, Keyboard, Screen Timeout, Internal Reload remain ALLOW with zero violation
  assert.equal(
    evaluateViewportTransition({
      baseline: { width: 360, height: 780, innerWidth: 360, innerHeight: 780, scale: 1 },
      current: { width: 360, height: 480, innerWidth: 360, innerHeight: 480, scale: 1 },
      documentVisible: true,
      documentHasFocus: true,
      isMobile: true,
      activeElementTag: 'IFRAME',
      isContentEditable: false,
      wasKeyboardOpen: false,
      ultraSensitiveMode: true,
    }).reason,
    'KEYBOARD_OPEN'
  );
});
