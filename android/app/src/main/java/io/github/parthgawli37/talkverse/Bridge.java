package io.github.parthgawli37.talkverse;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * What a page cannot do inside an app but can in Chrome: keep the screen on, speak with the phone's
 * own voice, and save, open and share files. static/in-app.js is the other half. Nothing here gives the page any data.
 */
class Bridge {
    private static final int MOST_PASTED = 20_000_000; // bytes

    protected final MainActivity app;
    protected final WebView web;
    private TextToSpeech voice;
    private boolean ready;
    private Runnable waiting; // the line asked for before the voice was ready
    private int waitingId;
    private File file; // the one coming in from the page
    private OutputStream into;

    Bridge(MainActivity app, WebView web) {
        this.app = app;
        this.web = web;
    }

    @JavascriptInterface
    public void stayAwake(boolean on) {
        app.runOnUiThread(() -> web.setKeepScreenOn(on));
    }

    /** The colours behind the clock and the buttons of the phone follow the theme of the page. */
    @JavascriptInterface
    public void look(boolean dark) {
        app.runOnUiThread(() -> app.look(dark));
    }

    @JavascriptInterface
    public void changeAddress() {
        app.runOnUiThread(app::askAddress);
    }

    @JavascriptInterface
    public void speak(int id, String text, float pitch) {
        app.runOnUiThread(() -> {
            Runnable say = () -> {
                voice.setPitch(Math.max(0.5f, Math.min(2f, pitch)));
                int max = TextToSpeech.getMaxSpeechInputLength() - 1;
                String line = text.length() > max ? text.substring(0, max) : text;
                int done = voice.speak(line, TextToSpeech.QUEUE_FLUSH, new Bundle(), String.valueOf(id));
                if (done != TextToSpeech.SUCCESS) tell(id, "error");
            };
            if (ready) {
                say.run();
                return;
            }
            waiting = say;
            waitingId = id;
            if (voice == null) voice = new TextToSpeech(app, status -> app.runOnUiThread(() -> started(status)));
        });
    }

    @JavascriptInterface
    public void hush() {
        app.runOnUiThread(() -> {
            waiting = null;
            if (voice != null) voice.stop();
        });
    }

    /** The picture that was copied last, in Chrome for example, as a data address. Empty when it is no picture. */
    @JavascriptInterface
    public String pasted() {
        try {
            ClipData copied = app.getSystemService(ClipboardManager.class).getPrimaryClip();
            for (int i = 0; copied != null && i < copied.getItemCount(); i++) {
                Uri at = copied.getItemAt(i).getUri();
                String type = at == null ? null : app.getContentResolver().getType(at);
                if (type == null || !type.startsWith("image/")) continue;
                try (InputStream from = app.getContentResolver().openInputStream(at)) {
                    ByteArrayOutputStream picture = new ByteArrayOutputStream();
                    byte[] part = new byte[65536];
                    for (int got; (got = from.read(part)) > 0; ) {
                        picture.write(part, 0, got);
                        if (picture.size() > MOST_PASTED) return "";
                    }
                    return "data:" + type + ";base64," + Base64.encodeToString(picture.toByteArray(), Base64.NO_WRAP);
                }
            }
        } catch (IOException | RuntimeException e) {
            // The app it was copied in no longer gives it. The page says what to do.
        }
        return "";
    }

    // A file comes in parts: fileStart, filePart as often as needed, then one of the others.

    @JavascriptInterface
    public synchronized boolean fileStart(String name) {
        try {
            if (into != null) into.close();
            file = Files.make(app, name);
            into = new FileOutputStream(file);
            return true;
        } catch (IOException e) {
            into = null;
            file = null;
            return false;
        }
    }

    @JavascriptInterface
    public synchronized boolean filePart(String part) {
        try {
            into.write(Base64.decode(part, Base64.DEFAULT));
            return true;
        } catch (IOException | RuntimeException e) {
            finish(); // half a file is never saved or shared
            return false;
        }
    }

    @JavascriptInterface
    public synchronized void fileSave(String type) {
        File done = finish();
        boolean saved = false;
        try {
            if (done != null) {
                Files.save(app, done, type);
                saved = true;
            }
        } catch (IOException | RuntimeException e) {
            // Said below.
        }
        int words = saved ? R.string.saved : R.string.not_saved;
        app.runOnUiThread(() -> app.say(words));
    }

    @JavascriptInterface
    public synchronized void fileOpen(String type) {
        File done = finish();
        if (done != null) app.runOnUiThread(() -> app.hand(done, type, null));
    }

    @JavascriptInterface
    public synchronized void fileShare(String type, String text) {
        File done = finish();
        if (done != null) app.runOnUiThread(() -> app.hand(done, type, text));
    }

    private File finish() {
        try {
            if (into != null) into.close();
            return file;
        } catch (IOException e) {
            return null;
        } finally {
            into = null;
            file = null;
        }
    }

    private void started(int status) {
        if (voice == null) return;
        if (status != TextToSpeech.SUCCESS) {
            close();
            tell(waitingId, "error");
            return;
        }
        ready = true;
        voice.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String line) { tell(Integer.parseInt(line), "start"); }
            @Override public void onDone(String line) { tell(Integer.parseInt(line), "end"); }
            @Override public void onError(String line) { tell(Integer.parseInt(line), "error"); }
            @Override public void onRangeStart(String line, int start, int end, int frame) {
                tell(Integer.parseInt(line), "word", start);
            }
        });
        if (waiting != null) waiting.run();
        waiting = null;
    }

    private void tell(int id, String what) {
        tell(id, what, 0);
    }

    private void tell(int id, String what, int place) {
        String call = "globalThis.phoneVoice?.(" + id + ", '" + what + "', " + place + ")";
        web.post(() -> web.evaluateJavascript(call, null));
    }

    /** The person came back to the app. */
    void seen() {}

    /** The app was opened by tapping something it showed outside. */
    void opened(Intent how) {}

    void close() {
        waiting = null;
        ready = false;
        if (voice != null) voice.shutdown();
        voice = null;
    }
}
