package com.achir.zmsbilibili;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.GZIPInputStream;
import java.util.zip.Inflater;
import java.util.zip.InflaterInputStream;

/**
 * B 站連線（網頁不能直接連，由 App 代為連線）：
 * - Cookie：自己保存（buvid3、登入的 SESSDATA…），存在 App 的私人設定，不會給其他 App。
 * - 存檔：手機的「下載/資料助秘bilibili下載/…」（Android 10 以上用 MediaStore，不需要儲存權限）；
 *   舊手機存到 App 自己的資料夾。相對路徑 → 實際檔案的對照記在設定裡。
 * - 下載：背景執行緒下載影音合一 MP4，網頁每秒查詢進度。
 */
final class Bili {
    static final String UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    static final String ROOT_DIR = "資料助秘bilibili下載";
    final Context c;
    final SharedPreferences prefs, files;
    final Map<String, String> jar = new LinkedHashMap<>();
    final Map<String, Dl> dls = new HashMap<>();

    static final class Dl {
        volatile String state = "running", error = "";
        volatile long done, total;
        final AtomicBoolean stop = new AtomicBoolean();
    }

    Bili(Context c) {
        this.c = c;
        prefs = c.getSharedPreferences("bili", Context.MODE_PRIVATE);
        files = c.getSharedPreferences("files", Context.MODE_PRIVATE);
        parseCookies(prefs.getString("cookie", ""));
    }

    // ================================================================ Cookie
    synchronized String cookies() {
        StringBuilder b = new StringBuilder();
        for (Map.Entry<String, String> e : jar.entrySet()) { if (b.length() > 0) b.append("; "); b.append(e.getKey()).append('=').append(e.getValue()); }
        return b.toString();
    }
    synchronized void setCookies(String text) { jar.clear(); parseCookies(text); save(); }
    synchronized void parseCookies(String text) {
        if (text == null) return;
        for (String part : text.split(";")) {
            int i = part.indexOf('=');
            if (i <= 0) continue;
            String k = part.substring(0, i).trim(), v = part.substring(i + 1).trim();
            if (!k.isEmpty()) jar.put(k, v);
        }
    }
    synchronized void save() { prefs.edit().putString("cookie", cookies()).apply(); }
    synchronized void takeSetCookie(List<String> headers) {
        if (headers == null) return;
        boolean changed = false;
        for (String h : headers) {
            String first = h.split(";", 2)[0];
            int i = first.indexOf('=');
            if (i <= 0) continue;
            String k = first.substring(0, i).trim(), v = first.substring(i + 1).trim();
            String low = h.toLowerCase();
            if (v.isEmpty() || v.equals("deleted") || low.contains("max-age=0") || low.contains("expires=thu, 01 jan 1970")) jar.remove(k);
            else jar.put(k, v);
            changed = true;
        }
        if (changed) save();
    }
    /** B 站登入網頁（WebView）登入後的 Cookie 併進來 */
    void mergeWebCookies() {
        String s = android.webkit.CookieManager.getInstance().getCookie("https://www.bilibili.com");
        if (s != null && !s.isEmpty()) { synchronized (this) { parseCookies(s); save(); } }
    }

    // ================================================================ 連線
    static boolean biliHost(String host) {
        host = host == null ? "" : host.toLowerCase();
        return host.equals("bilibili.com") || host.endsWith(".bilibili.com") || host.equals("b23.tv") || host.endsWith(".b23.tv") || host.endsWith("bili2233.cn");
    }

    HttpURLConnection open(String url, String referer) throws Exception {
        String cur = url;
        for (int hop = 0; hop < 6; hop++) {
            URL u = new URL(cur);
            if (!"https".equals(u.getProtocol())) u = new URL("https" + cur.substring(cur.indexOf(':')));
            HttpURLConnection h = (HttpURLConnection) u.openConnection();
            h.setInstanceFollowRedirects(false);
            h.setConnectTimeout(15000);
            h.setReadTimeout(30000);
            h.setRequestProperty("User-Agent", UA);
            h.setRequestProperty("Referer", referer == null || referer.isEmpty() ? "https://www.bilibili.com/" : referer);
            h.setRequestProperty("Origin", "https://www.bilibili.com");
            h.setRequestProperty("Accept-Language", "zh-TW,zh;q=0.9");
            h.setRequestProperty("Accept-Encoding", "gzip");
            if (biliHost(u.getHost())) { String ck = cookies(); if (!ck.isEmpty()) h.setRequestProperty("Cookie", ck); }
            int code = h.getResponseCode();
            if (biliHost(u.getHost())) takeSetCookie(h.getHeaderFields().get("Set-Cookie"));
            if (code >= 300 && code < 400 && h.getHeaderField("Location") != null) {
                cur = new URL(u, h.getHeaderField("Location")).toString();
                h.disconnect();
                continue;
            }
            return h;
        }
        throw new Exception("轉址太多次");
    }

