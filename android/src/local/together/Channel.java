package local.together;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import javax.net.ssl.*;
import org.json.JSONObject;

// The displayed phone serves TLS. Its certificate is pinned by the QR.
// The scanning phone supplies a new credential inside that authenticated
// channel. Once consumed, the QR secret is no longer accepted by the server.
final class Channel {
    private static final String MAGIC = "Together/WiFi/1";
    static SSLContext server(KeyStore store) throws Exception {
        X509Certificate cert = (X509Certificate)store.getCertificate(Vault.TLS);
        PrivateKey key = (PrivateKey)store.getKey(Vault.TLS,null);
        X509ExtendedKeyManager manager = new X509ExtendedKeyManager() {
            public String[] getClientAliases(String type,Principal[] p) { return null; }
            public String chooseClientAlias(String[] types,Principal[] p,Socket s) { return null; }
            public String[] getServerAliases(String type,Principal[] p) {
                return "EC".equals(type) ? new String[]{Vault.TLS} : null;
            }
            public String chooseServerAlias(String type,Principal[] p,Socket s) { return "EC".equals(type) ? Vault.TLS : null; }
            public String chooseEngineServerAlias(String type,Principal[] p,SSLEngine engine) {
                return chooseServerAlias(type,p,null);
            }
            public X509Certificate[] getCertificateChain(String alias) { return new X509Certificate[]{cert}; }
            public PrivateKey getPrivateKey(String alias) { return key; }
        };
        SSLContext context = SSLContext.getInstance("TLS");
        context.init(new KeyManager[]{manager},null,null);
        return context;
    }
    static SSLContext client(String fingerprint) throws Exception {
        X509TrustManager trust = new X509TrustManager() {
            public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
            public void checkClientTrusted(X509Certificate[] chain,String type) throws CertificateException {
                throw new CertificateException();
            }
            public void checkServerTrusted(X509Certificate[] chain,String type) throws CertificateException {
                try {
                    if (chain.length != 1 || !fingerprint.equals(Vault.digest(chain[0].getEncoded()))) throw new CertificateException("Unexpected phone");
                } catch (Exception e) { throw new CertificateException(e); }
            }
        };
        SSLContext context = SSLContext.getInstance("TLS");
        context.init(null,new TrustManager[]{trust},null);
        return context;
    }
    static boolean same(String a,String b) {
        return a.length()==43 && MessageDigest.isEqual(a.getBytes(StandardCharsets.US_ASCII),b.getBytes(StandardCharsets.US_ASCII));
    }
    static String read(DataInputStream in) throws IOException {
        int n = in.readInt();
        if (n<2 || n>Records.LIMIT) throw new IOException("Unexpected size");
        byte[] bytes = new byte[n];
        in.readFully(bytes);
        return new String(bytes,StandardCharsets.UTF_8);
    }
    static void send(DataOutputStream out,String data) throws IOException {
        byte[] bytes = data.getBytes(StandardCharsets.UTF_8);
        out.writeInt(bytes.length); out.write(bytes); out.flush();
    }
    interface Link {
        boolean valid();
        void authenticate(String ticket,String secret) throws Exception;
        void state(String value);
    }
    static void exchange(SSLSocket socket,boolean host,JSONObject settings,Vault db,Link link) throws Exception {
        socket.setSoTimeout(20000);
        socket.setEnabledProtocols(new String[]{"TLSv1.3"});
        socket.startHandshake();
        if (!link.valid()) return;
        DataInputStream in = new DataInputStream(new BufferedInputStream(socket.getInputStream()));
        DataOutputStream out = new DataOutputStream(new BufferedOutputStream(socket.getOutputStream()));
        if (host) {
            if (!MAGIC.equals(in.readUTF())) throw new IOException();
            String ticket = in.readUTF(), secret = in.readUTF();
            if (!secret.matches("[A-Za-z0-9_-]{43}")) throw new IOException();
            link.authenticate(ticket,secret);
            out.writeUTF(MAGIC); out.flush();
        } else {
            out.writeUTF(MAGIC);
            out.writeUTF(settings.optString("ticket",""));
            out.writeUTF(settings.getString("secret")); out.flush();
            if (!MAGIC.equals(in.readUTF())) throw new IOException();
            link.authenticate("","");
        }
        long lastSent = -1;
        while (link.valid()) {
            // The client drives a small heartbeat. Snapshots are sent only on
            // initial connection or when a local change hasn't been acknowledged.
            if (host) {
                // A phone can leave Wi-Fi without a TCP close. Release the
                // stale peer after three missed heartbeats so it can rejoin.
                socket.setSoTimeout(13000);
                boolean incoming = in.readBoolean();
                socket.setSoTimeout(45000);
                if (incoming) {
                    link.state("syncing");
                    String json = read(in);
                    if (!link.valid()) return;
                    db.merge(json);
                }
                long version = db.version();
                if (!link.valid()) return;
                boolean changed = version != lastSent;
                out.writeBoolean(changed);
                if (changed) {
                    link.state("syncing");
                    send(out,db.snapshot());
                    if (!in.readBoolean()) throw new IOException();
                    lastSent = version;
                } else out.flush();
            } else {
                socket.setSoTimeout(45000);
                long version = db.version();
                boolean changed = version != lastSent;
                out.writeBoolean(changed);
                if (changed) { link.state("syncing"); send(out,db.snapshot()); }
                else out.flush();
                if (!changed) socket.setSoTimeout(13000);
                if (in.readBoolean()) {
                    socket.setSoTimeout(45000);
                    link.state("syncing");
                    String json = read(in);
                    if (!link.valid()) return;
                    db.merge(json);
                    out.writeBoolean(true); out.flush();
                }
                lastSent = version;
            }
            link.state(lastSent == db.version() ? "synced" : "syncing");
            if (!host) Thread.sleep(4000);
        }
    }
}
