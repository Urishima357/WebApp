"""Siapkan dan jalankan Laravel dengan identitas database pilot lokal yang tetap."""
import argparse
import atexit
from base64 import b64decode, b64encode
from contextlib import nullcontext
import json
import os
from pathlib import Path
import re
import secrets
from shutil import rmtree, which
import subprocess
import sys
import tempfile

import manage as mysql

API = mysql.ROOT / 'apps/api'
PHP = mysql.ROOT / '.tools/php-8.3.36-1/php.exe'
DATABASE = 'garasi_hobby_pilot'
TEST_DATABASE = 'garasi_hobby_pilot_test'
REQUIRED = ('ctype', 'curl', 'dom', 'fileinfo', 'filter', 'gd', 'hash', 'mbstring', 'openssl', 'pdo_mysql', 'session', 'tokenizer', 'xml')
PORTABLE = ('curl', 'fileinfo', 'gd', 'mbstring', 'openssl', 'pdo_mysql', 'pdo_sqlite', 'zip')


def php_command():
    """Probe the real executable, not its versioned directory or PATH alone."""
    override = os.environ.get('GARASI_PHP')
    path = which('php')
    laragon = Path('C:/laragon/bin/php')
    if override:
        candidates = [Path(override).expanduser().resolve()]
    else:
        candidates = [PHP, *([Path(path)] if path else []), *sorted(laragon.glob('php-*/php.exe'))]
    flags = ['-d', 'variables_order=EGPCS', '-d', 'expose_php=0', '-d', 'display_errors=0',
             '-d', 'upload_max_filesize=5M', '-d', 'post_max_size=18M']
    probe = '$ext = array_map("strtolower", get_loaded_extensions()); echo json_encode([PHP_VERSION_ID, $ext]);'
    for candidate in dict.fromkeys(candidates):
        if not candidate.is_file():
            continue
        commands = [[str(candidate), *flags]]
        if candidate.suffix.lower() == '.exe' and (candidate.parent / 'ext').is_dir():
            extensions = ['-d', f'extension_dir={candidate.parent / "ext"}']
            for module in PORTABLE:
                if (candidate.parent / 'ext' / f'php_{module}.dll').is_file():
                    extensions += ['-d', f'extension={module}']
            clean = [str(candidate), '-n', *extensions, *flags]
            if candidate == PHP:
                commands.insert(0, clean)
            else:
                commands.append(clean)
        for command in commands:
            try:
                result = mysql.run([*command, '-r', probe], timeout=10)
                version, modules = json.loads(result.stdout) if result.returncode == 0 and not result.stderr else (0, [])
            except (OSError, ValueError, subprocess.SubprocessError):
                continue
            if 80300 <= version < 90000 and set(REQUIRED).issubset(modules):
                return command
    label = 'GARASI_PHP tidak kompatibel' if override else 'PHP yang kompatibel tidak ditemukan'
    raise RuntimeError(f'{label}. Gunakan PHP 8.3+ dengan ' + ', '.join(REQUIRED) + '.')


def php_env(settings):
    """Only the managed settings may override Laravel / database configuration."""
    prefixes = ('APP_', 'DB_', 'MYSQL_', 'LIBMYSQL_', 'SESSION_', 'CACHE_', 'QUEUE_', 'REDIS_', 'FILESYSTEM_',
                'LOG_', 'MAIL_', 'VIEW_', 'BROADCAST_', 'LARAVEL_', 'GARASI_PILOT_')
    return {key: value for key, value in os.environ.items()
            if not key.upper().startswith(prefixes) and key.upper() not in {'TRUSTED_PROXIES', 'PHP_CLI_SERVER_WORKERS'}} | settings


def database_and_user(test):
    return (TEST_DATABASE, 'gh_pilot_test') if test else (DATABASE, 'gh_pilot')


def credentials(test=False, *, create=False):
    _, stem = database_and_user(test)
    path = mysql.PRIVATE / f'{stem}-credentials.json'
    if not path.exists():
        if not create:
            raise RuntimeError('Pilot lokal belum disiapkan. Jalankan pilot.py setup.')
        if mysql.query(f"SELECT COUNT(*) FROM mysql.user WHERE User IN ('{stem}_app','{stem}_migrate');") != '0':
            raise RuntimeError('Akun pilot sudah ada tanpa kredensial terkelola; tidak akan diatur ulang.')
        value = {role: secrets.token_hex(24) for role in ('app', 'migrate')}
        value['key'] = 'base64:' + b64encode(secrets.token_bytes(32)).decode('ascii')
        mysql.write_private(path, json.dumps(value), create=True)
        return value
    mysql.require_plain(path)
    try:
        value = json.loads(path.read_text(encoding='utf-8'))
        if (not isinstance(value, dict) or set(value) != {'app', 'migrate', 'key'}
                or any(not isinstance(value[role], str) or not re.fullmatch(r'[a-f0-9]{48}', value[role]) for role in ('app', 'migrate'))
                or not isinstance(value['key'], str) or not value['key'].startswith('base64:')
                or len(b64decode(value['key'][7:], validate=True)) != 32):
            raise ValueError('Invalid credentials')
    except (UnicodeError, ValueError):
        raise RuntimeError('Kredensial pilot tidak lengkap. Data dan kata sandi dibiarkan utuh.') from None
    return value


