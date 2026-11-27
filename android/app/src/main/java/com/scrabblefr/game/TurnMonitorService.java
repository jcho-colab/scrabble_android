package com.scrabblefr.game;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.media.RingtoneManager;
import android.os.Build;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.OutputStream;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;

import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

public class TurnMonitorService extends Service {
    public static final String PREFS_NAME = "scrabble_bg_prefs";
    public static final String KEY_WATCHED_ROOMS = "watched_rooms";
    public static final String KEY_FOREGROUND = "app_foreground";

    private static final String CHANNEL_SYNC = "scrabble_sync_channel";
    private static final String CHANNEL_TURNS = "scrabble_turns_channel";
    private static final int NOTIF_ID_SERVICE = 4101;
    private static final int NOTIF_ID_TURN_BASE = 4200;

    private static final String[] BROKER_HOSTS = new String[]{"broker.emqx.io", "broker.hivemq.com"};
    private static final int BROKER_PORT = 8883;

    public static final String ACTION_RELOAD = "com.scrabblefr.game.ACTION_RELOAD";

    private volatile boolean running = false;
    private volatile boolean forceReconnect = false;
    private Thread workerThread;
    private SSLSocket activeSocket;
    private final Map<String, Integer> lastNotifiedTurn = new HashMap<>();

    @Override
    public void onCreate() {
        super.onCreate();
        createChannels();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Notification serviceNotif = buildForegroundNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID_SERVICE, serviceNotif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(NOTIF_ID_SERVICE, serviceNotif);
        }

        if (intent != null && ACTION_RELOAD.equals(intent.getAction())) {
            forceReconnect = true;
            closeActiveSocket();
        }

        List<WatchedRoom> rooms = loadWatchedRooms();
        if (rooms.isEmpty()) {
            stopSelf();
            return START_NOT_STICKY;
        }

