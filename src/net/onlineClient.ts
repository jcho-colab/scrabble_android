import mqtt, { type MqttClient } from 'mqtt';
import type { GameState, PendingPlacement } from '../game/types';

export type PlayerAction =
  | { kind: 'play'; placements: PendingPlacement[] }
  | { kind: 'swap'; tileIds: string[] }
  | { kind: 'pass' }
  | { kind: 'end'; byName: string };

export type HostMessage =
  | { type: 'waiting'; hostName: string; hostId: string; timestamp: number }
  | { type: 'state'; state: GameState; ackActionId?: string; timestamp: number }
  | { type: 'action_error'; actionId: string; message: string; timestamp: number };

export type GuestMessage =
  | { type: 'join'; guestId: string; guestName: string; timestamp: number }
  | { type: 'action'; guestId: string; actionId: string; turnNumber: number; action: PlayerAction; timestamp: number }
  | { type: 'sync_request'; guestId: string; timestamp: number };

export interface ChatPacket {
  type: 'chat';
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: number;
}

export const BROKER_URLS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt'
];

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomCode(length = 6): string {
  let code = '';
  for (let i = 0; i < length; i++) {
    code += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
  }
  return code;
}

export function generateClientId(prefix = 'scfr'): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface RoomConnectionCallbacks {
  onStatusChange: (status: 'connecting' | 'connected' | 'reconnecting' | 'error', detail?: string) => void;
  onHostMessage?: (msg: HostMessage) => void;
  onGuestMessage?: (msg: GuestMessage) => void;
  onChatMessage?: (msg: ChatPacket) => void;
}

export class OnlineRoomClient {
  private client: MqttClient | null = null;
  private roomCode = '';
  private role: 'host' | 'guest' = 'host';
  private brokerIndex = 0;
  private disposed = false;
  private callbacks: RoomConnectionCallbacks;

  constructor(callbacks: RoomConnectionCallbacks) {
    this.callbacks = callbacks;
  }

  private get hostTopic(): string {
    return `scrabble-fr-v1/room/${this.roomCode}/host`;
  }

  private get guestTopic(): string {
    return `scrabble-fr-v1/room/${this.roomCode}/guest`;
  }

  private get guestPendingTopic(): string {
    return `scrabble-fr-v1/room/${this.roomCode}/guest_pending`;
  }

  private get chatTopic(): string {
    return `scrabble-fr-v1/room/${this.roomCode}/chat`;
  }

  connect(roomCode: string, role: 'host' | 'guest'): void {
    this.disconnect();
    this.disposed = false;
    this.roomCode = roomCode.trim().toUpperCase();
    this.role = role;
    this.brokerIndex = 0;
    this.openSocket();
  }

  private openSocket(): void {
    if (this.disposed) return;
    const url = BROKER_URLS[this.brokerIndex % BROKER_URLS.length];
    this.callbacks.onStatusChange('connecting', `Connexion au relais (${this.brokerIndex + 1}/${BROKER_URLS.length})...`);

    const client = mqtt.connect(url, {
      clientId: generateClientId(this.role),
      clean: true,
      connectTimeout: 8000,
      reconnectPeriod: 3000,
      keepalive: 25
    });

    this.client = client;
    let connectedOnce = false;

    client.on('connect', () => {
      if (this.disposed) return;
      connectedOnce = true;
      const subscribeTopics =
        this.role === 'host'
          ? [this.guestTopic, this.guestPendingTopic, this.chatTopic]
          : [this.hostTopic, this.chatTopic];
      client.subscribe(subscribeTopics, { qos: 1 }, (err) => {
        if (err) {
          this.callbacks.onStatusChange('error', 'Impossible de rejoindre le salon.');
          return;
        }
        this.callbacks.onStatusChange('connected');
      });
    });

    client.on('reconnect', () => {
      if (!this.disposed) {
        this.callbacks.onStatusChange('reconnecting', 'Reconnexion en cours...');
      }
    });

    client.on('error', () => {
      if (this.disposed) return;
      if (!connectedOnce && this.brokerIndex + 1 < BROKER_URLS.length) {
        client.end(true);
        this.brokerIndex++;
        this.openSocket();
      } else {
        this.callbacks.onStatusChange('error', 'Erreur réseau lors de la connexion en ligne.');
      }
    });

    client.on('message', (topic, payload) => {
      if (this.disposed) return;
      const raw = payload.toString().trim();
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw);
        if (topic === this.hostTopic && this.callbacks.onHostMessage) {
          this.callbacks.onHostMessage(parsed as HostMessage);
        } else if (
          (topic === this.guestTopic || topic === this.guestPendingTopic) &&
          this.callbacks.onGuestMessage
        ) {
          this.callbacks.onGuestMessage(parsed as GuestMessage);
        } else if (topic === this.chatTopic && this.callbacks.onChatMessage) {
          this.callbacks.onChatMessage(parsed as ChatPacket);
        }
      } catch {
        // Ignore malformed packets
      }
    });
  }

  publishHost(msg: HostMessage, retain = true): void {
    if (!this.client || !this.client.connected) return;
    this.client.publish(this.hostTopic, JSON.stringify(msg), { qos: 1, retain });
  }

  publishGuest(msg: GuestMessage): void {
    if (!this.client || !this.client.connected) return;
    const json = JSON.stringify(msg);
    this.client.publish(this.guestTopic, json, { qos: 1, retain: false });
    if (msg.type === 'action') {
      this.client.publish(this.guestPendingTopic, json, { qos: 1, retain: true });
    }
  }

  clearGuestPending(): void {
    if (!this.client || !this.client.connected) return;
    this.client.publish(this.guestPendingTopic, '', { qos: 1, retain: true });
  }

  publishChat(msg: ChatPacket): void {
    if (!this.client || !this.client.connected) return;
    this.client.publish(this.chatTopic, JSON.stringify(msg), { qos: 1, retain: false });
  }

  disconnect(): void {
    this.disposed = true;
    if (this.client) {
      this.client.end(true);
      this.client = null;
    }
  }
}
