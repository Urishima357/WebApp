package id.garasihobby.gaby;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebBackForwardList;
import android.webkit.WebChromeClient;
import android.webkit.WebHistoryItem;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import java.io.ByteArrayInputStream;
import java.util.Collections;

public final class MainActivity extends Activity {
    private static final String APP_URL = BuildConfig.APP_URL.trim();
    private static final String KEY_HISTORY = "web_history";
    private static final String KEY_LAST_URL = "last_url";
    private static final int MAX_HISTORY_TO_SAVE = 25;

    private final AppOrigin origin = AppOrigin.parse(APP_URL);
    private FrameLayout webContainer;
    private ProgressBar progress;
    private View errorView;
    private TextView errorDetail;
    private Button retryButton;
    private WebView webView;
    private ImagePicker picker;
    private WebPrint printer;
    private OnBackInvokedCallback backCallback;

    private boolean pageReady;
    private String pendingUrl;
    private String lastPage = APP_URL;
    private String retryUrl = APP_URL;

    @Override
    protected void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        setContentView(R.layout.activity_main);
        if (origin == null) {
            findViewById(R.id.config_view).setVisibility(View.VISIBLE);
            if (!APP_URL.isEmpty()) {
                ((TextView) findViewById(R.id.config_title)).setText(R.string.config_invalid_title);
                ((TextView) findViewById(R.id.config_detail)).setText(R.string.config_invalid_detail);
            }
            return;
        }

