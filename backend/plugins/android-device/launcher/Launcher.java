package com.deviceforge;

import android.content.Context;
import android.app.ActivityManager;
import android.content.ComponentName;
import android.graphics.ColorSpace;
import android.hardware.HardwareBuffer;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.os.Looper;
import android.os.UserHandle;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;

/** Run once under adb shell using app_process. No APK installation or background service. */
public final class Launcher {
    private static Context shellContext() throws Exception {
        if (Looper.myLooper() == null) Looper.prepareMainLooper();
        Class<?> thread = Class.forName("android.app.ActivityThread");
        Object main = thread.getMethod("systemMain").invoke(null);
        Context system = (Context) thread.getMethod("getSystemContext").invoke(main);
        int user = (int) Class.forName("android.app.ActivityManager").getMethod("getCurrentUser").invoke(null);
        UserHandle handle = (UserHandle) UserHandle.class.getMethod("of", int.class).invoke(null, user);
        return (Context) Context.class.getMethod("createPackageContextAsUser",
            String.class, int.class, UserHandle.class).invoke(system, "com.android.shell", 0, handle);
    }

    private static String icon(ResolveInfo entry, PackageManager packages) {
        Drawable image = entry.loadIcon(packages);
        Bitmap bitmap = Bitmap.createBitmap(72, 72, Bitmap.Config.ARGB_8888);
        try {
            image.setBounds(0, 0, 72, 72);
            image.draw(new Canvas(bitmap));
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            if (!bitmap.compress(Bitmap.CompressFormat.WEBP, 82, bytes)) return null;
            return Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
        } finally {
            bitmap.recycle();
        }
    }

    // Only use the system's saved task image. Never move a background activity to the front.
    private static String snapshot(int taskId) throws Exception {
        Class<?> manager = Class.forName("android.app.ActivityTaskManager");
        Object service = manager.getMethod("getService").invoke(null);
        Class<?> api = Class.forName("android.app.IActivityTaskManager");
        Object task;
        try {
            task = api.getMethod("getTaskSnapshot", int.class, boolean.class)
                .invoke(service, taskId, true);
        } catch (NoSuchMethodException newer) {
            task = api.getMethod("getTaskSnapshot", int.class, boolean.class, boolean.class)
                .invoke(service, taskId, true, false);
        }
        if (task == null) return null;
        Class<?> type = task.getClass();
        if (!Boolean.TRUE.equals(type.getMethod("isRealSnapshot").invoke(task))) return null;
        ColorSpace color = (ColorSpace) type.getMethod("getColorSpace").invoke(task);
        HardwareBuffer buffer;
        try {
            buffer = (HardwareBuffer) type.getMethod("getHardwareBuffer").invoke(task);
        } catch (NoSuchMethodException legacy) {
            Object graphic = type.getMethod("getSnapshot").invoke(task);
            buffer = (HardwareBuffer) HardwareBuffer.class.getMethod("createFromGraphicBuffer", graphic.getClass())
                .invoke(null, graphic);
        }
        if (buffer == null) return null;
        try (HardwareBuffer owned = buffer) {
            Bitmap image = Bitmap.wrapHardwareBuffer(owned, color);
            if (image == null) return null;
            Bitmap copy = image.copy(Bitmap.Config.ARGB_8888, false);
            image.recycle();
            if (copy == null) return null;
            float scale = Math.min(1f, 320f / Math.max(copy.getWidth(), copy.getHeight()));
            Bitmap small = Bitmap.createScaledBitmap(copy, Math.max(1, Math.round(copy.getWidth() * scale)),
                Math.max(1, Math.round(copy.getHeight() * scale)), true);
            if (small != copy) copy.recycle();
            try {
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                if (!small.compress(Bitmap.CompressFormat.WEBP, 72, bytes) || bytes.size() > 24576) return null;
                return Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
            } finally {
                small.recycle();
            }
        }
    }

    private static JSONArray recents(Context context) throws Exception {
        ActivityManager manager = context.getSystemService(ActivityManager.class);
        PackageManager packages = context.getPackageManager();
        JSONArray apps = new JSONArray();
        HashSet<String> seen = new HashSet<>();
        for (ActivityManager.RecentTaskInfo task : manager.getRecentTasks(16, 0)) {
            ComponentName entry = task.baseIntent == null ? null : task.baseIntent.getComponent();
            if (entry == null || task.baseIntent.hasCategory(Intent.CATEGORY_HOME)) continue;
            String id = entry.getPackageName();
            if (!seen.add(id)) continue;
            JSONObject app = new JSONObject().put("identifier", id).put("label", id);
            try {
                app.put("label", packages.getApplicationLabel(packages.getApplicationInfo(id, 0)).toString());
            } catch (Exception ignored) { /* Package removed since enumeration. */ }
            try {
                if (android.os.Build.VERSION.SDK_INT >= 30) app.put("preview", snapshot(task.persistentId));
            } catch (Exception | LinkageError ignored) { /* Unsupported or protected task. */ }
            apps.put(app);
            if (apps.length() == 8) break;
        }
        return apps;
    }

    public static void main(String[] args) throws Exception {
        Context context = shellContext();
        if (args.length == 1 && "recents".equals(args[0])) {
            System.out.println(recents(context));
            return;
        }
        PackageManager packages = context.getPackageManager();
        Intent intent = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> entries = packages.queryIntentActivities(intent, 0);
        Collections.sort(entries, new ResolveInfo.DisplayNameComparator(packages));
        JSONArray apps = new JSONArray();
        HashSet<String> seen = new HashSet<>();
        int remaining = 640 * 1024;
        for (ResolveInfo entry : entries) {
            String id = entry.activityInfo.packageName;
            if (!entry.activityInfo.exported || !seen.add(id)) continue;
            JSONObject app = new JSONObject().put("identifier", id);
            CharSequence label = entry.loadLabel(packages);
            app.put("label", label == null ? id : label.toString());
            if (remaining > 0) {
                try {
                    String data = icon(entry, packages);
                    if (data != null && data.length() <= remaining && data.length() <= 32768) {
                        remaining -= data.length();
                        app.put("icon", data);
                    }
                } catch (RuntimeException ignored) {
                    // A broken resource in one APK must not hide the remaining applications.
                }
            }
            apps.put(app);
        }
        System.out.println(apps);
    }
}
