package io.github.parthgawli37.talkverse;

import android.content.ContentProvider;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.UUID;

/**
 * Files on their way between the page and other apps, each in a folder of its own in the cache. Another
 * app sees only the one file it was handed.
 */
public final class Files extends ContentProvider {
    private static final String PLACE = "io.github.parthgawli37.talkverse.files";

    /** An empty file with this name, or the nearest name that is safe. */
    static File make(Context context, String name) throws IOException {
        String safe = name.replaceAll("[\\p{Cntrl}/\\\\:*?\"<>|]", "_").replaceAll("^\\.+", "").trim();
        if (safe.length() > 120) safe = safe.substring(safe.length() - 120);
        File folder = new File(root(context), UUID.randomUUID().toString());
        File file = new File(folder, safe.isEmpty() ? "file" : safe);
        if (!folder.mkdirs() || !file.createNewFile()) throw new IOException("No room");
        return file;
    }

    static Uri uri(File file) {
        return new Uri.Builder().scheme(ContentResolver.SCHEME_CONTENT).authority(PLACE)
                .appendPath(file.getParentFile().getName()).appendPath(file.getName()).build();
    }

    /** Puts a copy in the phone's Downloads. */
    static void save(Context context, File file, String type) throws IOException {
        ContentResolver phone = context.getContentResolver();
        ContentValues about = new ContentValues();
        about.put(MediaStore.MediaColumns.DISPLAY_NAME, file.getName());
        about.put(MediaStore.MediaColumns.MIME_TYPE, type);
        about.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        about.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri to = phone.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, about);
        if (to == null) throw new IOException("Downloads said no");
        try (InputStream in = new FileInputStream(file); OutputStream out = phone.openOutputStream(to)) {
            byte[] part = new byte[65536];
            for (int n; (n = in.read(part)) > 0; ) out.write(part, 0, n);
        } catch (IOException e) {
            phone.delete(to, null, null);
            throw e;
        }
        ContentValues done = new ContentValues();
        done.put(MediaStore.MediaColumns.IS_PENDING, 0);
        phone.update(to, done, null, null);
    }

    /** What was handed over the last time the app ran is not needed any more. */
    static void clear(Context context) {
        File[] folders = root(context).listFiles();
        if (folders == null) return;
        for (File folder : folders) {
            File[] files = folder.listFiles();
            if (files != null) for (File file : files) file.delete();
            folder.delete();
        }
    }

    private static File root(Context context) {
        return new File(context.getCacheDir(), "files");
    }

    private File find(Uri uri) throws FileNotFoundException {
        if (uri.getPathSegments().size() != 2) throw new FileNotFoundException();
        File file = new File(new File(root(getContext()), uri.getPathSegments().get(0)), uri.getPathSegments().get(1));
        try {
            if (!file.getCanonicalPath().startsWith(root(getContext()).getCanonicalPath() + File.separator)) {
                throw new FileNotFoundException();
            }
        } catch (IOException e) {
            throw new FileNotFoundException();
        }
        return file;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        return ParcelFileDescriptor.open(find(uri), ParcelFileDescriptor.parseMode(mode));
    }

    @Override
    public String getType(Uri uri) {
        String name = String.valueOf(uri.getLastPathSegment());
        String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(
                name.substring(name.lastIndexOf('.') + 1).toLowerCase(java.util.Locale.ROOT));
        return type == null ? "application/octet-stream" : type;
    }

    @Override
    public Cursor query(Uri uri, String[] wanted, String where, String[] with, String order) {
        try {
            File file = find(uri);
            MatrixCursor row = new MatrixCursor(new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE});
            row.addRow(new Object[] {file.getName(), file.length()});
            return row;
        } catch (FileNotFoundException e) {
            return null;
        }
    }

    @Override public boolean onCreate() { return true; }
    @Override public Uri insert(Uri uri, ContentValues values) { return null; }
    @Override public int delete(Uri uri, String where, String[] with) { return 0; }
    @Override public int update(Uri uri, ContentValues values, String where, String[] with) { return 0; }
}