        webContainer = findViewById(R.id.web_container);
        progress = findViewById(R.id.progress);
        errorView = findViewById(R.id.error_view);
        errorDetail = findViewById(R.id.error_detail);
        retryButton = findViewById(R.id.retry_button);
        retryButton.setOnClickListener(v -> retry());
        picker = new ImagePicker(this);
        printer = new WebPrint(this, origin, this::isReadyDocument);
        if (savedState != null && origin.allows(savedState.getString(KEY_LAST_URL))) {
            lastPage = savedState.getString(KEY_LAST_URL);
        }
        Bundle history = savedState == null ? null : savedState.getBundle(KEY_HISTORY);
        if (history != null) {
            if (!createWebView()) {
                return;
            }
            beginLoading(lastPage);
            WebBackForwardList restored = webView.restoreState(history);
            if (isAllowedHistory(restored)) {
                updateBackCallback();
                return;
            }
            destroyWebView(true);
        }
        loadPage(lastPage);
    }

    @SuppressLint("SetJavaScriptEnabled")
    private boolean createWebView() {
        try {
            WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
            webView = new WebView(this);
        } catch (RuntimeException unavailable) {
            fail(R.string.error_webview, retryUrl);
            return false;
        }
        webView.setVisibility(View.INVISIBLE);
        webContainer.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setSafeBrowsingEnabled(true);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setMediaPlaybackRequiresUserGesture(true);

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, false);
        webView.setWebViewClient(new AppClient());
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (isReadyDocument(view)) {
                    picker.choose(callback, params);
                } else {
                    callback.onReceiveValue(null);
                }
                return true;
            }
        });
        return true;
    }

    private final class AppClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (view != webView) {
                return true;
            }
            String url = request.getUrl().toString();
            if (origin.allows(url)) {
                if (request.isForMainFrame() && request.isRedirect()) {
                    beginLoading(url);
                }
                return false;
            }
            if (request.isForMainFrame()) {
                if (!request.isRedirect() && request.hasGesture() && isReadyDocument(view)) {
                    if (AppOrigin.parse(url) != null) {
                        openExternally(request.getUrl());
                    } else {
                        Toast.makeText(MainActivity.this, R.string.link_blocked, Toast.LENGTH_SHORT).show();
                    }
                } else if (request.isRedirect() || pendingUrl != null) {
                    fail(R.string.error_navigation, APP_URL);
                }
            }
            return true;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            String url = request.getUrl().toString();
            if (origin.allows(url) || (!request.isForMainFrame() && "data".equals(request.getUrl().getScheme()))) {
                return null;
            }
            // This also blocks initial main-frame POSTs, which bypass shouldOverrideUrlLoading.
            return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden",
                    Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            if (view != webView) {
                return;
            }
            if (!origin.allows(url)) {
                fail(R.string.error_navigation, APP_URL);
                return;
            }
            if (errorView.getVisibility() == View.VISIBLE) {
                view.stopLoading();
                return;
            }
            beginLoading(url);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (view != webView || errorView.getVisibility() == View.VISIBLE) {
                return;
            }
            String current = view.getUrl();
            if (!origin.allows(url) || !origin.allows(current)) {
                fail(R.string.error_navigation, APP_URL);
                return;
            }
            if (pendingUrl == null || !sameDocumentUrl(url, current)) {
                return;
            }
            pendingUrl = null;
            lastPage = current;
            pageReady = true;
            view.setVisibility(View.VISIBLE);
            progress.setVisibility(View.GONE);
            printer.connect(view);
            updateBackCallback();
        }

        @Override
        public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
            if (view == webView && origin.allows(url) && errorView.getVisibility() != View.VISIBLE) {
                if (pageReady) {
                    lastPage = url;
                }
                updateBackCallback();
            }
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (view == webView && request.isForMainFrame() && errorView.getVisibility() != View.VISIBLE) {
                int message = error.getErrorCode() == ERROR_FAILED_SSL_HANDSHAKE
                        ? R.string.error_ssl : R.string.error_detail;
                fail(message, retryTarget(request));
            }
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (view == webView && request.isForMainFrame() && errorView.getVisibility() != View.VISIBLE) {
                fail(getString(R.string.error_http, response.getStatusCode()), retryTarget(request));
            }
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            handler.cancel();
            if (view == webView && sameDocumentUrl(pendingUrl, error.getUrl())) {
                // The SSL callback has no frame or HTTP-method information; retry a safe GET.
                fail(R.string.error_ssl, lastPage);
            }
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (view == webView) {
                destroyWebView(false);
                fail(R.string.error_renderer, lastPage);
            }
            return true;
        }
    }

    private boolean isReadyDocument(WebView view) {
        return view != null && view == webView && pageReady && origin.allows(view.getUrl());
    }

    private static boolean sameDocumentUrl(String first, String second) {
        return first != null && second != null
                && Uri.parse(first).buildUpon().fragment(null).build()
                .equals(Uri.parse(second).buildUpon().fragment(null).build());
    }

    private void openExternally(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            Toast.makeText(this, R.string.no_handler, Toast.LENGTH_SHORT).show();
        }
    }

    private String retryTarget(WebResourceRequest request) {
        return "GET".equals(request.getMethod()) ? request.getUrl().toString() : APP_URL;
    }

    private void retry() {
        if (webView != null) {
            // Recreate the WebView for an error retry. Queued callbacks from the failed load cannot
            // cover the new page with a stale error or reopen a revoked print port.
            destroyWebView(true);
        }
        loadPage(retryUrl);
    }

    private void loadPage(String url) {
        if (webView == null && !createWebView()) {
            return;
        }
        String target = origin.allows(url) ? url : APP_URL;
        errorView.setVisibility(View.GONE);
        beginLoading(target);
        webView.loadUrl(target);
    }

    private void beginLoading(String url) {
        pageReady = false;
        pendingUrl = url;
        printer.disconnect();
        picker.cancel();
        webView.setVisibility(View.INVISIBLE);
        progress.setVisibility(View.VISIBLE);
    }

    private void fail(int message, String url) {
        fail(getString(message), url);
    }

    private void fail(String message, String url) {
        pageReady = false;
        pendingUrl = null;
        printer.disconnect();
        picker.cancel();
        retryUrl = origin.allows(url) ? url : APP_URL;
        progress.setVisibility(View.GONE);
        if (webView != null) {
            webView.setVisibility(View.INVISIBLE);
            webView.stopLoading();
        }
        errorView.setVisibility(View.VISIBLE);
        errorDetail.setText(message);
        if (!retryButton.isInTouchMode()) {
            retryButton.requestFocus();
        }
        updateBackCallback();
    }

    private boolean isAllowedHistory(WebBackForwardList history) {
        if (history == null || history.getSize() == 0 || history.getSize() > MAX_HISTORY_TO_SAVE) {
            return false;
        }
        for (int i = 0; i < history.getSize(); i++) {
            if (!isAllowedItem(history.getItemAtIndex(i))) {
                return false;
            }
        }
        return true;
    }

    private boolean isAllowedItem(WebHistoryItem item) {
        return item != null && origin.allows(item.getUrl()) && origin.allows(item.getOriginalUrl());
    }

    private int backStep() {
        if (webView != null && webView.canGoBack()) {
            WebBackForwardList history = webView.copyBackForwardList();
            int current = history.getCurrentIndex();
            for (int i = current - 1; i >= 0; i--) {
                if (isAllowedItem(history.getItemAtIndex(i))) {
                    return i - current;
                }
            }
        }
        return 0;
    }

    private boolean goBackInApp() {
        int step = backStep();
        if (step == 0) {
            return false;
        }
        errorView.setVisibility(View.GONE);
        webView.goBackOrForward(step);
        return true;
    }

    private void updateBackCallback() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return;
        }
        boolean canGoBack = backStep() != 0;
        if (canGoBack && backCallback == null) {
            backCallback = this::onBackPressed;
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, backCallback);
        } else if (!canGoBack && backCallback != null) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(backCallback);
            backCallback = null;
        }
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (!goBackInApp()) {
            super.onBackPressed();
        }
    }

    @SuppressWarnings("deprecation")
    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (picker != null) {
            picker.receive(requestCode, resultCode, data);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (origin == null) {
            return;
        }
        outState.putString(KEY_LAST_URL, lastPage);
        if (isReadyDocument(webView) && isAllowedHistory(webView.copyBackForwardList())) {
            Bundle history = new Bundle();
            if (webView.saveState(history) != null) {
                outState.putBundle(KEY_HISTORY, history);
            }
        }
    }

    @Override
    protected void onPause() {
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

    private void destroyWebView(boolean rendererAlive) {
        WebView previous = webView;
        webView = null;
        pageReady = false;
        printer.release();
        if (rendererAlive) {
            picker.cancel();
            previous.stopLoading();
        } else {
            picker.abandon();
        }
        webContainer.removeView(previous);
        previous.destroy();
        updateBackCallback();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            destroyWebView(true);
        }
        if (picker != null) {
            picker.destroy();
        }
        super.onDestroy();
    }
}
