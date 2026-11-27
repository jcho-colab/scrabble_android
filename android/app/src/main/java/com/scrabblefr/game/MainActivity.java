package com.scrabblefr.game;

import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(TurnNotifierPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onResume() {
        super.onResume();
        SharedPreferences prefs = getSharedPreferences(TurnMonitorService.PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(TurnMonitorService.KEY_FOREGROUND, true).apply();
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.cancelAll();
        }
    }

    @Override
    public void onPause() {
        SharedPreferences prefs = getSharedPreferences(TurnMonitorService.PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(TurnMonitorService.KEY_FOREGROUND, false).apply();
        super.onPause();
    }
}
