package id.garasihobby.gaby;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintJob;
import android.print.PrintManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.util.Objects;
import java.util.UUID;
import java.util.function.Predicate;

/** A print-only channel delivered to one trusted main document, never to child frames. */
final class WebPrint {
    private static final String INSTALL = """
            (function () {
                if (window.top !== window || location.origin !== new URL(%s).origin) return false;
                function bind(event) {
                    if (!event.isTrusted || event.data !== %s || event.ports.length !== 1) return;
                    window.removeEventListener('message', bind, true);
                    event.stopImmediatePropagation();
                    const port = event.ports[0];
                    window.print = function () {
                        if (this !== window || (navigator.userActivation && !navigator.userActivation.isActive)) return;
                        const note = document.querySelector('.ops-invoice');
                        if (!note || document.hidden || document.documentElement.hasAttribute('data-session-private')) return;
                        const text = el => el.textContent.trim();
                        const rows = [...note.querySelectorAll('tbody tr')].map(row =>
                            [...row.cells].map((cell, i) => i === 0 ? cell.firstChild.textContent.trim() : text(cell)));
                        port.postMessage(JSON.stringify({
                            title: text(note.querySelector('h2')),
                            meta: [...note.querySelectorAll('p')].map(text),
                            columns: [...note.querySelectorAll('thead th')].map(text), rows,
                            totals: [...note.querySelectorAll('dl > div')].map(pair => [...pair.children].map(text))
                        }));
                    };
                }
                window.addEventListener('message', bind, true);
                return true;
            })();
            """;
    private static final PrintAttributes ATTRIBUTES = new PrintAttributes.Builder()
            .setMediaSize(PrintAttributes.MediaSize.ISO_A4).build();
    private final Activity activity;
    private final Uri origin;
    private final Predicate<WebView> isCurrentDocument;
    private WebMessagePort port;
    private WebView paper;
    private InvoiceAdapter printing;

    WebPrint(Activity activity, AppOrigin origin, Predicate<WebView> isCurrentDocument) {
        this.activity = activity;
        this.origin = Uri.parse(origin.target());
        this.isCurrentDocument = isCurrentDocument;
    }

    void connect(WebView view) {
        if (port != null || !isCurrentDocument.test(view)) return;
        WebMessagePort[] pair = view.createWebMessageChannel();
        WebMessagePort receiver = pair[0];
        port = receiver;
        String handshake = UUID.randomUUID().toString();
        receiver.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort from, WebMessage message) {
                if (port == from && isCurrentDocument.test(view) && activity.hasWindowFocus()) {
                    prepare(view, message.getData());
                }
            }
        });
        view.evaluateJavascript(String.format(INSTALL, JSONObject.quote(origin.toString()), JSONObject.quote(handshake)), result -> {
            if (port == receiver && "true".equals(result) && isCurrentDocument.test(view)) {
                try {
                    view.postWebMessage(new WebMessage(handshake, new WebMessagePort[] {pair[1]}), origin);
                    return;
                } catch (IllegalStateException unavailable) {
                    error();
                }
            }
            close(pair[1]);
            if (port == receiver) disconnect();
        });
    }

    private static void close(WebMessagePort endpoint) {
        try { endpoint.close(); } catch (IllegalStateException alreadyClosed) {
            // The renderer may have closed the channel on navigation.
        }
    }

    void disconnect() {
        if (port != null) {
            close(port);
            port = null;
        }
        if (printing == null) discardPaper();
    }

    void release() {
        disconnect();
        InvoiceAdapter adapter = printing;
        if (adapter != null) {
            if (adapter.job != null) {
                try { adapter.job.cancel(); } catch (RuntimeException ignored) { /* Print service closed. */ }
            }
            adapter.onFinish();
        }
        discardPaper();
    }

    private void discardPaper() {
        WebView previous = paper;
        paper = null;
        if (previous != null) previous.destroy();
    }

    private void error() {
        Toast.makeText(activity, R.string.print_unavailable, Toast.LENGTH_SHORT).show();
    }

    // Opening the Android print service hides the live app and activates its session shield.
    // Render only escaped invoice text in an independent, offline WebView with no JS or bridge.
    private void prepare(WebView source, String payload) {
        if (paper != null || activity.isFinishing() || activity.isDestroyed()) return;
        String location = source.getUrl();
        try {
            String html = InvoicePaper.render(payload);
            WebView sheet = new WebView(activity);
            paper = sheet;
            WebSettings settings = sheet.getSettings();
            settings.setBlockNetworkLoads(true);
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
            sheet.setWebViewClient(new WebViewClient() {
                @Override public void onPageFinished(WebView view, String url) {
                    if (paper != view || printing != null) return;
                    if (!isCurrentDocument.test(source) || !Objects.equals(location, source.getUrl()) || !activity.hasWindowFocus()) {
                        discardPaper();
                        return;
                    }
                    try {
                        String name = activity.getString(R.string.print_job_name);
                        PrintManager manager = activity.getSystemService(PrintManager.class);
                        if (manager != null) {
                            InvoiceAdapter adapter = new InvoiceAdapter(view.createPrintDocumentAdapter(name));
                            printing = adapter;
                            adapter.job = manager.print(name, adapter, ATTRIBUTES);
                            if (adapter.job != null) return;
                        }
                    } catch (RuntimeException unavailable) {
                        // Clean up the detached print document even if printing is disabled.
                    }
                    if (printing != null) printing.onFinish();
                    else discardPaper();
                    error();
                }

                @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    if (paper == view) {
                        if (printing != null) printing.delegate = null;
                        printing = null;
                        discardPaper();
                        error();
                    }
                    return true;
                }
            });
            sheet.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
        } catch (RuntimeException | org.json.JSONException invalid) {
            discardPaper();
            error();
        }
    }

    private final class InvoiceAdapter extends PrintDocumentAdapter {
        private PrintDocumentAdapter delegate;
        private PrintJob job;
        InvoiceAdapter(PrintDocumentAdapter delegate) { this.delegate = delegate; }

        @Override public void onStart() {
            if (delegate != null) delegate.onStart();
        }

        @Override public void onLayout(PrintAttributes oldAttributes, PrintAttributes newAttributes,
                CancellationSignal cancellation, LayoutResultCallback callback, Bundle extras) {
            if (delegate == null) callback.onLayoutFailed(activity.getString(R.string.print_page_changed));
            else delegate.onLayout(oldAttributes, newAttributes, cancellation, callback, extras);
        }

        @Override public void onWrite(PageRange[] pages, ParcelFileDescriptor destination,
                CancellationSignal cancellation, WriteResultCallback callback) {
            if (delegate == null) callback.onWriteFailed(activity.getString(R.string.print_page_changed));
            else delegate.onWrite(pages, destination, cancellation, callback);
        }

        @Override public void onFinish() {
            PrintDocumentAdapter current = delegate;
            delegate = null;
            try {
                if (current != null) current.onFinish();
            } catch (RuntimeException ignored) {
                // Already released by the platform.
            } finally {
                if (printing == this) {
                    printing = null;
                    discardPaper();
                }
            }
        }
    }
}
