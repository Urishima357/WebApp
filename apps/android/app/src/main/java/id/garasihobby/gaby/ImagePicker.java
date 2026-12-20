package id.garasihobby.gaby;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.net.Uri;
import android.os.Process;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient.FileChooserParams;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Acquires temporary, read-only grants for the image types supported by the app. */
final class ImagePicker {
    private static final int REQUEST_CODE = 1001;
    private static final int MAX_SELECTION = 10;
    private static final List<String> IMAGE_TYPES = Collections.unmodifiableList(
            Arrays.asList("image/jpeg", "image/png", "image/webp"));

    private final Activity activity;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private Selection pending;
    private boolean pickerOpen;

    ImagePicker(Activity activity) {
        this.activity = activity;
    }

    @SuppressWarnings("deprecation")
    void choose(ValueCallback<Uri[]> callback, FileChooserParams params) {
        if (pending != null || pickerOpen) {
            callback.onReceiveValue(null);
            return;
        }
        int mode = params.getMode();
        List<String> types = acceptedTypes(params.getAcceptTypes());
        if ((mode != FileChooserParams.MODE_OPEN && mode != FileChooserParams.MODE_OPEN_MULTIPLE)
                || types.isEmpty()) {
            callback.onReceiveValue(null);
            message(R.string.photo_invalid);
            return;
        }

        boolean multiple = mode == FileChooserParams.MODE_OPEN_MULTIPLE;
        pending = new Selection(callback, types, multiple);
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(types.size() == 1 ? types.get(0) : "image/*")
                .putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]))
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            pickerOpen = true;
            activity.startActivityForResult(intent, REQUEST_CODE);
        } catch (RuntimeException unavailable) {
            pickerOpen = false;
            cancel();
            message(R.string.photo_picker_unavailable);
        }
    }

    boolean receive(int requestCode, int resultCode, Intent data) {
        if (requestCode != REQUEST_CODE) {
            return false;
        }
        pickerOpen = false;
        Selection expected = pending;
        if (expected == null) {
            // A recreated Activity has no safe callback into the previous document. Never
            // deliver a delayed selection to a new page or a different signed-in account.
            if (resultCode == Activity.RESULT_OK) {
                message(R.string.photo_reselect);
            }
            return true;
        }
        if (resultCode != Activity.RESULT_OK || data == null) {
            cancel();
            return true;
        }
        ClipData clip = data.getClipData();
        int count = clip == null ? 1 : clip.getItemCount();
        if (count == 0 || count > (expected.multiple() ? MAX_SELECTION : 1)) {
            cancel();
            message(R.string.photo_invalid);
            return true;
        }
        Uri[] uris = new Uri[count];
        for (int i = 0; i < count; i++) {
            uris[i] = clip == null ? data.getData() : clip.getItemAt(i).getUri();
        }
        // MIME lookups may contact a document provider, so do not block the UI thread.
        worker.execute(() -> {
            boolean accepted = validSelection(uris, expected.types());
            activity.runOnUiThread(() -> {
                if (pending != expected) {
                    return;
                }
                finish(accepted ? uris : null);
                if (!accepted) {
                    message(R.string.photo_invalid);
                }
            });
        });
        return true;
    }

    private boolean validSelection(Uri[] uris, List<String> types) {
        try {
            for (Uri uri : uris) {
                if (uri == null || !uri.isHierarchical() || !"content".equals(uri.getScheme())
                        || uri.getAuthority() == null || uri.getAuthority().isEmpty()
                        || uri.getUserInfo() != null || uri.getFragment() != null
                        || activity.checkUriPermission(uri, Process.myPid(), Process.myUid(),
                        Intent.FLAG_GRANT_READ_URI_PERMISSION) != PackageManager.PERMISSION_GRANTED) {
                    return false;
                }
                ProviderInfo provider = activity.getPackageManager().resolveContentProvider(uri.getAuthority(), 0);
                if (provider != null && provider.applicationInfo.uid == Process.myUid()) {
                    return false;
                }
                String type = activity.getContentResolver().getType(uri);
                if (type == null || !types.contains(type.toLowerCase(Locale.ROOT))) {
                    return false;
                }
            }
            return true;
        } catch (RuntimeException unreadable) {
            return false;
        }
    }

    private static List<String> acceptedTypes(String[] acceptTypes) {
        Set<String> supported = new LinkedHashSet<>();
        for (String entry : acceptTypes) {
            for (String value : entry.toLowerCase(Locale.ROOT).split(",")) {
                switch (value.trim()) {
                    case "image/*" -> { return IMAGE_TYPES; }
                    case "image/jpeg", ".jpg", ".jpeg" -> supported.add("image/jpeg");
                    case "image/png", ".png" -> supported.add("image/png");
                    case "image/webp", ".webp" -> supported.add("image/webp");
                }
            }
        }
        return new ArrayList<>(supported);
    }

    void cancel() {
        finish(null);
    }

    void abandon() {
        // A gone renderer cannot receive the result; invalidate any worker response.
        pending = null;
    }

    void destroy() {
        cancel();
        worker.shutdownNow();
    }

    private void finish(Uri[] uris) {
        Selection selection = pending;
        pending = null;
        if (selection != null) {
            selection.callback().onReceiveValue(uris);
        }
    }

    private void message(int resource) {
        Toast.makeText(activity, resource, Toast.LENGTH_SHORT).show();
    }

    private record Selection(ValueCallback<Uri[]> callback, List<String> types, boolean multiple) {}
}
