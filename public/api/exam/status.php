<?php
declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if (!in_array($method, ['GET', 'POST'], true)) {
    json_response(false, ['error' => 'method_not_allowed'], 405);
}

$token = require_session_token();
$payload = $method === 'POST' ? input_json() : [];
$requestMarkFinished = !empty($payload['mark_finished']);

function format_status_iso_wib(?string $mysqlDatetime): ?string {
    if ($mysqlDatetime === null || $mysqlDatetime === '') {
        return null;
    }
    $dt = DateTimeImmutable::createFromFormat('Y-m-d H:i:s', $mysqlDatetime, new DateTimeZone('+07:00'));
    return $dt ? $dt->format(DATE_ATOM) : $mysqlDatetime;
}

try {
    $pdo = db();
    $session = get_session_by_token($pdo, $token);

    $sessionId = (int)$session['id'];
    $status = (string)$session['status'];
    $durationMinutes = max(1, (int)$session['duration_minutes']);
    $maxSeconds = min($durationMinutes * 60, STANSA_SESSION_TTL_SECONDS);

    $elapsedStmt = $pdo->prepare(
        'SELECT TIMESTAMPDIFF(SECOND, started_at, NOW()) AS elapsed_seconds
         FROM exam_sessions
         WHERE id = ?
         LIMIT 1'
    );
    $elapsedStmt->execute([$sessionId]);
    $elapsedRow = $elapsedStmt->fetch();
    $elapsedSeconds = $session['started_at'] !== null ? max(0, (int)($elapsedRow['elapsed_seconds'] ?? 0)) : 0;
    $remainingSeconds = max(0, ($durationMinutes * 60) - $elapsedSeconds);

    if ($status === 'ACTIVE' && $session['started_at'] !== null && $elapsedSeconds >= $maxSeconds) {
        $expireStmt = $pdo->prepare(
            'UPDATE exam_sessions
             SET status = \'EXPIRED\',
                 ended_at = COALESCE(ended_at, NOW()),
                 last_heartbeat_at = NOW(),
                 updated_at = NOW()
             WHERE id = ? AND status = \'ACTIVE\''
        );
        $expireStmt->execute([$sessionId]);
        $status = 'EXPIRED';
        $remainingSeconds = 0;
    } elseif ($status === 'EXPIRED' && $requestMarkFinished) {
        $finishStmt = $pdo->prepare(
            'UPDATE exam_sessions
             SET status = \'FINISHED\',
                 ended_at = COALESCE(ended_at, NOW()),
                 last_heartbeat_at = NOW(),
                 updated_at = NOW()
             WHERE id = ? AND status = \'EXPIRED\''
        );
        $finishStmt->execute([$sessionId]);
        $status = 'FINISHED';
        $remainingSeconds = 0;
    } else {
        $heartbeatStmt = $pdo->prepare(
            'UPDATE exam_sessions
             SET last_heartbeat_at = NOW(),
                 updated_at = NOW()
             WHERE id = ?'
        );
        $heartbeatStmt->execute([$sessionId]);
    }

    json_response(true, [
        'status' => $status,
        'session_uuid' => $session['session_uuid'],
        'exam_code' => $session['exam_code'],
        'exam_name' => $session['exam_name'],
        'duration_minutes' => $durationMinutes,
        'remaining_seconds' => $remainingSeconds,
        'violation_count' => (int)$session['violation_count'],
        'warning_limit' => (int)$session['warning_limit'],
        'block_limit' => (int)$session['block_limit'],
        'started_at' => format_status_iso_wib($session['started_at']),
        'blocked_at' => format_status_iso_wib($session['blocked_at']),
        'block_reason' => $session['block_reason'],
        'student_number' => $session['student_number'],
        'student_name' => $session['student_name'],
        'class_name' => $session['class_name'],
        'device_uid' => $session['device_uid'],
    ], 200);
} catch (Throwable $e) {
    json_response(false, [
        'error' => 'server_error',
        'message' => 'Gagal memeriksa status sesi ujian.',
    ], 500);
}
