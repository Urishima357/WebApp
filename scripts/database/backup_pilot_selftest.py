"""Regression tests for backup archive and safety helpers. No MySQL or application environment."""
from io import BytesIO
import hashlib
import os
from pathlib import Path
import secrets
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import backup_pilot as backup
import install_runtime
import manage as mysql
import pilot

DUMP = b'CREATE TABLE `fixture` (`id` int PRIMARY KEY);\nINSERT INTO `fixture` VALUES (1);\n'
PHOTO = 'pilot/wo/1/sample.png'
TABLES = {table: 0 for table in backup.REQUIRED_TABLES}


class OfflineTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        self.storage = self.root / 'synthetic-photos'
        path = self.storage / PHOTO
        path.parent.mkdir(parents=True)
        path.write_bytes(b'synthetic file bytes (not a customer photo)')

    def archive(self, sql=DUMP):
        output = BytesIO()
        manifest = backup.write_archive(output, BytesIO(sql), [PHOTO], self.storage, TABLES)
        return output.getvalue(), manifest

    def test_round_trip_archive_and_multichunk_sql(self):
        sql = DUMP * 15000
        encoded, expected = self.archive(sql)
        recovered = self.root / 'new-storage'
        recovered.mkdir()
        output = BytesIO()
        actual = backup.read_archive(BytesIO(encoded), sql=output, storage=recovered)
        self.assertEqual(actual, expected)
        self.assertEqual(output.getvalue(), sql)
        self.assertGreater(actual['sql_chunks'], 1)
        self.assertEqual(backup.file_hash(recovered / PHOTO), expected['photos'][PHOTO])

    def test_missing_photo_fails(self):
        (self.storage / PHOTO).unlink()
        with self.assertRaises(OSError):
            self.archive()

    def test_manifest_hash_mismatch(self):
        encoded, _ = self.archive()
        with self.assertRaises(RuntimeError):
            backup.read_archive(BytesIO(encoded.replace(b'VALUES (1);', b'VALUES (2);', 1)))

    def test_no_path_traversal_or_unknown_archive_member(self):
        for name in ('../marker', 'pilot/wo/1/../../marker.png', '/fixture.sql', 'pilot/showroom/marker.php', 'pilot/showroom/NUL.png'):
            with self.subTest(name=name):
                output = BytesIO()
                with tarfile.open(fileobj=output, mode='w|') as tar:
                    backup.archive_member(tar, name, b'fixture')
                with self.assertRaises(RuntimeError):
                    backup.read_archive(BytesIO(output.getvalue()), storage=self.root)
        self.assertFalse((self.root / 'marker').exists())

    def test_references_include_all_showroom_sides(self):
        showroom = [f'pilot/showroom/{side}.jpg' for side in ('front', 'right', 'left')]

        def query(statement, *, database):
            self.assertEqual(database, pilot.DATABASE)
            if statement.startswith('SHOW COLUMNS'):
                return 'photo_path\tFixture\nphoto_right_path\tFixture\nphoto_left_path\tFixture'
            if 'work_photos' in statement:
                return 'P' + PHOTO.encode().hex()
            choices = {'photo_path': showroom[0], 'photo_right_path': showroom[1], 'photo_left_path': showroom[2]}
            field = statement.split('`')[1]
            return 'P' + choices[field].encode().hex()

        with patch.object(mysql, 'query', side_effect=query):
            self.assertEqual(backup.photo_references(pilot.DATABASE), sorted([PHOTO, *showroom]))

    def test_non_null_empty_photo_is_rejected(self):
        with patch.object(mysql, 'query', side_effect=['photo_path\tFixture', '', 'P']):
            with self.assertRaisesRegex(RuntimeError, 'foto kosong'):
                backup.photo_references(pilot.DATABASE)

    def test_incomplete_transaction_schema_is_rejected(self):
        tables = {k: v for k, v in TABLES.items() if k != 'invoices'}
        output = BytesIO()
        backup.write_archive(output, BytesIO(DUMP), [], self.storage, tables)
        with self.assertRaisesRegex(RuntimeError, 'Manifest tabel'):
            backup.read_archive(BytesIO(output.getvalue()))

    def test_existing_photo_is_not_overwritten(self):
        content, _ = self.archive()
        with self.assertRaises(FileExistsError):
            backup.read_archive(BytesIO(content), storage=self.storage)
        self.assertEqual((self.storage / PHOTO).read_bytes(), b'synthetic file bytes (not a customer photo)')

    def test_duplicate_case_alias_rejected(self):
        output = BytesIO()
        with tarfile.open(fileobj=output, mode='w|') as tar:
            backup.archive_member(tar, PHOTO, b'fixture-one')
            backup.archive_member(tar, PHOTO.replace('sample', 'SAMPLE'), b'fixture-two')
        with self.assertRaises(RuntimeError):
            backup.read_archive(BytesIO(output.getvalue()))

    def test_hash_and_retention_do_not_delete_unrecognized_files(self):
        for index in range(1, 6):
            folder = self.root / f'pilot-2026010{index}T000000Z-0123456789ab'
            folder.mkdir()
            data = f'ciphertext-placeholder-{index}'.encode()
            (folder / backup.ARCHIVE).write_bytes(data)
            (folder / backup.CHECKSUM).write_text(hashlib.sha256(data).hexdigest() + '\n', encoding='ascii', newline='\n')
        (folder / backup.ARCHIVE).write_bytes(b'corrupt')
        with self.assertRaises(RuntimeError):
            backup.checksum(folder)
        sentinel = self.root / 'unrecognized-file'
        sentinel.write_text('leave untouched', encoding='ascii')
        backup.retain(self.root, 2)
        self.assertTrue(sentinel.exists())
        self.assertTrue(folder.exists())  # preserve corrupted recovery points for operator review
        self.assertFalse((self.root / 'pilot-20260101T000000Z-0123456789ab').exists())
        self.assertTrue((self.root / 'pilot-20260103T000000Z-0123456789ab').exists())

    def test_gpg_round_trip_and_tamper_rejection(self):
        # Uses a generated disposable symmetric key, not the user's keyring.
        key = self.root / 'fixture.key'
        key.write_text(secrets.token_urlsafe(32) + '\n', encoding='ascii')
        source, expected = self.archive()
        encrypted = self.root / 'fixture.gpg'
        with backup.gpg_home(self.root) as home:
            with encrypted.open('xb') as output, backup.child(backup.gpg_command(home, key, encrypt=True),
                stdin=backup.subprocess.PIPE, stdout=output, limit=30,
            ) as process:
                process.stdin.write(source)
                process.stdin.close()
                self.assertEqual(process.wait(), 0)
            self.assertEqual(backup.decrypt(encrypted, home, key), expected)
            cipher = encrypted.read_bytes()
            self.assertNotIn(DUMP, cipher)
            encrypted.write_bytes(cipher[:-12] + bytes(value ^ 0x22 for value in cipher[-12:]))
            with self.assertRaises((RuntimeError, tarfile.TarError, ValueError)):
                backup.decrypt(encrypted, home, key)

    def test_private_files_and_exclusive_lock(self):
        path = self.root / 'private'
        mysql.restrict(self.root, True)
        mysql.write_private(path, b'first', create=True)
        with self.assertRaises(FileExistsError):
            mysql.write_private(path, b'second', create=True)
        self.assertEqual(path.read_bytes(), b'first')
        with mysql.operation_lock(self.root / 'lock'):
            with self.assertRaises(RuntimeError):
                with mysql.operation_lock(self.root / 'lock'):
                    pass

    def test_environment_conflict_and_test_cache_isolation(self):
        sample = {'key': 'synthetic', 'app': 'synthetic', 'migrate': 'synthetic'}
        for name in ('test-one', 'test-two'):
            (self.root / name).mkdir()
        first = pilot.managed_settings(sample, self.root / 'test-one', test=True)
        second = pilot.managed_settings(sample, self.root / 'test-two', test=True)
        self.assertEqual(first['DB_DATABASE'], 'garasi_hobby_pilot_test')
        for key in ('APP_CONFIG_CACHE', 'APP_SERVICES_CACHE', 'LARAVEL_STORAGE_PATH'):
            self.assertNotEqual(first[key], second[key])
        with patch.dict(os.environ, {'APP_ENV': 'production', 'DB_HOST': 'other-host.test', 'DB_URL': 'forbidden',
                                     'SESSION_SECURE_COOKIE': 'true'}):
            settings = pilot.php_env(first)
            self.assertEqual(settings['APP_ENV'], 'testing')
            self.assertEqual(settings['DB_HOST'], '127.0.0.1')
            self.assertEqual(settings['DB_URL'], '')
            self.assertEqual(settings['SESSION_SECURE_COOKIE'], 'false')

    def test_installer_rejects_unsafe_archive(self):
        destination = self.root / 'mysql-fixture'
        archive = self.root / 'fake.zip'
        with zipfile.ZipFile(archive, 'w') as package:
            package.writestr('mysql-fixture/../outside', b'bad fixture')
        with self.assertRaises(RuntimeError):
            install_runtime.extract(archive, destination)
        self.assertFalse(destination.exists())
        self.assertFalse((self.root / 'outside').exists())

    def test_mysql_options_refuse_wrong_host_before_calling_client(self):
        options = mysql.client_config(self.root / 'fixture.cnf', 'fixture_user', 'a' * 48)
        self.assertIn('--no-login-paths', mysql.sql_command(options, pilot.TEST_DATABASE))
        options.write_text(options.read_text().replace('127.0.0.1', 'fixture.invalid'))
        with self.assertRaises(RuntimeError):
            mysql.sql_command(options, pilot.TEST_DATABASE)

    def test_runtime_permissions_exclude_migration_writes(self):
        grants = mysql.pilot_table_grants(pilot.DATABASE)
        access = {scope.split('.')[1].strip('`'): set(rights) for scope, rights in grants.items()}
        expected = backup.REQUIRED_TABLES.union(*backup.MIGRATED_TABLES.values())
        self.assertEqual(set(access), expected)
        self.assertEqual(access['migrations'], {'SELECT'})
        self.assertEqual(access['catalog_write_locks'], {'SELECT', 'UPDATE'})
        for table in ('audit_events', 'invoices', 'stock_movements', 'work_commands', 'work_transfer_references'):
            self.assertEqual(access[table], {'SELECT', 'INSERT'})
        self.assertTrue(all(rights <= {'SELECT', 'INSERT', 'UPDATE'} for rights in access.values()))

    def test_identifier_and_database_target_allowlist(self):
        with self.assertRaises(ValueError):
            mysql.identifier('garasi_hobby; drop')
        with self.assertRaises(ValueError):
            mysql.backup(pilot.DATABASE)  # legacy ERD backup must refuse pilot before DB access


if __name__ == '__main__':
    unittest.main(verbosity=2)
