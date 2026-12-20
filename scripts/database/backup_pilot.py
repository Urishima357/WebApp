"""Cadangkan atau pulihkan pilot lokal (MySQL dan foto privat) dengan GnuPG."""
import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
from threading import Timer

from install_runtime import gpg_executable, gpg_path
import manage as mysql
import pilot

ARCHIVE = 'pilot.tar.gpg'
CHECKSUM = ARCHIVE + '.sha256'
STAMP = re.compile(r'pilot-\d{8}T\d{6}Z-[0-9a-f]{12}')
HASH = re.compile(r'[0-9a-f]{64}')
PHOTO = re.compile(r'pilot/(?:wo/[1-9][0-9]*/|showroom/)[a-zA-Z0-9_-]{1,128}\.(?:jpg|jpeg|png|webp)')
WINDOWS_DEVICES = {'CON', 'AUX', 'NUL', 'PRN'} | {f'{prefix}{digit}' for prefix in ('COM', 'LPT') for digit in range(1, 10)}
CHUNK = 1024 * 1024
MAX_PHOTO = 5 * CHUNK
MAX_MANIFEST = 8 * CHUNK
BACKUP_LIMIT = 15 * 60
RECOVERY_LIMIT = 30 * 60
# Also support a pre-upgrade snapshot. Never mark a partial operational schema verified.
REQUIRED_TABLES = {'migrations', 'users', 'customers', 'vehicles', 'suppliers', 'catalog', 'receipts',
                   'receipt_lines', 'document_counters', 'work_orders', 'work_lines', 'approvals',
                   'work_photos', 'stock_movements', 'invoices', 'showroom_units'}
MIGRATED_TABLES = {
    '2026_12_18_000001_create_audit_events': {'audit_events'},
    '2026_12_18_000002_harden_work_orders_and_stock_costs': {'work_commands', 'work_transfer_references'},
    '2026_12_18_000003_add_receipt_revisions_and_catalog_lookup': {'catalog_write_locks'},
    '2026_12_20_000001_create_expenses': {'expenses'},
}
LOCAL = mysql.PRIVATE / 'pilot-backups'
DEFAULT_STORAGE = pilot.API / 'storage/app/private'


def plain_path(path, *, directory=False):
    path = path.absolute()
    if '..' in path.parts or any(':' in part for part in path.parts[1:]):
        raise RuntimeError('Gunakan jalur absolut reguler tanpa alias filesystem.')
    for parent in reversed(path.parents):
        mysql.require_plain(parent, directory=True)
    mysql.require_plain(path, directory=directory)
    return path.resolve(strict=True)


def media_path(path):
    # Recovery adds a quarantine directory. An existing valid name may then exceed MAX_PATH.
    if os.name == 'nt' and len(str(path)) >= 248:
        value = str(path.absolute())
        prefix = '\\\\?\\'
        if not value.startswith(prefix):
            value = prefix + ('UNC\\' + value[2:] if value.startswith('\\\\') else value)
        return Path(value)
    return path


def file_hash(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def valid_photo_name(name):
    return bool(PHOTO.fullmatch(name)) and Path(name).stem.upper() not in WINDOWS_DEVICES


def repo_or_home(path):
    return path.is_relative_to(mysql.ROOT.resolve()) or path == Path.home().resolve()


def key_file(path):
    path = plain_path(path)
    info = path.stat()
    if repo_or_home(path) or info.st_size > 80 or info.st_nlink != 1:
        raise RuntimeError('Berkas kunci harus terpisah dari repo dan salinan backup.')
    if not re.fullmatch(rb'[A-Za-z0-9_-]{43,64}\n?', path.read_bytes()):
        raise RuntimeError('Berkas kunci tidak sesuai format key-init.')
    return path


def init_key(path):
    directory = plain_path(path.parent, directory=True)
    if (repo_or_home(directory) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,128}\.key', path.name)
            or path.stem.upper() in WINDOWS_DEVICES):
        raise RuntimeError('Simpan berkas *.key pada direktori privat di luar repo.')
    mysql.write_private(directory / path.name, secrets.token_urlsafe(32) + '\n', create=True)
    print('Kunci dibuat tanpa menimpa berkas. Simpan salinan kunci terpisah dari seluruh backup.')


