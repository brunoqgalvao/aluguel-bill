import { WebSocketServer, WebSocket } from 'ws';
import { Server } from 'http';

interface Client {
  ws: WebSocket;
  phone: string;
}

type BroadcastListener = (phone: string, payload: Record<string, unknown>) => void;

class WebSocketManager {
  private wss: WebSocketServer | null = null;
  private clients: Map<string, Set<WebSocket>> = new Map();
  private listeners: Set<BroadcastListener> = new Set();

  initialize(server: Server) {
    this.wss = new WebSocketServer({ server });

    this.wss.on('connection', (ws: WebSocket, req) => {
      const url = new URL(req.url || '', `http://${req.headers.host}`);
      const phone = url.searchParams.get('phone');

      if (!phone) {
        ws.close(1008, 'Phone number required');
        return;
      }

      // Add client to phone group
      if (!this.clients.has(phone)) {
        this.clients.set(phone, new Set());
      }
      this.clients.get(phone)!.add(ws);

      console.log(`WebSocket client connected: ${phone}`);

      ws.on('close', () => {
        const phoneClients = this.clients.get(phone);
        if (phoneClients) {
          phoneClients.delete(ws);
          if (phoneClients.size === 0) {
            this.clients.delete(phone);
          }
        }
        console.log(`WebSocket client disconnected: ${phone}`);
      });

      ws.on('error', (error) => {
        console.error(`WebSocket error for ${phone}:`, error);
      });
    });
  }

  onBroadcast(listener: BroadcastListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  broadcast(phone: string, message: Record<string, unknown>) {
    this.listeners.forEach((listener) => {
      try {
        listener(phone, message);
      } catch (error) {
        console.error(`WebSocket broadcast listener failed for ${phone}:`, error);
      }
    });

    const phoneClients = this.clients.get(phone);
    if (!phoneClients) {
      return;
    }

    const data = JSON.stringify(message);
    phoneClients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(data);
      }
    });
  }
}

export const wsManager = new WebSocketManager();
