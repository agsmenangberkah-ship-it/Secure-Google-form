<?php
declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
    json_response(false, ['error' => 'method_not_allowed'], 405);
}

require_admin();

$requiredTables = [
    'exams',
    'students',
    'devices',
    'exam_sessions',
    'violations',
    'admin_actions',
];

try {
    $pdo = db();
    $pdo->query('SELECT 1');

    $existing = [];
    $stmt = $pdo->query('SHOW TABLES');
    foreach ($stmt->fetchAll(PDO::FETCH_NUM) as $row) {
        if (isset($row[0])) {
            $existing[(string)$row[0]] = true;
        }
    }

    $tableStatus = [];
    $allReady = true;
    foreach ($requiredTables as $table) {
        $exists = isset($existing[$table]);
        $tableStatus[$table] = $exists;
        if (!$exists) {
            $allReady = false;
        }
    }

    json_response(true, [
        'app' => STANSA_APP_NAME,
        'database' => 'connected',
        'tables' => $tableStatus,
        'all_tables_ready' => $allReady,
        'server_time' => date(DATE_ATOM),
    ], 200);
} catch (Throwable $e) {
    json_response(false, [
        'app' => STANSA_APP_NAME,
        'database' => 'error',
        'error' => 'database_connection_failed',
        'message' => 'Koneksi ke database MySQL gagal.',
    ], 500);
}
