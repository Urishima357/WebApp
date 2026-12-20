"""Kelola instance MySQL lokal. Berkas privat berada di .local/mysql."""
import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import socket
import stat
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
PRIVATE = ROOT / '.local/mysql'
BIN = ROOT / '.tools/mysql-8.4.13-winx64/bin'
DATA = PRIVATE / 'data'
DB = 'garasi_hobby_servis'
DATABASES = (DB, 'garasi_hobby_showroom')
PORT = 3307
MIGRATIONS = ROOT / 'apps/api/database/erd'


def run(args, **kwargs):
    return subprocess.run([str(a) for a in args], capture_output=True, **kwargs)


def require(result, label):
    if result.returncode:
        # Neither SQL errors nor diagnostics may disclose part of a query or secret.
        message = result.stderr or ''
        if isinstance(message, bytes):
            message = message.decode(errors='replace')
        error = re.search(r'\bERROR (\d{4})\b', message)
        suffix = f' (MySQL {error[1]})' if error else ''
        raise RuntimeError(f'{label} gagal{suffix}.')
    return result


def ps(code):
    return require(run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', code], text=True), 'PowerShell').stdout.strip()


def quote_ps(value):
    return "'" + str(value).replace("'", "''") + "'"


def require_plain(path, *, directory=False):
    info = path.lstat()
    usual = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)
    if not usual or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise RuntimeError('Berkas atau direktori bukan target reguler.')
    return info


def restrict(path, directory=False):
    require_plain(path, directory=directory)
    if os.name != 'nt':
        path.chmod(0o700 if directory else 0o600)
        return
    inherited = 'ContainerInherit, ObjectInherit' if directory else 'None'
    ps("$ErrorActionPreference='Stop'; $p=" + quote_ps(path) + "; $a=Get-Acl -LiteralPath $p; "
       "$a.SetAccessRuleProtection($true,$false); foreach($r in @($a.Access)){$a.RemoveAccessRuleSpecific($r)}; "
       "$u=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value; "
       "$o=(Get-Acl -LiteralPath " + quote_ps(ROOT) + ").GetOwner([Security.Principal.SecurityIdentifier]).Value; "
       "foreach($sid in (@($u,$o,'S-1-5-18','S-1-5-32-544')|Select-Object -Unique)){"
       "$i=[Security.Principal.SecurityIdentifier]::new($sid); "
       "$r=[Security.AccessControl.FileSystemAccessRule]::new($i,'FullControl','" + inherited + "','None','Allow'); "
       "$a.AddAccessRule($r)}; "
       "if ((Get-Item -LiteralPath $p).PSIsContainer) {[System.IO.Directory]::SetAccessControl($p,$a)} "
       "else {[System.IO.File]::SetAccessControl($p,$a)}")


def write_private(path, data, *, create=False):
    """Write a complete restricted file or leave its previous version intact."""
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix='.pending-', delete=False) as stream:
        temporary = Path(stream.name)
    try:
        restrict(temporary)
        with temporary.open('wb') as stream:
            stream.write(data if isinstance(data, bytes) else data.encode('utf-8'))
            stream.flush()
            os.fsync(stream.fileno())
        if create:
            # The local Windows runtime is on NTFS. Rename is exclusive on Windows.
            if os.name == 'nt':
                temporary.rename(path)
            else:
                os.link(temporary, path)
        else:
            if path.exists() or path.is_symlink():
                require_plain(path)
            temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


@contextmanager
def operation_lock(path):
    """OS-held advisory lock, released even after interruption or process exit."""
    if path.exists() or path.is_symlink():
        require_plain(path)
    with path.open('a+b') as stream:
        stream.seek(0)
        try:
            if os.name == 'nt':
                import msvcrt
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise RuntimeError('Operasi pemeliharaan lain sedang berjalan.') from None
        yield


