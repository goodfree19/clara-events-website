<?php
declare(strict_types=1);

namespace Clara\Inquiries;

use DateTimeImmutable;
use PDO;
use PHPMailer\PHPMailer\PHPMailer;
use RuntimeException;
use Throwable;

const NEWS_EMAIL = 'claraphotographybicol@gmail.com';
const TOKEN_LIFETIME = 7200;
const ATTEMPT_LIMIT = 40;
const SUBMISSION_LIMIT = 5;

if (pathKey((string) realpath($_SERVER['SCRIPT_FILENAME'] ?? '')) === pathKey(__FILE__)) {
    http_response_code(404);
    exit;
}

function pathKey(string $path): string
{
    $path = rtrim(str_replace('\\', '/', $path), '/');
    return DIRECTORY_SEPARATOR === '\\' ? strtolower($path) : $path;
}

function inside(string $path, string $root): bool
{
    return pathKey($path) === pathKey($root) || str_starts_with(pathKey($path), pathKey($root) . '/');
}

function privatePath(string $path, string $directory): string
{
    $real = realpath($path);
    if ($real === false || !is_file($real) || !inside($real, $directory)) {
        throw new RuntimeException('The private inquiry file is unavailable.');
    }
    return $real;
}

function loopbackTest(string $origin): bool
{
    return in_array(PHP_SAPI, ['cli', 'cli-server'], true)
        && preg_match('~\Ahttp://127\.0\.0\.1:[1-9][0-9]{0,4}\z~D', $origin) === 1;
}

function readConfig(string $root): array
{
    $expected = dirname($root) . DIRECTORY_SEPARATOR . 'clara-private';
    $directory = realpath($expected);
    if ($directory === false || pathKey($directory) !== pathKey($expected) || inside($directory, $root)) {
        throw new RuntimeException('The private inquiry directory is unavailable.');
    }

    $config = require privatePath($directory . '/inquiry-config.php', $directory);
    if (!is_array($config) || !is_bool($config['enabled'] ?? null)) {
        throw new RuntimeException('The inquiry configuration is invalid.');
    }
    $config['directory'] = $directory;
    return $config;
}

function validateConfig(array $config): array
{
    $origin = $config['origin'] ?? '';
    $secret = $config['secret'] ?? '';
    if (!is_string($origin) || !is_string($secret) || preg_match('/\A[0-9a-fA-F]{64}\z/D', $secret) !== 1) {
        throw new RuntimeException('The inquiry origin or secret is invalid.');
    }
    $test = loopbackTest($origin);
    if (!$test && preg_match('~\Ahttps://[a-z0-9]+(?:[.-][a-z0-9]+)*\.[a-z]{2,}\z~D', $origin) !== 1) {
        throw new RuntimeException('An exact HTTPS origin is required.');
    }

    $db = $config['database'] ?? [];
    $smtp = $config['smtp'] ?? [];
    if (!is_array($db) || !in_array($db['host'] ?? null, ['localhost', '127.0.0.1'], true)
        || !validPort($db['port'] ?? null) || !is_string($db['name'] ?? null)
        || preg_match('/\A[A-Za-z0-9_]+\z/D', $db['name']) !== 1
        || !nonEmpty($db['user'] ?? null) || !nonEmpty($db['password'] ?? null)) {
        throw new RuntimeException('The inquiry database configuration is invalid.');
    }
    if (!is_array($smtp) || !nonEmpty($smtp['host'] ?? null)
        || filter_var($smtp['host'], FILTER_VALIDATE_DOMAIN, FILTER_FLAG_HOSTNAME) === false
        || !validPort($smtp['port'] ?? null) || !in_array($smtp['encryption'] ?? null, ['smtps', 'starttls'], true)
        || (!$test && $smtp['port'] !== ($smtp['encryption'] === 'smtps' ? 465 : 587))
        || !nonEmpty($smtp['username'] ?? null) || !nonEmpty($smtp['password'] ?? null)
        || !is_string($smtp['from'] ?? null) || !filter_var($smtp['from'], FILTER_VALIDATE_EMAIL)) {
        throw new RuntimeException('The private SMTP configuration is invalid.');
    }
    if (!extension_loaded('openssl')) {
        throw new RuntimeException('The PHP OpenSSL extension is required.');
    }
    $directory = $config['directory'];
    $autoload = privatePath($directory . '/vendor/autoload.php', $directory);
    require_once $autoload;
    if (!class_exists(PHPMailer::class)) {
        throw new RuntimeException('The private SMTP dependency is unavailable.');
    }
    if (isset($smtp['ca_file'])) {
        $config['smtp']['ca_file'] = privatePath($smtp['ca_file'], $directory);
    }
    return $config;
}

