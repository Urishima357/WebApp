"""Run the local Garasi Hobby application from one terminal on Windows."""
import argparse
from base64 import b64encode
from hashlib import sha256
import json
import os
from pathlib import Path
import re
from shutil import which
import socket
from subprocess import Popen, SubprocessError, TimeoutExpired
import sys
import tempfile
import time
from urllib.error import URLError
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

sys.path.insert(0, str(Path(__file__).resolve().parent / 'database'))
import manage as mysql
import pilot

WEB = mysql.ROOT / 'apps/web'
HOST = '127.0.0.1'


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


LOCAL_HTTP = build_opener(ProxyHandler({}), NoRedirect())


def check_port(port):
    with socket.socket() as probe:
        if probe.connect_ex((HOST, port)) == 0:
            raise RuntimeError(f'Port {port} sudah digunakan. Hentikan server lama terlebih dahulu.')


def ready_json(content):
    payload = json.loads(content)
    return isinstance(payload, dict) and payload.get('status') == 'ready'


def anonymous_session(content):
    payload = json.loads(content)
    return (isinstance(payload, dict) and 'user' in payload and payload['user'] is None
            and isinstance(payload.get('csrf'), str) and bool(payload['csrf']))


def web_index(content):
    return b'<!doctype html>' in content.lower() and b'id="root"' in content and b'/src/main.tsx' in content


def wait_for(url, process, content_type, valid):
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline and process.poll() is None:
        try:
            with LOCAL_HTTP.open(Request(url, headers={'Accept': content_type}), timeout=2) as response:
                if response.status == 200 and response.headers.get_content_type() == content_type and valid(response.read(262144)):
                    return
        except (URLError, TimeoutError, ValueError):
            pass
        time.sleep(.2)
    if url.endswith('/ready'):
        raise RuntimeError('API belum siap. Periksa koneksi, migrasi, sesi dan penyimpanan; jalankan pilot.py setup bila diperlukan.')
    raise RuntimeError(f'Server tidak siap: {url}. Lihat keluaran proses di atas.')


def web_release(dist):
    index = dist / 'index.html'
    if not index.is_file() or dist.resolve() != dist or any(path.is_symlink() or path.resolve() != path for path in dist.rglob('*')):
        raise RuntimeError('Build web tidak ada atau memuat tautan. Jalankan npm --prefix apps/web run build.')
    raw = index.read_bytes()
    # CSP hashes the browser's normalized inline script, while the HTTP probe checks exact bytes.
    html = raw.decode('utf-8').replace('\r\n', '\n').replace('\r', '\n')
    scripts = re.findall(r'<script>(.*?)</script>', html, re.DOTALL)
    assets = re.findall(r'(?:src|href)="/(assets/[a-zA-Z0-9_-]+\.(?:js|css))"', html)
    if (len(scripts) != 1 or not any(a.endswith('.js') for a in assets) or not any(a.endswith('.css') for a in assets)
            or not all((dist / asset).is_file() for asset in assets)):
        raise RuntimeError('Build web tidak lengkap. Jalankan npm --prefix apps/web run build.')
    return raw, assets, b64encode(sha256(scripts[0].encode()).digest()).decode()


def release_settings(php, workspace):
    override = os.environ.get('GARASI_HTTPD')
    candidates = sorted(Path('C:/laragon/bin/apache').glob('httpd-2.4.*/bin/httpd.exe'), reverse=True)
    server = Path(override).resolve() if override else next(iter(candidates), None)
    php_dir = Path(php[0]).parent
    if not server or not server.is_file() or not (php_dir / 'php8apache2_4.dll').is_file() or not (php_dir / 'php.ini').is_file():
        raise RuntimeError('Rilis lokal memerlukan Apache 2.4 dan PHP Thread Safe dengan php.ini. Periksa GARASI_HTTPD dan GARASI_PHP.')
    dist = WEB / 'dist'
    raw, _, startup_hash = web_release(dist)
    settings = {'GH_RUN': workspace.as_posix(), 'GH_DIST': dist.as_posix(), 'GH_PUBLIC': (pilot.API / 'public').as_posix(),
                'GH_PHP': php_dir.as_posix(), 'GH_STARTUP_HASH': startup_hash}
    command = [server, '-d', server.parents[1].as_posix(), '-f', (mysql.ROOT / 'infra/apache-local.conf').as_posix()]
    return command, settings, raw


