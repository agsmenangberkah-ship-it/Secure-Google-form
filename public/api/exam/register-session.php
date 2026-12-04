<?php
declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';

require_post();

$data = input_json();

$examCode = required_string($data, 'exam_code', 100);
$examName = optional_string($data, 'exam_name', 255) ?? $examCode;
$subject = optional_string($data, 'subject', 150);
$studentClass = required_string($data, 'class_name', 100);
$googleFormUrl = optional_string($data, 'google_form_url', 2000) ?? '';
$durationMinutes = isset($data['duration_minutes']) && is_numeric($data['duration_minutes'])
    ? max(1, min(600, (int)$data['duration_minutes']))
    : 60;
$blockLimitInput = isset($data['block_limit']) && is_numeric($data['block_limit'])
    ? max(1, min(50, (int)$data['block_limit']))
    : 3;
$warningLimitInput = isset($data['warning_limit']) && is_numeric($data['warning_limit'])
    ? max(1, min($blockLimitInput, (int)$data['warning_limit']))
    : max(1, $blockLimitInput - 1);

$studentNumber = required_string($data, 'student_number', 100);
$studentName = required_string($data, 'name', 255);
$deviceUid = required_string($data, 'device_uid', 128);

$browser = optional_string($data, 'browser', 100);
$browserVersion = optional_string($data, 'browser_version', 100);
$os = optional_string($data, 'os', 100) ?? optional_string($data, 'operating_system', 100);
$deviceType = optional_string($data, 'device_type', 50);
$screenWidth = isset($data['screen_width']) && is_numeric($data['screen_width'])
    ? max(0, min(65535, (int)$data['screen_width']))
    : null;
$screenHeight = isset($data['screen_height']) && is_numeric($data['screen_height'])
    ? max(0, min(65535, (int)$data['screen_height']))
    : null;

$ipAddress = client_ip();
$ua = user_agent();

function format_iso_wib(?string $mysqlDatetime): ?string {
    if ($mysqlDatetime === null || $mysqlDatetime === '') {
        return null;
    }
    $dt = DateTimeImmutable::createFromFormat('Y-m-d H:i:s', $mysqlDatetime, new DateTimeZone('+07:00'));
    return $dt ? $dt->format(DATE_ATOM) : $mysqlDatetime;
}