def client_config(path, user, password, *, verify_identity=True):
    if not re.fullmatch(r'[a-zA-Z0-9_]+', user) or not re.fullmatch(r'[a-zA-Z0-9_-]{32,128}', password):
        raise RuntimeError('Format kredensial MySQL lokal tidak dikenal.')
    ca = (DATA / 'ca.pem').as_posix()
    if any(char in ca for char in ('"', '\n', '\r')):
        raise RuntimeError('Jalur sertifikat tidak aman untuk konfigurasi MySQL lokal.')
    mode = 'VERIFY_IDENTITY' if verify_identity else 'VERIFY_CA'
    write_private(path, f'[client]\nuser={user}\npassword={password}\nhost=127.0.0.1\nport={PORT}\n'
                        f'protocol=TCP\nssl-mode={mode}\nssl-ca="{ca}"\ndefault-character-set=utf8mb4\n'
                        '[mysql]\nlocal-infile=0\n')
    return path


def config(role, password, user=None, verify_identity=True):
    user = user or {'admin': 'root', 'migrate': 'gh_migrate', 'app': 'gh_app', 'backup': 'gh_backup'}[role]
    return client_config(PRIVATE / f'client-{role}.cnf', user, password, verify_identity=verify_identity)


def client_env():
    return {key: value for key, value in os.environ.items() if not key.upper().startswith(('MYSQL_', 'LIBMYSQL_'))}


def identifier(name):
    if not re.fullmatch(r'[a-z][a-z0-9_]{0,63}', name):
        raise ValueError('Nama schema atau tabel tidak valid.')
    return f'`{name}`'


def grant_target(database):
    identifier(database)
    # Without partial_revokes, underscores in schema-level grants are LIKE wildcards.
    if query('SELECT @@GLOBAL.partial_revokes;') == '0':
        database = database.replace('_', r'\_')
    return f'`{database}`.*'


def verify_local_options(path, user=None):
    info = require_plain(path)
    if info.st_size > 4096:
        raise RuntimeError('Opsi klien MySQL lokal tidak valid.')
    values = {}
    for line in path.read_text(encoding='utf-8').splitlines():
        if line in ('[client]', '[mysql]'):
            continue
        key, equal, value = line.partition('=')
        if not equal or key in values:
            raise RuntimeError('Opsi klien MySQL lokal tidak valid.')
        values[key] = value
    expected = {'host': '127.0.0.1', 'port': str(PORT), 'protocol': 'TCP', 'local-infile': '0',
                'ssl-ca': f'"{(DATA / "ca.pem").as_posix()}"', 'default-character-set': 'utf8mb4'}
    if (set(values) != set(expected) | {'user', 'ssl-mode', 'password'}
            or any(values[key] != value for key, value in expected.items())
            or values['ssl-mode'] not in ('VERIFY_CA', 'VERIFY_IDENTITY')
            or not re.fullmatch(r'[a-zA-Z0-9_]+', values['user'])
            or not re.fullmatch(r'[a-zA-Z0-9_-]{32,128}', values['password'])
            or (user is not None and values['user'] != user)):
        raise RuntimeError('Opsi klien tidak menunjuk ke MySQL lokal dengan verifikasi TLS.')


def client_command(binary, options_file):
    verify_local_options(options_file)
    return [str(BIN / f'{binary}.exe'), f'--defaults-file={options_file}', '--no-login-paths']


def sql_command(options_file, database=None):
    args = client_command('mysql', options_file) + ['--batch', '--raw', '--skip-column-names', '--skip-reconnect',
                                                    '--local-infile=0', '--binary-mode=1', '--commands=OFF']
    if database:
        identifier(database)
        args.append(f'--database={database}')
    return args


def sql(statement, role='admin', database=None, expired=False):
    args = sql_command(PRIVATE / f'client-{role}.cnf', database)
    if expired:
        args.append('--connect-expired-password')
    return run(args, input=statement.encode('utf-8'), env=client_env(), timeout=90)


def query(statement, role='admin', database=None):
    return require(sql(statement, role, database), 'Permintaan MySQL').stdout.decode('utf-8').strip()


def port_open():
    try:
        with socket.create_connection(('127.0.0.1', PORT), timeout=.5):
            return True
    except OSError:
        return False


def same_datadir(actual):
    return os.path.normcase(os.path.normpath(actual)) == os.path.normcase(os.path.normpath(DATA))


