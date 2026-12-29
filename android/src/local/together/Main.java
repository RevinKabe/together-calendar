package local.together;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.FrameLayout;
import java.io.*;
import java.util.*;
import org.json.*;

public final class Main extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private WebView web;
    private Vault vault;
    private PermissionRequest pendingCamera;
    private boolean ready;
    volatile boolean plannerReady;
    private final Handler ui = new Handler(Looper.getMainLooper());
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        try { vault = Vault.get(this); }
        catch (Exception e) {
            new AlertDialog.Builder(this).setMessage("Couldn’t open the encrypted calendar. Check device storage and restart Together. Your data hasn’t been reset.")
                .setPositiveButton("Close",(d,i)->finish()).setCancelable(false).show();
            return;
        }
        web = new WebView(this);
        FrameLayout root = new FrameLayout(this);
        root.addView(web);
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v,insets)->{
                android.graphics.Insets edges=insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(edges.left,edges.top,edges.right,edges.bottom);
                return WindowInsets.CONSUMED;
            });
            root.requestApplyInsets();
        }
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true); settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false); settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false); settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest r) {
                String url=r.getUrl().toString();
                if (url.startsWith(ORIGIN+"/") && r.getMethod().equals("GET")) {
                    String path=url.substring(ORIGIN.length()+1);
                    if (path.equals("index.html") || path.matches("nearby/(vendor/)?[a-zA-Z0-9_.-]+")) {
                        String type=path.endsWith(".js")?"application/javascript":path.endsWith(".css")?"text/css":
                            path.endsWith(".svg")?"image/svg+xml":path.endsWith(".woff2")?"font/woff2":
                            path.endsWith(".png")?"image/png":path.endsWith(".webmanifest")?"application/manifest+json":"text/html";
                        try { return new WebResourceResponse(type,"UTF-8",getAssets().open(path)); }
                        catch (IOException ignored) {}
                    }
                }
                return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageFinished(WebView w,String url) { ready = true; }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest r) {
                if (!ORIGIN.equals(r.getOrigin().getScheme()+"://"+r.getOrigin().getAuthority())
                    || !Arrays.asList(r.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE) || pendingCamera!=null) {
                    r.deny(); return;
                }
                if (checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED)
                    r.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                else { pendingCamera=r; requestPermissions(new String[]{Manifest.permission.CAMERA},7); }
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest r) { if (pendingCamera==r) pendingCamera=null; }
        });
        web.addJavascriptInterface(new Bridge(),"TogetherAndroid");
        web.loadUrl(ORIGIN+"/index.html");
    }
    private void notifications() {
        if (Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},8);
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results) {
        super.onRequestPermissionsResult(code,permissions,results);
        if (code==7 && pendingCamera!=null) {
            PermissionRequest r=pendingCamera; pendingCamera=null;
            if (results.length>0 && results[0]==PackageManager.PERMISSION_GRANTED) r.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            else r.deny();
        }
    }
    @Override protected void onResume() {
        super.onResume();
        if (vault!=null && vault.active() && ("off".equals(Sync.status) || "error".equals(Sync.status))) {
            try { Sync.command(this,"run"); } catch (RuntimeException e) { Sync.status="error"; }
        }
        if (web!=null) web.onResume();
    }
    @Override protected void onPause() { if (web!=null) web.onPause(); super.onPause(); }
    @Override protected void onDestroy() {
        if (web!=null) { web.removeJavascriptInterface("TogetherAndroid"); web.destroy(); }
        super.onDestroy();
    }
    @Override public void onBackPressed() {
        if (!ready) { super.onBackPressed(); return; }
        web.evaluateJavascript("(()=>{const d=[...document.querySelectorAll('dialog[open]')].pop();if(d)d.close();return !!d})()",
            handled->{if (!"true".equals(handled)) moveTaskToBack(true);});
    }
    public final class Bridge {
        @JavascriptInterface public void loaded() { plannerReady = true; }
        @JavascriptInterface public boolean systemDark() {
            return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)==Configuration.UI_MODE_NIGHT_YES;
        }
        @JavascriptInterface public String read() {
            try { return vault.read(); } catch(Exception e) { return ""; }
        }
        @JavascriptInterface public int write(String version,String contents) {
            try {
                long before=Long.parseLong(version);
                boolean ok=vault.commit(before,contents);
                if (ok && vault.version()!=before && "synced".equals(Sync.status)) Sync.status="syncing";
                return ok?1:0;
            } catch (Exception e) { return -1; }
        }
        @JavascriptInterface public String status() {
            try {
                JSONObject link=vault.pairing();
                return new JSONObject().put("paired",link.has("secret") && !link.has("ticket"))
                    .put("pending",link.has("ticket")).put("paused",link.optBoolean("paused"))
                    .put("state",Sync.status).put("invite",Sync.invite).put("version",vault.version()).toString();
            } catch (Exception e) { return "{}"; }
        }
        @JavascriptInterface public boolean action(String name,String value) {
            try {
                switch(name) {
                    case "invite": Sync.command(Main.this,"invite"); ui.post(Main.this::notifications); break;
                    case "join": Sync.join(Main.this,value); ui.post(Main.this::notifications); break;
                    case "pause": Sync.stop(Main.this,false); break;
                    case "forget": Sync.stop(Main.this,true); break;
                    case "cancel": Sync.cancel(Main.this); break;
                    case "resume":
                        JSONObject link=vault.pairing();
                        if (!link.has("secret")) return false;
                        vault.configure(link.put("paused",false));
                        Sync.command(Main.this,"run"); break;
                    default: return false;
                }
                return true;
            } catch (Exception e) { return false; }
        }
        @JavascriptInterface public void appearance(boolean dark) {
            ui.post(()-> {
                if (isDestroyed()) return;
                int color=Color.parseColor(dark?"#11131f":"#f5f6fc");
                web.setBackgroundColor(color);
                ((View)web.getParent()).setBackgroundColor(color);
                getWindow().setStatusBarColor(color); getWindow().setNavigationBarColor(color);
                if (Build.VERSION.SDK_INT>=30) {
                    int flags=WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                    WindowInsetsController ctl=getWindow().getInsetsController();
                    if (ctl!=null) ctl.setSystemBarsAppearance(dark?0:flags,flags);
                } else getWindow().getDecorView().setSystemUiVisibility(dark?0:View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            });
        }
    }
}
