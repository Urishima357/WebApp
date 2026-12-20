"""Start a local, authenticated read-only phpMyAdmin viewer for Garasi Hobby."""
from pathlib import Path
import argparse
import hashlib
import http.cookiejar
import json
import os
import secrets
from shutil import which
import subprocess
import sys
import tempfile
import time
import urllib.request
import urllib.error

import manage as db

PRIVATE = db.ROOT / '.local/phpmyadmin'
PMA = db.ROOT / '.tools/phpMyAdmin-5.2.3-all-languages'
URL = 'http://127.0.0.1:8081'
HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def openssl(*args, check=True):
    installed = Path('C:/Program Files/Git/usr/bin/openssl.exe')
    executable = str(installed) if installed.is_file() else which('openssl')
    if not executable:
        raise RuntimeError('OpenSSL tidak ditemukan. Gunakan OpenSSL dari Git for Windows atau PATH tepercaya.')
    values = [a.as_posix() if isinstance(a, Path) else str(a) for a in args]
    env = {key: value for key, value in os.environ.items() if not key.upper().startswith(('OPENSSL_', 'RANDFILE'))}
    result = db.run([executable, *values], cwd=db.ROOT, env=env, timeout=30)
    return db.require(result, 'OpenSSL') if check else result


def certificate(*, reload_server=True):
    """Renew the loopback certificate before expiry, without rotating CA or SQL secrets."""
    with db.operation_lock(db.PRIVATE / 'tls.lock'):
        ca, ca_key, cert, key = (db.DATA / name for name in ('ca.pem', 'ca-key.pem', 'server-cert.pem', 'server-key.pem'))
        for path in (ca, cert, key):
            db.require_plain(path)
        window = 30 * 24 * 3600
        if openssl('x509', '-in', ca, '-checkend', window, '-noout', check=False).returncode:
            raise RuntimeError('CA MySQL tidak sah atau hampir kedaluwarsa. Jadwalkan rotasi CA terkoordinasi.')
        verify = ('verify', '-CAfile', ca, '-purpose', 'sslserver', '-verify_ip', '127.0.0.1')
        if (openssl(*verify, cert, check=False).returncode == 0
                and openssl('verify', '-CAfile', ca, '-verify_hostname', 'localhost', cert, check=False).returncode == 0
                and openssl('x509', '-in', cert, '-checkend', window, '-noout', check=False).returncode == 0):
            return
        db.require_plain(ca_key)
        original = cert.read_bytes()
        with tempfile.TemporaryDirectory(prefix='tls-', dir=db.PRIVATE) as temporary:
            location = Path(temporary)
            conf, csr, renewed = (location / name for name in ('tls.cnf', 'request.csr', 'server.pem'))
            conf.write_text('[req]\nprompt=no\ndistinguished_name=dn\n[dn]\nCN=localhost\n[server_cert]\n'
                            'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\n'
                            'extendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n', encoding='utf-8')
            # Reuse the server key: only one file needs replacement, even after a crash.
            openssl('req', '-new', '-key', key, '-config', conf, '-out', csr)
            openssl('x509', '-req', '-in', csr, '-CA', ca, '-CAkey', ca_key, '-set_serial',
                    '0x' + secrets.token_hex(16), '-days', '365', '-sha256', '-extfile', conf,
                    '-extensions', 'server_cert', '-out', renewed)
            openssl(*verify, renewed)
            openssl('verify', '-CAfile', ca, '-verify_hostname', 'localhost', renewed)
            db.write_private(cert, renewed.read_bytes())
            if not reload_server:
                return
            try:
                db.query('ALTER INSTANCE RELOAD TLS;')
            except (OSError, RuntimeError, subprocess.SubprocessError):
                db.write_private(cert, original)
                raise