def assert_instance():
    conf = PRIVATE / 'client-admin.cnf'
    verify_local_options(conf, 'root')
    require_plain(DATA / 'ca.pem')
    result = run(sql_command(conf), input=(
        b"SELECT @@datadir, @@port, @@bind_address, @@require_secure_transport, @@local_infile, "
        # MySQL 8.4 on Windows exposes the disabled sentinel as the four bytes 'NULL'.
        b"(@@secure_file_priv IS NULL OR BINARY @@secure_file_priv = 'NULL'), "
        b"CURRENT_USER(), SUBSTRING_INDEX(VERSION(),'.',2);"), env=client_env(), timeout=5)
    row = require(result, 'Verifikasi instance MySQL').stdout.decode().strip().split('\t')
    if len(row) != 8 or not same_datadir(row[0]) or row[1:] != [str(PORT), '127.0.0.1', '1', '0', '1', 'root@127.0.0.1', '8.4']:
        raise RuntimeError('Instance MySQL bukan target lokal terverifikasi; operasi dibatalkan.')


def assert_actor(options_file, user, database=None):
    result = run(sql_command(options_file, database), input=b'SELECT CURRENT_USER(), DATABASE(), @@datadir;',
                 env=client_env(), timeout=10)
    row = require(result, 'Verifikasi akun SQL').stdout.decode().strip().split('\t')
    if len(row) != 3 or row[:2] != [f'{user}@127.0.0.1', database or 'NULL'] or not same_datadir(row[2]):
        raise RuntimeError('Identitas akun SQL, schema, atau instance tidak cocok.')


def pilot_table_grants(database, policy_file=None):
    # Read the policy for this exact release, including isolated candidate releases.
    policy = json.loads((policy_file or ROOT / 'apps/api/database/runtime-grants.json').read_text(encoding='utf-8'))
    if not isinstance(policy, dict) or policy.get('migrations') != ['SELECT']:
        raise RuntimeError('Kebijakan hak aplikasi tidak lengkap.')
    grants = {}
    for table, rights in policy.items():
        if (not isinstance(rights, list) or 'SELECT' not in rights
                or not all(right in ('SELECT', 'INSERT', 'UPDATE') for right in rights)):
            raise RuntimeError('Kebijakan hak aplikasi tidak valid.')
        grants[f'{identifier(database)}.{identifier(table)}'] = rights
    return grants


def ensure_pilot_account(user, password, database, permissions, workspace, *, policy_file=None):
    account = f"'{user}'@'127.0.0.1'"
    options = client_config(workspace / f'{user}.cnf', user, password)
    app_role = user in ('gh_pilot_app', 'gh_pilot_test_app')
    if app_role != (permissions is None):
        raise RuntimeError('Hak aplikasi harus ditetapkan per tabel setelah migrasi.')
    rights = {'SELECT', 'INSERT', 'UPDATE'} if app_role else set(permissions.split(', '))
    target = grant_target(database)
    legacy = f'{identifier(database)}.*'
    require(sql(f"CREATE USER IF NOT EXISTS {account} IDENTIFIED WITH caching_sha2_password BY '{password}' REQUIRE SSL;"),
            'Penyiapan akun pilot')
    assert_actor(options, user)
    table_grants = pilot_table_grants(database, policy_file) if app_role else {}
    obsolete = {}
    for grant in query(f'SHOW GRANTS FOR {account};').splitlines():
        match = re.fullmatch(r'GRANT (.+) ON (.+) TO `[^`]+`@`127\.0\.0\.1`', grant)
        if not match:
            raise RuntimeError('Akun pilot memiliki hak tak terduga; tinjau sebelum melanjutkan.')
        listed, scope = match.groups()
        if listed == 'USAGE' and scope == '*.*':
            continue
        listed = set(listed.split(', '))
        if scope in table_grants and listed.issubset(table_grants[scope]):
            continue
        if scope not in {target, legacy} or not listed <= rights:
            raise RuntimeError('Akun pilot memiliki hak di luar schema atau perannya.')
        if app_role or scope != target:
            obsolete[scope] = listed
    if app_role:
        for scope, access in table_grants.items():
            query(f"GRANT {', '.join(access)} ON {scope} TO {account};")
    else:
        query(f'GRANT {permissions} ON {target} TO {account};')
    for scope, access in obsolete.items():
        query(f"REVOKE {', '.join(sorted(access))} ON {scope} FROM {account};")
    assert_actor(options, user, database)
    query(f'ALTER USER {account} REQUIRE SSL WITH MAX_USER_CONNECTIONS 10 FAILED_LOGIN_ATTEMPTS 5 PASSWORD_LOCK_TIME 1;')
    options.unlink()


