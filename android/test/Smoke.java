package local.together;

import android.app.*;
import android.content.*;
import android.os.*;
import android.net.*;
import android.util.Base64;
import org.json.*;
import java.util.UUID;
import java.nio.charset.StandardCharsets;

// Test APK only. Run only on disposable emulators with fictional records.
public final class Smoke extends Instrumentation {
    private Bundle args;
    @Override public void onCreate(Bundle b) { args=b; start(); }
    void report(String key,String message) {
        Bundle b=new Bundle(); b.putString(key,message); sendStatus(0,b);
    }
    interface Condition { boolean ready() throws Exception; }
    void waitUntil(String step,Condition condition) throws Exception {
        for(int i=0;i<240;i++) {
            if(condition.ready()) {report("pass",step); return;}
            Thread.sleep(250);
        }
        throw new Exception("Timeout at "+step+" status="+Sync.status+" stage="+Sync.diagnostic);
    }
    static void put(Vault vault,String title) throws Exception {
        JSONObject row=new JSONObject(vault.read());
        JSONObject value=new JSONObject().put("kind","task").put("day","").put("time","").put("color","blue")
                .put("done",false).put("notes","").put("title",title);
        JSONObject head=new JSONObject().put("clock",new JSONObject().put(row.getString("actor"),1)).put("value",value);
        JSONObject input=new JSONObject().put(UUID.randomUUID().toString(),new JSONArray().put(head));
        if(!vault.commit(row.getLong("version"),input.toString())) put(vault,title);
    }
    @Override public void onStart() {
        Bundle results=new Bundle();
        try {
            Context ctx=getTargetContext();
            if (!Build.FINGERPRINT.contains("generic") && !Build.MODEL.contains("sdk_gphone") && !Build.MODEL.contains("sdk_phone") && !Build.HARDWARE.contains("ranchu")) throw new Exception("Emulator tests only");
            String role=args.getString("role","check");
            String id=args.getString("round","");
            boolean host=role.startsWith("host");
            Vault vault=Vault.get(ctx);
            if (role.equals("clientrediscover")) {
                JSONObject settings=vault.pairing();
                settings.remove("address");
                vault.configure(settings);
            }
            Intent intent=new Intent(ctx,Main.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            Main app=(Main)startActivitySync(intent);
            waitForIdleSync();
            waitUntil("Planner loaded",()->app.plannerReady);
            ConnectivityManager cm=ctx.getSystemService(ConnectivityManager.class);
            waitUntil("Wi-Fi available",()->{
                for(Network net:cm.getAllNetworks()) {
                    NetworkCapabilities caps=cm.getNetworkCapabilities(net);
                    if (caps!=null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return true;
                }
                return false;
            });
            if (role.endsWith("new")) {
                Sync.stop(ctx,true);
                Thread.sleep(500);
                put(vault,(host?"Test host":"Test visitor")+id);
                if(host) {
                    Sync.command(ctx,"invite");
                    waitUntil("one time code",()->!Sync.invite.isEmpty());
                    report("fixture", Base64.encodeToString(Sync.invite.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP|Base64.URL_SAFE));
                } else {
                    Sync.join(ctx,new String(Base64.decode(args.getString("fixture"),Base64.URL_SAFE),StandardCharsets.UTF_8));
                }
            } else if (!role.equals("check")) {
                if(!vault.active()) throw new Exception("Pairing did not persist");
                put(vault,(host?"Reconnected host":"Reconnected visitor")+id);
            }
            if (!role.equals("check")) {
                waitUntil("Encrypted sync",()->Sync.status.equals("synced"));
                waitUntil("Bidirectional records",()->vault.snapshot().contains("host"+id) && vault.snapshot().contains("visitor"+id));
                if (!role.endsWith("new")) report("pass","Reconnected with no QR");
                if (role.endsWith("network")) {
                    runOnMainSync(()->app.moveTaskToBack(true));
                    if (!host) {
                        Thread.sleep(6000);
                        report("pass","Ready for Wi-Fi loss");
                        waitUntil("Wi-Fi lost",()->"wifi".equals(Sync.status));
                        put(vault,"Offline edit"+id);
                    }
                    waitUntil("Background Wi-Fi reconnect",()->vault.snapshot().contains("Offline edit"+id) && "synced".equals(Sync.status));
                    Thread.sleep(6500);
                } else if (role.endsWith("return")) {
                    if (host) {
                        Thread.sleep(6500);
                        Sync.stop(ctx,false);
                        waitUntil("Paused",()->!vault.active() && vault.pairing().optBoolean("paused"));
                        Thread.sleep(5500);
                        put(vault,"During pause"+id);
                        JSONObject link=vault.pairing();
                        vault.configure(link.put("paused",false));
                        Sync.command(ctx,"run");
                    } else {
                        waitUntil("Saw disconnect",()->"waiting".equals(Sync.status));
                    }
                    waitUntil("Reconnected after pause",()->"synced".equals(Sync.status) && vault.snapshot().contains("During pause"+id));
                    Thread.sleep(6500);
                    Sync.stop(ctx,true);
                    if(vault.active() || vault.pairing().length()!=0) throw new Exception("Forget failed");
                    report("pass","Forgot phone and retained calendar");
                } else {
                    put(vault,(host?"Host edit":"Visitor edit")+id);
                    waitUntil("Live edit received",()->vault.snapshot().contains("Host edit"+id) && vault.snapshot().contains("Visitor edit"+id));
                    // Give both services a full heartbeat to acknowledge the last edit.
                    Thread.sleep(6500);
                }
            }
            results.putString("result","PASS "+role);
            finish(Activity.RESULT_OK,results);
        } catch(Throwable t) {
            results.putString("failure",t.getClass().getName()+" "+t.getMessage());
            finish(Activity.RESULT_CANCELED,results);
        }
    }
}