def managed_settings(value, workspace, *, test=False):
    database, stem = database_and_user(test)
    storage = workspace / 'storage' if test else API / 'storage'
    # Private uploads, sessions, logs and cached configuration must not inherit
    # broad permissions from a Windows checkout on a shared volume.
    protected = [storage] if test else [storage, API / 'bootstrap/cache']
    for directory in protected:
        directory.mkdir(parents=True, exist_ok=True)
        if not test and directory.resolve() != directory.absolute():
            raise RuntimeError('Direktori runtime Laravel tidak boleh melalui tautan.')
        mysql.restrict(directory, True)
    for folder in ('app/private', 'framework/cache/data', 'framework/sessions', 'framework/views', 'logs'):
        (storage / folder).mkdir(parents=True, exist_ok=True)
    return {
        'GARASI_PILOT_MANAGED': '1',
        'APP_NAME': 'Garasi Hobby',
        'APP_ENV': 'testing' if test else 'local',
        'APP_KEY': value['key'],
        'APP_DEBUG': 'false',
        'APP_URL': 'http://127.0.0.1:8000',
        'APP_TIMEZONE': 'Asia/Jakarta',
        'APP_LOCALE': 'id',
        'APP_MAINTENANCE_DRIVER': 'file',
        'APP_MAINTENANCE_STORE': 'file',
        **{f'APP_{name.upper()}_CACHE': (workspace / f'{name}.php').as_posix()
           for name in ('config', 'routes', 'events', 'packages', 'services')},
        'LARAVEL_STORAGE_PATH': storage.as_posix(),
        'DB_CONNECTION': 'mysql',
        'DB_HOST': '127.0.0.1',
        'DB_PORT': str(mysql.PORT),
        'DB_DATABASE': database,
        'DB_ALLOWED_DATABASE': database,
        'DB_USERNAME': f'{stem}_app',
        'DB_PASSWORD': value['app'],
        'DB_URL': '',
        'DB_SOCKET': '',
        'MYSQL_ATTR_SSL_CA': (mysql.DATA / 'ca.pem').as_posix(),
        'SESSION_DRIVER': 'file',
        'SESSION_COOKIE': f'{stem}_session',
        'SESSION_LIFETIME': '30',
        'SESSION_SECURE_COOKIE': 'false',
        'SESSION_DOMAIN': '',
        'CACHE_STORE': 'array' if test else 'file',
        'LOG_CHANNEL': 'single',
    }


IDENTITY_PROBE = r'''
try {
    require 'vendor/autoload.php';
    $app = require 'bootstrap/app.php';
    $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
    if ($app->getCachedConfigPath() !== $_SERVER['APP_CONFIG_CACHE'] || $app->configurationIsCached() ||
        ! $app->environment($_SERVER['APP_ENV']) ||
        config('database.default') !== 'mysql' || config('database.connections.mysql.database') !== $_SERVER['DB_DATABASE'] ||
        config('database.connections.mysql.username') !== $_SERVER['DB_USERNAME'] ||
        config('database.connections.mysql.host') !== '127.0.0.1' || (string) config('database.connections.mysql.port') !== $_SERVER['DB_PORT'] ||
        config('session.cookie') !== $_SERVER['SESSION_COOKIE'] || config('session.driver') !== 'file' ||
        config('cache.default') !== $_SERVER['CACHE_STORE'] || realpath(storage_path()) !== realpath($_SERVER['LARAVEL_STORAGE_PATH'])) {
        exit(1);
    }
    $row = $app->make('db')->connection()->selectOne('SELECT DATABASE() AS db, CURRENT_USER() AS actor, @@datadir AS directory');
    if ($row->db !== $_SERVER['DB_DATABASE'] || $row->actor !== $_SERVER['DB_USERNAME'].'@127.0.0.1' ||
        realpath($row->directory) !== realpath($_SERVER['GARASI_PILOT_MYSQL_DATA'])) { exit(1); }
    $tls = $app->make('db')->connection()->selectOne("SHOW SESSION STATUS LIKE 'Ssl_cipher'");
    if (!isset($tls->Value) || $tls->Value === '') { exit(1); }
    echo 'pilot-identity-ok';
} catch (Throwable $error) {
    exit(1);
}
'''


