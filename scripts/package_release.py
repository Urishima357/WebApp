"""Build a private web/API release archive. No DB access, secrets, vendor or runtime data."""
from datetime import datetime, timezone
import hashlib
import os
from pathlib import Path
from shutil import which
import subprocess
import tempfile
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED, ZIP_STORED

from run_app import WEB, web_release

ROOT = WEB.parents[1]
API = ROOT / 'apps/api'
RELEASES = ROOT / '.local/releases'


def entry(name, mode):
    # Windows source attributes and timestamps must not change Linux release permissions or checksums.
    info = ZipInfo(name)
    info.create_system = 3
    info.external_attr = mode << 16
    info.compress_type = ZIP_DEFLATED
    return info


def add_file(archive, source, name):
    if source.resolve() != source or not source.is_file() or any(part.startswith('.') for part in Path(name).parts):
        raise RuntimeError(f'Berkas rilis tidak valid: {name}')
    mode = 0o100644 if name.startswith('apps/web/dist/') else 0o100640
    archive.writestr(entry(name, mode), source.read_bytes())


def assemble(archive, dist):
    _, assets, script_hash = web_release(dist)
    for name in ('index.html', 'manifest.webmanifest', 'robots.txt', 'ASSETS.md', 'images/workshop.jpg', *assets):
        add_file(archive, dist / name, 'apps/web/dist/' + name)
    for pattern in ('brand/*.png', 'icons/*.png', 'fonts/*.woff2', 'fonts/*-OFL.txt'):
        for path in sorted(dist.glob(pattern)):
            add_file(archive, path, 'apps/web/dist/' + path.relative_to(dist).as_posix())

    for name in ('artisan', 'composer.json', 'composer.lock', 'bootstrap/app.php', 'public/index.php', 'database/runtime-grants.json'):
        add_file(archive, API / name, 'apps/api/' + name)
    for folder in ('app', 'config', 'database/migrations', 'lang', 'resources/views', 'routes'):
        for path in sorted((API / folder).rglob('*.php')):
            add_file(archive, path, path.relative_to(ROOT).as_posix())
    for empty in ('bootstrap/cache', 'resources/views', 'storage'):
        directory = entry('apps/api/' + empty + '/', 0o40750)
        directory.external_attr |= 0x10
        archive.writestr(directory, b'', compress_type=ZIP_STORED)
    template = (ROOT / 'infra/nginx-app.conf.in').read_text(encoding='utf-8')
    if template.count('@@STARTUP_SHA256@@') != 1:
        raise RuntimeError('Penanda CSP untuk skrip startup tidak ditemukan.')
    archive.writestr(entry('infra/nginx-app.conf', 0o100640), template.replace('@@STARTUP_SHA256@@', script_hash))
    add_file(archive, ROOT / 'docs/DEPLOYMENT.md', 'docs/DEPLOYMENT.md')
    add_file(archive, ROOT / 'scripts/verify_https.py', 'scripts/verify_https.py')


def main():
    npm = which('npm')
    if not npm or any(WEB.glob('.env*')) or any(key.upper().startswith('VITE_') for key in os.environ):
        raise SystemExit('Gunakan npm dari checkout web tanpa .env atau override VITE_ saat membangun rilis.')
    RELEASES.mkdir(parents=True, exist_ok=True)
    if RELEASES.resolve() != RELEASES:
        raise SystemExit('Gunakan direktori rilis lokal tanpa symlink.')
    with tempfile.TemporaryDirectory(dir=RELEASES, prefix='build-') as folder:
        dist = Path(folder) / 'dist'
        subprocess.run([npm, 'run', 'build', '--', '--outDir', str(dist), '--emptyOutDir=false'], cwd=WEB, check=True)
        bundle = Path(folder) / 'release.zip'
        with ZipFile(bundle, 'x', compression=ZIP_DEFLATED) as archive:
            assemble(archive, dist)
        with ZipFile(bundle) as archive:
            if archive.testzip() or len(set(archive.namelist())) != len(archive.namelist()):
                raise RuntimeError('Paket rusak atau berisi path ganda.')
        with bundle.open('rb') as stream:
            digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
        target = RELEASES / f'garasi-hobby-{stamp}-{digest[:12]}.zip'
        if target.exists():
            raise SystemExit('Berkas rilis sudah ada.')
        bundle.rename(target)
        print(target.relative_to(ROOT).as_posix(), 'SHA-256:', digest)


if __name__ == '__main__':
    main()