def gpg_command(home, key, *, encrypt):
    executable = gpg_executable()
    common = [executable, '--no-options', '--homedir', gpg_path(executable, home), '--batch', '--no-tty',
              '--no-auto-key-retrieve', '--pinentry-mode', 'loopback', '--no-symkey-cache',
              '--passphrase-file', gpg_path(executable, key)]
    if encrypt:
        return [*common, '--cipher-algo', 'AES256', '--s2k-mode', '3', '--s2k-digest-algo', 'SHA512',
                '--s2k-count', '65011712', '--compress-algo', 'none', '--output', '-', '--symmetric']
    return [*common, '--no-allow-multiple-messages', '--output', '-', '--decrypt']


@contextmanager
def child(args, *, limit=RECOVERY_LIMIT, **kwargs):
    with subprocess.Popen([str(arg) for arg in args], stderr=subprocess.DEVNULL, **kwargs) as process:
        timer = Timer(limit, process.kill)
        timer.daemon = True
        timer.start()
        try:
            yield process
        finally:
            timer.cancel()
            if process.poll() is None:
                process.kill()
                process.wait()


@contextmanager
def gpg_home(directory):
    with tempfile.TemporaryDirectory(prefix='gpg-', dir=directory, ignore_cleanup_errors=True) as folder:
        home = Path(folder)
        mysql.restrict(home, True)
        try:
            yield home
        finally:
            executable = Path(gpg_executable()).with_name('gpgconf.exe' if os.name == 'nt' else 'gpgconf')
            if executable.is_file():
                mysql.run([executable, '--homedir', gpg_path(str(executable), home), '--kill', 'all'], timeout=10)


def archive_member(tar, name, content):
    from io import BytesIO
    entry = tarfile.TarInfo(name)
    entry.size = len(content)
    entry.mode = 0o600
    tar.addfile(entry, BytesIO(content))


def write_archive(output, sql, paths, storage, tables):
    """Stream the dump and photos to the encryptor, never to a plaintext backup."""
    digest = hashlib.sha256()
    manifest = {'format': 1, 'schema': pilot.DATABASE, 'tables': tables, 'photos': {}, 'sql_chunks': 0}
    with tarfile.open(fileobj=output, mode='w|') as tar:
        while block := sql.read(CHUNK):
            archive_member(tar, f'sql/{manifest["sql_chunks"]:08d}', block)
            manifest['sql_chunks'] += 1
            digest.update(block)
        if not manifest['sql_chunks']:
            raise RuntimeError('Dump MySQL kosong.')
        manifest['sql_sha256'] = digest.hexdigest()
        for name in paths:
            if not valid_photo_name(name):
                raise RuntimeError('Referensi foto di luar pola penyimpanan privat pilot.')
            path = plain_path(media_path(storage / name))
            before = path.stat()
            with path.open('rb') as stream:
                actual = os.fstat(stream.fileno())
                if (not stat.S_ISREG(actual.st_mode) or not os.path.samestat(before, actual)
                        or not 0 < actual.st_size <= MAX_PHOTO or actual.st_nlink != 1):
                    raise RuntimeError('Foto privat tidak memenuhi ukuran atau tipe penyimpanan yang diharapkan.')
                content = stream.read(MAX_PHOTO + 1)
                after = os.fstat(stream.fileno())
            if len(content) != before.st_size or (after.st_mtime_ns, after.st_size) != (before.st_mtime_ns, before.st_size):
                raise RuntimeError('Foto berubah saat backup; hentikan semua penulis lalu coba kembali.')
            archive_member(tar, name, content)
            manifest['photos'][name] = hashlib.sha256(content).hexdigest()
        encoded = json.dumps(manifest, sort_keys=True, separators=(',', ':')).encode('utf-8')
        if len(encoded) > MAX_MANIFEST:
            raise RuntimeError('Manifest backup melewati batas ukuran.')
        archive_member(tar, 'manifest.json', encoded)
    return manifest


