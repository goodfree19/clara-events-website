<?php
declare(strict_types=1);

namespace Clara\Inquiries;

use RuntimeException;
use Throwable;

require __DIR__ . '/inquiry-common.php';

ini_set('display_errors', '0');
header('Cache-Control: no-store');
header('Vary: Accept');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex');

function respond(int $status, string $message, array $details = []): never
{
    http_response_code($status);
    if (str_contains($_SERVER['HTTP_ACCEPT'] ?? '', 'application/json') || ($_SERVER['REQUEST_METHOD'] ?? '') === 'GET'
        || ($details['code'] ?? '') === 'captcha') {
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode(['message' => $message] + $details, JSON_THROW_ON_ERROR);
        exit;
    }

    header('Content-Type: text/html; charset=utf-8');
    $title = $status < 300 ? 'Inquiry received' : 'Inquiry unavailable';
    $content = htmlspecialchars($message, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $errors = '';
    foreach ($details['fields'] ?? [] as $error) {
        $errors .= '<li>' . htmlspecialchars($error, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') . '</li>';
    }
    echo '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
        . '<title>' . $title . ' | Clara Events</title><link rel="stylesheet" href="/assets/css/tokens.css">'
        . '<link rel="stylesheet" href="/assets/css/site.css"><main class="shell narrow section prose"><h1>' . $title . '</h1>'
        . '<p>' . $content . '</p>' . ($errors ? '<ul>' . $errors . '</ul>' : '')
        . '<a href="/contact/#inquiry">Return to the inquiry page</a></main></html>';
    exit;
}

function requestOrigin(): string
{
    if (isset($_SERVER['HTTP_ORIGIN'])) {
        return $_SERVER['HTTP_ORIGIN'];
    }
    $referer = parse_url($_SERVER['HTTP_REFERER'] ?? '');
    if (!is_array($referer) || !isset($referer['scheme'], $referer['host'])) {
        return '';
    }
    return $referer['scheme'] . '://' . $referer['host'] . (isset($referer['port']) ? ':' . $referer['port'] : '');
}

function validFormToken(mixed $value, string $secret, string $address, int $now): bool
{
    if (!is_string($value) || preg_match('/\A([0-9]{10})\.([0-9a-f]{32})\.([0-9a-f]{64})\z/D', $value, $parts) !== 1) {
        return false;
    }
    $age = $now - (int) $parts[1];
    return $age >= 2 && $age <= TOKEN_LIFETIME
        && hash_equals(signature($secret, 'form', "$address|{$parts[1]}.{$parts[2]}"), $parts[3]);
}

function rateLimited(int $window): never
{
    header('Retry-After: ' . max(1, $window + 3600 - time()));
    respond(429, 'Too many inquiries were sent from this connection. Please try again later or reach out through Facebook.');
}

$method = $_SERVER['REQUEST_METHOD'] ?? '';
if (!in_array($method, ['GET', 'POST'], true)) {
    header('Allow: GET, POST');
    respond(405, 'Use the inquiry form to contact Clara Events.');
}
if ($method === 'POST') {
    if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > 65536) {
        respond(413, 'Your inquiry is too long. Please shorten your message.');
    }
    $contentType = strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0]));
    if ($contentType !== 'application/x-www-form-urlencoded') {
        respond(415, 'Please submit your inquiry from the website form.');
    }
}

