"""Uji regresi HTTP pilot dengan dua worker loopback dan data sintetis.

Kontrak runner: pilot.setup(test=True) -> env DB_DATABASE=garasi_hobby_pilot_test,
pilot.API, pilot.php_command() dan manage.query(..., database=...). run_test()
juga dapat dipanggil oleh runner yang mengganti modul tersebut untuk DB sementara.
"""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager, ExitStack
from datetime import date
from decimal import Decimal
from http.cookiejar import CookieJar
import json
import os
from pathlib import Path
import secrets
import socket
import struct
import subprocess
import tempfile
from threading import Barrier
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, HTTPCookieProcessor, ProxyHandler, Request, build_opener
from uuid import uuid4
import zlib

import manage as mysql
import pilot

TEST_DATABASE = 'garasi_hobby_pilot_test'
PHOTO_MARKER = b'Fixture sintetis, metadata bukan bagian dari foto akhir.'


@contextmanager
def exclusive_test_database():
    # The MySQL test schema is shared by runs. Lock before setup/migrations; OS
    # releases the lock even if a test is killed. Do not unlink the lock file.
    with (Path(tempfile.gettempdir()) / f'{TEST_DATABASE}.lock').open('a+b') as lock:
        lock.seek(0)
        try:
            if os.name == 'nt':
                import msvcrt
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            raise RuntimeError('Uji pilot lain masih memakai database uji ini.') from error
        yield


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Client:
    def __init__(self, port):
        self.base = f'http://127.0.0.1:{port}/pilot/api/'
        self.open = build_opener(ProxyHandler({}), NoRedirect(), HTTPCookieProcessor(CookieJar())).open
        self.csrf = None

    def request(self, path, data=None, *, status=200, method=None, content_type='application/json', with_headers=False):
        headers = {'Accept': 'application/json'}
        if self.csrf:
            headers['X-CSRF-TOKEN'] = self.csrf
        if data is not None:
            headers['Content-Type'] = content_type
            if not isinstance(data, bytes):
                data = json.dumps(data).encode()
        request = Request(self.base + path, data=data, headers=headers, method=method)
        try:
            response = self.open(request, timeout=20)
        except HTTPError as error:
            response = error
        with response:
            raw = response.read()
            assert response.status == status, (request.get_method(), path, status, response.status, raw[:300])
            result = json.loads(raw) if response.headers.get_content_type() == 'application/json' else raw
            return (result, response.headers) if with_headers else result

    def login(self, username, password):
        session = self.request('session')
        assert session['user'] is None
        self.csrf = session['csrf']
        active = self.request('session', {'username': username, 'password': password})
        assert active['csrf'] != self.csrf, 'Token CSRF tidak diganti saat login.'
        self.csrf = active['csrf']
        return active['user']

    def multipart(self, path, fields, files, *, status=200):
        boundary = uuid4().hex
        body = bytearray()
        for key, value in fields.items():
            body.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{value}\r\n'.encode())
        for key, content in files.items():
            body.extend((f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"; filename="uji.png"\r\n'
                         'Content-Type: image/png\r\n\r\n').encode())
            body.extend(content)
            body.extend(b'\r\n')
        body.extend(f'--{boundary}--\r\n'.encode())
        return self.request(path, bytes(body), content_type='multipart/form-data; boundary=' + boundary, status=status)


def make_png(width, height, rgb):
    def chunk(kind, body):
        return struct.pack('>I', len(body)) + kind + body + struct.pack('>I', zlib.crc32(kind + body))

    return (b'\x89PNG\r\n\x1a\n'
            + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0))
            + chunk(b'tEXt', b'Comment\0' + PHOTO_MARKER)
            + chunk(b'IDAT', zlib.compress((b'\0' + bytes(rgb) * width) * height))
            + chunk(b'IEND', b''))


def assert_photo(client, path, php, dimensions, color):
    raw, headers = client.request(path, with_headers=True)
    assert isinstance(raw, bytes) and raw and PHOTO_MARKER not in raw, path
    assert 'no-store' in headers.get('Cache-Control', '').lower(), path
    assert headers.get('X-Content-Type-Options') == 'nosniff', path
    probe = '''
        $raw = stream_get_contents(STDIN);
        $image = @imagecreatefromstring($raw);
        if ($image === false) { exit(1); }
        echo json_encode([imagesx($image), imagesy($image),
            imagecolorsforindex($image, imagecolorat($image, 0, 0)),
            getimagesizefromstring($raw)['mime']]);
    '''
    result = subprocess.run([*php, '-r', probe], input=raw, capture_output=True, timeout=10, check=True)
    width, height, pixel, mime = json.loads(result.stdout)
    assert mime == headers.get_content_type() and mime in ('image/jpeg', 'image/png', 'image/webp'), path
    assert (width, height) == dimensions, (path, width, height, dimensions)
    assert all(abs(pixel[channel] - value) <= 12 for channel, value in zip(('red', 'green', 'blue'), color)), (path, pixel)


def php_environment(settings, root):
    # Keep only OS variables needed to spawn PHP, not a developer's host app/DB config.
    os_keys = {'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'SYSTEMDRIVE',
               'TEMP', 'TMP', 'TMPDIR', 'USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA'}
    return {key: value for key, value in os.environ.items() if key.upper() in os_keys} | settings | {
        'APP_ENV': 'testing', 'APP_DEBUG': 'false', 'GARASI_PILOT_MANAGED': '1',
        'LARAVEL_STORAGE_PATH': (root / 'storage').as_posix(),
        **{f'APP_{name.upper()}_CACHE': (root / f'{name}.php').as_posix()
           for name in ('config', 'routes', 'events', 'packages', 'services')},
        'SESSION_DRIVER': 'file', 'SESSION_COOKIE': 'gh_pilot_test_session', 'SESSION_DOMAIN': '',
        'SESSION_SECURE_COOKIE': 'false', 'CACHE_STORE': 'file',
    }


def start_server(stack, php, env):
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    command = [*php, '-S', f'127.0.0.1:{port}', '-t', 'public', 'public/index.php']
    process = subprocess.Popen(command, cwd=pilot.API, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def stop():
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)

    stack.callback(stop)
    for _ in range(40):
        if process.poll() is not None:
            raise RuntimeError(f'Worker HTTP pilot berhenti saat mulai (exit {process.returncode}).')
        try:
            session = Client(port).request('session')
            assert session['user'] is None and session['csrf']
            return port
        except URLError:
            time.sleep(.125)
    raise RuntimeError('Worker HTTP pilot tidak mulai.')