def verify_ini():
    ini = PRIVATE / 'my.ini'
    require_plain(ini)
    values = {}
    for line in ini.read_text(encoding='utf-8').splitlines():
        if line.startswith(('[', '#', ';')) or not line.strip():
            continue
        key, equal, value = line.partition('=')
        key = key.strip().lower().replace('_', '-')
        if key in values or key in ('!include', '!includedir') or line.lstrip().startswith('!'):
            raise RuntimeError('Konfigurasi MySQL lokal mengandung override yang tidak didukung.')
        if equal:
            values[key] = value.strip().strip('"')
    expected = {'basedir': BIN.parent.as_posix(), 'datadir': DATA.as_posix(), 'port': str(PORT), 'bind-address': '127.0.0.1'}
    if (any(values.get(key) != value for key, value in expected.items())
            or not same_datadir(str(DATA.resolve())) or not (BIN.resolve() == BIN.absolute())
            or not (PRIVATE.resolve() == PRIVATE.absolute())):
        raise RuntimeError('Konfigurasi MySQL lokal tidak menunjuk ke instance yang diharapkan.')
    if 'init-file' in values and values['init-file'] != (PRIVATE / 'bootstrap-admin.sql').as_posix():
        raise RuntimeError('Berkas bootstrap MySQL tidak dikenal.')
    return ini


def start(*, init_file=None, resume=False):
    if port_open():
        if init_file is not None:
            raise RuntimeError('Port MySQL sudah terpakai; bootstrap dibatalkan.')
        assert_instance()
        return
    executable = BIN / 'mysqld.exe'
    if not all(path.is_file() for path in (executable, PRIVATE / 'my.ini', DATA / 'ca.pem', PRIVATE / 'client-admin.cnf')):
        raise RuntimeError('Runtime MySQL belum siap. Jalankan manage.py setup terlebih dahulu.')
    ini = verify_ini()
    # A fully expired certificate prevents even an authenticated TLS admin connection.
    # Renew while offline, with the same CA and server key, before trying to connect.
    from phpmyadmin import certificate
    certificate(reload_server=False)
    args = [str(executable), f'--defaults-file={ini.as_posix()}']
    if init_file is not None:
        args.append(f'--init-file={init_file.as_posix()}')
    elif not resume and (PRIVATE / 'bootstrap-admin.sql').exists():
        raise RuntimeError('Bootstrap MySQL belum selesai. Jalankan kembali manage.py setup.')
    flags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
    process = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                               creationflags=flags, env=client_env())
    deadline = time.monotonic() + 30
    try:
        # Windows mysqld may hand off to a service child and exit successfully first.
        while time.monotonic() < deadline and process.poll() in (None, 0):
            if port_open():
                try:
                    assert_instance()
                except (RuntimeError, subprocess.TimeoutExpired):
                    time.sleep(.25)
                    continue
                return
            time.sleep(.25)
    except BaseException:
        # The process is one we created, never a PID taken from a stale local file.
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=5)
        raise
    if process.poll() is None:
        process.terminate()
        process.wait(timeout=5)
    raise RuntimeError('MySQL tidak siap. Periksa runtime, identitas instance, sertifikat dan log lokal privat.')


