package io.github.parthgawli37.talkverse;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.MimeTypeMap;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;
import java.io.File;
import java.io.IOException;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Shows TalkVerse as an app. The page does everything. Home.java says where it is: online, or for the app
 * in android/phone, in the app itself.
 */
public final class MainActivity extends Activity {
    private static final String ADDRESS = "address";
    private static final int MICROPHONE = 1;
    private static final int FILE = 2;
    private static final int OTHER = 3;

    private FrameLayout screen;
    private WebView web;
    private Bridge bridge;
    private View card; // a question or notice on top of the page
    private boolean failed;
    private long opened;
    private boolean dark; // the theme of the page, which can differ from the phone's
    private PermissionRequest asking;
    private Runnable asked; // what goes on after another permission was given or not
    private ValueCallback<Uri[]> picking;
    private File photo; // where the camera puts it

    private SharedPreferences saved() {
        return getSharedPreferences("talkverse", MODE_PRIVATE);
    }

    private String address() {
        if (Home.ADDRESS != null) return Home.ADDRESS;
        String home = getString(R.string.home);
        return saved().getString(ADDRESS, home.isEmpty() ? null : home);
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (state == null) Files.clear(this);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        screen = new FrameLayout(this);
        // Newer phones draw apps behind the clock, the camera and the keyboard. The page stays clear of them.
        screen.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets edge = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(edge.left, edge.top, edge.right, edge.bottom);
                return WindowInsets.CONSUMED;
            }
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        setContentView(screen);
        look(isNight());
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        if (address() == null) askAddress();
        else open();
    }

    private boolean isNight() {
        int mode = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return mode == Configuration.UI_MODE_NIGHT_YES;
    }

    void look(boolean dark) {
        this.dark = dark;
        if (card == null) paint(dark);
    }

    /** The colour behind the page, and dark or light signs in the phone's own bars. */
    @SuppressWarnings("deprecation")
    private void paint(boolean dark) {
        screen.setBackgroundColor(dark ? 0xff161918 : 0xffffffff);
        if (Build.VERSION.SDK_INT >= 30) {
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            getWindow().getInsetsController().setSystemBarsAppearance(dark ? 0 : light, light);
        } else {
            int light = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            getWindow().getDecorView().setSystemUiVisibility(dark ? 0 : light);
        }
    }

    // ---- The page ----

    private void open() {
        closeCard();
        closePage();
        failed = false;
        Home.start(this, this::show, this::stopped);
    }

    /** The logo, while Home gets ready. */
    void showWaiting(int words) {
        LinearLayout list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        list.setGravity(Gravity.CENTER);
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.bubble);
        logo.setColorFilter(getColor(R.color.logo));
        list.addView(logo, new LinearLayout.LayoutParams(dp(168), dp(168)));
        TextView note = text(getString(words), 16, R.color.soft);
        note.setGravity(Gravity.CENTER);
        list.addView(note);
        cover(list);
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void show() {
        if (isDestroyed()) return;
        closeCard();
        closePage();
        opened = SystemClock.elapsedRealtime();
        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false); // they speak first in calls
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        bridge = Home.bridge(this, web);
        web.addJavascriptInterface(bridge, "TalkVerseApp");
        web.setWebViewClient(new Page());
        web.setWebChromeClient(new Asks());
        screen.addView(web, 0, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.loadUrl(address() + "/");
    }

    private void stopped() {
        if (isDestroyed()) return;
        failed = true;
        if (web != null) {
            web.stopLoading();
            web.setVisibility(View.INVISIBLE); // Android's own error page
        }
        if (Home.ADDRESS != null) {
            showCard(R.string.offline_title, R.string.offline_text, null, button(R.string.again, true, v -> open()));
            return;
        }
        showCard(R.string.offline_title, R.string.offline_text, null,
                button(R.string.again, true, v -> open()),
                button(R.string.other_address, false, v -> askAddress()));
    }

    private void closePage() {
        if (web == null) return;
        bridge.close();
        screen.removeView(web);
        web.destroy();
        web = null;
    }

    private final class Page extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri to = request.getUrl();
            if (Home.owns(address(), to.toString())) return false;
            // Only the person's own TalkVerse opens in the app. Everything else goes to the browser.
            if ("https".equals(to.getScheme()) && request.hasGesture()) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, to).addCategory(Intent.CATEGORY_BROWSABLE));
                } catch (ActivityNotFoundException e) {
                    // A phone without a browser has nowhere to show it.
                }
            }
            return true;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (!request.isForMainFrame()) return;
            stopped();
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            // Android took the page's memory. Without this the whole app would close.
            // Twice in a row means that opening it again does not help by itself.
            boolean again = SystemClock.elapsedRealtime() - opened < 20_000;
            open();
            if (again) stopped();
            return true;
        }
    }

    private final class Asks extends WebChromeClient {
        @Override
        public void onPermissionRequest(PermissionRequest request) {
            boolean microphone = false;
            for (String what : request.getResources()) {
                microphone |= PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(what);
            }
            if (!microphone || !Home.owns(address(), request.getOrigin().toString())) {
                request.deny();
            } else if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                request.grant(new String[] {PermissionRequest.RESOURCE_AUDIO_CAPTURE});
            } else {
                if (asking != null) asking.deny();
                asking = request;
                requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, MICROPHONE);
            }
        }

        @Override
        public void onPermissionRequestCanceled(PermissionRequest request) {
            if (request == asking) asking = null;
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> chosen, FileChooserParams asked) {
            if (picking != null) picking.onReceiveValue(null);
            picking = chosen;
            photo = null;
            Intent pick = asked.isCaptureEnabled() ? camera() : files(asked);
            try {
                if (pick == null) throw new ActivityNotFoundException();
                startActivityForResult(pick, FILE);
            } catch (ActivityNotFoundException e) {
                picking = null;
                return false;
            }
            return true;
        }
    }

    private Intent files(WebChromeClient.FileChooserParams asked) {
        Set<String> types = new LinkedHashSet<>();
        for (String some : asked.getAcceptTypes()) {
            for (String one : some.split(",")) { // "image/*" or ".pdf"
                String type = one.trim().toLowerCase(Locale.ROOT);
                if (type.startsWith(".")) type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(type.substring(1));
                // One kind that Android does not know would hide those files, so then all are shown.
                if (type == null) return anyOf(Set.of(), asked);
                if (type.contains("/")) types.add(type);
            }
        }
        return anyOf(types, asked);
    }

    private static Intent anyOf(Set<String> types, WebChromeClient.FileChooserParams asked) {
        Intent pick = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE);
        pick.setType(types.size() == 1 ? types.iterator().next() : "*/*");
        if (types.size() > 1) pick.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
        return pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,
                asked.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE);
    }

    private Intent camera() {
        try {
            photo = Files.make(this, "photo.jpg");
        } catch (IOException e) {
            photo = null;
            return null;
        }
        Intent take = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, Files.uri(this, photo));
        take.setClipData(ClipData.newRawUri("", Files.uri(this, photo)));
        return take.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
    }

    /** Opens a file in another app, or with a text shares both. */
    void hand(File file, String type, String text) {
        Intent to = new Intent(text == null ? Intent.ACTION_VIEW : Intent.ACTION_SEND);
        if (text == null) {
            to.setDataAndType(Files.uri(this, file), type);
        } else {
            to.setType(type).putExtra(Intent.EXTRA_STREAM, Files.uri(this, file));
            if (!text.isEmpty()) to.putExtra(Intent.EXTRA_TEXT, text);
            to.setClipData(ClipData.newRawUri(file.getName(), Files.uri(this, file)));
        }
        to.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            startActivity(text == null ? to : Intent.createChooser(to, null));
        } catch (ActivityNotFoundException e) {
            say(R.string.no_app);
        }
    }

    void say(int words) {
        Toast.makeText(this, words, Toast.LENGTH_LONG).show();
    }

    void ask(String permission, Runnable then) {
        asked = then;
        requestPermissions(new String[] {permission}, OTHER);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        if (code == OTHER && asked != null) {
            Runnable then = asked;
            asked = null;
            then.run();
        }
        if (code != MICROPHONE || asking == null) return;
        PermissionRequest request = asking;
        asking = null;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
            request.grant(new String[] {PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        } else {
            request.deny();
        }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code != FILE || picking == null) return;
        Uri[] files = null;
        if (photo != null) {
            if (result == RESULT_OK && photo.length() > 0) files = new Uri[] {Files.uri(this, photo)};
            photo = null;
        } else if (result == RESULT_OK && data != null && data.getClipData() != null) {
            files = new Uri[data.getClipData().getItemCount()];
            for (int i = 0; i < files.length; i++) files[i] = data.getClipData().getItemAt(i).getUri();
        } else if (result == RESULT_OK && data != null && data.getData() != null) {
            files = new Uri[] {data.getData()};
        }
        picking.onReceiveValue(files);
        picking = null;
    }

    // ---- Back, and leaving ----

    /** For Android 12 and older. Newer phones use the callback registered in onCreate. */
    @SuppressLint("GestureBackNavigation")
    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        back();
    }

    private void back() {
        if (card != null && web != null && !failed) closeCard();
        // static/phone.js adds a step whenever there is something to close.
        else if (card == null && web != null && web.canGoBack()) web.goBack();
        else moveTaskToBack(true);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (bridge != null && web != null) bridge.seen();
    }

    @Override
    protected void onNewIntent(Intent how) {
        super.onNewIntent(how);
        if (bridge != null && web != null) bridge.opened(how);
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush(); // or the login could be lost when Android stops the app
    }

    @Override
    protected void onDestroy() {
        closePage();
        super.onDestroy();
    }

    // ---- Questions and notices ----

    void askAddress() {
        EditText field = new EditText(this);
        field.setHint(R.string.setup_hint);
        field.setSingleLine(true);
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        field.setImeOptions(EditorInfo.IME_ACTION_GO);
        field.setText(address());
        field.setTextColor(getColor(R.color.ink));
        TextView note = text(null, 16, R.color.ink);
        note.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        Button go = button(R.string.setup_go, true, null);
        go.setOnClickListener(v -> {
            String wanted = Address.tidy(field.getText().toString());
            if (wanted == null) {
                note.setText(R.string.bad_address);
                return;
            }
            go.setEnabled(false);
            note.setText(R.string.setup_checking);
            new Thread(() -> {
                Address.Answer answer = Address.check(wanted);
                runOnUiThread(() -> {
                    if (isDestroyed() || !go.isAttachedToWindow()) return;
                    go.setEnabled(true);
                    switch (answer) {
                        case TALKVERSE:
                            saved().edit().putString(ADDRESS, wanted).apply();
                            open();
                            break;
                        case NOT_READY: note.setText(R.string.not_ready); break;
                        case SOMETHING_ELSE: note.setText(R.string.not_talkverse); break;
                        default: note.setText(R.string.no_answer);
                    }
                });
            }).start();
        });
        field.setOnEditorActionListener((v, action, event) -> go.isEnabled() && go.performClick());
        showCard(R.string.setup_title, R.string.setup_text, field, go, note);
    }

    private void showCard(int title, int words, View first, View... rest) {
        closeCard();
        int gap = dp(16);
        LinearLayout list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        list.setPadding(dp(24), dp(72), dp(24), dp(24));
        TextView head = text(getString(title), 28, R.color.ink);
        head.setTypeface(head.getTypeface(), android.graphics.Typeface.BOLD);
        head.setAccessibilityHeading(true);
        list.addView(head);
        list.addView(text(getString(words), 17, R.color.soft), below(gap));
        if (first != null) list.addView(first, below(gap));
        for (View view : rest) list.addView(view, below(gap));
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(getColor(R.color.back));
        scroll.setClickable(true); // nothing goes through to the page
        scroll.setDefaultFocusHighlightEnabled(false);
        scroll.addView(list);
        cover(scroll);
    }

    private void cover(View view) {
        closeCard();
        card = view;
        screen.addView(view);
        paint(isNight()); // these cards follow the phone
        screen.setBackgroundColor(getColor(R.color.back));
    }

    private void closeCard() {
        if (card == null) return;
        screen.removeView(card);
        card = null;
        look(dark);
    }

    private LinearLayout.LayoutParams below(int gap) {
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        at.topMargin = gap;
        return at;
    }

    private TextView text(String words, int size, int color) {
        TextView view = new TextView(this);
        view.setText(words);
        view.setTextSize(size);
        view.setTextColor(getColor(color));
        return view;
    }

    private Button button(int words, boolean main, View.OnClickListener act) {
        Button view = new Button(this);
        view.setText(words);
        view.setAllCaps(false);
        view.setTextSize(17);
        view.setMinHeight(dp(52));
        view.setGravity(Gravity.CENTER);
        view.setTextColor(getColor(main ? R.color.on_lamp : R.color.ink));
        GradientDrawable shape = new GradientDrawable();
        shape.setCornerRadius(dp(26));
        if (main) shape.setColor(getColor(R.color.lamp));
        else shape.setStroke(dp(1), getColor(R.color.soft));
        view.setBackground(shape);
        view.setOnClickListener(act);
        return view;
    }

    private int dp(int size) {
        return Math.round(size * getResources().getDisplayMetrics().density);
    }
}
