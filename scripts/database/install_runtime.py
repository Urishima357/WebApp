"""Fetch pinned official MySQL, verify SHA-256 and Oracle GPG signature, then extract."""
from pathlib import Path, PurePosixPath
import hashlib
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

import manage as mysql

ROOT=Path(__file__).resolve().parents[2]
TOOLS=ROOT/'.tools'
DOWNLOADS=TOOLS/'downloads'
VERSION='8.4.13'
ARCHIVE=f'mysql-{VERSION}-winx64.zip'
SHA256='e9cd98b1d23f122987b1afca26ad942efec5891481103d48ae3cde237fa3ea54'
FINGERPRINT='BCA43417C3B485DD128EC6D4B7B3B788A8D3785C'


def fetch(url, path):
    if path.exists():
        mysql.require_plain(path)
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix='.download-', delete=False) as output:
        partial = Path(output.name)
    try:
        with urllib.request.urlopen(url, timeout=60) as response, partial.open('wb') as output:
            shutil.copyfileobj(response, output)
        if path.exists():
            raise RuntimeError('Paket unduhan sedang disiapkan oleh proses lain.')
        partial.rename(path)
    finally:
        partial.unlink(missing_ok=True)


def gpg_executable():
    installed = Path('C:/Program Files/Git/usr/bin/gpg.exe')
    executable = str(installed) if installed.is_file() else shutil.which('gpg')
    if not executable:
        raise RuntimeError('GnuPG tidak ditemukan. Gunakan GnuPG dari Git for Windows atau PATH tepercaya.')
    return executable


def gpg_path(executable, path):
    value = path.absolute().as_posix()
    if os.name == 'nt' and '/git/' in Path(executable).as_posix().lower() and value[1:3] == ':/':
        return '/' + value[0].lower() + value[2:]
    return value


def verify(package, signature, signing_key, home):
    with package.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != SHA256:
            raise RuntimeError('Hash MySQL tidak cocok. Unduh ulang paket secara terpisah sebelum mencoba lagi.')
    executable = gpg_executable()
    path = lambda item: gpg_path(executable, item)
    common = [executable, '--no-options', '--homedir', path(home), '--batch', '--no-tty', '--no-auto-key-retrieve']
    # Imported key and options are local to this operation, never the user's default keyring.
    mysql.require(mysql.run([*common, '--import', path(signing_key)]), 'Impor kunci Oracle')
    result = mysql.require(mysql.run([*common, '--status-fd', '1', '--verify', path(signature), path(package)], text=True),
                           'Verifikasi tanda tangan Oracle')
    valid = [line.split() for line in result.stdout.splitlines() if line.startswith('[GNUPG:] VALIDSIG ')]
    if len(valid) != 1 or FINGERPRINT not in (valid[0][2], valid[0][-1]):
        raise RuntimeError('Paket tidak ditandatangani kunci Oracle yang dikunci fingerprint-nya.')


def extract(package, destination):
    required = ('mysql.exe', 'mysqld.exe', 'mysqldump.exe', 'mysqladmin.exe')
    if destination.exists() or destination.is_symlink():
        mysql.require_plain(destination, directory=True)
        if all((destination / 'bin' / file).is_file() for file in required):
            return
        raise RuntimeError('Direktori runtime lama belum lengkap; pindahkan direktori parsial secara manual, lalu ulangi.')
    with tempfile.TemporaryDirectory(prefix='.extract-', dir=destination.parent) as temporary, zipfile.ZipFile(package) as archive:
        staging = Path(temporary)
        seen = set()
        for entry in archive.infolist():
            parts = PurePosixPath(entry.filename).parts
            if (not parts or parts[0] != destination.name or any(part in ('..', '.') or part.endswith((' ', '.')) for part in parts)
                    or '\\' in entry.filename or ':' in entry.filename or stat.S_ISLNK(entry.external_attr >> 16)
                    or tuple(part.casefold() for part in parts) in seen):
                raise RuntimeError('Struktur ZIP runtime tidak valid.')
            seen.add(tuple(part.casefold() for part in parts))
        archive.extractall(staging)
        root = staging / destination.name
        if not all((root / 'bin' / file).is_file() for file in required):
            raise RuntimeError('Arsip runtime tidak memuat semua executable MySQL.')
        root.rename(destination)


def main():
    DOWNLOADS.mkdir(parents=True, exist_ok=True)
    mysql.require_plain(DOWNLOADS, directory=True)
    with mysql.operation_lock(TOOLS / 'install-mysql.lock'):
        package, signature, signing_key = (DOWNLOADS / name for name in (ARCHIVE, 'mysql.zip.asc', 'mysql-build-key.asc'))
        fetch(f'https://cdn.mysql.com/Downloads/MySQL-8.4/{ARCHIVE}', package)
        fetch(f'https://dev.mysql.com/downloads/gpg/?file={ARCHIVE}&p=23', signature)
        fetch('https://repo.mysql.com/RPM-GPG-KEY-mysql-2025', signing_key)
        with tempfile.TemporaryDirectory(prefix='.verify-', dir=TOOLS) as folder:
            home = Path(folder)
            mysql.restrict(home, True)
            verify(package, signature, signing_key, home)
        extract(package, TOOLS / f'mysql-{VERSION}-winx64')
    print(f'Arsip MySQL {VERSION} cocok dengan SHA-256 dan tanda tangan Oracle yang dipin.')
    print('Tidak mengubah service Windows, PATH global, XAMPP atau firewall.')


if __name__ == '__main__':
    try:
        main()
    except (OSError, RuntimeError, subprocess.SubprocessError, zipfile.BadZipFile) as error:
        sys.exit(str(error) if isinstance(error, RuntimeError) else 'Penyiapan runtime MySQL gagal.')
