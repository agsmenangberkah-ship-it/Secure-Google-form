<?php
declare(strict_types=1);

require_once __DIR__ . '/config.php';
require_once __DIR__ . '/db.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: strict-origin-when-cross-origin');

$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
if ($origin === STANSA_ALLOWED_ORIGIN) {
    header('Access-Control-Allow-Origin: ' . STANSA_ALLOWED_ORIGIN);
    header('Vary: Origin');
    header('Access-Control-Allow-Credentials: true');
}
header('Access-Control-Allow-Headers: Content-Type, X-STANSA-ADMIN-KEY, X-STANSA-SESSION-TOKEN');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
    http_response_code(204);
    exit;
}

function json_response(bool $ok, array $data = [], int $status = 200): never {
    http_response_code($status);
    echo json_encode(array_merge(['ok' => $ok], $data), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function require_post(): void {
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
        json_response(false, ['error' => 'method_not_allowed'], 405);
    }
}

function input_json(): array {
    $raw = file_get_contents('php://input') ?: '';
    if ($raw === '') return [];
    $data = json_decode($raw, true);
    if (!is_array($data)) json_response(false, ['error' => 'invalid_json'], 400);
    return $data;
}

function client_ip(): string {
    // Use REMOTE_ADDR by default. Do not trust X-Forwarded-For unless your
    // hosting proxy is explicitly configured and trusted.
    return substr((string)($_SERVER['REMOTE_ADDR'] ?? ''), 0, 45);
}

function user_agent(): string {
    return substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 2000);
}

function require_admin(): void {
    $key = (string)($_SERVER['HTTP_X_STANSA_ADMIN_KEY'] ?? '');
    if ($key === '' || !hash_equals(STANSA_ADMIN_API_KEY, $key)) {
        json_response(false, ['error' => 'admin_unauthorized'], 401);
    }
}

function require_session_token(): string {
    $token = (string)($_SERVER['HTTP_X_STANSA_SESSION_TOKEN'] ?? '');
    if ($token === '') json_response(false, ['error' => 'session_token_required'], 401);
    return $token;
}

function token_hash(string $token): string {
    return hash('sha256', $token);
}

function random_token(): string {
    return bin2hex(random_bytes(32));
}

function uuid_v4(): string {
    $data = random_bytes(16);
    $data[6] = chr((ord($data[6]) & 0x0f) | 0x40);
    $data[8] = chr((ord($data[8]) & 0x3f) | 0x80);
    return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($data), 4));
}

function required_string(array $data, string $key, int $max = 255): string {
    $value = trim((string)($data[$key] ?? ''));
    if ($value === '') json_response(false, ['error' => $key . '_required'], 422);
    if (mb_strlen($value) > $max) json_response(false, ['error' => $key . '_too_long'], 422);
    return $value;
}

function optional_string(array $data, string $key, int $max = 255): ?string {
    if (!isset($data[$key])) return null;
    $value = trim((string)$data[$key]);
    if ($value === '') return null;
    return mb_substr($value, 0, $max);
}

function get_session_by_token(PDO $pdo, string $token): array {
    $stmt = $pdo->prepare('SELECT es.*, e.exam_code, e.exam_name, e.duration_minutes, e.warning_limit, e.block_limit,
                                  s.student_number, s.name AS student_name, s.class_name,
                                  d.device_uid
                           FROM exam_sessions es
                           JOIN exams e ON e.id = es.exam_id
                           JOIN students s ON s.id = es.student_id
                           LEFT JOIN devices d ON d.id = es.device_id
                           WHERE es.session_token_hash = ? LIMIT 1');
    $stmt->execute([token_hash($token)]);
    $row = $stmt->fetch();
    if (!$row) json_response(false, ['error' => 'session_not_found'], 404);
    return $row;
}