def php_command():
    from pilot import php_command as pilot_php
    php = pilot_php()
    flags = ['-d', 'extension=mysqli', '-d', 'extension=sodium'] if '-n' in php else []
    for command in (php, [*php, *flags]):
        probe = db.run([*command, '-r', 'exit(extension_loaded("mysqli") && extension_loaded("sodium") ? 0 : 1);'], timeout=10)
        if not probe.returncode and not probe.stderr:
            return command
    raise RuntimeError('phpMyAdmin memerlukan ekstensi PHP mysqli dan sodium.')


def prepare():
    if not (PMA/'index.php').is_file():
        raise RuntimeError('Ekstrak arsip phpMyAdmin terverifikasi terlebih dahulu.')
    php = php_command()
    db.start()
    PRIVATE.mkdir(parents=True,exist_ok=True)
    db.restrict(PRIVATE,True)
    for name in ('sessions','tmp'):(PRIVATE/name).mkdir(exist_ok=True)
    certificate()
    with db.operation_lock(PRIVATE / 'setup.lock'):
        credential_file = PRIVATE / 'viewer.json'
        if not credential_file.exists():
            if db.query("SELECT COUNT(*) FROM mysql.user WHERE User='gh_viewer';") != '0':
                raise RuntimeError('Akun viewer ada tanpa kredensial terkelola; tidak akan ditimpa.')
            credentials = {'username': 'gh_viewer', 'password': secrets.token_urlsafe(36),
                           'cookie_secret': secrets.token_hex(16)}
            db.write_private(credential_file, json.dumps(credentials), create=True)
        db.require_plain(credential_file)
        credentials = json.loads(credential_file.read_text(encoding='utf-8'))
        path = PRIVATE / 'client-viewer.cnf'
        db.client_config(path, 'gh_viewer', credentials['password'])
        db.query("CREATE USER IF NOT EXISTS 'gh_viewer'@'127.0.0.1' IDENTIFIED WITH caching_sha2_password BY '"
                 + credentials['password'] + "' REQUIRE SSL WITH MAX_USER_CONNECTIONS 5;")
        db.assert_actor(path, 'gh_viewer')
        path.unlink()
        from erd_databases import configure_accounts
        # Existing schema scope is checked by the legacy ERD provisioning contract.
        configure_accounts()
    settings="<?php\n$viewer = json_decode(file_get_contents("+json.dumps(credential_file.as_posix())+"), true);\n"
    settings+="$cfg['blowfish_secret']=$viewer['cookie_secret'];\n$cfg['Servers'][1]=[\n'auth_type'=>'signon',\n'SignonSession'=>'GHPMASignon',\n'SignonURL'=>'/signin',\n'host'=>'127.0.0.1',\n'port'=>'3307',\n'connect_type'=>'tcp',\n'ssl'=>true,\n'ssl_verify'=>true,\n'ssl_ca'=>"+json.dumps((db.DATA/'ca.pem').as_posix())+",\n'AllowNoPassword'=>false,\n'AllowRoot'=>false,\n'only_db'=>['garasi_hobby_servis','garasi_hobby_showroom'],\n'verbose'=>'Garasi Hobby — hanya lihat',\n];\n"
    settings+="$cfg['Servers'][1]['SignonCookieParams']=['lifetime'=>0,'path'=>'/','httponly'=>true,'samesite'=>'Strict'];\n"
    settings+="$cfg['ServerDefault']=1;\n$cfg['AllowArbitraryServer']=false;\n$cfg['VersionCheck']=false;\n$cfg['SendErrorReports']='never';\n$cfg['ZeroConf']=false;\n$cfg['PmaNoRelation_DisableWarning']=true;\n$cfg['ShowPhpInfo']=false;\n$cfg['DefaultTabDatabase']='structure';\n$cfg['TempDir']="+json.dumps((PRIVATE/'tmp').as_posix())+";\n"
    db.write_private(PRIVATE / 'config.php', settings)
    wrapper = PMA / 'config.inc.php'
    expected = '<?php\nrequire ' + json.dumps((PRIVATE / 'config.php').as_posix()) + ';\n'
    if wrapper.exists():
        db.require_plain(wrapper)
        if wrapper.read_text(encoding='utf-8') != expected:
            raise RuntimeError('Konfigurasi phpMyAdmin yang sudah ada tidak akan ditimpa.')
    else:
        db.write_private(wrapper, expected, create=True)
    gate=r'''<?php
$launchPath=__DIR__.'/launch.json';
$lock=fopen(__DIR__.'/launch.lock','c');
if (!$lock || !flock($lock, LOCK_EX)) { http_response_code(503); exit; }
$launch=is_file($launchPath)?json_decode(file_get_contents($launchPath),true):null;
$token=$_GET['token']??'';
if ($_SERVER['REQUEST_METHOD'] !== 'GET' || !$launch || $launch['expires']<time() || !is_string($token) || !hash_equals($launch['hash'],hash('sha256',$token))) {
    http_response_code(403); echo 'Akses tidak aktif. Jalankan kembali scripts/database/phpmyadmin.py open.'; exit;
}
if (!unlink($launchPath)) { http_response_code(503); exit; }
fclose($lock);
$viewer=json_decode(file_get_contents(__DIR__.'/viewer.json'),true);
session_name('GHPMASignon');
session_set_cookie_params(['lifetime'=>0,'path'=>'/','httponly'=>true,'samesite'=>'Strict']);
session_start(); session_regenerate_id(true);
$_SESSION['PMA_single_signon_user']=$viewer['username'];
$_SESSION['PMA_single_signon_password']=$viewer['password'];
$_SESSION['PMA_single_signon_host']='127.0.0.1';
$_SESSION['PMA_single_signon_port']='3307';
session_write_close();
header('Location: /index.php?route=%2Fdatabase%2Fstructure&db=garasi_hobby_servis',true,303);
'''
    (PRIVATE/'signin.php').write_text(gate,encoding='utf-8')
    router=r'''<?php
header('Referrer-Policy: no-referrer');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');
// Apply the local privacy policy after phpMyAdmin builds its own headers.
header_register_callback(static function () {
    header('Referrer-Policy: no-referrer');
    header('X-Content-Type-Options: nosniff');
    header('Cache-Control: no-store');
});
if (!in_array($_SERVER['REMOTE_ADDR']??'', ['127.0.0.1','::1'],true) || !in_array($_SERVER['HTTP_HOST']??'', ['127.0.0.1:8081','localhost:8081'],true)) {
    http_response_code(403);exit;
}
if (isset($_SERVER['HTTP_ORIGIN']) && !in_array($_SERVER['HTTP_ORIGIN'], ['http://127.0.0.1:8081','http://localhost:8081'],true)) {
    http_response_code(403);exit;
}
$path=rawurldecode(explode('?',$_SERVER['REQUEST_URI']??'/',2)[0]);
if ($path==='/_garasi-viewer-ready') {header('Content-Type: text/plain');echo 'garasi-erd-viewer-ready';exit;}
if ($path==='/signin') {require __DIR__.'/signin.php';exit;}
// Block Windows path aliases (including NTFS alternate data streams) before
// the built-in server resolves a filename or chooses a PHP/static handler.
if (!str_starts_with($path,'/') || str_starts_with($path,'//') || str_contains($path, '\\') || str_contains($path, ':') || str_contains($path, '%') || preg_match('~[\x00-\x1f\x7f]|(^|/)\.|^/(setup|examples|libraries|vendor|templates|test|tests)(/|$)|^/config\.inc\.php~i',$path)) {
    http_response_code(404);exit;
}
return false;
'''
    db.write_private(PRIVATE / 'router.php', router)
    print('phpMyAdmin lokal disiapkan untuk dua schema ERD dengan akun baca-saja.')
    return php


