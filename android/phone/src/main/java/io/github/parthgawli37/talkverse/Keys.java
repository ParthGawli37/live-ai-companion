package io.github.parthgawli37.talkverse;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** The API keys, encrypted with a key that never leaves the phone's protected place. Used by phone.py. */
public final class Keys {
    private static final String STORE = "AndroidKeyStore";
    private static final String NAME = "talkverse";
    private static final int NONCE = 12;

    private final SharedPreferences saved;

    Keys(Context context) {
        saved = context.getSharedPreferences("keys", Context.MODE_PRIVATE);
    }

    public String[] names() {
        return saved.getAll().keySet().toArray(new String[0]);
    }

    /** Null when there is none, or when it was closed on another phone. */
    public String get(String name) {
        String text = saved.getString(name, null);
        if (text == null) return null;
        try {
            byte[] all = Base64.decode(text, Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, secret(), new GCMParameterSpec(128, all, 0, NONCE));
            cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
            return new String(cipher.doFinal(all, NONCE, all.length - NONCE), StandardCharsets.UTF_8);
        } catch (Exception e) {
            Log.w("TalkVerse", "A key could not be read: " + name);
            return null;
        }
    }

    /** Saves it, or removes it when there is no value. False if the phone cannot. */
    public boolean keep(String name, String value) {
        if (value == null || value.isEmpty()) return saved.edit().remove(name).commit();
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, secret());
            cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
            byte[] closed = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            byte[] all = Arrays.copyOf(cipher.getIV(), NONCE + closed.length);
            System.arraycopy(closed, 0, all, NONCE, closed.length);
            return saved.edit().putString(name, Base64.encodeToString(all, Base64.NO_WRAP)).commit();
        } catch (Exception e) {
            Log.w("TalkVerse", "A key could not be saved: " + name);
            return false;
        }
    }

    private static synchronized SecretKey secret() throws GeneralSecurityException, java.io.IOException {
        KeyStore store = KeyStore.getInstance(STORE);
        store.load(null);
        if (store.getKey(NAME, null) instanceof SecretKey) return (SecretKey) store.getKey(NAME, null);
        KeyGenerator maker = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
        maker.init(new KeyGenParameterSpec.Builder(NAME, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return maker.generateKey();
    }
}