function nonEmpty(mixed $value): bool
{
    return is_string($value) && trim($value) !== '';
}

function validPort(mixed $port): bool
{
    return is_int($port) && $port >= 1 && $port <= 65535;
}

function database(array $config): PDO
{
    $settings = $config['database'];
    return new PDO("mysql:host={$settings['host']};port={$settings['port']};dbname={$settings['name']};charset=utf8mb4",
        $settings['user'], $settings['password'], [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_TIMEOUT => 4,
        ]);
}

function requireSchema(PDO $db): void
{
    $checks = [
        'SELECT reference, received_at, payload, notification_attempts, notification_next_at, notified_at FROM clara_inquiries LIMIT 0',
        'SELECT request_id, payload_hash, reference FROM clara_inquiry_requests LIMIT 0',
        'SELECT fingerprint, reference, expires_at FROM clara_inquiry_duplicates LIMIT 0',
        'SELECT fingerprint, window_start, attempts FROM clara_inquiry_limits LIMIT 0',
    ];
    foreach ($checks as $sql) {
        $db->query($sql)->closeCursor();
    }
}

function run(PDO $db, string $sql, array $params): \PDOStatement
{
    $statement = $db->prepare($sql);
    $statement->execute($params);
    return $statement;
}

function normalizeInquiry(array $submission): array
{
    $limits = [
        'name' => 120, 'email' => 254, 'phone' => 40, 'event_type' => 120,
        'event_date' => 10, 'location' => 180, 'guests' => 7, 'budget' => 120, 'message' => 3000,
    ];
    $values = [];
    $errors = [];
    foreach ($limits as $field => $limit) {
        $input = $submission[$field] ?? '';
        $normalized = is_string($input) ? str_replace(["\r\n", "\r"], "\n", $input) : '';
        $value = trim($normalized);
        $controls = $field === 'message' ? '/[\x00-\x08\x0B-\x1F\x7F]/' : '/[\x00-\x1F\x7F]/';
        $length = preg_match_all('/./us', $value);
        if (!is_string($input) || $length === false || $length > $limit || preg_match($controls, $normalized)) {
            $errors[$field] = "Enter valid text of up to $limit characters for this field.";
        }
        $values[$field] = $value;
    }
    if ($values['name'] === '') {
        $errors['name'] ??= 'Enter your full name.';
    }
    if (!filter_var($values['email'], FILTER_VALIDATE_EMAIL)) {
        $errors['email'] ??= 'Enter a valid email address.';
    }
    if ($values['guests'] !== '' && preg_match('/\A(?:[1-9][0-9]{0,5}|1000000)\z/D', $values['guests']) !== 1) {
        $errors['guests'] ??= 'Enter a whole number between 1 and 1,000,000.';
    }
    if ($values['event_date'] !== '' && !isset($errors['event_date'])) {
        $date = DateTimeImmutable::createFromFormat('!Y-m-d', $values['event_date']);
        if ($date === false || $date->format('Y-m-d') !== $values['event_date'] || str_starts_with($values['event_date'], '0000')) {
            $errors['event_date'] = 'Enter a valid event date.';
        }
    }
    return [$values, $errors];
}

function signature(string $key, string $purpose, string $value): string
{
    return hash_hmac('sha256', $purpose . '|' . $value, hex2bin($key));
}

