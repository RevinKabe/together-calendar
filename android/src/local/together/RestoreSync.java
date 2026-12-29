package local.together;

import android.content.*;
import org.json.JSONObject;

// BOOT_COMPLETED is delivered after unlock, when the private vault is available.
public final class RestoreSync extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) return;
        try {
            JSONObject link = Vault.get(context).pairing();
            if (link.has("secret") && !link.has("ticket") && !link.optBoolean("paused")) Sync.command(context,"run");
        } catch (Exception unavailable) {
            // Opening the app retries when Android blocks automatic startup.
        }
    }
}
