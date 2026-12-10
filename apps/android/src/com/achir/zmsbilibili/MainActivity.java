package com.achir.zmsbilibili;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.Intent;
import android.content.res.AssetFileDescriptor;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.webkit.ConsoleMessage;
import android.webkit.JsResult;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 資料助秘bilibili影音下載 — Android 版
 * 用 WebView 開啟和線上版同一份網頁（放在 APK 的 assets/web）。
 * 網頁從 https://appassets.androidplatform.net/ 載入（安全來源：IndexedDB 可以用），
 * 由 shouldInterceptRequest 回傳 assets 裡的檔案；另外提供：
 *   /__bili/req?u=網址   由 App 代為連 B 站（網頁有跨網站限制不能直接連），帶 Cookie、Referer
 *   /__bili/file?p=路徑  播放下載好的影片、封面（支援 Range）
 * 寫入類（存檔、下載、Cookie）走 JavaScript 橋 Bridge（WebView 攔截不到 POST 內容）。
 * 在 B 站 App 按「分享」選這個 App，網址會直接送進來解析。
 */
public class MainActivity extends Activity {
    static final String TAG = "ZMSBilibili";
    static final String ORIGIN = "https://appassets.androidplatform.net";
    static final Pattern RANGE = Pattern.compile("bytes=(\\d*)-(\\d*)");
    static final int REQ_FILES = 11;

