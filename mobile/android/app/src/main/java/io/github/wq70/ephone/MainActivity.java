package io.github.wq70.ephone;

import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.webkit.WebView;
import androidx.core.content.pm.PackageInfoCompat;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private WebView webView;
    private boolean keyboardScriptInstalled;
    private int lastVisibleHeight;
    private final Runnable updateKeyboardViewport = this::updateKeyboardViewport;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(BackupSaverPlugin.class);
        registerPlugin(EPhoneUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
        WindowCompat.enableEdgeToEdge(getWindow());
        applyFullscreenMode();
        if (getBridge() == null) return;

        webView = getBridge().getWebView();
        View content = findViewById(android.R.id.content);
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
            scheduleKeyboardViewportUpdate();
            return ViewCompat.onApplyWindowInsets(view, insets);
        });
        webView.addOnLayoutChangeListener((view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) ->
            scheduleKeyboardViewportUpdate()
        );
        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public void onPageStarted(WebView view) {
                keyboardScriptInstalled = false;
            }

            @Override
            public void onPageLoaded(WebView view) {
                if (!isAppPage(view.getUrl())) return;
                syncSystemTheme();
                installKeyboardScript();
                installVersionInfo();
            }
        });
        ViewCompat.requestApplyInsets(content);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applyFullscreenMode();
    }

    @Override
    public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        syncSystemTheme();
    }

    @Override
    public void onResume() {
        super.onResume();
        syncSystemTheme();
    }

    private void syncSystemTheme() {
        if (webView == null || !isAppPage(webView.getUrl())) return;
        int night = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        if (night == Configuration.UI_MODE_NIGHT_UNDEFINED) return;
        webView.evaluateJavascript("window.EPhoneAndroidDark = " +
            (night == Configuration.UI_MODE_NIGHT_YES) +
            "; window.dispatchEvent(new Event('ephone-android-theme'));", null);
    }

    private void applyFullscreenMode() {
        if (!"2222".equals(BuildConfig.UPDATE_CHANNEL)) return;
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.systemBars());
    }

    private boolean isAppPage(String url) {
        if (url == null) return false;
        Uri page = Uri.parse(url);
        Uri local = Uri.parse(getBridge().getLocalUrl());
        String path = page.getPath();
        return local.getScheme().equals(page.getScheme()) && local.getAuthority().equals(page.getAuthority()) &&
            (path == null || path.isEmpty() || "/".equals(path) || "/index.html".equals(path));
    }

    private void installKeyboardScript() {
        try {
            webView.evaluateJavascript(readAppScript("keyboard-layout.js"), null);
            keyboardScriptInstalled = true;
            lastVisibleHeight = Integer.MIN_VALUE;
            scheduleKeyboardViewportUpdate();
        } catch (IOException error) {
            Log.e("EPhone", "Could not load Android keyboard layout", error);
        }
    }

    private void installVersionInfo() {
        try {
            PackageInfo installed = getPackageManager().getPackageInfo(getPackageName(), 0);
            String versionInfo = "window.EPhoneAndroidVersion = Object.freeze({versionName: " +
                JSONObject.quote(installed.versionName) + ", versionCode: " +
                PackageInfoCompat.getLongVersionCode(installed) + ", channel: " +
                JSONObject.quote(BuildConfig.UPDATE_CHANNEL) + "});\n";
            webView.evaluateJavascript(versionInfo + readAppScript("app-version.js"), null);
        } catch (PackageManager.NameNotFoundException | IOException error) {
            Log.e("EPhone", "Could not load Android version info", error);
        }
    }

    private String readAppScript(String name) throws IOException {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
            getAssets().open(name), StandardCharsets.UTF_8
        ))) {
            StringBuilder script = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) script.append(line).append('\n');
            return script.toString();
        }
    }

    private void scheduleKeyboardViewportUpdate() {
        webView.removeCallbacks(updateKeyboardViewport);
        webView.post(updateKeyboardViewport);
    }

    private void updateKeyboardViewport() {
        if (!keyboardScriptInstalled || !isAppPage(webView.getUrl()) || webView.getHeight() == 0) return;
        WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(webView);
        if (insets == null) return;

        int visibleHeight = -1;
        int keyboardHeight = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
        if (keyboardHeight > 0 && insets.isVisible(WindowInsetsCompat.Type.ime())) {
            int[] location = new int[2];
            webView.getLocationOnScreen(location);
            int visibleBottom;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                visibleBottom = getWindowManager().getCurrentWindowMetrics().getBounds().bottom - keyboardHeight;
            } else {
                Rect visibleFrame = new Rect();
                webView.getWindowVisibleDisplayFrame(visibleFrame);
                visibleBottom = visibleFrame.bottom;
            }
            visibleHeight = Math.max(0, Math.min(webView.getHeight(), visibleBottom - location[1]));
        }

        if (visibleHeight == lastVisibleHeight) return;
        lastVisibleHeight = visibleHeight;
        webView.evaluateJavascript("window.EPhoneAndroidKeyboard?.(" + visibleHeight + ")", null);
    }
}
