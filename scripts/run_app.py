"""Run the local Garasi Hobby application from one terminal on Windows."""
import argparse
from pathlib import Path
from shutil import which
import socket
from subprocess import Popen, run
import sys
import time
from urllib.error import URLError
from urllib.request import ProxyHandler, Request, build_opener

sys.path.insert(0, str(Path(__file__).resolve().parent / 'database'))
import manage as mysql
import pilot

WEB = mysql.ROOT / 'apps/web'
HOST = '127.0.0.1'
LOCAL_HTTP = build_opener(ProxyHandler({}))


def check_port(port):
    with socket.socket() as probe:
        if probe.connect_ex((HOST, port)) == 0:
            raise RuntimeError(f'Port {port} sudah digunakan. Hentikan server lama terlebih dahulu.')


def wait_for(url, process):
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline and process.poll() is None:
        try:
            with LOCAL_HTTP.open(Request(url, headers={'Accept': 'application/json'}), timeout=2) as response:
                if response.status == 200:
                    return
        except (URLError, TimeoutError):
            time.sleep(.2)
    raise RuntimeError(f'Server tidak siap: {url}. Lihat log di atas.')


def start():
    node = which('node')
    vite_entry = WEB / 'node_modules/vite/bin/vite.js'
    if not node or not vite_entry.is_file():
        raise RuntimeError('Node.js atau dependensi frontend belum siap. Jalankan npm --prefix apps/web ci.')
    if not all((pilot.API / name).is_file() for name in ('.env', 'vendor/autoload.php')):
        raise RuntimeError('Backend belum disiapkan. Ikuti apps/api/README.md terlebih dahulu.')
    if not (mysql.PRIVATE / 'my.ini').is_file():
        raise RuntimeError('MySQL belum diinisialisasi. Ikuti apps/api/README.md terlebih dahulu.')
    php = pilot.php_command()
    check_port(8000)
    check_port(5180)
    mysql.start()
    processes = []
    try:
        api = Popen([*php, '-S', f'{HOST}:8000', '-t', 'public', 'public/index.php'], cwd=pilot.API)
        processes.append(api)
        wait_for(f'http://{HOST}:8000/pilot/api/session', api)
        vite = Popen([node, str(vite_entry), '--host', HOST, '--port', '5180', '--strictPort'], cwd=WEB)
        processes.append(vite)
        wait_for(f'http://{HOST}:5180/pilot/api/session', vite)
        print(f'\nGarasi Hobby siap: http://{HOST}:5180/\nTekan Ctrl+C untuk menghentikan server web dan API.', flush=True)
        while all(process.poll() is None for process in processes):
            time.sleep(.25)
        raise RuntimeError('Salah satu server berhenti. Lihat log untuk detail.')
    finally:
        for process in reversed(processes):
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=10)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subcommands = parser.add_subparsers(dest='command')
    account = subcommands.add_parser('account', help='Buat akun lokal secara interaktif.')
    account.add_argument('email')
    account.add_argument('role', choices=['owner', 'bengkel', 'gudang'])
    account.add_argument('name')
    args = parser.parse_args()
    if args.command == 'account':
        mysql.start()
        return run([*pilot.php_command(), 'artisan', 'pilot:account', args.email, args.role, args.name], cwd=pilot.API).returncode
    start()
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print('\nServer aplikasi dihentikan. MySQL lokal tetap berjalan.')
    except (OSError, RuntimeError) as error:
        sys.exit(str(error))