def read_archive(stream, *, sql=None, storage=None):
    """Verify a streamed archive; materialize only validated names into new private storage."""
    manifest = None
    photos = {}
    folded = set()
    chunks = 0
    digest = hashlib.sha256()
    with tarfile.open(fileobj=stream, mode='r|') as tar:
        for entry in tar:
            if manifest is not None or entry.type != tarfile.REGTYPE:
                raise RuntimeError('Berkas tidak dikenal setelah manifest atau tipe arsip tidak didukung.')
            name, size = entry.name, entry.size
            if name == 'manifest.json' and 0 < size <= MAX_MANIFEST:
                manifest = json.load(tar.extractfile(entry))
            elif name == f'sql/{chunks:08d}' and not photos and 0 < size <= CHUNK:
                block = tar.extractfile(entry).read()
                digest.update(block)
                if sql is not None:
                    sql.write(block)
                chunks += 1
            elif valid_photo_name(name) and 0 < size <= MAX_PHOTO and name.casefold() not in folded:
                folded.add(name.casefold())
                content = tar.extractfile(entry).read()
                photos[name] = hashlib.sha256(content).hexdigest()
                if storage is not None:
                    target = media_path(storage / name)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with target.open('xb') as output:
                        output.write(content)
            else:
                raise RuntimeError('Anggota arsip, ukuran, atau urutannya tidak sah.')
    if (not chunks or not isinstance(manifest, dict)
            or set(manifest) != {'format', 'schema', 'tables', 'photos', 'sql_chunks', 'sql_sha256'}
            or manifest['format'] != 1 or manifest['schema'] != pilot.DATABASE or manifest['sql_chunks'] != chunks
            or manifest['photos'] != photos or manifest['sql_sha256'] != digest.hexdigest()):
        raise RuntimeError('Isi backup tidak cocok dengan manifest pilot.')
    tables = manifest['tables']
    if (not isinstance(tables, dict) or not REQUIRED_TABLES <= tables.keys()
            or any(not isinstance(name, str) or type(count) is not int or count < 0 for name, count in tables.items())):
        raise RuntimeError('Manifest tabel tidak sah.')
    for name in tables:
        mysql.identifier(name)
    return manifest


def decrypt(path, home, key, **sinks):
    with path.open('rb') as source, child(gpg_command(home, key, encrypt=False), stdin=source, stdout=subprocess.PIPE) as process:
        try:
            manifest = read_archive(process.stdout, **sinks)
        except tarfile.TarError:
            raise RuntimeError('Arsip rusak atau kunci dekripsi tidak cocok.') from None
        # The tar end marker is not proof that GnuPG accepted the ciphertext/MDC.
        while padding := process.stdout.read(CHUNK):
            if padding.strip(b'\x00'):
                raise RuntimeError('Ada konten tak dikenal setelah penutup arsip.')
        if process.wait():
            raise RuntimeError('Dekripsi atau autentikasi backup GnuPG gagal.')
        return manifest


def checksum(bundle):
    path = plain_path(bundle / ARCHIVE)
    sidecar = plain_path(bundle / CHECKSUM)
    if sidecar.stat().st_size != 65:
        raise RuntimeError('Format checksum backup tidak sah.')
    expected = sidecar.read_text(encoding='ascii').removesuffix('\n')
    if not HASH.fullmatch(expected) or file_hash(path) != expected:
        raise RuntimeError('Checksum backup tidak cocok.')
    return expected


def copy_bundle(source, destination, expected):
    for filename in (ARCHIVE, CHECKSUM):
        original = plain_path(source / filename)
        with original.open('rb') as stream, (destination / filename).open('xb') as output:
            shutil.copyfileobj(stream, output)
            output.flush()
            os.fsync(output.fileno())
    if checksum(destination) != expected:
        raise RuntimeError('Salinan backup berbeda dari sumber.')


