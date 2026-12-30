package io.github.parthgawli37.talkverse;

import android.net.Uri;
import android.util.Log;
import android.webkit.CookieManager;
import android.webkit.WebView;
import com.chaquo.python.PyException;
import com.chaquo.python.Python;
import com.chaquo.python.android.AndroidPlatform;

/**
 * TalkVerse in the app itself: the same program a computer runs, started in this process
 * (src/companion/phone.py). It goes on for as long as Android keeps the app.
 */
final class Home {
    // As in phone.py. The page's storage belongs to it, so changing it would lose every chat.
    static final String ADDRESS = "http://127.0.0.1:18420";

    private static String password; // of this start; phone.py lets nothing in without it

    private Home() {}

    static void start(MainActivity app, Runnable ready, Runnable failed) {
        if (password != null) {
            enter(ready);
            return;
        }
        app.showWaiting(R.string.starting);
        new Thread(() -> {
            boolean good = run(app);
            app.runOnUiThread(() -> {
                if (good) enter(ready);
                else failed.run();
            });
        }, "start").start();
    }

    /** One start at a time, because the person can close and open the app while it is starting. */
    private static synchronized boolean run(MainActivity app) {
        if (password != null) return true;
        try {
            if (!Python.isStarted()) Python.start(new AndroidPlatform(app.getApplicationContext()));
            password = Python.getInstance().getModule("companion.phone")
                    .callAttr("start", app.getFilesDir().getPath(), new Keys(app.getApplicationContext())).toString();
            return true;
        } catch (PyException | IllegalStateException e) {
            Log.e("TalkVerse", "It did not start", e);
            return false;
        }
    }

    private static void enter(Runnable ready) {
        String cookie = "talkverse-app=" + password + "; Path=/; HttpOnly; SameSite=Strict";
        CookieManager.getInstance().setCookie(ADDRESS, cookie, done -> ready.run());
    }

    static boolean owns(String address, String page) {
        Uri to = Uri.parse(page);
        return "http".equals(to.getScheme()) && "127.0.0.1:18420".equals(to.getAuthority());
    }

    static Bridge bridge(MainActivity app, WebView web) {
        return new PhoneBridge(app, web);
    }
}
