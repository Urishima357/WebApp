<?php

namespace App\Support;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;

final class PilotHttp
{
    public function handle(Request $request, Closure $next): Response
    {
        $request->attributes->set('request_id', (string) Str::uuid());
        if (!app()->environment('local', 'testing')) {
            if (!$request->isSecure() || !PilotDeployment::originValid((string) config('app.url'))) {
                return self::headers($request, response()->json(['message' => 'Layanan hanya tersedia melalui HTTPS.'], 403));
            }
            if (strcasecmp((string) parse_url(config('app.url'), PHP_URL_HOST), $request->getHost()) !== 0
                || (parse_url(config('app.url'), PHP_URL_PORT) ?? 443) !== $request->getPort()) {
                return self::headers($request, response()->json(['message' => 'Alamat layanan tidak sesuai.'], 400));
            }
        }
        return self::headers($request, $next($request));
    }

    public static function headers(Request $request, Response $response): Response
    {
        $headers = $response->headers;
        $headers->set('Cache-Control', 'private, no-store');
        $headers->set('X-Content-Type-Options', 'nosniff');
        $headers->set('X-Frame-Options', 'DENY');
        $headers->set('Referrer-Policy', 'no-referrer');
        $headers->set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
        $headers->set('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
        if ($request->isSecure() && !app()->environment('local', 'testing')) {
            $headers->set('Strict-Transport-Security', 'max-age=31536000');
        }
        if ($id = $request->attributes->get('request_id')) {
            $headers->set('X-Request-ID', $id);
        }
        return $response;
    }
}