def assert_laravel(php, settings):
    if not (API / 'vendor/autoload.php').is_file():
        raise RuntimeError('Dependensi Laravel belum tersedia; ikuti apps/api/README.md.')
    result = mysql.run([*php, '-r', IDENTITY_PROBE], cwd=API,
                       env=php_env(settings | {'GARASI_PILOT_MYSQL_DATA': mysql.DATA.as_posix()}), timeout=20)
    if result.returncode != 0 or result.stdout != b'pilot-identity-ok':
        raise RuntimeError('Laravel tidak tersambung ke schema dan akun pilot yang diminta. Periksa setup PHP/TLS.')


def setup(test=False):
    php = php_command()
    if not (API / 'vendor/autoload.php').is_file():
        raise RuntimeError('Dependensi Laravel belum tersedia; ikuti apps/api/README.md.')
    from phpmyadmin import certificate
    database, stem = database_and_user(test)
    if not mysql.PRIVATE.is_dir():
        raise RuntimeError('MySQL belum diinisialisasi. Jalankan manage.py setup terlebih dahulu.')
    workspace = Path(tempfile.mkdtemp(prefix=f'{stem}-', dir=mysql.PRIVATE))
    atexit.register(rmtree, workspace, ignore_errors=True)
    writer_lock = nullcontext() if test else mysql.operation_lock(mysql.PRIVATE / 'pilot-writers.lock')
    with writer_lock, mysql.operation_lock(mysql.PRIVATE / 'pilot-setup.lock'):
        mysql.start()
        certificate()
        value = credentials(test, create=True)
        mysql.query(f'CREATE DATABASE IF NOT EXISTS {mysql.identifier(database)} CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;')
        mysql.ensure_pilot_account(f'{stem}_migrate', value['migrate'], database,
                                   'SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, DROP, REFERENCES', workspace)
        settings = managed_settings(value, workspace, test=test)
        migration = settings | {'DB_USERNAME': f'{stem}_migrate', 'DB_PASSWORD': value['migrate']}
        assert_laravel(php, migration)
        result = mysql.run([*php, 'artisan', 'migrate', '--force', '--no-interaction'],
                           cwd=API, env=php_env(migration), timeout=600)
        if result.returncode:
            raise RuntimeError('Migrasi pilot gagal. Periksa histori migrasi pada target yang benar; data tidak direset.')
        mysql.ensure_pilot_account(f'{stem}_app', value['app'], database, None, workspace,
                                   policy_file=API / 'database/runtime-grants.json')
        assert_laravel(php, settings)
        if not test:
            env_file = API / '.env'
            if not env_file.exists():
                excluded = ('GARASI_PILOT_', 'LARAVEL_STORAGE_PATH')
                text = ''.join(f'{key}="{val}"\n' for key, val in settings.items()
                               if not key.startswith(excluded) and not key.endswith('_CACHE'))
                mysql.write_private(env_file, text, create=True)
    print(f'MySQL pilot siap: {database}')
    return settings


def runtime(workspace):
    php = php_command()
    mysql.start()
    settings = managed_settings(credentials(), workspace)
    assert_laravel(php, settings)
    return php, php_env(settings)


def serve_command(php):
    return [*php, '-S', '127.0.0.1:8000', '-t', 'public', 'public/index.php']


def account_command(php, username, role, name):
    return [*php, 'artisan', 'pilot:account', '--', username, role, name]


def run_command(action, *args):
    with mysql.operation_lock(mysql.PRIVATE / 'pilot-writers.lock'), tempfile.TemporaryDirectory(
        prefix='pilot-runtime-', dir=mysql.PRIVATE,
    ) as tmp:
        php, env = runtime(Path(tmp))
        command = account_command(php, *args) if action == 'account' else serve_command(php)
        return subprocess.run(command, cwd=API, env=env).returncode


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subcommands = parser.add_subparsers(dest='action', required=True)
    subcommands.add_parser('setup')
    subcommands.add_parser('serve')
    account = subcommands.add_parser('account')
    account.add_argument('username')
    account.add_argument('role', choices=['owner'])
    account.add_argument('name')
    options = parser.parse_args()
    if options.action == 'setup':
        setup()
        return 0
    args = (options.username, options.role, options.name) if options.action == 'account' else ()
    return run_command(options.action, *args)


if __name__ == '__main__':
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(130)
    except (OSError, RuntimeError, subprocess.SubprocessError) as error:
        sys.exit(str(error) if isinstance(error, RuntimeError) else 'Operasi pilot lokal gagal.')