        if (!running) {
            running = true;
            workerThread = new Thread(this::runLoop, "ScrabbleTurnMonitor");
            workerThread.start();
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        closeActiveSocket();
        if (workerThread != null) {
            workerThread.interrupt();
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void closeActiveSocket() {
        SSLSocket s = activeSocket;
        activeSocket = null;
        if (s != null) {
            try {
                s.close();
            } catch (IOException ignored) {
            }
        }
    }

    private static class WatchedRoom {
        String roomCode;
        String role;
        int myPlayerIndex;
        String myClientId;
        String opponentName;
        int lastTurnNumber;
    }

    private List<WatchedRoom> loadWatchedRooms() {
        List<WatchedRoom> list = new ArrayList<>();
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_WATCHED_ROOMS, "[]");
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                WatchedRoom r = new WatchedRoom();
                r.roomCode = o.optString("roomCode", "").trim().toUpperCase();
                r.role = o.optString("role", "host");
                r.myPlayerIndex = o.optInt("myPlayerIndex", 0);
                r.myClientId = o.optString("myClientId", "");
                r.opponentName = o.optString("opponentName", "Votre ami");
                r.lastTurnNumber = o.optInt("lastTurnNumber", 1);
                if (!r.roomCode.isEmpty()) {
                    list.add(r);
                }
            }
        } catch (Exception ignored) {
        }
        return list;
    }

    private boolean isAppInForeground() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getBoolean(KEY_FOREGROUND, true);
    }

    private void runLoop() {
        int brokerIdx = 0;
        long backoffMs = 2000;

        while (running) {
            List<WatchedRoom> rooms = loadWatchedRooms();
            if (rooms.isEmpty()) {
                stopSelf();
                return;
            }

            forceReconnect = false;
            String host = BROKER_HOSTS[brokerIdx % BROKER_HOSTS.length];

            try {
                SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
                SSLSocket socket = (SSLSocket) factory.createSocket(host, BROKER_PORT);
                socket.setSoTimeout(25000);
                socket.startHandshake();
                activeSocket = socket;

                OutputStream out = socket.getOutputStream();
                DataInputStream in = new DataInputStream(socket.getInputStream());

                // 1. MQTT CONNECT
                String clientId = "scfrbg-" + Integer.toHexString(new Random().nextInt());
                sendConnect(out, clientId);
                int connAckType = readPacketType(in);
                if ((connAckType & 0xF0) != 0x20) {
                    throw new IOException("Expected CONNACK");
                }
                int connLen = readRemainingLength(in);
                byte[] connBody = new byte[connLen];
                in.readFully(connBody);
                if (connLen < 2 || connBody[1] != 0) {
                    throw new IOException("MQTT CONNACK rejected");
                }

                // 2. MQTT SUBSCRIBE to watched room topics
                List<String> topics = new ArrayList<>();
                Map<String, WatchedRoom> roomByCode = new HashMap<>();
                for (WatchedRoom r : rooms) {
                    roomByCode.put(r.roomCode, r);
                    if ("guest".equals(r.role)) {
                        topics.add("scrabble-fr-v1/room/" + r.roomCode + "/host");
                    } else {
                        topics.add("scrabble-fr-v1/room/" + r.roomCode + "/guest");
                        topics.add("scrabble-fr-v1/room/" + r.roomCode + "/guest_pending");
                    }
                    topics.add("scrabble-fr-v1/room/" + r.roomCode + "/chat");
                }
                sendSubscribe(out, 1, topics);
                backoffMs = 2000;

                // 3. Read loop with keepalive PINGREQ
                while (running && !forceReconnect) {
                    try {
                        int header = in.readUnsignedByte();
                        int remLen = readRemainingLength(in);
                        byte[] payloadBuf = new byte[remLen];
                        in.readFully(payloadBuf);

                        int pktType = header & 0xF0;
                        if (pktType == 0x30) { // PUBLISH
                            handlePublish(header, payloadBuf, roomByCode);
                        }
                    } catch (SocketTimeoutException timeout) {
                        // Send PINGREQ every 25s
                        out.write(new byte[]{(byte) 0xC0, 0x00});
                        out.flush();
                    }
                }
            } catch (Exception e) {
                brokerIdx++;
            } finally {
                closeActiveSocket();
            }

            if (running && !forceReconnect) {
                try {
                    Thread.sleep(backoffMs);
                } catch (InterruptedException ignored) {
                    break;
                }
                backoffMs = Math.min(backoffMs * 2, 20000);
            }
        }
    }

    private void handlePublish(int header, byte[] data, Map<String, WatchedRoom> roomByCode) {
        if (data.length < 2) return;
        int topicLen = ((data[0] & 0xFF) << 8) | (data[1] & 0xFF);
        int idx = 2;
        if (idx + topicLen > data.length) return;
        String topic = new String(data, idx, topicLen, StandardCharsets.UTF_8);
        idx += topicLen;

        int qos = (header >> 1) & 0x03;
        if (qos > 0) {
            idx += 2; // Skip packet ID
        }
        if (idx >= data.length) return;
        String jsonStr = new String(data, idx, data.length - idx, StandardCharsets.UTF_8);
        if (jsonStr.trim().isEmpty()) return;

        // Topic format: scrabble-fr-v1/room/<CODE>/<subtopic>
        String[] parts = topic.split("/");
        if (parts.length < 4) return;
        String roomCode = parts[2].toUpperCase();
        String subtopic = parts[3];

        WatchedRoom room = roomByCode.get(roomCode);
        if (room == null) return;

        if (isAppInForeground()) {
            return;
        }

        try {
            JSONObject obj = new JSONObject(jsonStr);
            String type = obj.optString("type", "");

            if ("host".equals(subtopic) && "state".equals(type)) {
                JSONObject state = obj.optJSONObject("state");
                if (state == null) return;
                String status = state.optString("status", "");
                int currIdx = state.optInt("currentPlayerIndex", -1);
                int turnNum = state.optInt("turnNumber", 0);

                if ("playing".equals(status) && currIdx == room.myPlayerIndex) {
                    int prevNotified = lastNotifiedTurn.containsKey(roomCode) ? lastNotifiedTurn.get(roomCode) : 0;
                    if (turnNum > room.lastTurnNumber && turnNum > prevNotified) {
                        lastNotifiedTurn.put(roomCode, turnNum);
                        postTurnNotification(
                                roomCode,
                                "C'est votre tour !",
                                room.opponentName + " a joué dans le salon " + roomCode + "."
                        );
                    }
                }
            } else if (("guest".equals(subtopic) || "guest_pending".equals(subtopic)) && "action".equals(type)) {
                int turnNum = obj.optInt("turnNumber", 0);
                int prevNotified = lastNotifiedTurn.containsKey(roomCode) ? lastNotifiedTurn.get(roomCode) : 0;
                    if (turnNum >= room.lastTurnNumber && turnNum > prevNotified) {
                    lastNotifiedTurn.put(roomCode, turnNum);
                    postTurnNotification(
                            roomCode,
                            "C'est votre tour !",
                            room.opponentName + " vient de jouer dans le salon " + roomCode + "."
                    );
                }
            } else if ("chat".equals(subtopic) && "chat".equals(type)) {
                String senderId = obj.optString("senderId", "");
                if (senderId.isEmpty() || !senderId.equals(room.myClientId)) {
                    String senderName = obj.optString("senderName", room.opponentName);
                    String text = obj.optString("text", "");
                    if (!text.isEmpty()) {
                        postTurnNotification(
                                roomCode + "_chat",
                                "Message de " + senderName,
                                text
                        );
                    }
                }
            }
        } catch (Exception ignored) {
        }
    }

    private void postTurnNotification(String roomCode, String title, String text) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(
                this,
                roomCode.hashCode(),
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification notif = new NotificationCompat.Builder(this, CHANNEL_TURNS)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(title)
                .setContentText(text)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION))
                .setVibrate(new long[]{0, 250, 120, 250})
                .setAutoCancel(true)
                .setContentIntent(pi)
                .build();

        nm.notify(NOTIF_ID_TURN_BASE + Math.abs(roomCode.hashCode() % 1000), notif);
    }

    private Notification buildForegroundNotification() {
        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(
                this,
                0,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        return new NotificationCompat.Builder(this, CHANNEL_SYNC)
                .setSmallIcon(android.R.drawable.stat_notify_sync)
                .setContentTitle("Scrabble FR en ligne")
                .setContentText("Surveillance des tours en arrière-plan active")
                .setPriority(NotificationCompat.PRIORITY_MIN)
                .setOngoing(true)
                .setContentIntent(pi)
                .build();
    }

    private void createChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;

            NotificationChannel syncChannel = new NotificationChannel(
                    CHANNEL_SYNC,
                    "Connexion en ligne",
                    NotificationManager.IMPORTANCE_MIN
            );
            syncChannel.setDescription("Maintient la réception des tours quand l'écran est éteint");
            nm.createNotificationChannel(syncChannel);

            NotificationChannel turnChannel = new NotificationChannel(
                    CHANNEL_TURNS,
                    "Notifications de tour",
                    NotificationManager.IMPORTANCE_HIGH
            );
            turnChannel.setDescription("Alerte lorsqu'un ami joue son tour");
            turnChannel.enableVibration(true);
            turnChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(turnChannel);
        }
    }

    private static void sendConnect(OutputStream out, String clientId) throws IOException {
        byte[] idBytes = clientId.getBytes(StandardCharsets.UTF_8);
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        // Protocol Name "MQTT"
        body.write(0x00);
        body.write(0x04);
        body.write('M');
        body.write('Q');
        body.write('T');
        body.write('T');
        body.write(0x04); // Protocol level 4 (3.1.1)
        body.write(0x02); // Clean session
        body.write(0x00);
        body.write(0x2D); // Keepalive 45s
        // Client ID
        body.write((idBytes.length >> 8) & 0xFF);
        body.write(idBytes.length & 0xFF);
        body.write(idBytes);

        byte[] varPayload = body.toByteArray();
        ByteArrayOutputStream pkt = new ByteArrayOutputStream();
        pkt.write(0x10);
        writeRemainingLength(pkt, varPayload.length);
        pkt.write(varPayload);
        out.write(pkt.toByteArray());
        out.flush();
    }

    private static void sendSubscribe(OutputStream out, int packetId, List<String> topics) throws IOException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        body.write((packetId >> 8) & 0xFF);
        body.write(packetId & 0xFF);
        for (String topic : topics) {
            byte[] tBytes = topic.getBytes(StandardCharsets.UTF_8);
            body.write((tBytes.length >> 8) & 0xFF);
            body.write(tBytes.length & 0xFF);
            body.write(tBytes);
            body.write(0x00); // QoS 0
        }
        byte[] varPayload = body.toByteArray();
        ByteArrayOutputStream pkt = new ByteArrayOutputStream();
        pkt.write(0x82);
        writeRemainingLength(pkt, varPayload.length);
        pkt.write(varPayload);
        out.write(pkt.toByteArray());
        out.flush();
    }

    private static int readPacketType(DataInputStream in) throws IOException {
        int b = in.read();
        if (b < 0) throw new EOFException();
        return b;
    }

    private static int readRemainingLength(DataInputStream in) throws IOException {
        int multiplier = 1;
        int value = 0;
        int encodedByte;
        do {
            encodedByte = in.read();
            if (encodedByte < 0) throw new EOFException();
            value += (encodedByte & 127) * multiplier;
            multiplier *= 128;
        } while ((encodedByte & 128) != 0);
        return value;
    }

    private static void writeRemainingLength(ByteArrayOutputStream out, int len) {
        do {
            int digit = len % 128;
            len /= 128;
            if (len > 0) digit |= 128;
            out.write(digit);
        } while (len > 0);
    }
}
