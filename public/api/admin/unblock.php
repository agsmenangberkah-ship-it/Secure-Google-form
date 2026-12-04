<?php
declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';

require_post();
require_admin();

$data = input_json();
$sessionUuid = required_string($data, 'session_uuid', 36);
$adminActor = optional_string($data, 'admin_actor', 255) ?? 'Admin / Pengawas';
$reason = optional_string($data, 'reason', 500) ?? 'Buka blokir oleh Admin/Pengawas';
$ipAddress = client_ip();

try {
    $pdo = db();
    $pdo->beginTransaction();

    $stmt = $pdo->prepare(
        'SELECT es.id, es.session_uuid, es.exam_id, es.student_id, es.status,
                es.violation_count, s.name AS student_name, s.student_number,
                e.exam_code, e.exam_name
         FROM exam_sessions es
         JOIN students s ON s.id = es.student_id
         JOIN exams e ON e.id = es.exam_id
         WHERE es.session_uuid = ?
         LIMIT 1
         FOR UPDATE'
    );
    $stmt->execute([$sessionUuid]);
    $session = $stmt->fetch();

    if (!$session) {
        $pdo->rollBack();
        json_response(false, [
            'error' => 'session_not_found',
            'message' => 'Sesi ujian tidak ditemukan.',
        ], 404);
    }

    if ((string)$session['status'] !== 'BLOCKED') {
        $pdo->rollBack();
        json_response(false, [
            'error' => 'session_not_blocked',
            'message' => 'Sesi ini tidak berstatus BLOCKED (status saat ini: ' . $session['status'] . ').',
            'status' => $session['status'],
        ], 409);
    }

    // NEVER DELETE violations or exam_sessions rows.
    // Transition BLOCKED -> FINISHED and revoke the old session token hash so student can start a fresh session.
    $updateStmt = $pdo->prepare(
        'UPDATE exam_sessions
         SET status = \'FINISHED\',
             ended_at = COALESCE(ended_at, NOW()),
             session_token_hash = NULL,
             updated_at = NOW()
         WHERE id = ?'
    );
    $updateStmt->execute([(int)$session['id']]);

    // Record audit entry in admin_actions
    $auditDesc = mb_substr(
        sprintf(
            'Unblock %s (%s) pada ujian %s [%d pelanggaran]. Catatan: %s',
            (string)$session['student_name'],
            (string)($session['student_number'] ?? '-'),
            (string)$session['exam_code'],
            (int)$session['violation_count'],
            $reason
        ),
        0,
        1000
    );

    $actionStmt = $pdo->prepare(
        'INSERT INTO admin_actions (exam_id, session_id, admin_actor, action_type, description, ip_address, created_at)
         VALUES (?, ?, ?, \'UNBLOCK_SESSION\', ?, ?, NOW())'
    );
    $actionStmt->execute([
        (int)$session['exam_id'],
        (int)$session['id'],
        $adminActor,
        $auditDesc,
        $ipAddress,
    ]);

    $pdo->commit();

    json_response(true, [
        'session_uuid' => $session['session_uuid'],
        'previous_status' => 'BLOCKED',
        'status' => 'FINISHED',
        'student_name' => $session['student_name'],
        'student_number' => $session['student_number'],
        'exam_code' => $session['exam_code'],
        'exam_name' => $session['exam_name'],
        'message' => 'Blokir berhasil dibuka. Siswa kini dapat memulai sesi ujian baru.',
    ], 200);
} catch (Throwable $e) {
    if (isset($pdo) && $pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    json_response(false, [
        'error' => 'server_error',
        'message' => 'Gagal membuka blokir sesi ujian.',
    ], 500);
}
