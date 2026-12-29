package io.github.parthgawli37.talkverse;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** The address of someone's online TalkVerse. */
final class Address {
    private static final String MARK = "<meta name=\"application-name\" content=\"TalkVerse\">";
    private static final String UNFINISHED = "TalkVerse is almost ready";
    private static final int MOST = 100_000;

    enum Answer { TALKVERSE, NOT_READY, SOMETHING_ELSE, NOTHING }

    private Address() {}

    /** https and the host, whatever part of the address was typed. Null if there is none. */
    static String tidy(String typed) {
        String text = typed.trim();
        if (!text.contains("://")) text = "https://" + text;
        try {
            URI uri = new URI(text);
            String host = uri.getHost();
            if (!"https".equalsIgnoreCase(uri.getScheme()) || host == null || !host.contains(".")) return null;
            if (uri.getUserInfo() != null) return null;
            return "https://" + host.toLowerCase(java.util.Locale.ROOT) + (uri.getPort() > 0 ? ":" + uri.getPort() : "");
        } catch (URISyntaxException e) {
            return null;
        }
    }

    /** Whether a page belongs to this address, and so may use the microphone. */
    static boolean owns(String address, String page) {
        return address != null && page != null && address.equals(tidy(page)) && page.contains("://");
    }

    /** Asks for the login page, so that a password is never typed into something else. */
    static Answer check(String address) {
        HttpURLConnection link = null;
        try {
            link = (HttpURLConnection) new URL(address + "/login").openConnection();
            link.setInstanceFollowRedirects(false);
            link.setConnectTimeout(15_000);
            link.setReadTimeout(25_000);
            int code = link.getResponseCode();
            String page = read(code >= 400 ? link.getErrorStream() : link.getInputStream());
            if (code == 200 && page.contains(MARK)) return Answer.TALKVERSE;
            return page.contains(UNFINISHED) ? Answer.NOT_READY : Answer.SOMETHING_ELSE;
        } catch (IOException e) {
            return Answer.NOTHING;
        } finally {
            if (link != null) link.disconnect();
        }
    }

    private static String read(InputStream from) throws IOException {
        if (from == null) return "";
        try (InputStream in = from) {
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            byte[] part = new byte[8192];
            for (int n; all.size() < MOST && (n = in.read(part)) > 0; ) all.write(part, 0, n);
            return new String(all.toByteArray(), StandardCharsets.UTF_8);
        }
    }
}