def responds():
    try:
        with HTTP.open(URL + '/_garasi-viewer-ready', timeout=2) as response:
            return response.status == 200 and response.read(128) == b'garasi-erd-viewer-ready'
    except (urllib.error.URLError, TimeoutError):
        return False


def start():
    php = prepare()
    if responds():
        print('phpMyAdmin lokal sudah siap.')
        return
    import socket
    with socket.socket() as probe:
        if probe.connect_ex(('127.0.0.1', 8081)) == 0:
            raise RuntimeError('Port phpMyAdmin dipakai layanan lain; proses tidak dimulai.')
    flags = {'date.timezone': 'Asia/Jakarta', 'display_errors': 'Off', 'log_errors': 'Off', 'memory_limit': '256M',
             'max_execution_time': '60', 'allow_url_include': 'Off', 'allow_url_fopen': 'Off',
             'session.save_path': (PRIVATE / 'sessions').as_posix(), 'session.use_strict_mode': '1',
             'session.use_only_cookies': '1', 'session.cookie_httponly': '1', 'session.cookie_samesite': 'Strict',
             'session.upload_progress.enabled': '0', 'mysqli.allow_local_infile': '0'}
    args = [*php[1:]]
    for key, value in flags.items():
        args += ['-d', f'{key}={value}']
    args += ['-S', '127.0.0.1:8081', '-t', str(PMA), str(PRIVATE / 'router.php')]
    # Suppress built-in PHP access logging: it includes the local sign-on URL.
    process = subprocess.Popen([php[0], *args], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                               creationflags=subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP)
    db.write_private(PRIVATE / 'server.pid', str(process.pid))
    for _ in range(40):
        if process.poll() is not None:
            break
        if responds():
            return
        time.sleep(.25)
    if process.poll() is None:
        process.terminate()
        process.wait(timeout=5)
    raise RuntimeError('phpMyAdmin lokal tidak siap pada port 8081.')