def retain(directory, keep):
    points = []
    for path in directory.iterdir():
        if STAMP.fullmatch(path.name):
            try:
                plain_path(path, directory=True)
                if {entry.name for entry in path.iterdir()} != {ARCHIVE, CHECKSUM}:
                    continue
                checksum(path)
                points.append(path)
            except (OSError, RuntimeError, ValueError):
                continue
    for path in sorted(points, reverse=True)[keep:]:
        (path / ARCHIVE).unlink()
        (path / CHECKSUM).unlink()
        path.rmdir()


@contextmanager
def snapshot():
    # Same SQL session holds the global read lock; process termination releases it.
    options = mysql.PRIVATE / 'client-admin.cnf'
    command = mysql.sql_command(options) + ['--unbuffered']
    with child(command, limit=BACKUP_LIMIT, stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=mysql.client_env()) as process:
        handshake = Timer(20, process.kill)
        handshake.daemon = True
        handshake.start()
        try:
            process.stdin.write(b"SET SESSION lock_wait_timeout=10;\nFLUSH TABLES WITH READ LOCK;\nSELECT 'pilot-snapshot-locked';\n")
            process.stdin.flush()
            if process.stdout.readline().strip() != b'pilot-snapshot-locked':
                raise RuntimeError('Tidak dapat mengunci snapshot MySQL tanpa perubahan.')
        finally:
            handshake.cancel()
        yield
        process.stdin.write(b"SELECT 'pilot-snapshot-complete';\nUNLOCK TABLES;\n")
        process.stdin.close()
        if process.stdout.readline().strip() != b'pilot-snapshot-complete' or process.wait():
            raise RuntimeError('Kunci snapshot MySQL terputus sebelum selesai.')


def inventory(database):
    mysql.identifier(database)
    rows = mysql.query(f"SELECT TABLE_NAME, TABLE_TYPE, COALESCE(ENGINE,'') FROM information_schema.TABLES "
                       f"WHERE TABLE_SCHEMA='{database}' ORDER BY TABLE_NAME;").splitlines()
    tables = {}
    for row in rows:
        name, kind, engine = row.split('\t')
        if kind != 'BASE TABLE' or engine != 'InnoDB':
            raise RuntimeError('Backup pilot hanya mendukung tabel InnoDB tanpa view.')
        table = mysql.identifier(name)
        tables[name] = int(mysql.query(f'SELECT COUNT(*) FROM {table};', database=database))
    if not REQUIRED_TABLES <= tables.keys():
        raise RuntimeError('Schema pilot belum lengkap. Terapkan migrasi sebelum membuat backup.')
    applied = set(mysql.query('SELECT migration FROM migrations;', database=database).splitlines())
    for migration, required in MIGRATED_TABLES.items():
        if migration in applied and not required <= tables.keys():
            raise RuntimeError('Ada tabel yang hilang setelah migrasi. Periksa schema sebelum backup.')
    conditions = (('TRIGGERS', 'TRIGGER_SCHEMA'), ('ROUTINES', 'ROUTINE_SCHEMA'), ('EVENTS', 'EVENT_SCHEMA'))
    for relation, column in conditions:
        if mysql.query(f"SELECT COUNT(*) FROM information_schema.{relation} WHERE {column}='{database}';") != '0':
            raise RuntimeError('Schema pilot memiliki trigger, routine atau event yang tidak didukung backup.')
    pk_count = mysql.query('SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS '
                           f"WHERE CONSTRAINT_SCHEMA='{database}' AND CONSTRAINT_TYPE='PRIMARY KEY';")
    if int(pk_count) != len(tables):
        raise RuntimeError('Tabel pilot wajib memiliki primary key untuk verifikasi dump yang deterministik.')
    if mysql.query(f"SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA='{database}' "
                   f"AND REFERENCED_TABLE_SCHEMA IS NOT NULL AND REFERENCED_TABLE_SCHEMA <> '{database}';") != '0':
        raise RuntimeError('Relasi antarschema tidak didukung untuk pemulihan pilot terisolasi.')
    return tables