function allowSubmission(PDO $db, string $fingerprint, int $window, int $limit): bool
{
    // Native PDO MySQL returns zero affected rows for an unchanged row at the cap.
    return run($db, 'INSERT INTO clara_inquiry_limits (fingerprint, window_start) VALUES (?, ?)
        ON DUPLICATE KEY UPDATE attempts = IF(attempts < ?, attempts + 1, attempts)', [$fingerprint, $window, $limit])->rowCount() > 0;
}

function storeInquiry(PDO $db, string $requestId, string $payload, string $payloadHash, string $rateKey, int $window): array
{
    $db->beginTransaction();
    try {
        // The upserts acquire exclusive row locks for matching request IDs and matching form content.
        run($db, 'INSERT INTO clara_inquiry_requests (request_id, payload_hash) VALUES (?, ?)
            ON DUPLICATE KEY UPDATE request_id = request_id', [$requestId, $payloadHash]);
        $request = run($db, 'SELECT payload_hash, reference FROM clara_inquiry_requests WHERE request_id = ? FOR UPDATE', [$requestId])->fetch();
        if (!hash_equals($request['payload_hash'], $payloadHash)) {
            $db->rollBack();
            return [409, null];
        }
        if ($request['reference'] !== null) {
            $db->commit();
            return [200, $request['reference']];
        }

        run($db, 'INSERT INTO clara_inquiry_duplicates (fingerprint, expires_at) VALUES (?, UTC_TIMESTAMP())
            ON DUPLICATE KEY UPDATE fingerprint = fingerprint', [$payloadHash]);
        $duplicate = run($db, 'SELECT reference FROM clara_inquiry_duplicates WHERE fingerprint = ? AND expires_at > UTC_TIMESTAMP() FOR UPDATE', [$payloadHash])->fetchColumn();
        if ($duplicate !== false && $duplicate !== null) {
            run($db, 'UPDATE clara_inquiry_requests SET reference = ? WHERE request_id = ?', [$duplicate, $requestId]);
            $db->commit();
            return [200, $duplicate];
        }
        if (!allowSubmission($db, $rateKey, $window, SUBMISSION_LIMIT)) {
            $db->rollBack();
            return [429, null];
        }

        $reference = strtoupper(bin2hex(random_bytes(6)));
        run($db, 'INSERT INTO clara_inquiries (reference, received_at, payload, notification_next_at)
            VALUES (?, UTC_TIMESTAMP(), ?, UTC_TIMESTAMP())', [$reference, $payload]);
        run($db, 'UPDATE clara_inquiry_requests SET reference = ? WHERE request_id = ?', [$reference, $requestId]);
        run($db, 'UPDATE clara_inquiry_duplicates SET reference = ?, expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 10 MINUTE)
            WHERE fingerprint = ?', [$reference, $payloadHash]);
        $db->commit();
        return [201, $reference];
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
}

function mailer(array $settings): PHPMailer
{
    $mail = new PHPMailer(true);
    $mail->isSMTP();
    $mail->Host = $settings['host'];
    $mail->Port = $settings['port'];
    $mail->SMTPAuth = true;
    $mail->Username = $settings['username'];
    $mail->Password = $settings['password'];
    $mail->SMTPSecure = $settings['encryption'] === 'smtps' ? PHPMailer::ENCRYPTION_SMTPS : PHPMailer::ENCRYPTION_STARTTLS;
    $mail->SMTPAutoTLS = false;
    $mail->Timeout = 10;
    $mail->getSMTPInstance()->Timelimit = 15;
    $mail->SMTPOptions = ['ssl' => ['verify_peer' => true, 'verify_peer_name' => true, 'allow_self_signed' => false]];
    if (isset($settings['ca_file'])) {
        $mail->SMTPOptions['ssl']['cafile'] = $settings['ca_file'];
    }
    $mail->CharSet = PHPMailer::CHARSET_UTF8;
    $mail->setFrom($settings['from'], 'Clara Events website');
    $mail->addAddress(NEWS_EMAIL);
    return $mail;
}