try {
    $pdo = db();
    $pdo->beginTransaction();

    // 1. Lookup or auto-register exam by exam_code (race-safe)
    $examStmt = $pdo->prepare(
        'SELECT id, exam_code, exam_name, duration_minutes, warning_limit, block_limit, status
         FROM exams
         WHERE exam_code = ?
         LIMIT 1'
    );
    $examStmt->execute([$examCode]);
    $exam = $examStmt->fetch();

    if (!$exam) {
        $insertExam = $pdo->prepare(
            'INSERT IGNORE INTO exams (
                exam_code, exam_name, subject, class_name, google_form_url,
                duration_minutes, warning_limit, block_limit, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, \'ACTIVE\')'
        );
        $insertExam->execute([
            $examCode,
            $examName,
            $subject,
            $studentClass,
            $googleFormUrl,
            $durationMinutes,
            $warningLimitInput,
            $blockLimitInput,
        ]);

        $examStmt->execute([$examCode]);
        $exam = $examStmt->fetch();
    }

    if (!$exam) {
        $pdo->rollBack();
        json_response(false, ['error' => 'exam_registration_failed', 'message' => 'Gagal memuat konfigurasi ujian di server.'], 500);
    }

    $examStatus = (string)$exam['status'];
    if (in_array($examStatus, ['PAUSED', 'FINISHED', 'ARCHIVED'], true)) {
        $pdo->rollBack();
        json_response(false, [
            'status' => $examStatus,
            'error' => 'exam_not_active',
            'message' => 'Ujian ini tidak sedang aktif. Silakan hubungi Pengawas/Panitia.',
        ], 403);
    }

    $examId = (int)$exam['id'];
    $examDurationMinutes = max(1, (int)$exam['duration_minutes']);
    $examWarningLimit = max(1, (int)$exam['warning_limit']);
    $examBlockLimit = max(1, (int)$exam['block_limit']);

    // 2. Lookup or upsert student by student_number
    $studentStmt = $pdo->prepare(
        'SELECT id, student_number, name, class_name
         FROM students
         WHERE student_number = ?
         ORDER BY id ASC
         LIMIT 1'
    );
    $studentStmt->execute([$studentNumber]);
    $student = $studentStmt->fetch();

    if ($student) {
        $studentId = (int)$student['id'];
        if ($student['name'] !== $studentName || $student['class_name'] !== $studentClass) {
            $updateStudent = $pdo->prepare(
                'UPDATE students SET name = ?, class_name = ?, updated_at = NOW() WHERE id = ?'
            );
            $updateStudent->execute([$studentName, $studentClass, $studentId]);
        }
    } else {
        $insertStudent = $pdo->prepare(
            'INSERT INTO students (student_number, name, class_name) VALUES (?, ?, ?)'
        );
        $insertStudent->execute([$studentNumber, $studentName, $studentClass]);
        $studentId = (int)$pdo->lastInsertId();
    }

    // 3. Upsert browser/device signal (NO IMEI; IP is server-side audit only)
    $upsertDevice = $pdo->prepare(
        'INSERT INTO devices (
            device_uid, browser, browser_version, os, device_type,
            screen_width, screen_height, first_ip_address, last_ip_address,
            user_agent, first_seen_at, last_seen_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
        ON DUPLICATE KEY UPDATE
            browser = VALUES(browser),
            browser_version = VALUES(browser_version),
            os = VALUES(os),
            device_type = VALUES(device_type),
            screen_width = VALUES(screen_width),
            screen_height = VALUES(screen_height),
            last_ip_address = VALUES(last_ip_address),
            user_agent = VALUES(user_agent),
            last_seen_at = NOW()'
    );
    $upsertDevice->execute([
        $deviceUid,
        $browser,
        $browserVersion,
        $os,
        $deviceType,
        $screenWidth,
        $screenHeight,
        $ipAddress,
        $ipAddress,
        $ua,
    ]);

    $deviceStmt = $pdo->prepare('SELECT id FROM devices WHERE device_uid = ? LIMIT 1');
    $deviceStmt->execute([$deviceUid]);
    $deviceRow = $deviceStmt->fetch();
    $deviceId = $deviceRow ? (int)$deviceRow['id'] : null;

    // 4. Reject if this student is currently BLOCKED for this exam (NOT IP-only)
    $blockedStmt = $pdo->prepare(
        'SELECT id, session_uuid, violation_count, blocked_at, block_reason
         FROM exam_sessions
         WHERE exam_id = ? AND student_id = ? AND status = \'BLOCKED\'
         ORDER BY id DESC
         LIMIT 1
         FOR UPDATE'
    );
    $blockedStmt->execute([$examId, $studentId]);
    $blockedSession = $blockedStmt->fetch();

    if ($blockedSession) {
        $pdo->commit();
        json_response(false, [
            'status' => 'BLOCKED',
            'error' => 'session_blocked',
            'message' => 'Akses ujian diblokir. Hubungi Pengawas.',
            'session_uuid' => $blockedSession['session_uuid'],
            'violation_count' => (int)$blockedSession['violation_count'],
            'warning_limit' => $examWarningLimit,
            'block_limit' => $examBlockLimit,
            'blocked_at' => format_iso_wib($blockedSession['blocked_at']),
            'block_reason' => $blockedSession['block_reason'],
        ], 403);
    }

    // 5. Check if student already has an ACTIVE session for this exam (e.g. refresh / new tab)
    $activeStmt = $pdo->prepare(
        'SELECT id, session_uuid, violation_count, started_at,
                TIMESTAMPDIFF(SECOND, started_at, NOW()) AS elapsed_seconds
         FROM exam_sessions
         WHERE exam_id = ? AND student_id = ? AND status = \'ACTIVE\'
         ORDER BY id DESC
         LIMIT 1
         FOR UPDATE'
    );
    $activeStmt->execute([$examId, $studentId]);
    $activeSession = $activeStmt->fetch();

    if ($activeSession) {
        $elapsedSeconds = (int)($activeSession['elapsed_seconds'] ?? 0);
        $maxSeconds = min($examDurationMinutes * 60, STANSA_SESSION_TTL_SECONDS);

        if ($activeSession['started_at'] !== null && $elapsedSeconds >= $maxSeconds) {
            $expireStmt = $pdo->prepare(
                'UPDATE exam_sessions
                 SET status = \'EXPIRED\',
                     ended_at = COALESCE(ended_at, NOW()),
                     last_heartbeat_at = NOW(),
                     updated_at = NOW()
                 WHERE id = ?'
            );
            $expireStmt->execute([(int)$activeSession['id']]);
            $pdo->commit();

            json_response(false, [
                'status' => 'EXPIRED',
                'error' => 'session_expired',
                'message' => 'Waktu ujian untuk sesi Anda telah habis.',
                'session_uuid' => $activeSession['session_uuid'],
                'violation_count' => (int)$activeSession['violation_count'],
                'warning_limit' => $examWarningLimit,
                'block_limit' => $examBlockLimit,
                'started_at' => format_iso_wib($activeSession['started_at']),
            ], 403);
        }

        // Resume existing active session without resetting started_at or violation_count
        $freshToken = random_token();
        $resumeStmt = $pdo->prepare(
            'UPDATE exam_sessions
             SET session_token_hash = ?,
                 device_id = ?,
                 ip_address = ?,
                 user_agent = ?,
                 last_heartbeat_at = NOW(),
                 updated_at = NOW()
             WHERE id = ?'
        );
        $resumeStmt->execute([
            token_hash($freshToken),
            $deviceId,
            $ipAddress,
            $ua,
            (int)$activeSession['id'],
        ]);
        $pdo->commit();

        json_response(true, [
            'status' => 'ACTIVE',
            'resumed' => true,
            'session_uuid' => $activeSession['session_uuid'],
            'session_token' => $freshToken,
            'exam_code' => $exam['exam_code'],
            'exam_name' => $exam['exam_name'],
            'duration_minutes' => $examDurationMinutes,
            'warning_limit' => $examWarningLimit,
            'block_limit' => $examBlockLimit,
            'violation_count' => (int)$activeSession['violation_count'],
            'started_at' => format_iso_wib($activeSession['started_at']),
            'device_uid' => $deviceUid,
        ], 200);
    }

    // 6. Create brand-new ACTIVE session (new student or previously unblocked/finished)
    $sessionUuid = uuid_v4();
    $sessionToken = random_token();
    $sessionTokenHash = token_hash($sessionToken);

    $insertSession = $pdo->prepare(
        'INSERT INTO exam_sessions (
            session_uuid, session_token_hash, exam_id, student_id, device_id,
            ip_address, user_agent, status, violation_count,
            started_at, last_heartbeat_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, \'ACTIVE\', 0, NOW(), NOW())'
    );
    $insertSession->execute([
        $sessionUuid,
        $sessionTokenHash,
        $examId,
        $studentId,
        $deviceId,
        $ipAddress,
        $ua,
    ]);
    $newSessionId = (int)$pdo->lastInsertId();

    $createdStmt = $pdo->prepare('SELECT started_at FROM exam_sessions WHERE id = ? LIMIT 1');
    $createdStmt->execute([$newSessionId]);
    $createdRow = $createdStmt->fetch();

    $pdo->commit();

    json_response(true, [
        'status' => 'ACTIVE',
        'resumed' => false,
        'session_uuid' => $sessionUuid,
        'session_token' => $sessionToken,
        'exam_code' => $exam['exam_code'],
        'exam_name' => $exam['exam_name'],
        'duration_minutes' => $examDurationMinutes,
        'warning_limit' => $examWarningLimit,
        'block_limit' => $examBlockLimit,
        'violation_count' => 0,
        'started_at' => format_iso_wib($createdRow['started_at'] ?? null) ?? date(DATE_ATOM),
        'device_uid' => $deviceUid,
    ], 200);
} catch (Throwable $e) {
    if (isset($pdo) && $pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    json_response(false, [
        'error' => 'server_error',
        'message' => 'Terjadi gangguan pada server ujian. Silakan coba lagi.',
    ], 500);
}