$closed = 'Website submissions are currently closed. Please reach out through Facebook.';
try {
    $documentRoot = $_SERVER['DOCUMENT_ROOT'] ?? '';
    $root = $documentRoot === '' ? false : realpath($documentRoot);
    if ($root === false) {
        throw new RuntimeException('The web document root is unavailable.');
    }
    $config = readConfig($root);
    if (!$config['enabled']) {
        respond(503, $closed, ['available' => false]);
    }

    $config = validateConfig($config);
    $turnstile = turnstileConfig($config);
    $origin = $config['origin'];
    $test = loopbackTest($origin);
    $https = in_array(strtolower($_SERVER['HTTPS'] ?? ''), ['on', '1'], true)
        || (int) ($_SERVER['SERVER_PORT'] ?? 0) === 443;
    $headerOrigin = $_SERVER['HTTP_ORIGIN'] ?? null;
    $fetchSite = $_SERVER['HTTP_SEC_FETCH_SITE'] ?? '';
    $authority = substr($origin, strpos($origin, '://') + 3);
    if ((!$https && !$test) || strcasecmp($_SERVER['HTTP_HOST'] ?? '', $authority) !== 0
        || ($headerOrigin !== null && $headerOrigin !== $origin)
        || in_array($fetchSite, ['cross-site', 'same-site'], true)
        || ($method === 'POST' && requestOrigin() !== $origin)) {
        respond(403, 'Please submit your inquiry from the Clara Events website.');
    }

    $address = $_SERVER['REMOTE_ADDR'] ?? '';
    $network = inet_pton($address);
    if ($network === false) {
        throw new RuntimeException('A client address is unavailable.');
    }
    if (str_starts_with($network, str_repeat("\0", 10) . "\xFF\xFF")) {
        $network = substr($network, 12);
    }
    $address = bin2hex($network);
    // Limit IPv6 by /64 so rotating addresses within one network does not reset the counter.
    $rateAddress = bin2hex(substr($network, 0, 8));
    $secret = $config['secret'];
    $db = database($config);
    $now = time();
    $window = intdiv($now, 3600) * 3600;

    if ($method === 'GET') {
        requireSchema($db);
        $token = $now . '.' . bin2hex(random_bytes(16));
        respond(200, 'The event inquiry form is available.', [
            'available' => true,
            'form_token' => $token . '.' . signature($secret, 'form', "$address|$token"),
            'turnstile_site_key' => $turnstile['site_key'],
        ]);
    }
    if (!allowSubmission($db, signature($secret, 'attempt', $rateAddress), $window, ATTEMPT_LIMIT)) {
        rateLimited($window);
    }
    if (($_POST['company_website'] ?? '') !== '') {
        respond(400, 'We couldn’t accept this submission. Please reach out through Facebook.');
    }
    if (!validFormToken($_POST['form_token'] ?? null, $secret, $address, $now)) {
        respond(403, 'The inquiry form needs to be refreshed. Please try again.', ['code' => 'form_token']);
    }

    [$values, $errors] = normalizeInquiry($_POST);
    if ($errors) {
        respond(422, 'Check the highlighted fields and try again.', ['fields' => $errors]);
    }
    $requestId = $_POST['request_id'] ?? bin2hex(random_bytes(16));
    if (!is_string($requestId)
        || preg_match('/\A(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\z/iD', $requestId) !== 1) {
        respond(400, 'Please reload the inquiry page and try again.');
    }
    $requestId = strtolower(str_replace('-', '', $requestId));
    $hostname = parse_url($origin, PHP_URL_HOST);
    if (!verifyTurnstile($_POST['turnstile_token'] ?? null, $turnstile['secret_key'], $hostname)) {
        respond(422, 'Please complete the security check and try again.', ['code' => 'captcha']);
    }
    $payload = json_encode($values, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
    $fingerprint = signature($secret, 'inquiry', $payload);
    [$status, $reference] = storeInquiry($db, $requestId, $payload, $fingerprint, signature($secret, 'submitted', $rateAddress), $window);
    if ($status === 409) {
        respond(409, 'Please reload the inquiry page before sending a different inquiry.');
    }
    if ($status === 429) {
        rateLimited($window);
    }
    respond($status, "Your inquiry was received. Reference $reference.", ['stored' => true, 'reference' => $reference]);
} catch (TurnstileUnavailable $error) {
    error_log('Clara Events Turnstile verification unavailable.');
    respond(503, $method === 'GET' ? $closed : 'The security check is temporarily unavailable. Please try again.', [
        'available' => false,
        'code' => 'captcha',
    ]);
} catch (Throwable $error) {
    error_log('Clara Events inquiry unavailable (' . get_class($error) . ').');
    respond(503, $method === 'GET' ? $closed : 'We couldn’t confirm receipt. Please try again or reach out through Facebook.', ['available' => false]);
}
