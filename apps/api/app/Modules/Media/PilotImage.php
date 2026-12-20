<?php

namespace App\Modules\Media;

use GdImage;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;
use RuntimeException;
use Throwable;

final class PilotImage
{
    private const MAX_BYTES = 5 * 1024 * 1024;
    private const MAX_SIDE = 6000;
    private const MAX_PIXELS = 24_000_000;
    private const OUTPUT_SIDE = 1600;
    private const MIME_TYPES = [IMAGETYPE_JPEG => 'image/jpeg', IMAGETYPE_PNG => 'image/png', IMAGETYPE_WEBP => 'image/webp'];

    public static function store(UploadedFile $file, string $directory): string
    {
        if (!$file->isValid() || !$file->getSize() || $file->getSize() > self::MAX_BYTES) {
            self::invalid('Ukuran foto harus lebih dari 0 byte dan maksimal 5 MB.');
        }
        if (!extension_loaded('gd')) {
            throw new RuntimeException('Pengolah foto belum tersedia di server.');
        }

        $bytes = file_get_contents($file->getPathname(), false, null, 0, self::MAX_BYTES + 1);
        $size = $bytes === false ? false : @getimagesizefromstring($bytes);
        if (!$size || strlen($bytes) > self::MAX_BYTES || !isset(self::MIME_TYPES[$size[2]]) || self::MIME_TYPES[$size[2]] !== $file->getMimeType()) {
            self::invalid('Gunakan foto JPEG, PNG, atau WebP yang valid.');
        }
        [$width, $height, $type] = $size;
        $pixels = $width * $height;
        if ($width < 1 || $height < 1 || max($width, $height) > self::MAX_SIDE || $pixels > self::MAX_PIXELS) {
            self::invalid('Resolusi foto terlalu besar. Gunakan foto maksimal 6000 piksel per sisi dan 24 megapiksel.');
        }
        $scale = min(1, self::OUTPUT_SIDE / max($width, $height));
        $outWidth = max(1, (int) round($width * $scale));
        $outHeight = max(1, (int) round($height * $scale));
        // Allow for decoder buffers, the resampled/oriented canvases and encoding overhead.
        $estimate = $pixels * 8 + $outWidth * $outHeight * 12 + strlen($bytes) * 2 + 8 * 1024 * 1024;
        $memoryLimit = ini_parse_quantity(ini_get('memory_limit'));
        if ($memoryLimit > 0 && memory_get_usage(true) + $estimate > $memoryLimit) {
            self::invalid('Resolusi foto terlalu besar untuk diproses. Gunakan foto beresolusi lebih kecil.');
        }

        $orientation = self::orientation($bytes, $type);
        $source = @imagecreatefromstring($bytes);
        unset($bytes);
        if (!$source || imagesx($source) !== $width || imagesy($source) !== $height) {
            self::invalid('Foto rusak atau tidak dapat dibuka. Pilih foto lain.');
        }

        $image = imagecreatetruecolor($outWidth, $outHeight);
        imagefill($image, 0, 0, imagecolorallocate($image, 255, 255, 255));
        imagecopyresampled($image, $source, 0, 0, 0, 0, $outWidth, $outHeight, $width, $height);
        unset($source);

        $image = self::orient($image, $orientation);
        $stream = tmpfile();
        if ($stream === false) {
            throw new RuntimeException('Foto gagal disiapkan untuk disimpan.');
        }
        try {
            // Write a freshly encoded raster; the original name and metadata never reach storage.
            foreach ([85, 75, 65] as $quality) {
                ftruncate($stream, 0);
                rewind($stream);
                if (!imagejpeg($image, $stream, $quality) || ftell($stream) < 4) {
                    throw new RuntimeException('Foto gagal dikompresi.');
                }
                if (ftell($stream) <= 1024 * 1024) {
                    break;
                }
            }
            rewind($stream);
            $path = $directory.'/'.bin2hex(random_bytes(16)).'.jpg';
            $disk = Storage::disk('local');
            try {
                if (!$disk->put($path, $stream)) {
                    throw new RuntimeException('Foto gagal disimpan.');
                }
            } catch (Throwable $failure) {
                $disk->delete($path);
                throw $failure;
            }

            return $path;
        } finally {
            fclose($stream);
        }
    }