def photo_references(database):
    paths = set()
    available = set(mysql.query('SHOW COLUMNS FROM `showroom_units`;', database=database).splitlines())
    columns = {row.split('\t', 1)[0] for row in available}
    supported = {'photo_path', 'photo_right_path', 'photo_left_path'}
    if 'photo_path' not in columns or any(name.startswith('photo_') and name.endswith('_path') and name not in supported for name in columns):
        raise RuntimeError('Kolom foto showroom tidak dikenali; tinjau aturan backup sebelum melanjutkan.')
    # An empty string must remain visible even when the command-line client trims its output.
    statements = ["SELECT CONCAT('P', HEX(path)) FROM work_photos;"]
    for column in sorted(columns & supported):
        field = mysql.identifier(column)
        statements.append(f"SELECT CONCAT('P', HEX({field})) FROM showroom_units WHERE {field} IS NOT NULL;")
    for statement in statements:
        for row in mysql.query(statement, database=database).splitlines():
            if not row.startswith('P') or len(row) == 1:
                raise RuntimeError('Referensi foto kosong atau tidak lengkap.')
            name = bytes.fromhex(row[1:]).decode('ascii')
            if not valid_photo_name(name):
                raise RuntimeError('Referensi foto privat pilot tidak valid.')
            paths.add(name)
    if len({name.casefold() for name in paths}) != len(paths):
        raise RuntimeError('Nama foto privat bertabrakan pada filesystem Windows.')
    return sorted(paths)


def dump_command(options, database):
    mysql.identifier(database)
    return mysql.client_command('mysqldump', options) + [
        '--single-transaction', '--skip-lock-tables', '--no-tablespaces', '--set-gtid-purged=OFF', '--skip-triggers',
        '--skip-events', '--skip-routines', '--skip-add-drop-table', '--skip-add-locks', '--skip-disable-keys',
        '--skip-comments', '--skip-dump-date', '--skip-column-statistics', '--order-by-primary', '--hex-blob', database,
    ]


def backup_reader(workspace):
    user = 'gh_pilot_backup'
    managed = mysql.PRIVATE / 'pilot-backup-reader.json'
    if managed.exists():
        mysql.require_plain(managed)
        password = json.loads(managed.read_text(encoding='utf-8'))['password']
    else:
        if mysql.query(f"SELECT COUNT(*) FROM mysql.user WHERE User='{user}';") != '0':
            raise RuntimeError('Akun backup pilot ada tanpa kredensial terkelola.')
        password = secrets.token_urlsafe(36)
        mysql.write_private(managed, json.dumps({'password': password}), create=True)
    mysql.ensure_pilot_account(user, password, pilot.DATABASE, 'SELECT', workspace)
    return mysql.client_config(workspace / 'reader.cnf', user, password)


