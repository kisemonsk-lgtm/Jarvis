package com.jarvis.assistente;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.net.Uri;
import android.os.Bundle;
import android.provider.AlarmClock;
import android.provider.MediaStore;
import android.provider.Settings;
import android.speech.RecognizerIntent;
import android.speech.tts.TextToSpeech;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public class MainActivity extends Activity {
    private static final int REQ_VOICE = 42;
    private WebView web;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private String pendingListen = null;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().setStatusBarColor(0xff070b12);
        getWindow().setNavigationBarColor(0xff0d1420);
        web = new WebView(this);
        web.setBackgroundColor(0xff070b12);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                String u = r.getUrl().toString();
                if (u.startsWith("file:")) return false;
                openUrl(u);
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "AndroidJarvis");
        setContentView(web);
        web.loadUrl("file:///android_asset/www/index.html");

        tts = new TextToSpeech(this, st -> {
            if (st == TextToSpeech.SUCCESS) {
                tts.setLanguage(new Locale("pt", "BR"));
                ttsReady = true;
            }
        });
    }

    @Override
    protected void onDestroy() {
        if (tts != null) tts.shutdown();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        moveTaskToBack(true);
    }

    private void reply(String id, String value) {
        final String js = "window.__nb(" + JSONObject.quote(id) + "," + JSONObject.quote(value == null ? "" : value) + ")";
        runOnUiThread(() -> web.evaluateJavascript(js, null));
    }

    private void openUrl(String u) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(u));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception e) {
            runOnUiThread(() -> Toast.makeText(this, "Não consegui abrir: " + u, Toast.LENGTH_SHORT).show());
        }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_VOICE && pendingListen != null) {
            String text = "";
            if (res == RESULT_OK && data != null) {
                ArrayList<String> r = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
                if (r != null && !r.isEmpty()) text = r.get(0);
            }
            String id = pendingListen;
            pendingListen = null;
            reply(id, text);
        }
    }

    private static String norm(String s) {
        if (s == null) return "";
        String n = Normalizer.normalize(s, Normalizer.Form.NFD).replaceAll("\\p{M}", "");
        return n.toLowerCase(Locale.ROOT).trim();
    }

    private static final Map<String, String> PKG = new HashMap<>();
    static {
        PKG.put("whatsapp", "com.whatsapp");
        PKG.put("whatsapp business", "com.whatsapp.w4b");
        PKG.put("youtube", "com.google.android.youtube");
        PKG.put("instagram", "com.instagram.android");
        PKG.put("spotify", "com.spotify.music");
        PKG.put("chrome", "com.android.chrome");
        PKG.put("gmail", "com.google.android.gm");
        PKG.put("maps", "com.google.android.apps.maps");
        PKG.put("google maps", "com.google.android.apps.maps");
        PKG.put("tiktok", "com.zhiliaoapp.musically");
        PKG.put("facebook", "com.facebook.katana");
        PKG.put("telegram", "org.telegram.messenger");
        PKG.put("roblox", "com.roblox.client");
        PKG.put("minecraft", "com.mojang.minecraftpe");
        PKG.put("netflix", "com.netflix.mediaclient");
        PKG.put("claude", "com.anthropic.claude");
    }

    private String openApp(String nome) {
        String k = norm(nome);
        try {
            if (k.contains("camera")) { startActivity(new Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA)); return "Câmera aberta."; }
            if (k.contains("configura") || k.equals("ajustes")) { startActivity(new Intent(Settings.ACTION_SETTINGS)); return "Configurações abertas."; }
            if (k.contains("wi-fi") || k.contains("wifi")) { startActivity(new Intent(Settings.ACTION_WIFI_SETTINGS)); return "Wi-Fi aberto."; }
        } catch (Exception ignored) {}
        PackageManager pm = getPackageManager();
        String pkg = PKG.get(k);
        if (pkg != null) {
            Intent i = pm.getLaunchIntentForPackage(pkg);
            if (i != null) { startActivity(i); return "Abri " + nome + "."; }
        }
        Intent main = new Intent(Intent.ACTION_MAIN);
        main.addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> apps = pm.queryIntentActivities(main, 0);
        ResolveInfo best = null;
        for (ResolveInfo ri : apps) {
            String label = norm(String.valueOf(ri.loadLabel(pm)));
            if (label.equals(k)) { best = ri; break; }
            if (best == null && (label.startsWith(k) || label.contains(k))) best = ri;
        }
        if (best != null) {
            Intent i = pm.getLaunchIntentForPackage(best.activityInfo.packageName);
            if (i != null) { startActivity(i); return "Abri " + best.loadLabel(pm) + "."; }
        }
        return "Não encontrei o app \"" + nome + "\" no celular.";
    }

    private String tool(String name, JSONObject a) {
        try {
            switch (name) {
                case "abrir_app":
                    return openApp(a.optString("nome"));
                case "ligar": {
                    Intent i = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + a.optString("numero").replaceAll("[^0-9+]", "")));
                    startActivity(i);
                    return "Discador aberto com o número; o usuário só precisa tocar em ligar.";
                }
                case "alarme": {
                    Intent i = new Intent(AlarmClock.ACTION_SET_ALARM);
                    i.putExtra(AlarmClock.EXTRA_HOUR, a.optInt("hora"));
                    i.putExtra(AlarmClock.EXTRA_MINUTES, a.optInt("minuto"));
                    i.putExtra(AlarmClock.EXTRA_MESSAGE, a.optString("texto", "Jarvis"));
                    i.putExtra(AlarmClock.EXTRA_SKIP_UI, true);
                    startActivity(i);
                    return String.format(Locale.ROOT, "Alarme criado para %02d:%02d.", a.optInt("hora"), a.optInt("minuto"));
                }
                case "timer": {
                    Intent i = new Intent(AlarmClock.ACTION_SET_TIMER);
                    i.putExtra(AlarmClock.EXTRA_LENGTH, Math.max(1, a.optInt("segundos")));
                    i.putExtra(AlarmClock.EXTRA_MESSAGE, a.optString("texto", "Jarvis"));
                    i.putExtra(AlarmClock.EXTRA_SKIP_UI, true);
                    startActivity(i);
                    return "Timer criado.";
                }
                case "lanterna": {
                    CameraManager cm = (CameraManager) getSystemService(Context.CAMERA_SERVICE);
                    for (String cid : cm.getCameraIdList()) {
                        Boolean fl = cm.getCameraCharacteristics(cid).get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                        if (fl != null && fl) { cm.setTorchMode(cid, a.optBoolean("ligar")); return a.optBoolean("ligar") ? "Lanterna ligada." : "Lanterna desligada."; }
                    }
                    return "Este celular não tem lanterna.";
                }
            }
        } catch (ActivityNotFoundException e) {
            return "Nenhum app do celular faz isso.";
        } catch (Exception e) {
            return "Erro: " + e.getMessage();
        }
        return "Ferramenta desconhecida: " + name;
    }

    private static String readAll(InputStream in) throws Exception {
        if (in == null) return "";
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
        in.close();
        return o.toString("UTF-8");
    }

    class Bridge {
        @JavascriptInterface
        public void http(final String id, final String reqJson) {
            new Thread(() -> {
                JSONObject out = new JSONObject();
                try {
                    JSONObject req = new JSONObject(reqJson);
                    HttpURLConnection c = (HttpURLConnection) new URL(req.getString("url")).openConnection();
                    c.setRequestMethod(req.optString("method", "GET"));
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(90000);
                    JSONObject h = req.optJSONObject("headers");
                    if (h != null) {
                        Iterator<String> it = h.keys();
                        while (it.hasNext()) { String k = it.next(); c.setRequestProperty(k, h.optString(k)); }
                    }
                    if (req.has("body") && !req.isNull("body")) {
                        c.setDoOutput(true);
                        byte[] body = req.getString("body").getBytes(StandardCharsets.UTF_8);
                        OutputStream os = c.getOutputStream();
                        os.write(body);
                        os.close();
                    }
                    int code = c.getResponseCode();
                    String text = readAll(code >= 400 ? c.getErrorStream() : c.getInputStream());
                    out.put("status", code);
                    out.put("text", text);
                } catch (Exception e) {
                    try { out.put("status", 0); out.put("text", String.valueOf(e.getMessage())); } catch (Exception ignored) {}
                }
                reply(id, out.toString());
            }).start();
        }

        @JavascriptInterface
        public void listen(final String id) {
            runOnUiThread(() -> {
                Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-BR");
                i.putExtra(RecognizerIntent.EXTRA_PROMPT, "Fale com o Jarvis");
                pendingListen = id;
                try {
                    startActivityForResult(i, REQ_VOICE);
                } catch (ActivityNotFoundException e) {
                    pendingListen = null;
                    Toast.makeText(MainActivity.this, "Instale o app Google para usar a voz.", Toast.LENGTH_LONG).show();
                    reply(id, "");
                }
            });
        }

        @JavascriptInterface
        public void speak(String text, double rate) {
            if (!ttsReady) return;
            tts.setSpeechRate((float) rate);
            tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "jarvis");
        }

        @JavascriptInterface
        public void stopSpeak() { if (tts != null) tts.stop(); }

        @JavascriptInterface
        public void openUrl(String u) { MainActivity.this.openUrl(u); }

        @JavascriptInterface
        public void toast(String t) { runOnUiThread(() -> Toast.makeText(MainActivity.this, t, Toast.LENGTH_LONG).show()); }

        @JavascriptInterface
        public String version() { return "1.0.0"; }

        @JavascriptInterface
        public void tool(final String id, final String name, final String argsJson) {
            runOnUiThread(() -> {
                JSONObject a;
                try { a = new JSONObject(argsJson); } catch (Exception e) { a = new JSONObject(); }
                reply(id, MainActivity.this.tool(name, a));
            });
        }
    }
}
