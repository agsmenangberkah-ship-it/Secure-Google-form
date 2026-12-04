<?php
declare(strict_types=1);

// STANSA PATCH 5B
// IMPORTANT: keep your existing server config.php on cPanel, or replace
// STANSA_DB_PASSWORD and STANSA_ADMIN_API_KEY directly on the server before production.
// Never put these values in React/frontend code.

const STANSA_DB_HOST = 'localhost';
const STANSA_DB_NAME = 'andriganda1_STANSA_PATCH_5A_DATABASE';
const STANSA_DB_USER = 'andriganda1_andri12345';
const STANSA_DB_PASSWORD = 'GANTI_DENGAN_PASSWORD_DATABASE_ANDA';

const STANSA_ALLOWED_ORIGIN = 'https://secure.smpn1tjssmd.sch.id';
const STANSA_ADMIN_API_KEY = 'GANTI_DENGAN_ADMIN_API_KEY_ANDA';

const STANSA_SESSION_TTL_SECONDS = 86400;
const STANSA_VIOLATION_DEDUP_SECONDS = 2;

const STANSA_APP_NAME = 'STANSA SECURE FORM';