def backup(offsite, key, storage, local_keep, offsite_keep):
    key = key_file(key)
    offsite = plain_path(offsite, directory=True)
    storage = plain_path(storage, directory=True)
    if repo_or_home(offsite) or key.is_relative_to(offsite) or offsite.is_relative_to(storage):
        raise RuntimeError('Salinan luar lokasi harus berada di luar repo, media aktif, dan direktori kunci terpisah.')
    mysql.assert_instance()
    LOCAL.mkdir(exist_ok=True)
    plain_path(LOCAL, directory=True)
    mysql.restrict(LOCAL, True)
    if LOCAL.stat().st_dev == offsite.stat().st_dev:
        raise RuntimeError('Salinan luar lokasi harus menggunakan volume yang berbeda dari backup lokal.')
    point = 'pilot-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + secrets.token_hex(6)
    with mysql.operation_lock(mysql.PRIVATE / 'pilot-writers.lock'), tempfile.TemporaryDirectory(
        prefix='.pending-', dir=LOCAL,
    ) as folder:
        work = Path(folder)
        mysql.restrict(work, True)
        bundle = work / point
        bundle.mkdir()
        options = backup_reader(work)
        encrypted = bundle / ARCHIVE
        with gpg_home(work) as home:
            with snapshot(), encrypted.open('xb') as output:
                tables = inventory(pilot.DATABASE)
                photos = photo_references(pilot.DATABASE)
                with child(dump_command(options, pilot.DATABASE), limit=BACKUP_LIMIT, stdout=subprocess.PIPE,
                           env=mysql.client_env()) as dump, child(gpg_command(home, key, encrypt=True), limit=BACKUP_LIMIT,
                                                                 stdin=subprocess.PIPE, stdout=output) as cipher:
                    expected = write_archive(cipher.stdin, dump.stdout, photos, storage, tables)
                    cipher.stdin.close()
                    if dump.wait() or cipher.wait():
                        raise RuntimeError('Dump atau enkripsi backup gagal.')
                output.flush()
                os.fsync(output.fileno())
            if decrypt(encrypted, home, key) != expected:
                raise RuntimeError('Verifikasi backup terenkripsi gagal.')
        digest = file_hash(encrypted)
        mysql.write_private(bundle / CHECKSUM, digest + '\n', create=True)
        local = LOCAL / point
        bundle.rename(local)
        with tempfile.TemporaryDirectory(prefix='.pending-pilot-', dir=offsite) as out:
            staging = Path(out) / point
            staging.mkdir()
            copy_bundle(local, staging, digest)
            staging.rename(offsite / point)
        retain(LOCAL, local_keep)
        retain(offsite, offsite_keep)
    print(f'Backup terenkripsi {point}: kedua salinan cocok SHA-256 dan retensi diterapkan.')


def restore(bundle, key):
    key = key_file(key)
    bundle = plain_path(bundle, directory=True)
    if not STAMP.fullmatch(bundle.name) or key.is_relative_to(bundle):
        raise RuntimeError('Pilih direktori titik backup pilot tanpa berkas kunci di dalamnya.')
    digest = checksum(bundle)
    restores = mysql.PRIVATE / 'pilot-restores'
    restores.mkdir(exist_ok=True)
    plain_path(restores, directory=True)
    mysql.restrict(restores, True)
    database = 'garasi_hobby_restore_' + secrets.token_hex(8)
    user = 'gh_restore_' + secrets.token_hex(8)
    account = f"'{user}'@'127.0.0.1'"
    target = restores / database
    owned_schema = False
    owned_user = False
    verified = False
    target.mkdir()  # Exclusive: never restore into existing storage.
    try:
        with tempfile.TemporaryDirectory(prefix='.restore-', dir=restores) as folder:
            work = Path(folder)
            copy_bundle(bundle, work, digest)
            encrypted = work / ARCHIVE
            with gpg_home(work) as home:
                expected = decrypt(encrypted, home, key)
                mysql.assert_instance()
                mysql.query(f'CREATE DATABASE {mysql.identifier(database)} CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;')
                owned_schema = True
                if mysql.query('SHOW TABLES;', database=database):
                    raise RuntimeError('Schema pemulihan tidak kosong.')
                password = secrets.token_urlsafe(36)
                options = mysql.client_config(work / 'import.cnf', user, password)
                mysql.query(f"CREATE USER {account} IDENTIFIED WITH caching_sha2_password BY '{password}' REQUIRE SSL;")
                owned_user = True
                mysql.query(f'GRANT SELECT, INSERT, CREATE, REFERENCES ON {mysql.grant_target(database)} TO {account};')
                mysql.assert_actor(options, user, database)
                storage = target / 'storage/app/private'
                storage.mkdir(parents=True)
                with child(mysql.sql_command(options, database), stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                           env=mysql.client_env()) as importer:
                    observed = decrypt(encrypted, home, key, sql=importer.stdin, storage=storage)
                    importer.stdin.close()
                    if importer.wait() or observed != expected:
                        raise RuntimeError('Impor SQL atau verifikasi arsip pemulihan gagal.')
                if inventory(database) != expected['tables'] or photo_references(database) != sorted(expected['photos']):
                    raise RuntimeError('Jumlah baris, tabel atau referensi foto hasil pemulihan tidak cocok.')
                with child(dump_command(options, database), stdout=subprocess.PIPE, env=mysql.client_env()) as dump:
                    restored_hash = hashlib.file_digest(dump.stdout, 'sha256').hexdigest()
                    if dump.wait() or restored_hash != expected['sql_sha256']:
                        raise RuntimeError('Checksum dump ulang pemulihan tidak cocok dengan snapshot.')
                for name, wanted in expected['photos'].items():
                    if file_hash(plain_path(media_path(storage / name))) != wanted:
                        raise RuntimeError('Checksum foto hasil pemulihan tidak cocok.')
                mysql.query(f'DROP USER {account};')
                owned_user = False
                mysql.write_private(target / 'VERIFIED.json', json.dumps({'schema': database, 'backup_sha256': digest}), create=True)
                verified = True
    finally:
        if not verified:
            try:
                try:
                    if owned_user:
                        mysql.query(f'DROP USER {account};')
                finally:
                    if owned_schema:
                        mysql.query(f'DROP DATABASE {mysql.identifier(database)};')
            finally:
                shutil.rmtree(target, ignore_errors=True)
    print(f'Pemulihan terverifikasi pada schema karantina {database}; pilot aktif tidak dipindahkan.')
    print(f'Foto privat: .local/mysql/pilot-restores/{database}/storage/app/private')