    WebView web;
    Bridge bridge;
    Bili bili;
    String pendingShare;
    boolean pageReady;
    long lastBack = 0;
    ValueCallback<Uri[]> fileCb;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        web = new WebView(this);
        web.setBackgroundColor(0xFF0B2447);
        setContentView(web);
        WebView.setWebContentsDebuggingEnabled(BuildFlags.DEBUG);   // python android/build.py debug 才開（chrome://inspect）

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);   // 語音教學一句接一句自動播放
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setSupportZoom(false);
        s.setTextZoom(100);   // 不跟著系統字型大小放大，工具列才不會擠在一起
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setUserAgentString(s.getUserAgentString() + " ZMSBilibiliAndroid/" + Bridge.version(this));

        bili = new Bili(this);
        bridge = new Bridge(this, bili);
        web.addJavascriptInterface(bridge, "ZMSAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (!ORIGIN.equals(u.getScheme() + "://" + u.getHost())) return null;
                String p = u.getPath() == null ? "/" : u.getPath();
                if (p.equals("/__bili/req")) return proxy(u.getQueryParameter("u"), u.getQueryParameter("ref"));
                if (p.equals("/__bili/file")) return file(u.getQueryParameter("p"), req.getRequestHeaders());
                return serve(p, req.getRequestHeaders());
            }

            @Override
            public void onPageFinished(WebView v, String url) { pageReady = true; deliverShare(); }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (ORIGIN.equals(u.getScheme() + "://" + u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) { }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                Log.d(TAG, m.message() + " @" + m.sourceId() + ":" + m.lineNumber());
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView v, String url, String msg, final JsResult r) {
                new AlertDialog.Builder(MainActivity.this).setMessage(msg)
                        .setPositiveButton("確定", (d, w) -> r.confirm())
                        .setNegativeButton("取消", (d, w) -> r.cancel())
                        .setOnCancelListener(d -> r.cancel()).show();
                return true;
            }

            @Override
            public boolean onJsAlert(WebView v, String url, String msg, final JsResult r) {
                new AlertDialog.Builder(MainActivity.this).setMessage(msg)
                        .setPositiveButton("確定", (d, w) -> r.confirm())
                        .setOnCancelListener(d -> r.confirm()).show();
                return true;
            }

            // 匯入文章、還原線上資料備份：開手機的檔案選擇器
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                String[] types = p.getAcceptTypes();
                String accept = types != null && types.length > 0 ? String.join(",", types) : "";
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                java.util.List<String> m = new java.util.ArrayList<>();
                if (accept.contains("srt")) { m.add("application/x-subrip"); m.add("text/plain"); m.add("application/octet-stream"); }
                if (accept.contains("json")) m.add("application/json");
                if (accept.contains("image")) m.add("image/*");
                if (accept.contains("audio")) m.add("audio/*");
                if (accept.contains("video")) m.add("video/*");
                i.setType("*/*");
                if (!m.isEmpty()) i.putExtra(Intent.EXTRA_MIME_TYPES, m.toArray(new String[0]));
                try { startActivityForResult(i, REQ_FILES); } catch (Exception e) { fileCb = null; return false; }
                return true;
            }

            // 不需要鏡頭、麥克風
            @Override
            public void onPermissionRequest(final PermissionRequest r) { runOnUiThread(r::deny); }
        });

        web.loadUrl(ORIGIN + "/index.html");
        takeShare(getIntent());
    }

    @Override
    protected void onNewIntent(Intent i) { super.onNewIntent(i); takeShare(i); }

    /** B 站 App「分享」送來的文字：取出網址 */
    void takeShare(Intent i) {
        if (i == null || !Intent.ACTION_SEND.equals(i.getAction())) return;
        String t = i.getStringExtra(Intent.EXTRA_TEXT);
        if (t == null) return;
        Matcher m = Pattern.compile("https?://\\S+").matcher(t);
        pendingShare = m.find() ? m.group() : t.trim();
        deliverShare();
    }
    void deliverShare() {
        if (pendingShare == null || !pageReady) return;
        String q = org.json.JSONObject.quote(pendingShare);
        pendingShare = null;
        js("(function f(n){if(window.App&&App.fromBrowser&&document.querySelector('#tabs button')){App.fromBrowser(" + q + ")}else if(n<60)setTimeout(function(){f(n+1)},300)})(0)");
    }

    /** 下載中不要讓螢幕關掉（關掉後網路可能被系統暫停）；下載都結束就恢復 */
    final android.os.Handler ui = new android.os.Handler(android.os.Looper.getMainLooper());
    void keepAwake(boolean on) {
        runOnUiThread(() -> {
            if (on) getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            ui.removeCallbacksAndMessages("awake");
            ui.postAtTime(() -> {
                boolean busy;
                synchronized (bili) { busy = !bili.dls.isEmpty(); }
                if (busy) keepAwake(false); else getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }, "awake", android.os.SystemClock.uptimeMillis() + 20000);
        });
    }

    /** B 站官方登入網頁：登入成功（拿到 SESSDATA）自動關閉，把 Cookie 收進 App */
    android.app.Dialog loginDlg;
    void showLogin() {
        if (loginDlg != null) return;
        final android.app.Dialog d = new android.app.Dialog(this, android.R.style.Theme_Material_Light_NoActionBar);
        android.widget.LinearLayout box = new android.widget.LinearLayout(this);
        box.setOrientation(android.widget.LinearLayout.VERTICAL);
        android.widget.LinearLayout bar = new android.widget.LinearLayout(this);
        bar.setBackgroundColor(0xFF0B2447);
        bar.setPadding(24, 12, 24, 12);
        android.widget.TextView title = new android.widget.TextView(this);
        title.setText("登入 B 站（登入後自動回到 App）");
        title.setTextColor(0xFFFFFFFF);
        title.setTextSize(16);
        bar.addView(title, new android.widget.LinearLayout.LayoutParams(0, -2, 1));
        android.widget.Button done = new android.widget.Button(this);
        done.setText("完成");
        bar.addView(done);
        box.addView(bar, new android.widget.LinearLayout.LayoutParams(-1, -2));
        final WebView w = new WebView(this);
        WebSettings ws = w.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(w, true);
        w.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView v, String url) {
                String ck = android.webkit.CookieManager.getInstance().getCookie("https://www.bilibili.com");
                if (ck != null && ck.contains("SESSDATA=")) d.dismiss();
            }
        });
        box.addView(w, new android.widget.LinearLayout.LayoutParams(-1, 0, 1));
        d.setContentView(box);
        done.setOnClickListener(v -> d.dismiss());
        d.setOnDismissListener(x -> {
            android.webkit.CookieManager.getInstance().flush();
            bili.mergeWebCookies();
            w.destroy();
            loginDlg = null;
            js("window.__zmsLoginDone&&window.__zmsLoginDone()");
        });
        loginDlg = d;
        d.show();
        w.loadUrl("https://passport.bilibili.com/h5-app/passport/login?gourl=" + Uri.encode("https://m.bilibili.com/"));
    }

    /** 代為連 B 站：狀態放在 X-Bili-Status（WebView 不接受 3xx 狀態碼），最後的網址放在 X-Bili-Url（短網址轉址後） */
    WebResourceResponse proxy(String url, String ref) {
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-store");
        if (url == null || !url.startsWith("https://")) {
            h.put("X-Bili-Status", "0");
            return new WebResourceResponse("text/plain", "utf-8", 200, "OK", h, new java.io.ByteArrayInputStream("只能連 https 網址".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        }
        Bili.Resp r = bili.request(url, ref);
        h.put("X-Bili-Status", String.valueOf(r.status));
        h.put("X-Bili-Url", r.url);
        String type = r.type, cs = null;
        int i = type.toLowerCase().indexOf("charset=");
        if (i >= 0) { cs = type.substring(i + 8).trim(); type = type.substring(0, type.indexOf(';') > 0 ? type.indexOf(';') : type.length()).trim(); }
        return new WebResourceResponse(type, cs, 200, "OK", h, new java.io.ByteArrayInputStream(r.data));
    }

    /** 下載好的檔案（影片、封面）：支援 Range，影片才能拖曳時間軸 */
    WebResourceResponse file(String rel, Map<String, String> reqHeaders) {
        try {
            Uri u = rel == null ? null : bili.find(rel);
            if (u == null) return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, null);
            long len = bili.length(u);
            String m = Bili.mime(rel);
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "no-store");
            h.put("Accept-Ranges", "bytes");
            String range = null;
            if (reqHeaders != null) for (Map.Entry<String, String> e : reqHeaders.entrySet()) if ("range".equalsIgnoreCase(e.getKey())) range = e.getValue();
            if (range != null) {
                Matcher rm = RANGE.matcher(range);
                if (rm.find()) {
                    long start = rm.group(1).isEmpty() ? 0 : Long.parseLong(rm.group(1));
                    long end = rm.group(2).isEmpty() ? len - 1 : Math.min(len - 1, Long.parseLong(rm.group(2)));
                    h.put("Content-Range", "bytes " + start + "-" + end + "/" + len);
                    h.put("Content-Length", String.valueOf(end - start + 1));
                    return new WebResourceResponse(m, null, 206, "Partial Content", h, new Limited(bili.read(u, start), end - start + 1));
                }
            }
            h.put("Content-Length", String.valueOf(len));
            return new WebResourceResponse(m, null, 200, "OK", h, bili.read(u, 0));
        } catch (Exception e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, null);
        }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req != REQ_FILES) { super.onActivityResult(req, res, data); return; }
        Uri[] out = null;
        if (res == RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null) {
                out = new Uri[clip.getItemCount()];
                for (int i = 0; i < out.length; i++) out[i] = clip.getItemAt(i).getUri();
            } else if (data.getData() != null) out = new Uri[] { data.getData() };
        }
        if (fileCb != null) fileCb.onReceiveValue(out);
        fileCb = null;
    }

    /** 回傳 assets/web 裡的檔案（聲音、影片支援 Range） */
    WebResourceResponse serve(String path, Map<String, String> reqHeaders) {
        try {
            if (path == null || path.isEmpty()) path = "/";
            if (path.endsWith("/")) path += "index.html";
            String asset = "web" + Uri.decode(path);
            String m = mime(path);
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "no-store");
            h.put("Access-Control-Allow-Origin", ORIGIN);
            String range = null;
            if (reqHeaders != null) for (Map.Entry<String, String> e : reqHeaders.entrySet()) if ("range".equalsIgnoreCase(e.getKey())) range = e.getValue();
            if (m.startsWith("audio/") || m.startsWith("video/")) {
                AssetFileDescriptor fd = getAssets().openFd(asset);   // 以不壓縮方式打包，才能取得長度
                long len = fd.getLength();
                fd.close();
                h.put("Accept-Ranges", "bytes");
                if (range != null) {
                    Matcher rm = RANGE.matcher(range);
                    if (rm.find()) {
                        long start = rm.group(1).isEmpty() ? 0 : Long.parseLong(rm.group(1));
                        long end = rm.group(2).isEmpty() ? len - 1 : Math.min(len - 1, Long.parseLong(rm.group(2)));
                        InputStream in = getAssets().open(asset);
                        long skipped = 0;
                        while (skipped < start) { long k = in.skip(start - skipped); if (k <= 0) break; skipped += k; }
                        h.put("Content-Range", "bytes " + start + "-" + end + "/" + len);
                        h.put("Content-Length", String.valueOf(end - start + 1));
                        return new WebResourceResponse(m, null, 206, "Partial Content", h, new Limited(in, end - start + 1));
                    }
                }
                h.put("Content-Length", String.valueOf(len));
                return new WebResourceResponse(m, null, 200, "OK", h, getAssets().open(asset));
            }
            InputStream in = getAssets().open(asset);
            return new WebResourceResponse(m, m.startsWith("text") || m.endsWith("json") ? "utf-8" : null, 200, "OK", h, in);
        } catch (Exception e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, null);
        }
    }

    /** 只讀固定長度的串流（Range 用） */
    static final class Limited extends java.io.FilterInputStream {
        long left;
        Limited(InputStream in, long n) { super(in); left = n; }
        @Override public int read() throws java.io.IOException { if (left <= 0) return -1; int c = super.read(); if (c >= 0) left--; return c; }
        @Override public int read(byte[] b, int off, int len) throws java.io.IOException {
            if (left <= 0) return -1;
            int n = super.read(b, off, (int) Math.min(len, left));
            if (n > 0) left -= n;
            return n;
        }
    }

    static String mime(String p) {
        p = p.toLowerCase();
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript";
        if (p.endsWith(".pdf")) return "application/pdf";
        if (p.endsWith(".py") || p.endsWith(".txt")) return "text/plain";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json") || p.endsWith(".webmanifest")) return "application/json";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".webp")) return "image/webp";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".mp3")) return "audio/mpeg";
        if (p.endsWith(".m4a")) return "audio/mp4";
        if (p.endsWith(".mp4")) return "video/mp4";
        if (p.endsWith(".ttf")) return "font/ttf";
        if (p.endsWith(".wasm")) return "application/wasm";
        return "application/octet-stream";
    }

    /** 返回鍵：先關教學、對話框、全螢幕、停止執行（網頁的 __zmsBack），都沒有就按兩次離開 */
    @Override
    public void onBackPressed() {
        web.evaluateJavascript("(function(){try{return !!(window.__zmsBack&&window.__zmsBack())}catch(e){return false}})()", v -> {
            if ("true".equals(v)) return;
            long now = System.currentTimeMillis();
            if (now - lastBack < 2000) { finish(); return; }
            lastBack = now;
            Toast.makeText(this, "再按一次返回鍵離開", Toast.LENGTH_SHORT).show();
        });
    }

    void js(final String code) {
        runOnUiThread(() -> { if (web != null) web.evaluateJavascript(code, null); });
    }

    @Override
    protected void onPause() { super.onPause(); web.onPause(); }

    @Override
    protected void onStop() { super.onStop(); web.evaluateJavascript("window.__zmsPause&&window.__zmsPause()", null); }

    @Override
    protected void onResume() { super.onResume(); web.onResume(); }

    @Override
    protected void onDestroy() {
        bridge.shutdown();
        web.removeJavascriptInterface("ZMSAndroid");
        web.loadUrl("about:blank");
        web.destroy();
        web = null;
        super.onDestroy();
    }
}
