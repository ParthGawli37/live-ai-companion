package io.github.parthgawli37.talkverse;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

/** What only the app without another computer offers: it says so, and shows new messages outside the app. */
final class PhoneBridge extends Bridge {
    private static final String MESSAGES = "messages";
    private static final String NOTE = "note";

    private final NotificationManager notices;

    PhoneBridge(MainActivity app, WebView web) {
        super(app, web);
        notices = app.getSystemService(NotificationManager.class);
        notices.createNotificationChannel(new NotificationChannel(
                MESSAGES, app.getString(R.string.messages), NotificationManager.IMPORTANCE_HIGH));
    }

    @JavascriptInterface
    public boolean alone() {
        return true;
    }

    @JavascriptInterface
    public boolean mayNotify() {
        return notices.areNotificationsEnabled();
    }

    /** The answer goes to phoneAllowed() in in-app.js, which then asks mayNotify(). */
    @JavascriptInterface
    public void askNotify() {
        app.runOnUiThread(() -> {
            Runnable tell = () -> web.evaluateJavascript("globalThis.phoneAllowed?.()", null);
            if (Build.VERSION.SDK_INT < 33 || mayNotify()) tell.run();
            else app.ask(Manifest.permission.POST_NOTIFICATIONS, tell);
        });
    }

    @JavascriptInterface
    public void notify(int number, String title, String text, String face) {
        Intent open = new Intent(app, MainActivity.class).putExtra(NOTE, number)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        Notification.Builder note = new Notification.Builder(app, MESSAGES)
                .setSmallIcon(R.drawable.bubble)
                .setColor(app.getColor(R.color.logo))
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setCategory(Notification.CATEGORY_MESSAGE)
                .setAutoCancel(true)
                .setContentIntent(PendingIntent.getActivity(
                        app, number, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        try {
            byte[] image = Base64.decode(face, Base64.DEFAULT);
            if (image.length > 0) note.setLargeIcon(Icon.createWithBitmap(BitmapFactory.decodeByteArray(image, 0, image.length)));
        } catch (RuntimeException e) {
            // It shows without a face.
        }
        notices.notify(number, note.build());
    }

    @JavascriptInterface
    public void unnotify(int number) {
        notices.cancel(number);
    }

    @Override
    void seen() {
        notices.cancelAll();
    }

    @Override
    void opened(Intent how) {
        if (how.hasExtra(NOTE)) web.evaluateJavascript("globalThis.phoneTapped?.(" + how.getIntExtra(NOTE, 0) + ")", null);
    }
}