    private static function invalid(string $message): never
    {
        throw ValidationException::withMessages(['photo' => $message]);
    }

    private static function orient(GdImage $image, int $orientation): GdImage
    {
        if (in_array($orientation, [2, 5, 7], true)) {
            imageflip($image, IMG_FLIP_HORIZONTAL);
        } elseif ($orientation === 4) {
            imageflip($image, IMG_FLIP_VERTICAL);
        }
        $angle = match ($orientation) {
            3 => 180,
            5, 8 => 90,
            6, 7 => -90,
            default => 0,
        };

        return $angle === 0 ? $image : (imagerotate($image, $angle, 0) ?: throw new RuntimeException('Orientasi foto gagal dikoreksi.'));
    }

    private static function orientation(string $bytes, int $type): int
    {
        $tiff = self::exif($bytes, $type);
        if ($tiff === null || strlen($tiff) < 8) {
            return 1;
        }
        [$short, $long] = match (substr($tiff, 0, 2)) {
            'II' => ['v', 'V'],
            'MM' => ['n', 'N'],
            default => [null, null],
        };
        if ($short === null || unpack($short, $tiff, 2)[1] !== 42) {
            return 1;
        }
        $ifd = unpack($long, $tiff, 4)[1];
        if ($ifd < 8 || $ifd > strlen($tiff) - 2) {
            return 1;
        }
        $count = min(unpack($short, $tiff, $ifd)[1], intdiv(strlen($tiff) - $ifd - 2, 12));
        for ($i = 0, $offset = $ifd + 2; $i < $count; $i++, $offset += 12) {
            if (unpack($short, $tiff, $offset)[1] === 0x0112 && unpack($short, $tiff, $offset + 2)[1] === 3 && unpack($long, $tiff, $offset + 4)[1] === 1) {
                $value = unpack($short, $tiff, $offset + 8)[1];

                return $value >= 1 && $value <= 8 ? $value : 1;
            }
        }

        return 1;
    }

    private static function exif(string $bytes, int $type): ?string
    {
        $length = strlen($bytes);
        if ($type === IMAGETYPE_JPEG) {
            for ($offset = 2; $offset + 4 <= $length && $bytes[$offset++] === "\xff";) {
                while ($offset + 3 < $length && $bytes[$offset] === "\xff") {
                    $offset++;
                }
                $marker = ord($bytes[$offset++]);
                if ($marker === 0xda || $marker === 0xd9 || $offset + 2 > $length) {
                    break;
                }
                $size = unpack('n', $bytes, $offset)[1];
                if ($size < 2 || $size > $length - $offset) {
                    break;
                }
                if ($marker === 0xe1 && $size >= 8 && substr($bytes, $offset + 2, 6) === "Exif\0\0") {
                    return substr($bytes, $offset + 8, $size - 8);
                }
                $offset += $size;
            }

            return null;
        }

        $png = $type === IMAGETYPE_PNG;
        $overhead = $png ? 12 : 8;
        for ($offset = $png ? 8 : 12; $offset + $overhead <= $length; $offset += $overhead + $size + ($png ? 0 : $size % 2)) {
            $size = unpack($png ? 'N' : 'V', $bytes, $offset + ($png ? 0 : 4))[1];
            if ($size > $length - $offset - $overhead) {
                break;
            }
            if (substr($bytes, $offset + ($png ? 4 : 0), 4) === ($png ? 'eXIf' : 'EXIF')) {
                $tiff = substr($bytes, $offset + 8, $size);

                return str_starts_with($tiff, "Exif\0\0") ? substr($tiff, 6) : $tiff;
            }
        }

        return null;
    }
}
