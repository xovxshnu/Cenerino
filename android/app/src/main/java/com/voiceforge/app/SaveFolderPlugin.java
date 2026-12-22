package com.voiceforge.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.DocumentsContract;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Lets people choose where exports are saved, using Android's own folder picker. The app can only
 * reach the folder that was picked; it needs no storage permission.
 */
@CapacitorPlugin(name = "SaveFolder")
public class SaveFolderPlugin extends Plugin {
    private static final String PREFS = "cenerino.saveFolder";
    private static final String KEY_TREE = "tree";
    private static final int ACCESS = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;

    private static class OpenFile {
        Uri uri;
        OutputStream stream;
    }

    private final Map<String, OpenFile> open = new ConcurrentHashMap<>();

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Activity.MODE_PRIVATE);
    }

    private ContentResolver resolver() {
        return getContext().getContentResolver();
    }

    private Uri tree() {
        String saved = prefs().getString(KEY_TREE, null);
        return saved == null ? null : Uri.parse(saved);
    }

    private static Uri folderOf(Uri tree) {
        return DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
    }

    /** The name of a document, or null when it no longer exists or cannot be read. */
    private String nameOf(Uri document) {
        String[] columns = { DocumentsContract.Document.COLUMN_DISPLAY_NAME };
        try (Cursor cursor = resolver().query(document, columns, null, null, null)) {
            return cursor != null && cursor.moveToFirst() ? cursor.getString(0) : null;
        } catch (Exception error) {
            return null;
        }
    }

    private JSObject describe() {
        JSObject result = new JSObject();
        Uri tree = tree();
        if (tree == null) return result.put("chosen", false);
        String name = nameOf(folderOf(tree));
        return result.put("chosen", true).put("available", name != null).put("name", name == null ? "Chosen folder" : name);
    }

    private void release(Uri tree) {
        if (tree == null) return;
        try {
            resolver().releasePersistableUriPermission(tree, ACCESS);
        } catch (SecurityException ignored) {
            // The permission was already gone.
        }
    }

    @PluginMethod
    public void get(PluginCall call) {
        call.resolve(describe());
    }

    @PluginMethod
    public void pick(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(ACCESS | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        // Start in the current folder, or in Documents: Android refuses the top folder it would open.
        Uri tree = tree();
        Uri start = tree != null ? folderOf(tree) : DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", "primary:Documents");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) intent.putExtra(DocumentsContract.EXTRA_INITIAL_URI, start);
        try {
            startActivityForResult(call, intent, "picked");
        } catch (android.content.ActivityNotFoundException error) {
            call.reject("This phone has no folder picker");
        }
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri chosen = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || chosen == null) {
            call.resolve(describe().put("cancelled", true));
            return;
        }
        try {
            resolver().takePersistableUriPermission(chosen, ACCESS);
        } catch (SecurityException error) {
            call.reject("Android did not allow saving in that folder");
            return;
        }
        Uri previous = tree();
        prefs().edit().putString(KEY_TREE, chosen.toString()).apply();
        if (previous != null && !previous.equals(chosen)) release(previous);
        call.resolve(describe());
    }

    @PluginMethod
    public void clear(PluginCall call) {
        release(tree());
        prefs().edit().remove(KEY_TREE).apply();
        call.resolve(describe());
    }

    /** Creates a new file. Android adds a number to the name when it is already taken. */
    @PluginMethod
    public void begin(PluginCall call) {
        Uri tree = tree();
        String name = call.getString("name");
        if (tree == null || name == null) {
            call.reject("No save folder is chosen");
            return;
        }
        OpenFile file = new OpenFile();
        try {
            int dot = name.lastIndexOf('.');
            String mime = dot < 0 ? null : MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(dot + 1).toLowerCase());
            file.uri = DocumentsContract.createDocument(resolver(), folderOf(tree), mime == null ? "application/octet-stream" : mime, name);
            if (file.uri == null) throw new IOException("The folder did not accept a new file");
            file.stream = resolver().openOutputStream(file.uri, "w");
            if (file.stream == null) throw new IOException("The new file could not be opened");
        } catch (Exception error) {
            discard(file);
            call.reject(error.getMessage() == null ? "The folder is not available" : error.getMessage());
            return;
        }
        String id = UUID.randomUUID().toString();
        open.put(id, file);
        String saved = nameOf(file.uri);
        call.resolve(new JSObject().put("id", id).put("name", saved == null ? name : saved));
    }

    @PluginMethod
    public void write(PluginCall call) {
        OpenFile file = open.get(call.getString("id", ""));
        String data = call.getString("data");
        if (file == null || data == null) {
            call.reject("The file is not open");
            return;
        }
        try {
            file.stream.write(Base64.decode(data, Base64.DEFAULT));
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not write the file: " + error.getMessage());
        }
    }

    @PluginMethod
    public void end(PluginCall call) {
        OpenFile file = open.remove(call.getString("id", ""));
        if (file == null) {
            call.reject("The file is not open");
            return;
        }
        try {
            file.stream.close();
            call.resolve();
        } catch (IOException error) {
            discard(file);
            call.reject("Could not finish the file: " + error.getMessage());
        }
    }

    /** Removes a file this save started but could not finish. */
    @PluginMethod
    public void abort(PluginCall call) {
        OpenFile file = open.remove(call.getString("id", ""));
        if (file != null) discard(file);
        call.resolve();
    }

    private void discard(OpenFile file) {
        try {
            if (file.stream != null) file.stream.close();
        } catch (IOException ignored) {
            // It is being thrown away.
        }
        try {
            if (file.uri != null) DocumentsContract.deleteDocument(resolver(), file.uri);
        } catch (Exception ignored) {
            // Nothing more can be done for a folder that is gone.
        }
    }
}
