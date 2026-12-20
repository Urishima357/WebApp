"""Verify an authorized, single-origin HTTPS deployment using only GET and a fresh guest session."""
import argparse
from base64 import b64encode
from hashlib import sha256
from http.cookies import SimpleCookie
from http.client import HTTPException, HTTPSConnection
import json
from pathlib import Path
import re
import ssl
from urllib.parse import urlsplit


def require(value, message):
    if not value:
        raise ValueError(message)


def verify(origin, ca=None, dist=None):
    url = urlsplit(origin)
    require(url.scheme == 'https' and url.hostname and url.path in ('', '/') and not url.query and not url.fragment
            and url.username is None and url.password is None and url.port != 0, 'Masukkan satu origin HTTPS tanpa path atau kredensial.')
    context = ssl.create_default_context(cafile=ca)
    context.minimum_version = ssl.TLSVersion.TLSv1_2

    def get(path, kind, status=200, cookie=None):
        client = HTTPSConnection(url.hostname, url.port or 443, timeout=12, context=context)
        try:
            headers = {'Accept': kind, 'User-Agent': 'ReleaseCheck/1.0', 'Cache-Control': 'no-cache'}
            if cookie:
                headers['Cookie'] = cookie
            client.request('GET', path, headers=headers)
            response = client.getresponse()
            require(response.status == status, f'{path}: HTTP {response.status}, seharusnya {status}.')
            actual = response.headers.get_content_type()
            require(actual == kind or (kind == 'text/javascript' and actual == 'application/javascript'),
                    f'{path}: Content-Type tidak cocok.')
            require(response.getheader('X-Content-Type-Options', '').lower() == 'nosniff', f'{path}: nosniff belum aktif.')
            if kind == 'application/json':
                cache = response.getheader('Cache-Control', '').lower()
                require('private' in cache and 'no-store' in cache, f'{path}: cache respons privat belum benar.')
                require(not response.getheader('X-Powered-By'), f'{path}: matikan expose_php.')
            body = response.read(8 * 1024 * 1024 + 1)
            require(0 < len(body) <= 8 * 1024 * 1024, f'{path}: ukuran respons tidak sesuai.')
            if dist and kind != 'application/json':
                file = dist / (path.lstrip('/') or 'index.html')
                require(file.read_bytes() == body, f'{path}: isi berbeda dari build yang diperiksa.')
            return response.headers, body
        finally:
            client.close()

    headers, body = get('/', 'text/html')
    html = body.decode('utf-8').replace('\r\n', '\n').replace('\r', '\n')
    scripts = re.findall(r'<script>(.*?)</script>', html, re.DOTALL)
    require(len(scripts) == 1 and 'id="root"' in html, 'HTML bukan build aplikasi yang diharapkan.')
    digest = b64encode(sha256(scripts[0].encode()).digest()).decode()
    csp = headers.get('Content-Security-Policy', '')
    directives = {words[0]: words[1:] for part in csp.split(';') if (words := part.split())}
    require(set(directives.get('script-src', [])) == {"'self'", f"'sha256-{digest}'"}
            and directives.get('frame-ancestors') == ["'none'"] and directives.get('object-src') == ["'none'"]
            and directives.get('base-uri') == ["'none'"], 'CSP dan hash startup tidak sesuai build.')
    require(headers.get('X-Frame-Options', '').upper() == 'DENY' and headers.get('Referrer-Policy') == 'no-referrer',
            'Periksa header HTML frame dan referrer.')
    require('no-cache' in headers.get('Cache-Control', '') or 'no-store' in headers.get('Cache-Control', ''),
            'Browser harus memvalidasi ulang HTML.')
    assets = re.findall(r'(?:src|href)="(/assets/[a-zA-Z0-9_-]+\.(?:js|css))"', html)
    require(any(x.endswith('.js') for x in assets) and any(x.endswith('.css') for x in assets), 'Aset JS/CSS tidak lengkap.')
    for asset in assets:
        get(asset, 'text/javascript' if asset.endswith('.js') else 'text/css')
    for asset in ['dm-sans', 'barlow-condensed']:
        get(f'/fonts/{asset}.woff2', 'font/woff2')
    get('/images/workshop.jpg', 'image/jpeg')
    _, manifest = get('/manifest.webmanifest', 'application/manifest+json')
    require(json.loads(manifest)['start_url'] == '/', 'Start URL manifest tidak sesuai.')
    for icon in ['emblem', 'icon-192', 'icon-512']:
        get(f'/brand/{icon}.png', 'image/png')
    print('OK    TLS, HTML, CSP, JS/CSS, font, foto login, manifest dan ikon.')
    get('/up', 'application/json')
    require(json.loads(get('/ready', 'application/json')[1]).get('status') == 'ready', 'Laravel belum siap.')
    print('OK    /up dan /ready melalui HTTPS.')
    session = '/pilot/api/session'
    headers, body = get(session, 'application/json')
    data = json.loads(body)
    require('user' in data and data['user'] is None and bool(data.get('csrf')), 'Sesi awal tidak anonim atau token kosong.')
    cookies = SimpleCookie()
    for line in headers.get_all('Set-Cookie', []):
        cookies.load(line)
    sessions = [c for c in cookies.values() if c['httponly'] and c['secure'] and c['path'] == '/' and not c['domain']
                and c['samesite'].lower() in ('lax', 'strict')]
    require(len(sessions) == 1, 'Cookie sesi harus Secure, HttpOnly, SameSite dan terbatas pada host ini.')
    cookie = sessions[0].OutputString(attrs=[])
    next_session = json.loads(get(session, 'application/json', cookie=cookie)[1])
    require(next_session.get('csrf') == data['csrf'] and next_session['user'] is None, 'Sesi tidak bertahan antarpermintaan.')
    for route in ('summary', 'catalog', 'receipts', 'work-orders', 'showroom', 'audit', 'staff-accounts', 'expenses'):
        get('/pilot/api/' + route, 'application/json', status=401, cookie=cookie)
    print('OK    Sesi tamu, cookie, cache, token dan 8 kelompok API privat.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('origin', help='Origin HTTPS yang diizinkan, dari server atau pemantau internal')
    parser.add_argument('--ca', type=Path, help='CA privat bila diperlukan. Verifikasi TLS selalu aktif.')
    parser.add_argument('--dist', type=Path, help='Bandingkan byte aset dengan direktori dist paket yang akan dirilis')
    options = parser.parse_args()
    try:
        verify(options.origin, options.ca, options.dist)
    except (OSError, HTTPException, ValueError, TypeError, KeyError, AttributeError) as error:
        detail = str(error) if type(error) is ValueError else type(error).__name__
        raise SystemExit('GAGAL ' + detail) from None