def start_release():
    check_port(5180)
    if not (mysql.PRIVATE / 'my.ini').is_file():
        raise RuntimeError('MySQL belum diinisialisasi. Ikuti apps/api/README.md terlebih dahulu.')
    with mysql.operation_lock(mysql.PRIVATE / 'pilot-writers.lock'), tempfile.TemporaryDirectory(
        prefix='pilot-runtime-', dir=mysql.PRIVATE,
    ) as tmp:
        workspace = Path(tmp)
        php, env = pilot.runtime(workspace)
        command, settings, html = release_settings(php, workspace)
        env.update(settings)
        env['PATH'] = str(Path(php[0]).parent) + os.pathsep + env['PATH']
        env['APP_URL'] = f'http://{HOST}:5180'
        check = mysql.run([*command, '-t'], cwd=workspace, env=env, timeout=20)
        if check.returncode:
            raise RuntimeError('Konfigurasi Apache tidak valid: ' + check.stderr.decode(errors='replace')[:900])
        with Popen([*command, '-X'], cwd=workspace, env=env) as server:
            try:
                origin = env['APP_URL']
                wait_for(origin + '/ready', server, 'application/json', ready_json)
                wait_for(origin + '/', server, 'text/html', lambda body: body == html)
                wait_for(origin + '/pilot/api/session', server, 'application/json', anonymous_session)
                print(f'Garasi Hobby siap: {origin}/ (Apache, Laravel, MySQL). Tekan Ctrl+C untuk berhenti.', flush=True)
                while server.poll() is None:
                    time.sleep(.25)
                raise RuntimeError('Server Apache berhenti.')
            finally:
                if server.poll() is None:
                    server.terminate()
                    server.wait(timeout=10)


def start():
    node = which('node')
    vite_entry = WEB / 'node_modules/vite/bin/vite.js'
    if not node or not vite_entry.is_file():
        raise RuntimeError('Node.js atau dependensi frontend belum siap. Jalankan npm --prefix apps/web ci.')
    if not (mysql.PRIVATE / 'my.ini').is_file():
        raise RuntimeError('MySQL belum diinisialisasi. Ikuti apps/api/README.md terlebih dahulu.')
    check_port(8000)
    check_port(5180)
    with mysql.operation_lock(mysql.PRIVATE / 'pilot-writers.lock'), tempfile.TemporaryDirectory(
        prefix='pilot-runtime-', dir=mysql.PRIVATE,
    ) as workspace:
        php, env = pilot.runtime(Path(workspace))
        processes = []
        try:
            api = Popen(pilot.serve_command(php), cwd=pilot.API, env=env)
            processes.append(api)
            wait_for(f'http://{HOST}:8000/ready', api, 'application/json', ready_json)
            vite = Popen([node, str(vite_entry), '--host', HOST, '--port', '5180', '--strictPort'],
                         cwd=WEB, env={key: value for key, value in pilot.php_env({}).items() if not key.upper().startswith('VITE_')})
            processes.append(vite)
            wait_for(f'http://{HOST}:5180/', vite, 'text/html', web_index)
            wait_for(f'http://{HOST}:5180/pilot/api/session', vite, 'application/json', anonymous_session)
            print(f'\nGarasi Hobby siap: http://{HOST}:5180/\nTekan Ctrl+C untuk menghentikan server web dan API.', flush=True)
            while all(process.poll() is None for process in processes):
                time.sleep(.25)
            raise RuntimeError('Salah satu server berhenti. Lihat keluaran proses untuk detail.')
        finally:
            for process in reversed(processes):
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=10)
                    except TimeoutExpired:
                        process.kill()
                        process.wait()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subcommands = parser.add_subparsers(dest='command')
    subcommands.add_parser('release', help='Sajikan build React dan Laravel melalui Apache lokal dengan MySQL utama.')
    account = subcommands.add_parser('account', help='Buat Owner pertama hanya pada instalasi kosong.')
    account.add_argument('username')
    account.add_argument('role', choices=['owner'])
    account.add_argument('name')
    args = parser.parse_args()
    if args.command == 'account':
        return pilot.run_command('account', args.username, args.role, args.name)
    if args.command == 'release':
        start_release()
    else:
        start()
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print('\nServer aplikasi dihentikan. MySQL lokal tetap berjalan.')
    except (OSError, RuntimeError, SubprocessError) as error:
        sys.exit(str(error) if isinstance(error, RuntimeError) else 'Proses aplikasi lokal gagal.')
