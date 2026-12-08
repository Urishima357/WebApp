package id.garasihobby.gaby;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Message;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintJob;
import android.print.PrintManager;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

public class MainActivity extends Activity {

    private static final String TAG = "GABY";
    private static final int REQUEST_FILE_CHOOSER = 1001;
    private static final String CONFIGURED_URL =
            BuildConfig.APP_URL == null ? "" : BuildConfig.APP_URL.trim();

    private WebView webView;
    private ProgressBar progress;
    private LinearLayout errorView;
    private LinearLayout configView;
    private TextView errorDetail;
    private ValueCallback<Uri[]> filePathCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        webView = findViewById(R.id.web_view);
        progress = findViewById(R.id.progress);
        errorView = findViewById(R.id.error_view);
        configView = findViewById(R.id.config_view);
        errorDetail = findViewById(R.id.error_detail);

        Button retry = findViewById(R.id.retry_button);
        retry.setOnClickListener(v -> retry());

        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        setupWebView();
        webView.addJavascriptInterface(new PrintBridge(), "Android");

        if (isConfigured()) {
            loadApp();
        } else {
            showConfig();
        }
    }

    private boolean isConfigured() {
        return CONFIGURED_URL.toLowerCase(Locale.ROOT).startsWith("https://");
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void setupWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setMediaPlaybackRequiresUserGesture(true);

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleUrl(request.getUrl());
            }

            @SuppressWarnings("deprecation")
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleUrl(Uri.parse(url));
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                errorView.setVisibility(View.GONE);
                webView.setVisibility(View.VISIBLE);
                progress.setVisibility(View.VISIBLE);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                progress.setVisibility(View.GONE);
                CookieManager.getInstance().flush();
                installPrintBridge();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    showError(null);
                }
            }

            @SuppressWarnings("deprecation")
            @Override
            public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
                showError(null);
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                showError(getString(R.string.error_ssl));
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture,
                                          Message resultMsg) {
                WebView popup = new WebView(MainActivity.this);
                popup.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView popupView, WebResourceRequest request) {
                        Uri uri = request.getUrl();
                        if (isWebUrl(uri)) {
                            if (isSameHost(uri)) {
                                webView.loadUrl(uri.toString());
                            } else {
                                openExternally(uri);
                            }
                        }
                        popupView.post(popupView::destroy);
                        return true;
                    }
                });
                WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                transport.setWebView(popup);
                resultMsg.sendToTarget();
                return true;
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;

                Intent intent;
                try {
                    intent = params.createIntent();
                } catch (RuntimeException error) {
                    Log.e(TAG, "Gagal membuat intent file chooser", error);
                    filePathCallback = null;
                    return false;
                }
                if (intent == null) {
                    filePathCallback = null;
                    return false;
                }

                if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }

                try {
                    startActivityForResult(
                            Intent.createChooser(intent, getString(R.string.choose_file)),
                            REQUEST_FILE_CHOOSER);
                } catch (ActivityNotFoundException error) {
                    Toast.makeText(MainActivity.this, R.string.no_handler, Toast.LENGTH_SHORT).show();
                    filePathCallback.onReceiveValue(null);
                    filePathCallback = null;
                    return false;
                }
                return true;
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode != REQUEST_FILE_CHOOSER) {
            super.onActivityResult(requestCode, resultCode, data);
            return;
        }
        if (filePathCallback == null) {
            return;
        }

        Uri[] result = null;
        if (resultCode == RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null) {
                result = new Uri[clip.getItemCount()];
                for (int i = 0; i < clip.getItemCount(); i++) {
                    result[i] = clip.getItemAt(i).getUri();
                }
            } else if (data.getData() != null) {
                result = new Uri[]{data.getData()};
            }
        }

        filePathCallback.onReceiveValue(result);
        filePathCallback = null;
    }

    private void installPrintBridge() {
        webView.evaluateJavascript(
                "(function(){"
                        + "if(window.__gabyPrintBridge){return;}"
                        + "window.__gabyPrintBridge=true;"
                        + "window.print=function(){"
                        + "if(window.Android&&Android.printPage){Android.printPage();}"
                        + "};"
                        + "})();",
                null);
    }

    public final class PrintBridge {
        @JavascriptInterface
        public void printPage() {
            final CountDownLatch finished = new CountDownLatch(1);

            runOnUiThread(() -> {
                try {
                    PrintManager manager =
                            (PrintManager) getSystemService(Context.PRINT_SERVICE);
                    if (manager == null) {
                        finished.countDown();
                        return;
                    }

                    String jobName = getString(R.string.print_job_name);
                    PrintDocumentAdapter adapter = webView.createPrintDocumentAdapter(jobName);
                    PrintAttributes attributes = new PrintAttributes.Builder().build();
                    PrintJob job = manager.print(
                            jobName,
                            new FinishAwareAdapter(adapter, finished),
                            attributes);
                    if (job == null) {
                        finished.countDown();
                    }
                } catch (RuntimeException error) {
                    Log.e(TAG, "Gagal memulai print", error);
                    finished.countDown();
                }
            });

            try {
                if (!finished.await(5, TimeUnit.MINUTES)) {
                    Log.w(TAG, "Print tidak selesai dalam batas waktu");
                }
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
            }
        }
    }

    private static final class FinishAwareAdapter extends PrintDocumentAdapter {
        private final PrintDocumentAdapter delegate;
        private final CountDownLatch finished;

        FinishAwareAdapter(PrintDocumentAdapter delegate, CountDownLatch finished) {
            this.delegate = delegate;
            this.finished = finished;
        }

        @Override
        public void onStart() {
            delegate.onStart();
        }

        @Override
        public void onLayout(PrintAttributes oldAttributes, PrintAttributes newAttributes,
                             CancellationSignal cancellationSignal,
                             LayoutResultCallback callback, Bundle extras) {
            delegate.onLayout(oldAttributes, newAttributes, cancellationSignal, callback, extras);
        }

        @Override
        public void onWrite(PageRange[] pages, ParcelFileDescriptor destination,
                            CancellationSignal cancellationSignal,
                            WriteResultCallback callback) {
            delegate.onWrite(pages, destination, cancellationSignal, callback);
        }

        @Override
        public void onFinish() {
            try {
                delegate.onFinish();
            } finally {
                finished.countDown();
            }
        }
    }

    private boolean handleUrl(Uri uri) {
        if (!isWebUrl(uri)) {
            return true;
        }
        if (isSameHost(uri)) {
            return false;
        }
        openExternally(uri);
        return true;
    }

    private boolean isWebUrl(Uri uri) {
        String scheme = uri.getScheme();
        if (scheme == null) {
            return false;
        }
        scheme = scheme.toLowerCase(Locale.ROOT);
        return "http".equals(scheme) || "https".equals(scheme);
    }

    private boolean isSameHost(Uri uri) {
        String appHost = Uri.parse(CONFIGURED_URL).getHost();
        String host = uri.getHost();
        return appHost != null && host != null && appHost.equalsIgnoreCase(host);
    }

    private void openExternally(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException ignored) {
            Toast.makeText(this, R.string.no_handler, Toast.LENGTH_SHORT).show();
        }
    }

    private void loadApp() {
        configView.setVisibility(View.GONE);
        errorView.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        webView.loadUrl(CONFIGURED_URL);
    }

    private void retry() {
        if (!isConfigured()) {
            showConfig();
            return;
        }
        errorView.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        webView.reload();
    }

    private void showConfig() {
        webView.setVisibility(View.GONE);
        progress.setVisibility(View.GONE);
        errorView.setVisibility(View.GONE);
        configView.setVisibility(View.VISIBLE);

        TextView title = findViewById(R.id.config_title);
        TextView detail = findViewById(R.id.config_detail);
        if (CONFIGURED_URL.isEmpty()) {
            title.setText(R.string.config_title);
            detail.setText(R.string.config_detail);
        } else {
            title.setText(R.string.config_invalid_title);
            detail.setText(R.string.config_invalid_detail);
        }
    }

    private void showError(String description) {
        Log.w(TAG, description == null ? "Main frame failed to load" : description);
        progress.setVisibility(View.GONE);
        webView.setVisibility(View.GONE);
        configView.setVisibility(View.GONE);
        errorDetail.setText(description == null ? getString(R.string.error_detail) : description);
        errorView.setVisibility(View.VISIBLE);
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onPause() {
        CookieManager.getInstance().flush();
        if (webView != null) {
            webView.onPause();
        }
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
        }
    }

    @Override
    protected void onDestroy() {
        CookieManager.getInstance().flush();
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(null);
            filePathCallback = null;
        }
        if (webView != null) {
            ViewGroup parent = (ViewGroup) webView.getParent();
            if (parent != null) {
                parent.removeView(webView);
            }
            webView.stopLoading();
            webView.setWebChromeClient(null);
            webView.setWebViewClient(null);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