def account(tag, role, php):
    assert role in ('owner', 'bengkel', 'gudang')
    username = f'{role}-{tag}'
    password = secrets.token_hex(16)
    result = subprocess.run(
        [*php, '-r', '$password = stream_get_contents(STDIN); echo password_hash($password, PASSWORD_BCRYPT);'],
        input=password, text=True, capture_output=True, check=True, timeout=10,
    )
    password_hash = result.stdout.strip()
    assert password_hash.startswith('$2y$') and len(password_hash) == 60
    mysql.query(
        'INSERT INTO users (name, username, password, role, created_at, updated_at) '
        f"VALUES ('Uji {role}', '{username}', '{password_hash}', '{role}', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);",
        database=TEST_DATABASE,
    )
    return username, password


def search(client, endpoint, *, page=1, per_page=20, **filters):
    query = urlencode(dict(page=page, per_page=per_page, **filters))
    result = client.request(f'{endpoint}?{query}')
    assert result['page'] == page and result['per_page'] == per_page, (endpoint, result)
    assert isinstance(result['data'], list) and isinstance(result['total'], int), (endpoint, result)
    assert result['last_page'] == max(1, (result['total'] + per_page - 1) // per_page), (endpoint, result)
    count = max(0, min(per_page, result['total'] - (page - 1) * per_page))
    assert len(result['data']) == count, (endpoint, result)
    return result


def verify_staff_accounts(owner, staff, warehouse, guest, first, second, owner_id, owner_username, tag):
    endpoint = 'staff-accounts'
    username = f'kelola-{tag}'
    password, replacement = secrets.token_hex(16), secrets.token_hex(16)
    data = {'name': 'Akun Uji ' + tag, 'username': username.upper(), 'role': 'bengkel', 'password': password}
    guest.request(endpoint, status=401)
    guest.csrf = guest.request('session')['csrf']
    guest.request(endpoint, data, status=401)
    for invalid in ['ab', 'user@domain.test', 'dua kata', '.akun', 'a' * 33]:
        assert 'username' in owner.request(endpoint, dict(data, username=invalid), status=422)['errors']
    assert 'username' in owner.request(endpoint, {'name': data['name'], 'email': 'invalid@example.test',
        'role': 'bengkel', 'password': password}, status=422)['errors']
    for forbidden in (staff, warehouse):
        forbidden.request(endpoint, status=403)
        forbidden.request(endpoint, data, status=403)
        forbidden.request(f'{endpoint}/{owner_id}', {'is_active': False}, method='PATCH', status=403)
    owner.request(endpoint, dict(data, role='owner'), status=422)
    owner.request(endpoint, dict(data, username=owner_username), status=422)
    owner.request(f'{endpoint}/{owner_id}', {'is_active': False}, method='PATCH', status=404)
    row = owner.request(endpoint, data, status=201)
    assert row == {'id': row['id'], 'name': data['name'], 'role': 'bengkel', 'is_active': True, 'username': username, 'revision': 0}
    accounts = owner.request(endpoint)
    assert row in accounts and all(entry['role'] != 'owner' and 'password' not in entry for entry in accounts)
    assert 'username' in owner.request(endpoint, dict(data, username=username.lower()), status=422)['errors']
    assert 'email' not in row and 'password' not in row
    target = f"{endpoint}/{row['id']}"
    owner.request(target, {'role': 'owner'}, method='PATCH', status=422)
    owner.request(target, {'password': 'é' * 37}, method='PATCH', status=422)
    owner.request(target, {'password': password}, method='PATCH', status=422)

    def login_fails(secret, login_name=username):
        rejected = Client(first)
        rejected.csrf = rejected.request('session')['csrf']
        failure = rejected.request('session', {'username': login_name, 'password': secret}, status=422)
        assert failure['errors']['username'] == ['Username atau kata sandi salah.']
        assert rejected.request('session')['user'] is None
        return failure

    unknown = login_fails(password, 'absent-' + tag)
    assert login_fails(replacement) == unknown
    assert 'username' in guest.request('session', {'email': username + '@example.test', 'password': password}, status=422)['errors']
    established = Client(second)
    assert established.login('  ' + username.upper() + '  ', password)['canWork'] is True
    owner.request(target, {'role': 'gudang'}, method='PATCH')
    established.request('catalog', status=401)
    assert established.login(username, password)['canReceive'] is True
    established.request('work-orders', status=403)
    untouched_session = Client(second)
    untouched_session.login(username, password)
    assert owner.request(target, {'is_active': False}, method='PATCH')['is_active'] is False
    assert established.request('session')['user'] is None
    assert login_fails(password) == unknown
    assert owner.request(target, {'is_active': True}, method='PATCH')['is_active'] is True
    untouched_session.request('catalog', status=401)
    assert established.login(username, password)['role'] == 'gudang'
    owner.request(target, {'password': replacement}, method='PATCH')
    established.request('catalog', status=401)
    login_fails(password)
    assert established.login(username, replacement)['role'] == 'gudang'

    audit = search(owner, 'audit', module='identity', q=str(row['id']))['data']
    counts = Counter(event['action'] for event in audit)
    assert (counts['staff.create'], counts['staff.update'], counts['staff.reset']) == (1, 3, 1), counts
    for event in audit:
        assert set(event['before_data'] or {}) <= {'role', 'is_active'}
        assert set(event['after_data'] or {}) <= {'role', 'is_active'}
    print('PASS akun staf, validasi, pencabutan sesi, dan audit perubahan akses.')


def verify_staff_admin(owner, staff, warehouse, guest, first, second, owner_id, tag):
    endpoint = 'staff-accounts'
    manager = {'name': 'Admin Staf', 'username': 'admin-' + tag, 'password': secrets.token_hex(16), 'role': 'admin'}
    admin_row = owner.request(endpoint, manager, status=201)
    admin = Client(first)
    actor = admin.login(manager['username'], manager['password'])
    assert actor['role'] == 'admin' and not actor['canWork'] and not actor['canReceive']
    for path in ['summary', 'audit', 'catalog', 'catalog?group=parts', 'showroom', 'work-orders', 'receipts', endpoint + '?archived=1']:
        admin.request(path, status=403)
    for path in ['customers', 'suppliers', 'items', 'vehicles', 'receipts', 'work-orders', 'showroom']:
        admin.request(path, {}, status=403)
    for role in ('admin', 'owner'):
        admin.request(endpoint, dict(manager, role=role, username='ditolak-' + tag), status=422)
    for protected in (owner_id, actor['id']):
        admin.request(f'{endpoint}/{protected}', {'revision': 0}, method='DELETE', status=404)
    owner.request(f'{endpoint}/{owner_id}', {'revision': 0}, method='DELETE', status=404)
    assert all(row['role'] in ('bengkel', 'gudang') for row in admin.request(endpoint))
    assert admin_row in owner.request(endpoint)
    for role in ('bengkel', 'gudang'):
        data = dict(manager, username=role + '-baru-' + tag, role=role, password=secrets.token_hex(16))
        row = admin.request(endpoint, data, status=201)
        access = Client(second)
        assert access.login(row['username'], data['password'])['role'] == role
        target = f"{endpoint}/{row['id']}"
        for forbidden in (staff, warehouse, guest):
            forbidden.request(target, {'revision': 0}, method='DELETE', status=401 if forbidden is guest else 403)
        for patch in ({'is_active': False}, {'role': 'admin'}, {'password': secrets.token_hex(16)}):
            admin.request(target, patch, method='PATCH', status=403)
        admin.request(target, {'revision': 1}, method='DELETE', status=409)
        admin.request(target, {'revision': 0}, method='DELETE', status=204)
        assert access.request('session')['user'] is None
        assert all(item['id'] != row['id'] for item in admin.request(endpoint))
        admin.request(target, {'revision': 0}, method='DELETE', status=409)
        admin.request(endpoint, data, status=422)
        admin.request(target + '/restore', {'revision': 1}, status=403)
        owner.request(target, {'is_active': True}, method='PATCH', status=409)
        archived = next(item for item in owner.request(endpoint + '?archived=1') if item['id'] == row['id'])
        assert not archived['is_active'] and archived['revision'] == 1
        owner.request(target + '/restore', {'revision': 1}, status=204)
        restored = next(item for item in owner.request(endpoint) if item['id'] == row['id'])
        assert not restored['is_active'] and restored['revision'] == 2
        owner.request(target, {'revision': 2, 'is_active': True}, method='PATCH')
        admin.request(target, {'revision': 0}, method='DELETE', status=409)
        assert access.request('session')['user'] is None
        assert access.login(row['username'], data['password'])['role'] == role
        events = search(owner, 'audit', module='identity', q='staff.delete')['data']
        assert any(event['object_id'] == str(row['id']) and event['actor'] == manager['name'] for event in events)
    owner.request(f"{endpoint}/{actor['id']}", {'revision': 0, 'role': 'bengkel'}, method='PATCH')
    assert admin.request('session')['user'] is None
    print('PASS Admin Staf: tambah/hapus staf saja, izin Owner, penolakan akses bisnis, pemulihan dan pencabutan sesi.')


def verify_finance(owner, staff, warehouse, guest, first, tag):
    baseline = owner.request('summary')['financial_days']
    today = date.fromisoformat(baseline[-1]['date'])
    endpoint = 'expenses'
    data = {'request_id': str(uuid4()), 'paid_on': today.isoformat(), 'category': 'supplier',
            'description': 'Pembayaran uji ' + tag, 'amount': '125000', 'reference': 'Uji ' + tag}
    manager = {'name': 'Admin Uji', 'username': 'finance-' + tag, 'role': 'admin', 'password': secrets.token_hex(16)}
    owner.request('staff-accounts', manager, status=201)
    admin = Client(first)
    admin.login(manager['username'], manager['password'])
    guest.csrf = guest.request('session')['csrf']
    for forbidden in (staff, warehouse, admin, guest):
        denial = 401 if forbidden is guest else 403
        forbidden.request(endpoint, status=denial)
        forbidden.request(endpoint, data, status=denial)
        forbidden.request(endpoint + '/1/void', {'reason': 'Uji'}, status=denial)
    for changes in ({'amount': '0'}, {'amount': '-1'}, {'amount': '1.5'}, {'amount': '1000000000001'},
                    {'paid_on': date.fromordinal(today.toordinal() + 1).isoformat()}, {'paid_on': '2026-02-30'},
                    {'category': 'unknown'}, {'description': '   '}):
        owner.request(endpoint, dict(data, **changes), status=422)
    row = owner.request(endpoint, data, status=201)
    assert row['amount'] == data['amount'] and row['paid_on'] == data['paid_on'] and row['voided_at'] is None
    assert owner.request(endpoint, data) == row
    owner.request(endpoint, dict(data, amount='125001'), status=409)
    listing = owner.request(endpoint + '?' + urlencode({'request_id': data['request_id'], 'status': 'all',
        'from': data['paid_on'], 'to': data['paid_on'], 'category': 'supplier', 'per_page': 20}))
    assert listing['total'] == 1 and listing['data'] == [row]
    owner.request(endpoint + '?from=2026-02-01&to=2026-01-31', status=422)
    after = owner.request('summary')['financial_days']
    assert [d['date'] for d in after] == [d['date'] for d in baseline]
    assert int(after[-1]['expense']) == int(baseline[-1]['expense']) + 125000 and after[-1]['expenses'] == baseline[-1]['expenses'] + 1
    assert after[-1]['income'] == baseline[-1]['income']
    path = f"{endpoint}/{row['id']}/void"
    voided = owner.request(path, {'reason': 'Entri uji salah'})
    assert voided['voided_at'] is not None and owner.request(path, {'reason': 'Entri uji salah'}) == voided
    owner.request(path, {'reason': 'Alasan berbeda'}, status=409)
    assert owner.request('summary')['financial_days'] == baseline
    for action in ('expense.create', 'expense.void'):
        events = search(owner, 'audit', module='finance', q=str(row['id']))['data']
        matched = [event for event in events if event['action'] == action]
        assert len(matched) == 1 and data['description'] not in str(matched) and data['reference'] not in str(matched)
    print('PASS pengeluaran: role, validasi, duplikat, filter, pembatalan tercatat, agregasi kas dan audit.')


def verify_showroom(owner, staff, warehouse, guest, tag, php):
    guest.request('showroom', status=401)
    for forbidden in (staff, warehouse):
        forbidden.request('showroom', status=403)
    unit = {'brand': 'Honda', 'model': 'BeAT '+tag, 'year': 2023, 'color': 'Hitam', 'odometer': 11200,
            'price': 15750000, 'status': 'draft', 'condition_notes': 'Data uji '+tag}
    owner.request('showroom', unit, status=422)  # request_id is required.
    draft = dict(unit, request_id=str(uuid4()))
    owner.request('showroom', dict(draft, price=0), status=422)
    staff.request('showroom', draft, status=403)
    row = owner.request('showroom', draft, status=201)
    replay = owner.request('showroom', draft)
    assert (replay['id'], replay['revision']) == (row['id'], row['revision'])
    owner.request('showroom', dict(draft, price=unit['price'] + 1), status=409)
    target = f"showroom/{row['id']}"
    assert owner.request(target)['condition_notes'] == unit['condition_notes']
    assert not row['has_photo'] and not row['is_demo'] and row['inventory_code']
    assert 'photo_path' not in row and 'request_id' not in row
    owner.request(target + '/photo', status=404)
    staff.request(target, status=403)
    owner.request(target, unit, status=422)  # revision is required even without files.

    angles = {
        'photo': ('photo', (16, 12), (120, 50, 20)),
        'photo_right': ('photo/right', (18, 14), (24, 110, 60)),
        'photo_left': ('photo/left', (20, 16), (35, 55, 130)),
    }
    files = {key: make_png(*size, color) for key, (_, size, color) in angles.items()}
    fields = dict(unit, status='available', revision=row['revision'])
    failure = owner.multipart(target, fields, {'photo': files['photo']}, status=422)
    assert {'photo_right', 'photo_left'} <= failure['errors'].keys()
    rolled_back = owner.request(target)
    assert rolled_back['revision'] == row['revision'] and not rolled_back['has_photo'] and rolled_back['status'] == 'draft'
    owner.request(target + '/photo', status=404)
    changed = owner.multipart(target, fields, files)
    assert changed['revision'] == row['revision'] + 1 and changed['status'] == 'available'
    assert all(changed[key] for key in ('has_photo', 'has_photo_right', 'has_photo_left'))
    owner.multipart(target, dict(fields, price=17000000), {'photo': files['photo']}, status=409)
    assert owner.request(target)['price'] == unit['price']
    for side, size, color in angles.values():
        guest.request(f'{target}/{side}', status=401)
        staff.request(f'{target}/{side}', status=403)
        assert_photo(owner, f'{target}/{side}', php, size, color)

    legacy = owner.request('showroom')
    assert isinstance(legacy, list) and len(legacy) <= 100
    matches = search(owner, 'showroom', q=tag, status='available')
    assert matches['total'] == 1 and matches['data'][0]['id'] == row['id']
    card = matches['data'][0]
    assert card['has_photo'] and 'condition_notes' not in card and not any(key.endswith('_path') for key in card)
    assert all(v['model'] != unit['model'] for v in owner.request('catalog')['vehicles'])

    staff.request(target + '/status', {'status': 'sold', 'revision': changed['revision']}, status=403)
    guest.request(target + '/status', {'status': 'sold', 'revision': changed['revision']}, status=401)
    owner.request(target + '/status', {'status': 'sold'}, status=422)
    owner.request(target + '/status', {'status': 'draft', 'revision': changed['revision']}, status=422)
    owner.request(target + '/status', {'status': 'sold', 'revision': changed['revision'] + 99}, status=409)
    reserved = owner.request(target + '/status', {'status': 'reserved', 'revision': changed['revision']}, status=200)
    assert reserved['status'] == 'reserved' and reserved['revision'] == changed['revision'] + 1
    owner.request(target + '/status', {'status': 'reserved', 'revision': reserved['revision']}, status=409)
    released = owner.request(target + '/status', {'status': 'available', 'revision': reserved['revision']}, status=200)
    assert released['status'] == 'available' and released['revision'] == reserved['revision'] + 1
    reserved = owner.request(target + '/status', {'status': 'reserved', 'revision': released['revision']}, status=200)
    sold = owner.request(target + '/status', {'status': 'sold', 'revision': reserved['revision']}, status=200)
    assert sold['status'] == 'sold' and sold['revision'] == reserved['revision'] + 1
    owner.request(target + '/status', {'status': 'available', 'revision': sold['revision']}, status=409)
    owner.request(target + '/status', {'status': 'sold', 'revision': sold['revision']}, status=409)
    owner.request(target, dict(unit, status='available', revision=sold['revision']), status=409)
    events = owner.request('audit?module=showroom&per_page=100')
    actions = [event['action'] for event in events['data'] if event['object_id'] == str(row['id'])]
    assert {'create', 'update', 'reserve', 'release', 'sell'} <= set(actions), actions
    print('PASS showroom: rollback unggah, replay, revisi, pencarian, status manual, dan tiga foto privat terdekode.')


def catalog_fixtures(owner, staff, warehouse, part, service, tag):
    # Derive a unique, synthetic contact number without copying any real account data.
    digits = str(int(tag, 16)).zfill(17)
    customer_data = {'name': 'Pelanggan '+tag, 'phone': '08'+digits}
    customer = staff.request('customers', customer_data, status=201)['id']
    intl_phone = '+62 8 ' + digits
    duplicate = staff.request('customers', dict(customer_data, phone=intl_phone), status=409)
    assert 'phone' in duplicate['errors']
    match = search(staff, 'catalog', group='customers', q=intl_phone)
    assert [row['id'] for row in match['data']] == [customer]
    assert match['data'][0]['phone_hint'].endswith(digits[-4:]) and 'phone' not in match['data'][0]
    confirmed = staff.request('customers', dict(customer_data, phone=intl_phone, confirm_duplicate=True), status=201)
    assert confirmed['id'] != customer

    plate = 'B-'+tag.upper()
    vehicle_data = {'customer_id': customer, 'model': 'Motor uji '+tag, 'plate': plate, 'frame': 'RANGKA'+tag}
    vehicle = staff.request('vehicles', vehicle_data, status=201)['id']
    variant = plate.replace('-', ' ').lower()
    duplicate = staff.request('vehicles', dict(vehicle_data, plate=variant, frame='RANGKA2'+tag), status=409)
    assert 'plate' in duplicate['errors']
    match = search(staff, 'catalog', group='vehicles', q=variant)
    assert [row['id'] for row in match['data']] == [vehicle]
    assert match['data'][0]['customer'] == customer_data['name']
    warehouse.request('catalog?group=vehicles&page=1', status=403)
    staff.request('catalog?group=suppliers&page=1', status=403)

    for client in (owner, staff, warehouse):
        result = search(client, 'catalog', group='parts', ids=f'{part},{service}')
        assert [row['id'] for row in result['data']] == [part]
        assert ('average_cost' in result['data'][0]) is (client is owner)
        assert ('price' in result['data'][0]) is (client is not warehouse)
    print('PASS katalog: pencarian dan duplikat ternormalisasi, biaya dan kontak terbatas, validasi role.')
    return vehicle


def receipt_line(catalog_id, quantity, units, cost):
    return {'catalog_id': catalog_id, 'quantity': quantity, 'units_per_package': units, 'package_cost': cost}


def verify_receipts(owner, warehouse, staff, supplier, other_supplier, part, capped_part, load_item, initial_drafts, tag):
    def draft(reference, lines):
        return {'request_id': str(uuid4()), 'supplier_id': supplier, 'reference': reference, 'lines': lines}

    data = draft(f'Uji {tag} A', [receipt_line(part, 1, 2, 8000), receipt_line(capped_part, 1, 1, 1200)])
    row = warehouse.request('receipts', data, status=201)
    target = f"receipts/{row['id']}"
    detail = warehouse.request(target)
    assert row['revision'] == detail['revision'] and row['number'] == detail['number'] and row['number']
    assert detail['reference'] == data['reference'] and detail['lines'][0]['quantity'] == 1
    assert [line['catalog_id'] for line in detail['lines']] == [part, capped_part]
    assert warehouse.request('receipts', data, status=201)['id'] == row['id']
    warehouse.request('receipts', dict(data, reference=data['reference'] + ' berbeda'), status=409)
    warehouse.request('receipts', dict(data, request_id=str(uuid4())), status=409)
    staff.request(target, status=403)
    assert load_item(owner)['balance'] == 0
    assert owner.request('summary')['receipt_drafts'] == initial_drafts + 1

    patch = {'revision': row['revision'], 'supplier_id': supplier, 'reference': data['reference'],
             'lines': [receipt_line(part, 2, 2, 8000)]}
    warehouse.request(target, patch, method='PATCH')
    current = owner.request(target)
    assert current['revision'] == row['revision'] + 1 and current['lines'][0]['quantity'] == 2
    assert [line['catalog_id'] for line in current['lines']] == [part]
    owner.request(target, dict(patch, lines=data['lines']), method='PATCH', status=409)
    owner.request(target+'/finalize', {'revision': row['revision']}, status=409)
    assert load_item(owner)['balance'] == 0
    warehouse.request(target+'/finalize', {'revision': current['revision']})
    warehouse.request(target+'/finalize', {'revision': current['revision']})
    received = owner.request(target)
    assert received['revision'] == current['revision'] + 1 and received['finalized_at'] and received['status'] == 'final'
    assert warehouse.request(target)['lines'][0]['package_cost'] is None
    warehouse.request(target, dict(patch, revision=received['revision']), method='PATCH', status=409)
    assert load_item(owner, capped_part)['balance'] == 0  # A removed line must not finalize.
    assert load_item(owner)['balance'] == 4 and Decimal(str(load_item(owner)['average_cost'])) == Decimal('4000.0000')

    data = draft(f'Uji {tag} B', [receipt_line(part, 1, 1, 7001)])
    row = warehouse.request('receipts', data, status=201)
    warehouse.request(f"receipts/{row['id']}/finalize", {'revision': row['revision']})
    entry = load_item(owner)
    assert entry['balance'] == 5 and Decimal(str(entry['average_cost'])) == Decimal('4600.2000'), entry

    # A different supplier may use the same document reference.
    row = warehouse.request('receipts', dict(data, request_id=str(uuid4()), supplier_id=other_supplier), status=201)
    target = f"receipts/{row['id']}"
    reason = 'Dokumen uji tidak diterima'
    command = {'revision': row['revision'], 'reason': reason}
    result = warehouse.request(target+'/cancel', command)
    assert warehouse.request(target+'/cancel', command) == result
    cancelled = warehouse.request(target)
    assert cancelled['revision'] == row['revision'] + 1 and not cancelled['finalized_at']
    assert cancelled['status'] == 'cancelled' and cancelled['cancelled_at']
    warehouse.request(target+'/finalize', {'revision': cancelled['revision']}, status=409)
    assert load_item(owner)['balance'] == 5
    assert owner.request('summary')['receipt_drafts'] == initial_drafts
    legacy = warehouse.request('receipts')
    assert isinstance(legacy, list) and len(legacy) <= 100 and any(r['id'] == row['id'] for r in legacy)
    first = search(warehouse, 'receipts', q=tag, per_page=2)
    second = search(warehouse, 'receipts', q=tag, per_page=2, page=2)
    assert first['total'] == second['total'] == 3 and first['data'][0]['id'] == row['id']
    assert not ({r['id'] for r in first['data']} & {r['id'] for r in second['data']})
    assert [r['id'] for r in search(warehouse, 'receipts', q=tag, status='cancelled')['data']] == [row['id']]
    print('PASS penerimaan: replay, referensi unik, revisi draf, finalisasi, pembatalan, dan WAC pecahan.')


def verify_receipt_rollback(owner, warehouse, supplier, part, capped_part, load_item, tag):
    counter = 0

    def draft(lines):
        nonlocal counter
        counter += 1
        return warehouse.request('receipts', {
            'request_id': str(uuid4()), 'supplier_id': supplier,
            'reference': f'Rollback {tag} {counter}', 'lines': lines,
        }, status=201)

    full = draft([receipt_line(capped_part, 10000, 10000, 0)])
    warehouse.request(f"receipts/{full['id']}/finalize", {'revision': full['revision']})
    assert load_item(owner, capped_part)['balance'] == 100_000_000
    # The second catalog row is over the cap; both lines and the receipt must roll back.
    failed = draft([receipt_line(part, 1, 1, 15000), receipt_line(capped_part, 1, 1, 0)])
    target = f"receipts/{failed['id']}"
    before = load_item(owner)
    warehouse.request(target+'/finalize', {'revision': failed['revision']}, status=409)
    assert load_item(owner) == before and load_item(owner, capped_part)['balance'] == 100_000_000
    state = warehouse.request(target)
    assert state['revision'] == failed['revision'] and not state['finalized_at']
    assert int(mysql.query('SELECT COUNT(*) FROM stock_movements '
                           f"WHERE receipt_id = {int(failed['id'])}", database=TEST_DATABASE)) == 0
    print('PASS rollback penerimaan multi-item: saldo, biaya, dokumen, dan movement tidak berubah.')


class Workshop:
    def __init__(self, vehicle, part, service, tag, php):
        self.vehicle, self.part, self.service, self.tag, self.php = vehicle, part, service, tag, php
        self.size, self.color = (24, 16), (90, 60, 100)
        self.png = make_png(*self.size, self.color)

    def create(self, client, quantity=1):
        data = {'request_id': str(uuid4()), 'vehicle_id': self.vehicle, 'complaint': 'Ganti oli '+self.tag}
        work_id = client.request('work-orders', data, status=201)['id']
        assert client.request('work-orders', data, status=201)['id'] == work_id
        client.request('work-orders', dict(data, complaint='Keluhan uji berbeda'), status=409)
        work = f'work-orders/{work_id}'
        self.estimate(client, work, quantity)
        return work

    def estimate(self, client, work, quantity):
        before = client.request(work)
        data = {'request_id': str(uuid4()), 'version': before['version'], 'revision': before['revision'],
                'inspection': 'Oli perlu diganti', 'mechanic': 'Mekanik uji', 'lines': [
                    {'catalog_id': self.part, 'quantity': quantity}, {'catalog_id': self.service, 'quantity': 1},
                ]}
        result = client.request(work+'/estimate', data)
        assert client.request(work+'/estimate', data) == result
        client.request(work+'/estimate', dict(data, request_id=str(uuid4())), status=409)
        after = client.request(work)
        assert after['version'] == before['version'] + 1 and after['revision'] == before['revision'] + 1
        assert after['status'] == 'Menunggu Persetujuan'
        return after

    def change(self, client, work, action, data=None, *, state=None, status=200):
        if state is None:
            state = client.request(work)
        return client.request(work+'/'+action, {'request_id': str(uuid4()), 'version': state['version'],
                                             'revision': state['revision'], **(data or {})}, status=status)

    def approve(self, client, work):
        self.change(client, work, 'approval', {'name': 'Pelanggan uji', 'decision': 'disetujui', 'method': 'telepon'})

    def upload(self, client, work, kind, data=None, *, status=200):
        state = client.request(work)
        return client.multipart(work+'/photos', {'kind': kind, 'revision': state['revision'], 'request_id': str(uuid4())},
                                {'photo': self.png if data is None else data}, status=status)

    def photos(self, client, work):
        self.upload(client, work, 'umum')
        self.upload(client, work, 'masalah')

    def finish(self, client, work, *, state=None, status=200):
        return self.change(client, work, 'finish', {'actual_confirmed': True}, state=state, status=status)


def verify_cash(ws, staff, owner, warehouse, guest, load_item):
    work = ws.create(staff)
    ws.change(staff, work, 'issue', status=409)  # Belum disetujui.
    ws.approve(staff, work)
    approved = staff.request(work)
    assert search(staff, 'work-orders', q=approved['number'], status='Menunggu Persetujuan')['total'] == 0
    assert search(staff, 'work-orders', q=approved['number'], status='Disetujui')['total'] == 1
    same = ws.change(staff, work, 'estimate', {
        'inspection': approved['inspection'], 'mechanic': approved['mechanic'],
        'lines': [{'catalog_id': item['catalog_id'], 'quantity': item['quantity']} for item in approved['lines']],
    }, state=approved)
    assert same['unchanged'] and same['revision'] == approved['revision'] and same['version'] == approved['version']
    assert staff.request(work)['approval']['decision'] == 'disetujui'
    ws.change(staff, work, 'issue', status=409)  # Kurang foto.
    ws.upload(staff, work, 'umum', ws.png[:33], status=422)  # PNG with header but no raster.
    assert not staff.request(work)['photos']
    ws.photos(staff, work)
    photo_id = staff.request(work)['photos'][0]['id']
    guest.request(f'{work}/photos/{photo_id}', status=401)
    warehouse.request(f'{work}/photos/{photo_id}', status=403)
    assert_photo(staff, f'{work}/photos/{photo_id}', ws.php, ws.size, ws.color)

    for _ in range(2):
        assert ws.change(staff, work, 'issue')['status'] == 'Dikerjakan'
    assert load_item(owner)['balance'] == 4
    ws.finish(staff, work)
    ws.change(staff, work, 'handover', status=409)
    payment = {'request_id': str(uuid4()), 'method': 'tunai', 'received': 50000}
    state = staff.request(work)
    note = ws.change(staff, work, 'pay', payment, state=state)['number']
    assert ws.change(staff, work, 'pay', payment, state=state)['number'] == note
    invoice = owner.request(work)['invoice']
    assert (invoice['number'], invoice['total'], invoice['received'], invoice['method']) == (note, 41000, 50000, 'tunai')
    assert any(row['action'] == 'pay' and row['after_data']['invoice_number'] == note
               for row in search(owner, 'audit', q=note)['data'])
    assert ws.change(staff, work, 'handover')['status'] == 'Selesai'
    assert owner.request(work)['status'] == 'Selesai' and load_item(owner)['balance'] == 4
    return invoice


def verify_summary(before, after, invoice):
    assert after['part_types'] == before['part_types'] + 2
    assert after['out_of_stock'] == before['out_of_stock'] + 1
    assert after['receipt_drafts'] == before['receipt_drafts']
    assert after['work_by_status']['Selesai'] == before['work_by_status'].get('Selesai', 0) + 1
    sales = after['sales_days']
    dates = [date.fromisoformat(day['date']) for day in sales]
    assert len(dates) == 90 and all((b - a).days == 1 for a, b in zip(dates, dates[1:]))
    paid_date = invoice['paid_at'][:10]
    prior = {day['date']: (day['amount'], day['invoices']) for day in before['sales_days']}
    for day in sales:
        amount, invoices = prior.get(day['date'], (0, 0))
        paid = day['date'] == paid_date
        assert (day['amount'], day['invoices']) == (amount + (invoice['total'] if paid else 0), invoices + int(paid))
    assert paid_date in {day['date'] for day in sales}
    finances = after['financial_days']
    assert len(finances) == 90
    assert [row['date'] for row in finances] == [row['date'] for row in sales]
    assert all(row['income'] == str(sale['amount']) and row['paid_invoices'] == sale['invoices'] for row, sale in zip(finances, sales))
    assert sum(row['completed_orders'] for row in finances) == sum(row['completed_orders'] for row in before['financial_days']) + 1
    assert all(row['expense'] == old['expense'] and row['expenses'] == old['expenses'] for row, old in zip(finances, before['financial_days']))


def verify_issued_work(ws, owner, staff, warehouse, load_item):
    first = ws.create(owner, quantity=4)
    second = ws.create(staff, quantity=4)
    orders = [(owner, first), (staff, second)]
    snapshots, other_snapshots = {}, {}
    for client, work in orders:
        ws.approve(client, work)
        ws.photos(client, work)
        snapshots[work] = client.request(work)
        other = staff if client is owner else owner
        other_snapshots[work] = other.request(work)

    barrier = Barrier(2)

    def issue(client, work):
        barrier.wait(timeout=10)
        return ws.change(client, work, 'issue', state=snapshots[work])

    with ThreadPoolExecutor(max_workers=2) as threads:
        attempts = [threads.submit(issue, client, work) for client, work in orders]
        results = {work: attempt.result() for (_, work), attempt in zip(orders, attempts)}
    assert Counter(r['status'] for r in results.values()) == {'Dikerjakan': 1, 'Menunggu Barang': 1}, results
    assert load_item(owner)['balance'] == 0
    winner = next(work for work, result in results.items() if result['status'] == 'Dikerjakan')
    loser = second if winner == first else first
    assert results[loser]['shortages'], results[loser]
    other_device = staff if winner == first else owner
    current = other_device.request(winner)
    stale = other_snapshots[winner]
    assert current['version'] == stale['version'] and current['revision'] == stale['revision'] + 1
    assert stale['issued'] == [] and current['issued'] == [{'catalog_id': ws.part, 'name': 'Oli '+ws.tag, 'quantity': 4}]
    ws.finish(other_device, winner, state=stale, status=409)
    ws.change(owner, winner, 'cancel', {'reason': 'Pemeriksaan stok kedaluwarsa', 'returned': True}, state=stale, status=409)
    assert other_device.request(winner)['status'] == 'Dikerjakan' and load_item(owner)['balance'] == 0

    reason = 'Satu unit belum dipakai, dikembalikan'
    data = {'request_id': str(uuid4()), 'catalog_id': ws.part, 'quantity': 1, 'reason': reason}
    ws.change(warehouse, winner, 'return', data, state=current, status=403)
    ws.change(staff, winner, 'return', dict(data, quantity=5), state=current, status=409)
    assert load_item(owner)['balance'] == 0 and owner.request(winner)['revision'] == current['revision']
    ws.change(staff, winner, 'return', data, state=current)
    returned = staff.request(winner)
    assert returned['revision'] == current['revision'] + 1 and load_item(owner)['balance'] == 1
    assert returned['issued'][0]['quantity'] == 3 and returned['estimate_adjustment_required'] is True
    ws.change(staff, winner, 'return', data, state=current)
    ws.change(staff, winner, 'return', dict(data, quantity=2), state=returned, status=409)
    ws.finish(staff, winner, state=returned, status=409)
    assert load_item(owner)['balance'] == 1 and owner.request(winner)['revision'] == returned['revision']

    ws.estimate(staff, winner, 3)
    ws.change(staff, winner, 'issue', status=409)  # Persetujuan lama tidak berlaku untuk estimasi baru.
    ws.approve(staff, winner)
    ws.change(staff, winner, 'issue')
    ws.finish(staff, winner)
    ready = owner.request(winner)
    assert ready['status'] == 'Siap Diambil' and not ready['invoice']
    ws.change(staff, winner, 'reopen', {'reason': 'Perlu koreksi'}, state=ready, status=403)
    ws.change(staff, winner, 'cancel', {'reason': 'Barang kembali', 'returned': True}, state=ready, status=403)
    ws.change(owner, winner, 'reopen', {'reason': 'Perlu koreksi'}, state=returned, status=409)
    ws.change(owner, winner, 'reopen', {'reason': 'Perlu koreksi'}, state=ready)
    reopened = owner.request(winner)
    assert reopened['status'] == 'Dikerjakan' and reopened['revision'] == ready['revision'] + 1
    ws.change(owner, winner, 'cancel', {'reason': 'Barang kembali'}, state=reopened, status=409)
    cancellation = {'request_id': str(uuid4()), 'reason': 'Barang kembali', 'returned': True}
    for _ in range(2):
        assert ws.change(owner, winner, 'cancel', cancellation, state=reopened)['status'] == 'Dibatalkan'
    assert load_item(owner)['balance'] == 4  # The same unit must not be returned twice.

    assert ws.change(staff, loser, 'issue')['status'] == 'Dikerjakan'
    assert load_item(owner)['balance'] == 0
    ws.finish(staff, loser)
    ready = staff.request(loser)
    amount = 4 * 9000 + 32000
    reference = 'UJI-'+ws.tag
    payment = {'request_id': str(uuid4()), 'method': 'transfer', 'received': amount, 'reference': reference}
    missing = ws.change(staff, loser, 'pay', {'method': 'transfer', 'received': amount}, state=ready, status=422)
    assert 'reference' in missing['errors']
    for invalid in (amount - 1, amount + 1):
        ws.change(staff, loser, 'pay', dict(payment, received=invalid), state=ready, status=422)
    unpaid = owner.request(loser)
    assert not unpaid['invoice'] and unpaid['revision'] == ready['revision']
    number = ws.change(staff, loser, 'pay', payment, state=ready)['number']
    paid = owner.request(loser)
    invoice = paid['invoice']
    assert (invoice['number'], invoice['method'], invoice['reference'], invoice['received'], invoice['total']) == (
        number, 'transfer', reference, amount, amount,
    )
    assert ws.change(staff, loser, 'pay', payment, state=ready)['number'] == number
    ws.change(staff, loser, 'pay', dict(payment, reference=reference+'-lain'), state=paid, status=409)
    ws.change(owner, loser, 'reopen', {'reason': 'Sudah final'}, state=paid, status=409)
    ws.change(owner, loser, 'cancel', {'reason': 'Sudah final', 'returned': True}, state=paid, status=409)
    ws.change(staff, loser, 'handover')
    assert owner.request(loser)['status'] == 'Selesai' and load_item(owner)['balance'] == 0

    work_id = int(winner.rsplit('/', 1)[1])
    movements = mysql.query('SELECT id, quantity, unit_cost, COALESCE(reverses_movement_id, 0) FROM stock_movements '
                            f"WHERE work_order_id = {work_id} AND catalog_id = {int(ws.part)} ORDER BY id",
                            database=TEST_DATABASE)
    rows = [row.split() for row in movements.splitlines()]
    assert [int(row[1]) for row in rows] == [-4, 1, 3], movements
    assert rows[0][3] == '0' and all(row[3] == rows[0][0] for row in rows[1:]), movements
    assert all(Decimal(row[2]) == Decimal('4600.2000') for row in rows), movements
    print('PASS stok serentak, konflik revisi WO, retur sebagian, Owner buka ulang, dan transfer terverifikasi.')
    return winner, reason, reference


def verify_transfer_reference(ws, owner, staff, used_reference):
    # A service-only WO needs no additional stock. A previous transfer still cannot pay it.
    data = {'request_id': str(uuid4()), 'vehicle_id': ws.vehicle, 'complaint': 'Servis uji lain '+ws.tag}
    work = 'work-orders/' + str(staff.request('work-orders', data, status=201)['id'])
    initial = staff.request(work)
    staff.request(work+'/estimate', {'request_id': str(uuid4()), 'version': initial['version'],
                                    'revision': initial['revision'], 'inspection': 'Jasa saja',
                                    'mechanic': 'Mekanik uji', 'lines': [{'catalog_id': ws.service, 'quantity': 1}]})
    ws.approve(staff, work)
    ws.photos(staff, work)
    assert ws.change(staff, work, 'issue')['status'] == 'Dikerjakan'
    ws.finish(staff, work)
    ready = owner.request(work)
    ref = used_reference.lower().replace('-', ' - ')
    payment = {'method': 'transfer', 'received': ready['total'], 'reference': ref}
    ws.change(staff, work, 'pay', payment, state=ready, status=409)
    after = owner.request(work)
    assert after['invoice'] is None and after['revision'] == ready['revision']
    # This fixture can still settle correctly with a distinct reference.
    new_ref = used_reference + '-baru'
    note = ws.change(staff, work, 'pay', dict(payment, reference=new_ref), state=after)['number']
    invoice = owner.request(work)['invoice']
    assert invoice['number'] == note and invoice['reference'] == new_ref
    ws.change(staff, work, 'handover')
    print('PASS referensi transfer yang sudah dipakai ditolak antar-WO tanpa membuat nota baru.')


def run_test():
    if not __debug__:
        raise RuntimeError('Jalankan pengujian tanpa -O agar semua assertion aktif.')
    with exclusive_test_database(), ExitStack() as stack:
        settings = pilot.setup(test=True)
        if settings.get('DB_DATABASE') != TEST_DATABASE:
            raise RuntimeError(f'Uji harus menggunakan database khusus {TEST_DATABASE}.')
        root = Path(stack.enter_context(tempfile.TemporaryDirectory(prefix='garasi-pilot-http-')))
        php = pilot.php_command()
        env = php_environment(settings, root)
        tag = uuid4().hex[:14]
        owner_account = account(tag, 'owner', php)
        staff_account = account(tag, 'bengkel', php)
        stock_account = account(tag, 'gudang', php)
        first = start_server(stack, php, env)
        second = start_server(stack, php, env)
        guest = Client(first)
        guest.request('catalog', status=401)
        guest.request('summary', status=401)
        guest.request('audit?page=1', status=401)
        guest.request('session', {'username': owner_account[0], 'password': owner_account[1]}, status=419)

        owner, staff, warehouse = Client(first), Client(second), Client(second)
        owner_user = owner.login(*owner_account)
        assert owner_user['role'] == 'owner'
        assert staff.login(*staff_account)['canReceive'] is False
        assert warehouse.login(*stock_account)['canWork'] is False
        warehouse.request('work-orders', status=403)
        staff.request('receipts', status=403)
        for forbidden in (staff, warehouse):
            forbidden.request('summary', status=403)
            forbidden.request('audit?page=1', status=403)
        verify_staff_accounts(owner, staff, warehouse, guest, first, second, owner_user['id'], owner_account[0], tag)
        verify_staff_admin(owner, staff, warehouse, guest, first, second, owner_user['id'], tag)
        verify_finance(owner, staff, warehouse, guest, first, tag)
        verify_showroom(owner, staff, warehouse, guest, tag, php)
        initial_summary = owner.request('summary')

        supplier = owner.request('suppliers', {'name': 'Pemasok '+tag}, status=201)['id']
        other_supplier = owner.request('suppliers', {'name': 'Pemasok kedua '+tag}, status=201)['id']

        def item(kind, code, price):
            return owner.request('items', {
                'kind': kind, 'code': code+'-'+tag, 'name': code+' '+tag, 'unit': 'unit', 'price': price,
            }, status=201)['id']

        part = item('part', 'Oli', 9000)
        service = item('service', 'Jasa', 32000)
        capped_part = item('part', 'Batas', 1000)
        assert owner.request('summary')['out_of_stock'] == initial_summary['out_of_stock'] + 2
        vehicle = catalog_fixtures(owner, staff, warehouse, part, service, tag)

        def load_item(client, item_id=part):
            return search(client, 'catalog', group='catalog', ids=str(item_id))['data'][0]

        assert 'average_cost' not in load_item(staff)
        assert 'average_cost' not in load_item(warehouse) and 'price' not in load_item(warehouse)
        verify_receipts(owner, warehouse, staff, supplier, other_supplier, part, capped_part, load_item,
                        initial_summary['receipt_drafts'], tag)

        ws = Workshop(vehicle, part, service, tag, php)
        invoice = verify_cash(ws, staff, owner, warehouse, guest, load_item)
        verify_summary(initial_summary, owner.request('summary'), invoice)
        winner, reason, used_reference = verify_issued_work(ws, owner, staff, warehouse, load_item)
        verify_transfer_reference(ws, owner, staff, used_reference)
        number = owner.request(winner)['number']
        legacy = staff.request('work-orders')
        assert isinstance(legacy, list) and len(legacy) <= 100 and any(row['number'] == number for row in legacy)
        orders = search(staff, 'work-orders', q=number, status='Dibatalkan')
        assert orders['total'] == 1 and orders['data'][0]['number'] == number
        audit = search(owner, 'audit', q=number)['data']
        assert [row['reason'] for row in audit].count(reason) == 1, audit
        verify_receipt_rollback(owner, warehouse, supplier, part, capped_part, load_item, tag)

        assert owner.request('session', method='DELETE')['user'] is None
        owner.request('catalog', status=401)

    print('PASS regresi pilot: sesi, CSRF, hak akses, audit, foto, penerimaan, WO, stok, pembayaran, dan serah terima.')


if __name__ == '__main__':
    run_test()
