<?php
declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';

require_post();

$token = require_session_token();
$data = input_json();

$violationType = strtoupper(required_string($data, 'violation_type', 60));
$description = optional_string($data, 'description', 500);
$ipAddress = client_ip();
$ua = user_agent();

try {
    $pdo = db();
    // Verify token & session existence before starting transaction
    $sessionLookup = get_session_by_token($pdo, $token);
    $sessionId = (int)$sessionLookup['id'];

    $pdo->beginTransaction();

    $lockStmt = $pdo->prepare(
        'SELECT es.id, es.session_uuid, es.status, es.violation_count,
                es.started_at, es.blocked_at, es.block_reason,
                e.duration_minutes, e.warning_limit, e.block_limit
         FROM exam_sessions es
         JOIN exams e ON e.id = es.exam_id
         WHERE es.id = ?
         LIMIT 1
         FOR UPDATE'
    );
    $lockStmt->execute([$sessionId]);
    $row = $lockStmt->fetch();

    if (!$row) {
        $pdo->rollBack();
        json_response(false, ['error' => 'session_not_found'], 404);
    }

    $currentStatus = (string)$row['status'];
    $warningLimit = max(1, (int)$row['warning_limit']);
    $blockLimit = max(1, (int)$row['block_limit']);

    // If session is already terminated, return current authoritative status
    if (in_array($currentStatus, ['BLOCKED', 'EXPIRED', 'FINISHED'], true)) {
        $pdo->commit();
        json_response(true, [
            'status' => $currentStatus,
            'blocked' => $currentStatus === 'BLOCKED',
            'deduplicated' => false,
            'session_uuid' => $row['session_uuid'],
            'violation_count' => (int)$row['violation_count'],
            'warning_limit' => $warningLimit,
            'block_limit' => $blockLimit,
            'blocked_at' => $row['blocked_at'],
            'block_reason' => $row['block_reason'],
            'message' => $currentStatus === 'BLOCKED'
                ? 'Akses ujian diblokir. Hubungi Pengawas.'
                : 'Sesi ujian sudah berakhir.',
        ], 200);
    }

    // Deduplicate rapid duplicate violation events using STANSA_VIOLATION_DEDUP_SECONDS
    $dedupSeconds = max(0, (int)STANSA_VIOLATION_DEDUP_SECONDS);
    if ($dedupSeconds > 0) {
        $dedupStmt = $pdo->prepare(
            'SELECT id
             FROM violations
             WHERE session_id = ?
               AND violation_type = ?
               AND created_at >= DATE_SUB(NOW(), INTERVAL ' . $dedupSeconds . ' SECOND)
             ORDER BY id DESC
             LIMIT 1'
        );
        $dedupStmt->execute([$sessionId, $violationType]);
        if ($dedupStmt->fetch()) {
            $hbStmt = $pdo->prepare(
                'UPDATE exam_sessions SET last_heartbeat_at = NOW(), updated_at = NOW() WHERE id = ?'
            );
            $hbStmt->execute([$sessionId]);
            $pdo->commit();

            json_response(true, [
                'status' => $currentStatus,
                'blocked' => false,
                'deduplicated' => true,
                'session_uuid' => $row['session_uuid'],
                'violation_count' => (int)$row['violation_count'],
                'warning_limit' => $warningLimit,
                'block_limit' => $blockLimit,
            ], 200);
        }
    }

    // Record violation event in violations table
    $insertViolation = $pdo->prepare(
        'INSERT INTO violations (session_id, violation_type, description, ip_address, user_agent, created_at)
         VALUES (?, ?, ?, ?, ?, NOW())'
    );
    $insertViolation->execute([
        $sessionId,
        $violationType,
        $description,
        $ipAddress,
        $ua,
    ]);

    // Authoritative server-side count from violations table
    $countStmt = $pdo->prepare('SELECT COUNT(*) AS total FROM violations WHERE session_id = ?');
    $countStmt->execute([$sessionId]);
    $countRow = $countStmt->fetch();
    $newViolationCount = max((int)$row['violation_count'] + 1, (int)($countRow['total'] ?? 0));

    // Compare against exams.block_limit (never hardcoded to 3)
    if ($newViolationCount >= $blockLimit) {
        $reasonText = $description !== null && $description !== ''
            ? $violationType . ': ' . $description
            : 'Batas pelanggaran tercapai (' . $violationType . ')';
        $blockReason = mb_substr($reasonText, 0, 255);

        $blockStmt = $pdo->prepare(
            'UPDATE exam_sessions
             SET violation_count = ?,
                 status = \'BLOCKED\',
                 blocked_at = NOW(),
                 block_reason = ?,
                 last_heartbeat_at = NOW(),
                 updated_at = NOW()
             WHERE id = ?'
        );
        $blockStmt->execute([$newViolationCount, $blockReason, $sessionId]);
        $pdo->commit();

        json_response(true, [
            'status' => 'BLOCKED',
            'blocked' => true,
            'deduplicated' => false,
            'session_uuid' => $row['session_uuid'],
            'violation_count' => $newViolationCount,
            'warning_limit' => $warningLimit,
            'block_limit' => $blockLimit,
            'block_reason' => $blockReason,
            'message' => 'Akses ujian diblokir karena batas pelanggaran tercapai. Hubungi Pengawas.',
        ], 200);
    }

    $updateStmt = $pdo->prepare(
        'UPDATE exam_sessions
         SET violation_count = ?,
             last_heartbeat_at = NOW(),
             updated_at = NOW()
         WHERE id = ?'
    );
    $updateStmt->execute([$newViolationCount, $sessionId]);
    $pdo->commit();

    json_response(true, [
        'status' => 'ACTIVE',
        'blocked' => false,
        'deduplicated' => false,
        'session_uuid' => $row['session_uuid'],
        'violation_count' => $newViolationCount,
        'warning_limit' => $warningLimit,
        'block_limit' => $blockLimit,
    ], 200);
} catch (Throwable $e) {
    if (isset($pdo) && $pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    json_response(false, [
        'error' => 'server_error',
        'message' => 'Gagal mencatat pelanggaran di server.',
    ], 500);
}