    static InputStream body(HttpURLConnection h) throws Exception {
        InputStream in = h.getResponseCode() >= 400 ? h.getErrorStream() : h.getInputStream();
        if (in == null) return new java.io.ByteArrayInputStream(new byte[0]);
        String enc = String.valueOf(h.getContentEncoding()).toLowerCase();
        if (enc.contains("gzip")) return new GZIPInputStream(in);
        if (enc.contains("deflate")) return new InflaterInputStream(in, new Inflater(true));   // 彈幕 list.so 是 raw deflate
        return in;
    }

    static final class Resp { int status; String url, type; byte[] data; }

    /** 一般請求（網頁的 /__bili/req）：回傳狀態、最後網址、內容 */
    Resp request(String url, String ref) {
        Resp r = new Resp();
        r.url = url;
        try {
            HttpURLConnection h = open(url, ref);
            r.status = h.getResponseCode();
            r.url = h.getURL().toString();
            r.type = h.getContentType() == null ? "application/octet-stream" : h.getContentType();
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            try (InputStream in = body(h)) { byte[] b = new byte[65536]; int n; while ((n = in.read(b)) > 0) o.write(b, 0, n); }
            r.data = o.toByteArray();
            h.disconnect();
        } catch (Exception e) {
            r.status = 0;
            r.type = "text/plain; charset=utf-8";
            r.data = String.valueOf(e.getMessage()).getBytes(java.nio.charset.StandardCharsets.UTF_8);
        }
        return r;
    }

    // ================================================================ 存檔
    static String clean(String rel) {
        rel = rel.replace('\\', '/');
        StringBuilder b = new StringBuilder();
        for (String p : rel.split("/")) {
            p = p.replaceAll("[:*?\"<>|\\x00-\\x1f]", "_").trim();
            if (p.isEmpty() || p.equals(".") || p.equals("..")) continue;
            if (b.length() > 0) b.append('/');
            b.append(p);
        }
        return b.length() == 0 ? "未命名" : b.toString();
    }

