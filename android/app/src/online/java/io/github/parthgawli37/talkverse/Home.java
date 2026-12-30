package io.github.parthgawli37.talkverse;

import android.webkit.WebView;

/** Where TalkVerse is: online, at the address the person gave. The app in android/phone has another. */
final class Home {
    static final String ADDRESS = null; // asked and remembered by MainActivity

    private Home() {}

    static void start(MainActivity app, Runnable ready, Runnable failed) {
        ready.run();
    }

    static boolean owns(String address, String page) {
        return Address.owns(address, page);
    }

    static Bridge bridge(MainActivity app, WebView web) {
        return new Bridge(app, web);
    }
}
