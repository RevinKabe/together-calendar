package local.together;

import android.content.Context;
import android.security.keystore.*;
import android.util.AtomicFile;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.spec.ECGenParameterSpec;
import java.util.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import org.json.*;

final class Vault {
    static final String TLS = "TogetherWifiTLS1";
    private static Vault instance;
    static synchronized Vault get(Context ctx) throws Exception {
        if (instance == null) instance = new Vault(ctx);
        return instance;
    }
    private final AtomicFile file;
    private final SecretKey key;
    private String data = "{}";
    private String actor = UUID.randomUUID().toString();
    private JSONObject link = new JSONObject();
    private long revision = 0;
    private static final SecureRandom rng = new SecureRandom();

    static String random() {
        byte[] bytes = new byte[32]; rng.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }
    static String digest(byte[] raw) throws Exception {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(raw));
    }
    static KeyStore keys() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        return store;
    }
    static synchronized KeyStore identity() throws Exception {
        KeyStore store = keys();
        if (!store.containsAlias(TLS)) {
            KeyPairGenerator gen = KeyPairGenerator.getInstance("EC","AndroidKeyStore");
            gen.initialize(new KeyGenParameterSpec.Builder(TLS, KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY)
                .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                // Conscrypt hashes the TLS 1.3 transcript before calling the
                // Android Keystore ECDSA signer with the precomputed digest.
                .setDigests(KeyProperties.DIGEST_SHA256,KeyProperties.DIGEST_NONE)
                .setCertificateNotAfter(new Date(4102444800000L)).build());
            gen.generateKeyPair();
        }
        return store;
    }
    private Vault(Context ctx) throws Exception {
        file = new AtomicFile(new File(ctx.getNoBackupFilesDir(),"planner.bin"));
        String alias = "TogetherCalendar";
        KeyStore store = keys();
        if (!store.containsAlias(alias)) {
            KeyGenerator gen = KeyGenerator.getInstance("AES","AndroidKeyStore");
            gen.init(new KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
            gen.generateKey();
        }
        key = (SecretKey)store.getKey(alias,null);
        if (!file.getBaseFile().exists() && !new File(file.getBaseFile()+".bak").exists()) {
            save(data,link,revision);
            return;
        }
        byte[] encrypted = file.readFully();
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE,key,new GCMParameterSpec(128,encrypted,0,12));
        JSONObject state = new JSONObject(new String(c.doFinal(encrypted,12,encrypted.length-12),StandardCharsets.UTF_8));
        actor = state.getString("actor"); data = state.getJSONObject("records").toString();
        revision = state.getLong("revision"); link = state.getJSONObject("link");
    }
    private void save(String next,JSONObject pairing,long version) throws Exception {
        JSONObject state = new JSONObject().put("actor",actor).put("records",new JSONObject(next))
            .put("link",pairing).put("revision",version);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE,key);
        byte[] bytes = c.doFinal(state.toString().getBytes(StandardCharsets.UTF_8));
        FileOutputStream out = file.startWrite();
        try {
            out.write(c.getIV()); out.write(bytes); out.getFD().sync();
            file.finishWrite(out);
        } catch (Exception e) { file.failWrite(out); throw e; }
        data = next; link = pairing; revision = version;
    }
    synchronized String read() throws Exception {
        return new JSONObject().put("actor",actor).put("version",revision).put("records",new JSONObject(data)).toString();
    }
    synchronized long version() { return revision; }
    synchronized String snapshot() { return data; }
    synchronized boolean commit(long expected,String json) throws Exception {
        if (expected != revision) return false;
        merge(json);
        return true;
    }
    synchronized void merge(String incoming) throws Exception {
        String next = Records.merge(data,incoming);
        if (!data.equals(next)) save(next,link,revision+1);
    }
    synchronized JSONObject pairing() throws JSONException { return new JSONObject(link.toString()); }
    synchronized void configure(JSONObject pairing) throws Exception { save(data,pairing,revision); }
    synchronized boolean active() { return link.has("secret") && !link.optBoolean("paused"); }
}
