<?php
declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
    json_response(false, ['error' => 'method_not_allowed'], 405);
}

require_admin();

$allowedStatuses = ['READY', 'ACTIVE', 'EXPIRED', 'BLOCKED', 'FINISHED'];
$statusFilter = strtoupper(trim((string)($_GET['status'] ?? 'ALL')));
$examCodeFilter = trim((string)($_GET['exam_code'] ?? ''));
$searchFilter = trim((string)($_GET['search'] ?? ''));
$limit = isset($_GET['limit']) && is_numeric($_GET['limit'])
    ? max(1, min(300, (int)$_GET['limit']))
    : 100;

try {
    $pdo = db();

    $whereClauses = [];
    $params = [];

    if ($statusFilter !== '' && $statusFilter !== 'ALL' && in_array($statusFilter, $allowedStatuses, true)) {
        $whereClauses[] = 'es.status = ?';
        $params[] = $statusFilter;
    }

    if ($examCodeFilter !== '') {
        $whereClauses[] = 'e.exam_code = ?';
        $params[] = mb_substr($examCodeFilter, 0, 100);
    }

    if ($searchFilter !== '') {
        $like = '%' . mb_substr($searchFilter, 0, 100) . '%';
        $whereClauses[] = '(s.name LIKE ? OR s.student_number LIKE ? OR s.class_name LIKE ? OR e.exam_name LIKE ? OR e.exam_code LIKE ? OR d.device_uid LIKE ?)';
        array_push($params, $like, $like, $like, $like, $like, $like);
    }

    $whereSql = count($whereClauses) > 0 ? 'WHERE ' . implode(' AND ', $whereClauses) : '';

    $sql = 'SELECT es.id,
                   es.session_uuid,
                   es.status,
                   es.violation_count,
                   es.ip_address,
                   es.started_at,
                   es.ended_at,
                   es.last_heartbeat_at,
                   es.blocked_at,
                   es.block_reason,
                   es.created_at,
                   es.updated_at,
                   e.exam_code,
                   e.exam_name,
                   e.duration_minutes,
                   e.warning_limit,
                   e.block_limit,
                   s.student_number,
                   s.name AS student_name,
                   s.class_name,
                   d.device_uid,
                   d.device_type,
                   d.os,
                   d.browser
            FROM exam_sessions es
            JOIN exams e ON e.id = es.exam_id
            JOIN students s ON s.id = es.student_id
            LEFT JOIN devices d ON d.id = es.device_id
            ' . $whereSql . '
            ORDER BY FIELD(es.status, \'BLOCKED\', \'ACTIVE\', \'READY\', \'EXPIRED\', \'FINISHED\') ASC,
                     COALESCE(es.blocked_at, es.updated_at, es.created_at) DESC
            LIMIT ' . $limit;

    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    $rows = $stmt->fetchAll();

    $summary = [
        'total' => 0,
        'blocked' => 0,
        'active' => 0,
        'ready' => 0,
        'expired' => 0,
        'finished' => 0,
    ];

    $summaryStmt = $pdo->query('SELECT status, COUNT(*) AS cnt FROM exam_sessions GROUP BY status');
    foreach ($summaryStmt->fetchAll() as $item) {
        $st = strtolower((string)$item['status']);
        $cnt = (int)$item['cnt'];
        $summary['total'] += $cnt;
        if (array_key_exists($st, $summary)) {
            $summary[$st] = $cnt;
        }
    }

    $sessions = array_map(static function (array $row): array {
        return [
            'session_uuid' => $row['session_uuid'],
            'status' => $row['status'],
            'violation_count' => (int)$row['violation_count'],
            'warning_limit' => (int)$row['warning_limit'],
            'block_limit' => (int)$row['block_limit'],
            'exam_code' => $row['exam_code'],
            'exam_name' => $row['exam_name'],
            'duration_minutes' => (int)$row['duration_minutes'],
            'student_number' => $row['student_number'],
            'student_name' => $row['student_name'],
            'class_name' => $row['class_name'],
            'device_uid' => $row['device_uid'],
            'device_type' => $row['device_type'],
            'os' => $row['os'],
            'browser' => $row['browser'],
            'ip_address' => $row['ip_address'],
            'started_at' => $row['started_at'],
            'ended_at' => $row['ended_at'],
            'last_heartbeat_at' => $row['last_heartbeat_at'],
            'blocked_at' => $row['blocked_at'],
            'block_reason' => $row['block_reason'],
        ];
    }, $rows);

    json_response(true, [
        'summary' => $summary,
        'sessions' => $sessions,
    ], 200);
} catch (Throwable $e) {
    json_response(false, [
        'error' => 'server_error',
        'message' => 'Gagal memuat daftar sesi ujian dari database.',
    ], 500);
}
