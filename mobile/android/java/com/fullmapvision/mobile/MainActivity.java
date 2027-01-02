package com.fullmapvision.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Rational;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Locale;

public final class MainActivity extends Activity {
    private static final int REQUEST_FILE = 1001;
    private WebView webView;
    private LocalServer server;
    private ValueCallback<Uri[]> pendingFileCallback;
    private boolean pipAuto = false;
    private volatile Thread rvaDetectThread;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.parseColor("#ffffff"));
        getWindow().setNavigationBarColor(Color.parseColor("#ffffff"));
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#eef2f5"));
        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#eef2f5"));
        root.addView(webView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);
        configureWebView();
        server = new LocalServer(this, LocalServer.DEFAULT_PORT);
        try {
            int port = server.start();
            if (port != LocalServer.DEFAULT_PORT) Toast.makeText(this, "本地端口 " + LocalServer.DEFAULT_PORT + " 被占用，已改用 " + port + "，本机浏览器数据可能与之前分开", Toast.LENGTH_LONG).show();
            webView.loadUrl(server.baseUrl());
        } catch (IOException error) {
            showFatal("无法启动本地服务：" + error.getMessage());
        }
        updatePipParams();
    }

    @Override
    protected void onResume() {
        super.onResume();
        // Refresh the Root/KernelSU hint after the user comes back from the
        // root manager and has toggled this app's superuser permission.
        if (webView != null) webView.evaluateJavascript("window.__nativeCaptureStatusChanged && window.__nativeCaptureStatusChanged()", null);
    }

    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setTextZoom(100);
        webView.addJavascriptInterface(new NativeBridge(), "FullmapAndroid");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                return server == null || !"http".equals(uri.getScheme()) || !"127.0.0.1".equals(uri.getHost()) || uri.getPort() != server.getPort();
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> filePathCallback, FileChooserParams params) {
                return openFileChooser(filePathCallback, params);
            }
        });
    }

    private boolean openFileChooser(ValueCallback<Uri[]> callback, WebChromeClient.FileChooserParams params) {
        if (pendingFileCallback != null) {
            pendingFileCallback.onReceiveValue(null);
            pendingFileCallback = null;
        }
        pendingFileCallback = callback;
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "image/png", "text/plain", "application/octet-stream"});
        if (params != null && params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try {
            startActivityForResult(intent, REQUEST_FILE);
            return true;
        } catch (Exception error) {
            pendingFileCallback = null;
            callback.onReceiveValue(null);
            return false;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQUEST_FILE) {
            ValueCallback<Uri[]> callback = pendingFileCallback;
            pendingFileCallback = null;
            if (callback == null) { super.onActivityResult(requestCode, resultCode, data); return; }
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null && clip.getItemCount() > 0) {
                    results = new Uri[clip.getItemCount()];
                    for (int index = 0; index < results.length; index++) results[index] = clip.getItemAt(index).getUri();
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            callback.onReceiveValue(results);
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    private boolean pipSupported() {
        return Build.VERSION.SDK_INT >= 26 && getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
    }

    private android.app.PictureInPictureParams buildPipParams() {
        if (Build.VERSION.SDK_INT < 26) return null;
        android.app.PictureInPictureParams.Builder builder = new android.app.PictureInPictureParams.Builder();
        builder.setAspectRatio(new Rational(1, 1));
        if (Build.VERSION.SDK_INT >= 31) {
            builder.setAutoEnterEnabled(pipAuto);
            builder.setSeamlessResizeEnabled(true);
        }
        return builder.build();
    }

    private void updatePipParams() {
        if (!pipSupported()) return;
        try { setPictureInPictureParams(buildPipParams()); } catch (Exception ignored) {}
    }

    private void enterPip() {
        if (!pipSupported()) {
            Toast.makeText(this, "当前设备不支持悬浮小窗", Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            if (!enterPictureInPictureMode(buildPipParams())) Toast.makeText(this, "暂时无法进入悬浮小窗", Toast.LENGTH_SHORT).show();
        } catch (Exception error) {
            Toast.makeText(this, "无法进入悬浮小窗：" + error.getMessage(), Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        if (webView != null) webView.evaluateJavascript("window.__setPipMode && window.__setPipMode(" + isInPictureInPictureMode + ")", null);
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (Build.VERSION.SDK_INT >= 26 && Build.VERSION.SDK_INT < 31 && pipAuto && pipSupported() && !isInPictureInPictureMode()) {
            try { enterPictureInPictureMode(buildPipParams()); } catch (Exception ignored) {}
        }
    }

    private String sanitizeFilename(String value) {
        String name = value == null ? "" : value;
        name = name.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f\\x7f]", "_").replaceAll("[. ]+$", "").trim();
        if (name.isEmpty()) name = "fullmapvision";
        if (name.length() > 120) name = name.substring(0, 120);
        return name;
    }

    private String saveBase64ToDownloads(String filename, String base64) {
        String name = sanitizeFilename(filename);
        byte[] data;
        try { data = Base64.decode(base64, Base64.DEFAULT); }
        catch (Exception error) { return "保存失败：文件内容无法解码"; }
        String mime = name.toLowerCase(Locale.ROOT).endsWith(".png") ? "image/png" : "application/json";
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, name);
                values.put(MediaStore.Downloads.MIME_TYPE, mime);
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/荒野图志");
                values.put(MediaStore.Downloads.IS_PENDING, 1);
                Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) return "保存失败：无法创建下载文件";
                OutputStream output = getContentResolver().openOutputStream(uri);
                if (output == null) return "保存失败：无法写入下载文件";
                try { output.write(data); } finally { output.close(); }
                values.clear();
                values.put(MediaStore.Downloads.IS_PENDING, 0);
                getContentResolver().update(uri, values, null, null);
                return "已保存到 下载/荒野图志/" + name;
            }
            File base = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (base == null) return "保存失败：外部存储不可用";
            File directory = new File(base, "荒野图志");
            if (!directory.exists() && !directory.mkdirs()) return "保存失败：无法创建目录";
            File file = new File(directory, name);
            try (FileOutputStream output = new FileOutputStream(file)) { output.write(data); }
            return "已保存到 " + file.getAbsolutePath();
        } catch (Exception error) {
            return "保存失败：" + (error.getMessage() == null ? error.toString() : error.getMessage());
        }
    }

    private void showCaptureSettings() {
        CaptureProfile profile = CaptureProfile.load(this);
        int padding = Math.round(20 * getResources().getDisplayMetrics().density);
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(padding, padding / 2, padding, 0);
        TextView note = new TextView(this);
        note.setText("本应用只读访问游戏进程内存，不修改游戏文件、不注入、不调用 GM。仅当游戏版本或库结构变化时才需要修改下面的读取地址；默认值来自 2026-12-29 资源 0.0.1.483 热更后的 1.30.1.0 结构。点“探测 RVA”只读反查当前地址并回填输入框，点“保存”后才会写入本机采集配置。");
        note.setTextSize(13);
        layout.addView(note);
        TextView rvaLabel = new TextView(this);
        rvaLabel.setText("GameApp RVA");
        rvaLabel.setPadding(0, padding / 2, 0, 0);
        layout.addView(rvaLabel);
        EditText rvaInput = new EditText(this);
        rvaInput.setSingleLine(true);
        rvaInput.setTypeface(Typeface.MONOSPACE);
        rvaInput.setText("0x" + Long.toHexString(profile.gameAppRva));
        layout.addView(rvaInput);
        TextView prefabLabel = new TextView(this);
        prefabLabel.setText("WorldPrefabManager RVA（物件标记）");
        prefabLabel.setPadding(0, padding / 2, 0, 0);
        layout.addView(prefabLabel);
        EditText prefabInput = new EditText(this);
        prefabInput.setSingleLine(true);
        prefabInput.setTypeface(Typeface.MONOSPACE);
        prefabInput.setText("0x" + Long.toHexString(profile.worldPrefabManagerRva));
        layout.addView(prefabInput);
        TextView libraryLabel = new TextView(this);
        libraryLabel.setText("游戏库名");
        libraryLabel.setPadding(0, padding / 2, 0, 0);
        layout.addView(libraryLabel);
        EditText libraryInput = new EditText(this);
        libraryInput.setSingleLine(true);
        libraryInput.setTypeface(Typeface.MONOSPACE);
        libraryInput.setText(profile.libraryName);
        layout.addView(libraryInput);
        Button detectButton = new Button(this);
        detectButton.setText("探测 RVA（只读反查当前结构地址）");
        detectButton.setOnClickListener(view -> {
            if (rvaDetectThread != null && rvaDetectThread.isAlive()) {
                Toast.makeText(MainActivity.this, "上一次探测仍在进行，请稍候", Toast.LENGTH_SHORT).show();
                return;
            }
            detectButton.setEnabled(false);
            detectButton.setText("探测中…约 30–120 秒，请勿退出或锁屏");
            Thread worker = new Thread(() -> {
                String foundApp = null, foundPrefab = null, failure = null;
                boolean cancelled = false;
                try {
                    for (int pid : NativeCapture.findGamePids()) {
                        if (Thread.currentThread().isInterrupted()) {
                            cancelled = true;
                            break;
                        }
                        try {
                            JSONObject result = new JSONObject(RvaDetector.detectResult(pid));
                            if (result.optBoolean("ok")) {
                                foundApp = result.optString("gameAppRva");
                                foundPrefab = result.optString("worldPrefabManagerRva");
                                failure = null;
                                break;
                            }
                            failure = result.optString("error", "未找到 GameApp RVA");
                        } catch (Exception inner) {
                            failure = inner.getMessage() == null ? inner.toString() : inner.getMessage();
                        }
                    }
                } catch (Exception outer) {
                    failure = outer.getMessage() == null ? outer.toString() : outer.getMessage();
                }
                boolean stopped = cancelled || Thread.currentThread().isInterrupted();
                String app = foundApp, prefab = foundPrefab, error = failure;
                runOnUiThread(() -> {
                    detectButton.setEnabled(true);
                    detectButton.setText("探测 RVA（只读反查当前结构地址）");
                    if (isFinishing() || isDestroyed() || stopped) return;
                    if (app == null || app.isEmpty()) {
                        Toast.makeText(MainActivity.this, "探测失败：" + error, Toast.LENGTH_LONG).show();
                        return;
                    }
                    rvaInput.setText(app);
                    if (prefab != null && !prefab.isEmpty()) prefabInput.setText(prefab);
                    Toast.makeText(MainActivity.this, "已回填探测结果：" + app + " / " + (prefab == null || prefab.isEmpty() ? "未找到 WorldPrefab RVA" : prefab) + "；核对后点“保存”才会写入配置", Toast.LENGTH_LONG).show();
                });
            }, "rva-detect");
            worker.setDaemon(true);
            rvaDetectThread = worker;
            worker.start();
        });
        layout.addView(detectButton);
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("采集结构设置")
                .setView(layout)
                .setPositiveButton("保存", null)
                .setNegativeButton("取消", null)
                .create();
        dialog.setOnDismissListener(ignored -> {
            if (rvaDetectThread != null && rvaDetectThread.isAlive()) rvaDetectThread.interrupt();
        });
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            String rva = rvaInput.getText().toString().trim();
            String prefabRva = prefabInput.getText().toString().trim();
            String library = libraryInput.getText().toString().trim();
        if (!CaptureProfile.validRva(rva)) { rvaInput.setError("格式示例：0x7421248"); return; }
        if (!CaptureProfile.validRva(prefabRva)) { prefabInput.setError("格式示例：0x73b2108"); return; }
            if (!CaptureProfile.validLibrary(library)) { libraryInput.setError("仅支持字母、数字、_ . -"); return; }
            getSharedPreferences(CaptureProfile.PREFS, MODE_PRIVATE).edit()
                    .putString(CaptureProfile.KEY_RVA, rva)
                    .putString(CaptureProfile.KEY_PREFAB_RVA, prefabRva)
                    .putString(CaptureProfile.KEY_LIBRARY, library)
                    .apply();
            dialog.dismiss();
            if (webView != null) webView.evaluateJavascript("window.__nativeCaptureStatusChanged && window.__nativeCaptureStatusChanged()", null);
            Toast.makeText(this, "已保存采集结构配置", Toast.LENGTH_SHORT).show();
        }));
        dialog.show();
        if (dialog.getWindow() != null) dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN);
    }

    private void showFatal(String message) {
        new AlertDialog.Builder(this)
                .setTitle("无法启动")
                .setMessage(message)
                .setPositiveButton("退出", (dialog, which) -> finish())
                .setCancelable(false)
                .show();
    }

    private final class NativeBridge {
        @JavascriptInterface
        public void enterPictureInPicture() {
            runOnUiThread(MainActivity.this::enterPip);
        }

        @JavascriptInterface
        public void setPipAuto(boolean enabled) {
            runOnUiThread(() -> {
                pipAuto = enabled;
                updatePipParams();
            });
        }

        @JavascriptInterface
        public String saveBase64(String filename, String base64) {
            return saveBase64ToDownloads(filename, base64);
        }

        @JavascriptInterface
        public void openCaptureSettings() {
            runOnUiThread(MainActivity.this::showCaptureSettings);
        }

        @JavascriptInterface
        public boolean openRootManager() {
            String packageName = RootShell.managerPackage(MainActivity.this);
            if (packageName == null) return false;
            Intent launch = getPackageManager().getLaunchIntentForPackage(packageName);
            if (launch == null) return false;
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            final Intent intent = launch;
            runOnUiThread(() -> {
                try {
                    startActivity(intent);
                } catch (Exception error) {
                    Toast.makeText(MainActivity.this, "无法打开 Root 管理器，请手动打开授权", Toast.LENGTH_SHORT).show();
                }
            });
            return true;
        }
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        webView.evaluateJavascript("(function(){try{return window.__fmvHandleBack?window.__fmvHandleBack():false;}catch(e){return false;}})()", value -> {
            if ("true".equals(value)) return;
            if (webView != null && webView.canGoBack()) webView.goBack();
            else MainActivity.super.onBackPressed();
        });
    }

    @Override
    protected void onDestroy() {
        if (rvaDetectThread != null) rvaDetectThread.interrupt();
        if (server != null) server.stop();
        if (webView != null) {
            webView.removeJavascriptInterface("FullmapAndroid");
            webView.loadUrl("about:blank");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
