package com.scrabblefr.game;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
        name = "TurnNotifier",
        permissions = {
                @Permission(
                        strings = {Manifest.permission.POST_NOTIFICATIONS},
                        alias = "notifications"
                )
        }
)
public class TurnNotifierPlugin extends Plugin {

    @PluginMethod
    public void requestPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (getPermissionState("notifications") != PermissionState.GRANTED) {
                requestPermissionForAlias("notifications", call, "notificationsPermsCallback");
                return;
            }
        }
        JSObject ret = new JSObject();
        ret.put("granted", true);
        call.resolve(ret);
    }

    @PermissionCallback
    private void notificationsPermsCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("notifications") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void setWatchedRooms(PluginCall call) {
        JSArray rooms = call.getArray("rooms", new JSArray());
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(TurnMonitorService.PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putString(TurnMonitorService.KEY_WATCHED_ROOMS, rooms.toString()).apply();

        Intent serviceIntent = new Intent(ctx, TurnMonitorService.class);
        if (rooms.length() > 0) {
            serviceIntent.setAction(TurnMonitorService.ACTION_RELOAD);
            ContextCompat.startForegroundService(ctx, serviceIntent);
        } else {
            ctx.stopService(serviceIntent);
        }
        call.resolve();
    }

    @PluginMethod
    public void setAppForeground(PluginCall call) {
        boolean foreground = Boolean.TRUE.equals(call.getBoolean("foreground", true));
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(TurnMonitorService.PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(TurnMonitorService.KEY_FOREGROUND, foreground).apply();

        if (foreground) {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancelAll();
            }
        }
        call.resolve();
    }
}
