import { Capacitor, registerPlugin } from '@capacitor/core';

export interface WatchedRoomConfig {
  roomCode: string;
  role: 'host' | 'guest';
  myPlayerIndex: number;
  myClientId: string;
  opponentName: string;
  lastTurnNumber: number;
}

interface TurnNotifierPluginInterface {
  requestPermission(): Promise<{ granted: boolean }>;
  setWatchedRooms(options: { rooms: WatchedRoomConfig[] }): Promise<void>;
  setAppForeground(options: { foreground: boolean }): Promise<void>;
}

const TurnNotifierNative = registerPlugin<TurnNotifierPluginInterface>('TurnNotifier');

export async function requestTurnNotificationPermission(): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await TurnNotifierNative.requestPermission();
      return res.granted;
    } catch {
      return false;
    }
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
    try {
      const perm = await Notification.requestPermission();
      return perm === 'granted';
    } catch {
      return false;
    }
  }
  return typeof Notification !== 'undefined' && Notification.permission === 'granted';
}

export async function syncBackgroundWatchedRooms(rooms: WatchedRoomConfig[]): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await TurnNotifierNative.setWatchedRooms({ rooms });
  } catch {
    // Ignore on non-native / unsupported platforms
  }
}

export async function notifyAppVisibility(foreground: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await TurnNotifierNative.setAppForeground({ foreground });
  } catch {
    // Ignore
  }
}

export function showWebTurnNotification(title: string, body: string): void {
  if (Capacitor.isNativePlatform()) return;
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden) {
    try {
      new Notification(title, { body });
    } catch {
      // Ignore
    }
  }
}
