package com.achir.zmsbilibili;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.util.Base64;
import android.webkit.JavascriptInterface;

import org.json.JSONObject;

import java.util.HashMap;
import java.util.Map;

/**
 * 網頁呼叫的 Android 功能（window.ZMSAndroid）：B 站 Cookie、存檔（分段傳進來）、下載、開檔、B 站登入、開網址、版本資訊。
 * JavaScript 介面在背景執行緒執行；回傳值一律是 JSON 字串。
 */
final class Bridge {
    final MainActivity a;
    final Bili bili;
    final Map<String, Bili.Out> saves = new HashMap<>();

    Bridge(MainActivity a, Bili bili) { this.a = a; this.bili = bili; }

    static String ok(Object... kv) {
        JSONObject o = new JSONObject();
        try { o.put("status", "ok"); for (int i = 0; i + 1 < kv.length; i += 2) o.put((String) kv[i], kv[i + 1]); } catch (Exception ignored) { }
        return o.toString();
    }
    static String err(Exception e) {
        JSONObject o = new JSONObject();
        try { o.put("status", "error"); o.put("message", String.valueOf(e.getMessage())); } catch (Exception ignored) { }
        return o.toString();
    }

    static String version(Context c) {
        try { return c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName; } catch (Exception e) { return "0"; }
    }

    @JavascriptInterface
    public String getVersion() { return version(a); }

    @JavascriptInterface
    public String appInfo() { return ok("name", a.getString(R.string.app_name), "version", version(a), "platform", "android", "sdk", Build.VERSION.SDK_INT, "model", Build.MODEL); }

    void shutdown() { bili.stopAll(); }

    // ---- B 站 Cookie ----
    @JavascriptInterface
    public String getCookies() { return bili.cookies(); }

    @JavascriptInterface
    public String setCookies(String text) {
        bili.setCookies(text);
        if (text == null || text.isEmpty()) a.runOnUiThread(() -> android.webkit.CookieManager.getInstance().removeAllCookies(null));
        return ok();
    }

    /** 開 B 站官方登入網頁（簡訊驗證碼或密碼），關掉時把 Cookie 收進來 */
    @JavascriptInterface
    public void biliLogin() { a.runOnUiThread(a::showLogin); }

    // ---- 存檔到「下載/資料助秘bilibili下載/相對路徑」：fileBegin → fileChunk（base64，多次）→ fileEnd ----
    @JavascriptInterface
    public String fileBegin(String rel, String mime) {
        try {
            Bili.Out o = bili.create(rel);
            String id = String.valueOf(System.nanoTime());
            synchronized (saves) { saves.put(id, o); }
            return ok("id", id);
        } catch (Exception e) { return err(e); }
    }

    @JavascriptInterface
    public String fileChunk(String id, String b64) {
        Bili.Out o;
        synchronized (saves) { o = saves.get(id); }
        if (o == null) return err(new Exception("存檔已中斷"));
        try { o.out.write(Base64.decode(b64, Base64.DEFAULT)); return ok(); } catch (Exception e) { bili.abort(o); return err(e); }
    }

    @JavascriptInterface
    public String fileEnd(String id) {
        Bili.Out o;
        synchronized (saves) { o = saves.remove(id); }
        if (o == null) return err(new Exception("存檔已中斷"));
        try { bili.finish(o); return ok("path", bili.displayPath(o.rel)); } catch (Exception e) { return err(e); }
    }

    @JavascriptInterface
    public void fileDelete(String rel) { bili.delete(rel); }

    /** 用手機裡其他 App 開（影片播放器、分享…） */
    @JavascriptInterface
    public String fileOpen(String rel) {
        Uri u = bili.find(rel);
        if (u == null || !bili.exists(u)) return err(new Exception("找不到這個檔案（可能已被刪除）"));
        if ("file".equals(u.getScheme())) return err(new Exception("這支手機的 Android 版本較舊，請在 App 裡播放"));
        final Intent i = new Intent(Intent.ACTION_VIEW).setDataAndType(u, Bili.mime(rel)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        a.runOnUiThread(() -> { try { a.startActivity(Intent.createChooser(i, "用哪個 App 開啟").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)); } catch (Exception ignored) { } });
        return ok();
    }

    // ---- 下載（影音合一 MP4）----
    @JavascriptInterface
    public String dlStart(String id, String urlsJson, String rel) {
        try { bili.start(id, urlsJson, rel); a.keepAwake(true); return ok(); } catch (Exception e) { return err(e); }
    }

    @JavascriptInterface
    public String dlState(String id) { return bili.state(id); }

    @JavascriptInterface
    public void dlStop(String id) { bili.stop(id); }

    // ---- 匯出的備份、學習清單：存到「下載/資料助秘bilibili下載」並開分享選單（網頁的 P.saveBlob 用）----
    @JavascriptInterface
    public String saveBegin(String name, String mime) { return fileBegin(name, mime); }

    @JavascriptInterface
    public String saveChunk(String id, String b64) { return fileChunk(id, b64); }

    @JavascriptInterface
    public String saveEnd(String id) {
        Bili.Out o;
        synchronized (saves) { o = saves.remove(id); }
        if (o == null) return err(new Exception("存檔已中斷"));
        try {
            bili.finish(o);
            if (o.uri != null) {
                final Intent send = new Intent(Intent.ACTION_SEND).setType(Bili.mime(o.rel)).putExtra(Intent.EXTRA_STREAM, o.uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                a.runOnUiThread(() -> { try { a.startActivity(Intent.createChooser(send, "分享檔案").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)); } catch (Exception ignored) { } });
            }
            return ok("path", bili.displayPath(o.rel));
        } catch (Exception e) { return err(e); }
    }

    /** 只允許開啟 https 網址（使用說明、GitHub 下載新版、B 站原網頁） */
    @JavascriptInterface
    public boolean openUrl(String url) {
        if (!(url.startsWith("https://") || url.startsWith("http://"))) return false;
        try { a.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return true; } catch (Exception e) { return false; }
    }
}