def points(value):
    if not value.isdecimal() or not 2 <= int(value) <= 365:
        raise argparse.ArgumentTypeError('Retensi harus antara 2 dan 365 titik backup.')
    return int(value)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest='mode', required=True)
    key = modes.add_parser('key-init')
    key.add_argument('--key-file', required=True, type=Path)
    take = modes.add_parser('backup')
    take.add_argument('--key-file', required=True, type=Path)
    take.add_argument('--offsite', required=True, type=Path)
    take.add_argument('--private-storage', type=Path, default=DEFAULT_STORAGE)
    take.add_argument('--keep-local', type=points, default=7)
    take.add_argument('--keep-offsite', type=points, default=30)
    take.add_argument('--writers-stopped', action='store_true', required=True,
                      help='Konfirmasi seluruh proses penulis pilot telah berhenti.')
    recover = modes.add_parser('restore')
    recover.add_argument('--key-file', required=True, type=Path)
    recover.add_argument('--bundle', required=True, type=Path)
    check = modes.add_parser('verify')
    check.add_argument('--key-file', required=True, type=Path)
    check.add_argument('--bundle', required=True, type=Path)
    args = parser.parse_args()
    if args.mode == 'key-init':
        init_key(args.key_file)
    elif args.mode == 'backup':
        backup(args.offsite, args.key_file, args.private_storage, args.keep_local, args.keep_offsite)
    elif args.mode == 'restore':
        restore(args.bundle, args.key_file)
    else:
        key = key_file(args.key_file)
        bundle = plain_path(args.bundle, directory=True)
        if key.is_relative_to(bundle):
            raise RuntimeError('Pisahkan berkas kunci dari direktori backup.')
        with tempfile.TemporaryDirectory(prefix='pilot-verify-') as folder:
            with gpg_home(Path(folder)) as home:
                checksum(bundle)
                decrypt(bundle / ARCHIVE, home, key)
        print('Checksum, autentikasi GnuPG, dump, dan manifest foto valid.')


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
    except (OSError, ValueError, KeyError, RuntimeError, tarfile.TarError, subprocess.SubprocessError) as error:
        sys.exit(str(error) if isinstance(error, RuntimeError) else 'Operasi backup atau pemulihan gagal; tidak ada detail sensitif ditampilkan.')