def admin_credentials():
    path = PRIVATE / 'secrets.json'
    if not path.exists():
        if any(DATA.iterdir()) or (PRIVATE / 'client-admin.cnf').exists():
            raise RuntimeError('Data MySQL sudah ada tetapi kredensial terkelola hilang. Jangan inisialisasi ulang.')
        credentials = {role: secrets.token_urlsafe(36) for role in ('admin', 'migrate', 'app', 'backup')}
        write_private(path, json.dumps(credentials), create=True)
        return credentials
    require_plain(path)
    credentials = json.loads(path.read_text(encoding='utf-8'))
    if (not isinstance(credentials, dict) or set(credentials) != {'admin', 'migrate', 'app', 'backup'}
            or any(not isinstance(value, str) or not re.fullmatch(r'[\w-]{40,64}', value, re.ASCII)
                   for value in credentials.values())):
        raise RuntimeError('Kredensial MySQL lokal tidak lengkap; tidak akan ditimpa.')
    return credentials


def setup():
    if not (BIN / 'mysqld.exe').is_file():
        raise RuntimeError('Ekstrak runtime MySQL terverifikasi dengan install_runtime.py terlebih dahulu.')
    PRIVATE.mkdir(parents=True, exist_ok=True)
    restrict(PRIVATE.parent, True)
    restrict(PRIVATE, True)
    with operation_lock(PRIVATE / 'setup.lock'):
        DATA.mkdir(exist_ok=True)
        require_plain(DATA, directory=True)
        for name in ('logs', 'backups'):
            (PRIVATE / name).mkdir(exist_ok=True)
        credentials = admin_credentials()
        ini = PRIVATE / 'my.ini'
        if not ini.exists():
            if any(DATA.iterdir()):
                raise RuntimeError('Konfigurasi runtime hilang pada direktori data yang tidak kosong.')
            write_private(ini, f'''[mysqld]
basedir="{BIN.parent.as_posix()}"
datadir="{DATA.as_posix()}"
port={PORT}
bind-address=127.0.0.1
mysqlx=0
skip-name-resolve=ON
require-secure-transport=ON
tls-version=TLSv1.2,TLSv1.3
local-infile=0
secure-file-priv=NULL
default-time-zone=+00:00
character-set-server=utf8mb4
collation-server=utf8mb4_0900_ai_ci
sql-mode=ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION
max-connections=30
innodb-flush-log-at-trx-commit=1
skip-log-bin
log-error="{(PRIVATE / 'logs/mysql-error.log').as_posix()}"
pid-file="{(PRIVATE / 'mysql.pid').as_posix()}"
''', create=True)
        verify_ini()
        if not any(DATA.iterdir()):
            if port_open():
                raise RuntimeError('Port MySQL sudah digunakan; inisialisasi dibatalkan.')
            require(run([BIN / 'mysqld.exe', f'--defaults-file={ini}', '--initialize'], env=client_env()),
                    'Inisialisasi aman MySQL')
        if not all((DATA / name).is_file() for name in ('mysql.ibd', 'ca.pem', 'server-cert.pem', 'server-key.pem')):
            raise RuntimeError('Inisialisasi data belum lengkap; jangan hapus atau inisialisasi ulang direktori data.')
        bootstrap_admin(credentials)
        from phpmyadmin import certificate
        with operation_lock(PRIVATE / 'pilot-writers.lock'):
            certificate()
            config('admin', credentials['admin'])
            assert_instance()
            provision(credentials)
    print(f'MySQL lokal siap di 127.0.0.1:{PORT}; kredensial lama tidak diubah.')


def bootstrap_admin(credentials):
    init_file = PRIVATE / 'bootstrap-admin.sql'
    conf = PRIVATE / 'client-admin.cnf'
    ini = PRIVATE / 'my.ini'
    verify_ini()
    original = ini.read_text(encoding='utf-8')
    legacy = f'init-file="{init_file.as_posix()}"\n'
    if legacy in original:
        write_private(ini, original.replace(legacy, ''))
    # Resume a managed instance or the one-time local bootstrap without rotating credentials.
    if port_open():
        assert_instance()
    elif conf.is_file() and not init_file.exists():
        start()
    else:
        password = credentials['admin']
        # Keep the initialized account's dynamic privileges. A retry first starts
        # without the bootstrap SQL in case RENAME had already succeeded.
        write_private(init_file, "ALTER USER IF EXISTS 'root'@'localhost' IDENTIFIED WITH caching_sha2_password BY '"
                      + password + "' REQUIRE SSL;\nRENAME USER 'root'@'localhost' TO 'root'@'127.0.0.1';\n")
        if not conf.exists():
            config('admin', password, verify_identity=False)
            start(init_file=init_file)
        else:
            try:
                start(resume=True)
            except RuntimeError:
                if port_open():
                    raise
                start(init_file=init_file)
    init_file.unlink(missing_ok=True)