    static String mime(String name) {
        String n = name.toLowerCase();
        if (n.endsWith(".mp4")) return "video/mp4";
        if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".srt") || n.endsWith(".ass")) return "text/plain";
        if (n.endsWith(".xml")) return "text/xml";
        if (n.endsWith(".mp3")) return "audio/mpeg";
        if (n.endsWith(".m4a")) return "audio/mp4";
        if (n.endsWith(".webm")) return "video/webm";
        if (n.endsWith(".mov")) return "video/quicktime";
        return "application/octet-stream";
    }

    static final class Out { OutputStream out; Uri uri; File file; String rel; }

    /** 開一個新檔（同名的舊檔先刪掉） */
    Out create(String rel) throws Exception {
        rel = clean(rel);
        delete(rel);
        Out o = new Out();
        o.rel = rel;
        int slash = rel.lastIndexOf('/');
        String dir = slash >= 0 ? rel.substring(0, slash) : "", name = slash >= 0 ? rel.substring(slash + 1) : rel;
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            v.put(MediaStore.MediaColumns.MIME_TYPE, mime(name));
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + ROOT_DIR + (dir.isEmpty() ? "" : "/" + dir));
            v.put(MediaStore.MediaColumns.IS_PENDING, 1);
            ContentResolver cr = c.getContentResolver();
            o.uri = cr.insert(MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), v);
            if (o.uri == null) throw new Exception("無法在「下載」資料夾建立檔案");
            o.out = cr.openOutputStream(o.uri, "w");
        } else {
            o.file = new File(new File(c.getExternalFilesDir(null), ROOT_DIR), rel);
            o.file.getParentFile().mkdirs();
            o.out = new FileOutputStream(o.file);
        }
        return o;
    }

    void finish(Out o) throws Exception {
        o.out.close();
        if (o.uri != null) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.IS_PENDING, 0);
            c.getContentResolver().update(o.uri, v, null, null);
            files.edit().putString(o.rel, o.uri.toString()).apply();
        } else files.edit().putString(o.rel, Uri.fromFile(o.file).toString()).apply();
    }

    void abort(Out o) {
        try { o.out.close(); } catch (Exception ignored) { }
        try { if (o.uri != null) c.getContentResolver().delete(o.uri, null, null); else if (o.file != null) o.file.delete(); } catch (Exception ignored) { }
    }

    String displayPath(String rel) { return (Build.VERSION.SDK_INT >= 29 ? "下載/" : "App 資料夾/") + ROOT_DIR + "/" + clean(rel); }

    Uri find(String rel) {
        String s = files.getString(clean(rel), null);
        return s == null ? null : Uri.parse(s);
    }

    void delete(String rel) {
        Uri u = find(rel);
        if (u == null) return;
        try {
            if ("file".equals(u.getScheme())) new File(u.getPath()).delete();
            else c.getContentResolver().delete(u, null, null);
        } catch (Exception ignored) { }
        files.edit().remove(clean(rel)).apply();
    }

    /** 讀檔（播放用）：長度與從某個位置開始的串流 */
    long length(Uri u) throws Exception {
        if ("file".equals(u.getScheme())) return new File(u.getPath()).length();
        try (ParcelFileDescriptor fd = c.getContentResolver().openFileDescriptor(u, "r")) { return fd.getStatSize(); }
    }
    InputStream read(Uri u, long start) throws Exception {
        FileInputStream in;
        if ("file".equals(u.getScheme())) in = new FileInputStream(new File(u.getPath()));
        else in = new ParcelFileDescriptor.AutoCloseInputStream(c.getContentResolver().openFileDescriptor(u, "r"));
        if (start > 0) in.getChannel().position(start);
        return in;
    }
    /** 檔案還在嗎（使用者可能在檔案管理員刪掉了） */
    boolean exists(Uri u) {
        if ("file".equals(u.getScheme())) return new File(u.getPath()).exists();
        try (Cursor cur = c.getContentResolver().query(u, new String[] { MediaStore.MediaColumns._ID }, null, null, null)) { return cur != null && cur.moveToFirst(); }
        catch (Exception e) { return false; }
    }

    // ================================================================ 下載
    synchronized void start(final String id, String urlsJson, final String rel) throws Exception {
        final JSONArray arr = new JSONArray(urlsJson);
        final Dl d = new Dl();
        dls.put(id, d);
        new Thread(() -> {
            Exception last = null;
            for (int i = 0; i < arr.length() && !d.stop.get(); i++) {
                Out o = null;
                try {
                    HttpURLConnection h = open(arr.getString(i), "https://www.bilibili.com/");
                    int code = h.getResponseCode();
                    if (code != 200) { h.disconnect(); throw new Exception("B 站回應 HTTP " + code); }
                    d.total = h.getContentLengthLong();
                    d.done = 0;
                    o = create(rel);
                    try (InputStream in = h.getInputStream()) {
                        byte[] b = new byte[256 * 1024];
                        int n;
                        while ((n = in.read(b)) > 0) {
                            if (d.stop.get()) throw new InterruptedException();
                            o.out.write(b, 0, n);
                            d.done += n;
                        }
                    }
                    h.disconnect();
                    if (d.total > 0 && d.done < d.total) throw new Exception("下載不完整（網路中斷）");
                    finish(o);
                    d.total = d.done;
                    d.state = "done";
                    return;
                } catch (InterruptedException e) {
                    if (o != null) abort(o);
                    d.state = "stopped";
                    return;
                } catch (Exception e) {
                    if (o != null) abort(o);
                    last = e;
                }
            }
            if (d.stop.get()) { d.state = "stopped"; return; }
            d.error = last == null ? "沒有可以下載的網址" : String.valueOf(last.getMessage());
            d.state = "failed";
        }, "dl-" + id).start();
    }

    synchronized String state(String id) {
        Dl d = dls.get(id);
        JSONObject o = new JSONObject();
        try {
            if (d == null) { o.put("state", "failed"); o.put("error", "下載已中斷，請重試"); return o.toString(); }
            o.put("state", d.state); o.put("done", d.done); o.put("total", d.total); o.put("error", d.error);
            if (!"running".equals(d.state)) dls.remove(id);
        } catch (Exception ignored) { }
        return o.toString();
    }

    synchronized void stop(String id) { Dl d = dls.get(id); if (d != null) d.stop.set(true); }

    synchronized void stopAll() { for (Dl d : dls.values()) d.stop.set(true); }
}
