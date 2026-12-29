package local.together;

import android.app.*;
import android.content.*;
import android.net.*;
import android.net.nsd.*;
import android.net.wifi.WifiManager;
import android.os.*;
import java.net.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import javax.net.ssl.*;
import org.json.*;

public final class Sync extends Service {
    private static final String TYPE = "_togethercal._tcp.";
    private static final String CHANNEL = "local-sync";
    private static final Object guard = new Object();
    static volatile String status = "off", invite = "", diagnostic = "idle";
    private static volatile String ticket = "";
    private static volatile long expires;
    private static volatile int epoch;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newCachedThreadPool();
    private ConnectivityManager manager;
    private NsdManager nsd;
    private Vault vault;
    private Network wifi;
    private LinkAddress local;
    private WifiManager.MulticastLock lock;
    private volatile Session running;
    private String notificationText;
    private boolean registered;
    private static boolean fresh() { return !ticket.isEmpty() && SystemClock.elapsedRealtime() < expires; }
    static void invalidate() {
        synchronized (guard) { epoch++; ticket = invite = ""; status = "off"; }
    }
    static void cancel(Context context) throws Exception {
        synchronized (guard) {
            JSONObject link = Vault.get(context).pairing();
            if (!link.has("secret") || link.has("ticket")) stop(context,true);
        }
    }
    static void command(Context context,String action) {
        Intent intent = new Intent(context,Sync.class).setAction(action);
        context.startForegroundService(intent);
    }
    static void join(Context context,String packet) throws Exception {
        if (packet.length() > 400) throw new IOException();
        JSONObject qr = new JSONObject(packet);
        String fp = qr.getString("server"), token = qr.getString("ticket");
        if (!"together-android-1".equals(qr.getString("type")) || !fp.matches("[A-Za-z0-9_-]{43}") ||
            !token.matches("[A-Za-z0-9_-]{43}")) throw new IOException();
        Vault v = Vault.get(context);
        synchronized (guard) {
            if (v.pairing().has("secret")) throw new IOException();
            invalidate();
            v.configure(new JSONObject().put("host",false).put("server",fp).put("ticket",token)
                .put("secret",Vault.random()).put("address",qr.optString("address")).put("port",qr.optInt("port"))
                .put("until",System.currentTimeMillis()+180000));
        }
        command(context,"run");
    }
    static void stop(Context context,boolean forget) throws Exception {
        synchronized (guard) {
            Vault v = Vault.get(context);
            JSONObject link = v.pairing();
            if (forget || link.has("ticket")) v.configure(new JSONObject());
            else if (link.has("secret")) v.configure(link.put("paused",true));
            invalidate();
        }
        context.stopService(new Intent(context,Sync.class));
    }
    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public void onCreate() {
        super.onCreate();
        manager = getSystemService(ConnectivityManager.class);
        nsd = getSystemService(NsdManager.class);
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL,"Wi-Fi sync",NotificationManager.IMPORTANCE_LOW));
        lock = getApplicationContext().getSystemService(WifiManager.class).createMulticastLock("Together:discovery");
        lock.setReferenceCounted(false);
    }
    private void state(String value) {
        status = value;
        String text = "synced".equals(value) ? "Connected · up to date" :
            "syncing".equals(value) ? "Syncing over Wi-Fi" :
            "wifi".equals(value) ? "Waiting for Wi-Fi" :
            "invite".equals(value) ? "Waiting for a scan" : "Looking for your paired phone";
        if (text.equals(notificationText)) return;
        notificationText = text;
        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent open = PendingIntent.getActivity(this,0,new Intent(this,Main.class),flags);
        PendingIntent pause = PendingIntent.getService(this,1,new Intent(this,Sync.class).setAction("pause"),flags);
        Notification n = new Notification.Builder(this,CHANNEL).setSmallIcon(R.drawable.sync)
            .setContentTitle("Together · Wi-Fi sync").setContentText(text).setContentIntent(open)
            .setOngoing(true).setOnlyAlertOnce(true)
            .addAction(new Notification.Action.Builder(null,"Pause",pause).build()).build();
        startForeground(7,n);
    }
    @Override public int onStartCommand(Intent intent,int flags,int startId) {
        String action = intent == null ? "run" : intent.getAction();
        try {
            if ("pause".equals(action)) { stop(this,false); return START_NOT_STICKY; }
            if ("run".equals(action) && running != null && running.valid()) return START_STICKY;
            state("wifi");
            vault = Vault.get(this);
            if ("invite".equals(action) && !vault.pairing().has("secret")) {
                invalidate();
                ticket = Vault.random(); expires = SystemClock.elapsedRealtime()+180000;
            }
            if (!registered) {
                manager.registerNetworkCallback(new NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN).build(),networkCallback,main);
                registered = true;
            }
            main.removeCallbacks(watch);
            watch.run();
            return START_STICKY;
        } catch (Exception error) { fail(); return START_NOT_STICKY; }
    }
    private void fail() {
        synchronized (guard) { invalidate(); status = "error"; }
        stopSelf();
    }
    private void reset() {
        Session previous = running; running = null;
        invite = "";
        if (previous != null) previous.close();
        if (lock.isHeld()) lock.release();
    }
    private final ConnectivityManager.NetworkCallback networkCallback = new ConnectivityManager.NetworkCallback() {
        @Override public void onLinkPropertiesChanged(Network network, LinkProperties properties) {
            if (!registered) return;
            LinkAddress next = null;
            for (LinkAddress a:properties.getLinkAddresses()) {
                if (a.getAddress() instanceof Inet4Address && a.getAddress().isSiteLocalAddress()) { next = a; break; }
            }
            if (next == null && !network.equals(wifi)) return;
            if (network.equals(wifi) && Objects.equals(next,local)) return;
            reset(); wifi = network; local = next; restart();
        }
        @Override public void onLost(Network network) {
            if (network.equals(wifi)) { reset(); wifi = null; local = null; state("wifi"); }
        }
    };
    private void restart() {
        try {
            if (running != null && !running.valid()) reset();
            if (local == null || wifi == null) { state("wifi"); return; }
            if (running != null) return;
            JSONObject link = vault.pairing();
            if (!fresh() && !vault.active()) return;
            if (!lock.isHeld()) lock.acquire();
            running = new Session(link,local,wifi);
            running.start();
        } catch (Exception e) { fail(); }
    }
    private final Runnable watch = new Runnable() {
        @Override public void run() {
            try {
                synchronized (guard) {
                    JSONObject link = vault.pairing();
                    if (link.has("ticket") && link.optLong("until") < System.currentTimeMillis()) {
                        vault.configure(new JSONObject()); invalidate(); status="expired"; stopSelf(); return;
                    }
                    if (!vault.active() && !fresh()) {
                        boolean expired = !ticket.isEmpty(); invalidate(); if (expired) status="expired";
                        stopSelf(); return;
                    }
                }
                restart();
                if (running != null) running.tick();
                main.postDelayed(this,3000);
            } catch (Exception e) { fail(); }
        }
    };
    @Override public void onDestroy() {
        main.removeCallbacksAndMessages(null);
        if (registered) manager.unregisterNetworkCallback(networkCallback);
        registered = false; reset(); io.shutdownNow();
        if (!"error".equals(status) && !"expired".equals(status)) status = "off";
        super.onDestroy();
    }
    private final class Session implements Channel.Link {
        final int generation = epoch;
        final boolean host;
        final Network net;
        final LinkAddress address;
        final String service;
        final JSONObject config;
        volatile Socket current;
        volatile SSLServerSocket listener;
        volatile boolean connected, resolving, connecting;
        InetSocketAddress endpoint;
        NsdManager.RegistrationListener advertiser;
        NsdManager.DiscoveryListener discovery;
        long searchStarted, retryAfter, retryAdvertise;
        int failures;
        String advertisedName;
        int advertisedPort;
        Session(JSONObject config,LinkAddress addr,Network network) throws Exception {
            this.config = config; address = addr; net = network;
            host = config.optBoolean("host",true);
            service = host ? null : "Together-"+config.getString("server").substring(0,16);
        }
        public boolean valid() { return running == this && generation == epoch; }
        public void state(String next) { main.post(() -> { if (valid()) Sync.this.state(next); }); }
        public void authenticate(String offered,String secret) throws Exception {
            synchronized (guard) {
                if (!valid()) throw new IOException();
                JSONObject saved = vault.pairing();
                if (host) {
                    if (fresh() && !saved.has("secret") && Channel.same(ticket,offered)) {
                        vault.configure(new JSONObject().put("host",true).put("secret",secret));
                        ticket = invite = "";
                    } else if (!saved.optBoolean("host") || !Channel.same(saved.optString("secret"),secret)) throw new IOException();
                } else {
                    if (saved.has("ticket") || !saved.optString("address").equals(current.getInetAddress().getHostAddress()) ||
                        saved.optInt("port")!=current.getPort()) {
                        saved.remove("ticket"); saved.remove("until");
                        vault.configure(saved.put("address",current.getInetAddress().getHostAddress()).put("port",current.getPort()));
                    }
                }
                connected = true;
            }
            main.post(() -> {
                if (!valid()) return;
                stopDiscovery();
                failures = 0; retryAfter = 0;
                if (lock.isHeld()) lock.release();
            });
        }
        boolean onLan(InetAddress remote) {
            if (!(remote instanceof Inet4Address) || !remote.isSiteLocalAddress() || remote.equals(address.getAddress())) return false;
            byte[] a = address.getAddress().getAddress(), b = remote.getAddress();
            int prefix = address.getPrefixLength();
            if (prefix < 8) return false;
            for (int i=0;i<prefix;i++) if (((a[i/8]^b[i/8]) & (128 >> (i%8))) != 0) return false;
            return true;
        }
        void start() {
            state(fresh() ? "invite" : "waiting");
            if (host) io.execute(this::serve);
            else {
                String ip=config.optString("address");
                int port=config.optInt("port");
                if(ip.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}") && port>=1024 && port<=65535) {
                    try {
                        InetAddress candidate=InetAddress.getByName(ip);
                        if(onLan(candidate)) endpoint=new InetSocketAddress(candidate,port);
                    } catch(Exception ignored) {}
                }
                discover(); connect();
            }
        }
        void serve() {
            try {
                KeyStoreAndName identity = new KeyStoreAndName();
                try (SSLServerSocket server=(SSLServerSocket)Channel.server(identity.keys).getServerSocketFactory().createServerSocket()) {
                    listener = server;
                    server.setReuseAddress(true);
                    try { server.bind(new InetSocketAddress(address.getAddress(),48756),4); }
                    catch (BindException taken) { server.bind(new InetSocketAddress(address.getAddress(),0),4); }
                    if (!valid()) return;
                    synchronized (guard) {
                        if (valid() && fresh()) {
                            invite = new JSONObject().put("type","together-android-1").put("server",identity.fp)
                                .put("ticket",ticket).put("address",address.getAddress().getHostAddress())
                                .put("port",server.getLocalPort()).toString();
                        }
                    }
                    diagnostic="listening";
                    main.post(() -> { if(valid()) advertise(identity.name,server.getLocalPort()); });
                    while (valid()) {
                        try (SSLSocket peer = (SSLSocket) server.accept()) {
                            current = peer;
                            if (!valid() || !onLan(peer.getInetAddress())) continue;
                            Channel.exchange(peer,true,config,vault,this);
                        } catch (Exception e) { if (!valid()) break; diagnostic="accept "+e.getClass().getSimpleName();
                        }
                        finally { current = null; disconnected(); }
                    }
                }
            } catch (Exception e) { diagnostic="server "+e.getClass().getSimpleName(); main.post(() -> { if(valid()) reset(); }); }
        }
        class KeyStoreAndName {
            final java.security.KeyStore keys;
            final String name,fp;
            KeyStoreAndName() throws Exception {
                keys = Vault.identity();
                fp = Vault.digest(keys.getCertificate(Vault.TLS).getEncoded());
                name = "Together-"+fp.substring(0,16);
            }
        }
        void disconnected() {
            connected = false;
            main.post(() -> {
                if (!valid()) return;
                if (!host) {
                    if (!lock.isHeld()) lock.acquire();
                    // Bound repeat probes of a stale address when away from home.
                    retryAfter = SystemClock.elapsedRealtime() + Math.min(30000, 1500L << Math.min(failures++,5));
                }
                state(fresh() ? "invite" : "waiting");
            });
        }
        void advertise(String name,int port) {
            advertisedName = name; advertisedPort = port;
            retryAdvertise = SystemClock.elapsedRealtime()+30000;
            NsdServiceInfo info = new NsdServiceInfo();
            info.setServiceType("_togethercal._tcp"); info.setServiceName(name); info.setPort(port);
            if (Build.VERSION.SDK_INT >= 33) info.setNetwork(net);
            advertiser = new NsdManager.RegistrationListener() {
                public void onRegistrationFailed(NsdServiceInfo i,int e) { main.post(() -> { if (valid()) advertiser=null; }); }
                public void onUnregistrationFailed(NsdServiceInfo i,int e) {}
                public void onServiceRegistered(NsdServiceInfo i) {
                    main.post(() -> { if (valid() && lock.isHeld()) lock.release(); });
                }
                public void onServiceUnregistered(NsdServiceInfo i) {}
            };
            try { nsd.registerService(info,NsdManager.PROTOCOL_DNS_SD,advertiser); }
            catch (Exception e) { advertiser=null; }
        }
        void discover() {
            if (!valid() || connected || discovery != null) return;
            searchStarted = SystemClock.elapsedRealtime();
            discovery = new NsdManager.DiscoveryListener() {
                public void onStartDiscoveryFailed(String t,int e) { main.post(() -> { if (valid() && discovery == this) stopDiscovery(); }); }
                public void onStopDiscoveryFailed(String t,int e) {}
                public void onDiscoveryStarted(String t) {}
                public void onDiscoveryStopped(String t) {}
                public void onServiceLost(NsdServiceInfo info) {}
                public void onServiceFound(NsdServiceInfo info) {
                    main.post(() -> {
                        if (discovery != this || !valid() || resolving || connected || !info.getServiceName().startsWith(service)) return;
                        resolving = true;
                        try {
                            nsd.resolveService(info,new NsdManager.ResolveListener() {
                                public void onResolveFailed(NsdServiceInfo i,int e) { resolving=false; }
                                public void onServiceResolved(NsdServiceInfo i) {
                                    main.post(() -> {
                                        resolving=false;
                                        if (!valid() || connected) return;
                                        List<InetAddress> addresses = Build.VERSION.SDK_INT >= 34 ? i.getHostAddresses() : Collections.singletonList(i.getHost());
                                        for (InetAddress ip:addresses) if (onLan(ip)) {
                                            endpoint = new InetSocketAddress(ip,i.getPort()); retryAfter=0; connect(); break;
                                        }
                                    });
                                }
                            });
                        } catch (Exception e) { resolving=false; }
                    });
                }
            };
            try {
                if (Build.VERSION.SDK_INT >= 33) nsd.discoverServices(TYPE,NsdManager.PROTOCOL_DNS_SD,net,getMainExecutor(),discovery);
                else nsd.discoverServices(TYPE,NsdManager.PROTOCOL_DNS_SD,discovery);
            } catch (Exception e) { stopDiscovery(); }
        }
        void stopDiscovery() {
            if (discovery != null) {
                try { nsd.stopServiceDiscovery(discovery); } catch (Exception ignored) {}
                discovery = null; resolving = false;
            }
        }
        void connect() {
            if (!valid() || connecting || connected || endpoint == null || SystemClock.elapsedRealtime()<retryAfter) return;
            final InetSocketAddress target = endpoint;
            connecting = true;
            io.execute(() -> {
                try (Socket raw = net.getSocketFactory().createSocket()) {
                    current = raw;
                    if (!valid()) return;
                    raw.connect(target,4500);
                    String fp = config.getString("server");
                    try (SSLSocket tls = (SSLSocket)Channel.client(fp).getSocketFactory()
                            .createSocket(raw,target.getAddress().getHostAddress(),target.getPort(),true)) {
                        Channel.exchange(tls,false,vault.pairing(),vault,this);
                    }
                } catch (Exception e) { diagnostic="client "+e.getClass().getSimpleName(); }
                finally { current=null; connecting=false; disconnected(); }
            });
        }
        void tick() {
            if (connected || !valid()) return;
            if (host) {
                if (advertiser==null && advertisedName!=null && SystemClock.elapsedRealtime()>=retryAdvertise)
                    advertise(advertisedName,advertisedPort);
                return;
            }
            if (SystemClock.elapsedRealtime()-searchStarted > 30000) stopDiscovery();
            if (discovery == null) discover();
            connect();
        }
        void close() {
            stopDiscovery();
            if (advertiser != null) try { nsd.unregisterService(advertiser); } catch (Exception ignored) {}
            try { if (listener != null) listener.close(); } catch (Exception ignored) {}
            try { if (current != null) current.close(); } catch (Exception ignored) {}
        }
    }
}