def provision(credentials):
    query(f'CREATE DATABASE IF NOT EXISTS {identifier(DB)} CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;')
    for role in ('migrate', 'app', 'backup'):
        user = f'gh_{role}'
        account = f"'{user}'@'127.0.0.1'"
        require(sql(f"CREATE USER IF NOT EXISTS {account} IDENTIFIED WITH caching_sha2_password BY '"
                    + credentials[role] + "' REQUIRE SSL WITH MAX_USER_CONNECTIONS 10 FAILED_LOGIN_ATTEMPTS 5 PASSWORD_LOCK_TIME 1;"),
                'Penyiapan akun ERD')
        conf = config(role, credentials[role])
        assert_actor(conf, user)
    # Runtime privileges are granted per table only after the ERD exists.
    query(f"GRANT ALL PRIVILEGES ON {identifier(DB)}.* TO 'gh_migrate'@'127.0.0.1';")
    envpath = ROOT / 'apps/api/.env.database.local'
    if not envpath.exists():
        write_private(envpath, f'DB_CONNECTION=mysql\nDB_HOST=127.0.0.1\nDB_PORT={PORT}\nDB_DATABASE={DB}\n'
                               'DB_SHOWROOM_DATABASE=garasi_hobby_showroom\nDB_USERNAME=gh_app\n'
                               f'DB_PASSWORD={credentials["app"]}\nMYSQL_ATTR_SSL_CA="{(DATA / "ca.pem").as_posix()}"\n', create=True)


def migrate():
    assert_instance()
    from erd_databases import apply
    apply()


def backup(database=None):
    database = database or DB
    if database not in DATABASES:
        raise ValueError('Perintah ini hanya mencadangkan dua schema ERD, bukan aplikasi pilot.')
    assert_instance()
    if query(f"SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema='{database}';") != '0':
        raise RuntimeError('Trigger di luar ERD terdeteksi; tinjau kebijakan backup terlebih dahulu.')
    directory = PRIVATE / 'backups'
    directory.mkdir(exist_ok=True)
    restrict(directory, True)
    stamp = time.strftime('%Y%m%d-%H%M%S', time.gmtime())
    path = directory / f'{database}-{stamp}.sql'
    args = client_command('mysqldump', PRIVATE / 'client-backup.cnf') + [
        '--single-transaction', '--no-tablespaces', '--set-gtid-purged=OFF', '--skip-triggers', '--hex-blob', database]
    content = require(run(args, env=client_env()), 'Backup ERD').stdout
    write_private(path, content, create=True)
    write_private(path.with_suffix('.sql.sha256'), hashlib.sha256(content).hexdigest() + '\n', create=True)
    print('Backup ERD tersimpan di .local/mysql/backups. File ini tidak dienkripsi atau disalin offsite.')
    return path


def stop():
    assert_instance()
    require(run(client_command('mysqladmin', PRIVATE / 'client-admin.cnf') + ['shutdown'], env=client_env()), 'Hentikan MySQL')
    print('MySQL lokal dihentikan.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['setup', 'start', 'stop', 'migrate', 'backup', 'status'])
    command = parser.parse_args().command
    if command == 'status':
        assert_instance()
        print(query('SELECT VERSION(),@@port,@@bind_address,@@require_secure_transport,@@local_infile,@@secure_file_priv;'))
        for name in DATABASES:
            count = query(f"SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='{name}';")
            print(name, count, 'tabel ERD')
    elif command == 'backup':
        for name in DATABASES:
            backup(name)
    else:
        globals()[command]()


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        sys.exit(f'ERROR: {error}' if isinstance(error, RuntimeError) else 'ERROR: Operasi MySQL lokal gagal.')