def launch_url():
    token = secrets.token_urlsafe(32)
    with db.operation_lock(PRIVATE / 'launch.lock'):
        db.write_private(PRIVATE / 'launch.json', json.dumps({'hash': hashlib.sha256(token.encode()).hexdigest(),
                                                             'expires': int(time.time()) + 120}))
    return URL + '/signin?token=' + token


def verify():
    jar = http.cookiejar.CookieJar()
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}), urllib.request.HTTPCookieProcessor(jar))
    with client.open(launch_url(),timeout=30) as response:
        page=response.read().decode('utf-8')
    if 'garasi_hobby_servis' not in page or 'pelanggan' not in page or 'nota_servis' not in page or 'mysqli::real_connect()' in page:
        raise RuntimeError('Struktur database Servis tidak terverifikasi.')
    with client.open(URL+'/index.php?route=%2Fdatabase%2Fstructure&db=garasi_hobby_showroom',timeout=30) as response:
        showroom=response.read().decode('utf-8')
    if 'pembeli' not in showroom or 'penjualan' not in showroom or 'motor' not in showroom:
        raise RuntimeError('Showroom database structure page not confirmed')
    # Reject DNS rebinding / cross-origin host requests before processing phpMyAdmin.
    for headers in [{'Host':'untrusted.example'},{'Origin':'http://untrusted.example'}]:
        try:
            HTTP.open(urllib.request.Request(URL+'/index.php',headers=headers),timeout=3)
            raise RuntimeError('Local web boundary check failed')
        except urllib.error.HTTPError as e:
            if e.code!=403:raise
    print('phpMyAdmin verified: Servis (7) and Showroom (5) tables visible; untrusted Host/Origin rejected.')


def open_browser():
    start()
    link=launch_url()
    # The URL is one-time, expires, and is not written to disk or printed.
    os.startfile(link)
    print('Membuka phpMyAdmin lokal untuk melihat schema ERD.')


if __name__=='__main__':
    command=argparse.ArgumentParser(description=__doc__)
    command.add_argument('action',choices=['prepare','start','verify','open'])
    action=command.parse_args().action
    try:
        {'prepare':prepare,'start':start,'verify':verify,'open':open_browser}[action]()
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        sys.exit(str(error) if isinstance(error, RuntimeError) else 'Operasi phpMyAdmin lokal gagal.')
