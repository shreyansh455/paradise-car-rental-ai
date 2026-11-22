// RETIRED (22 Nov 2026): the old browser-only data layer / admin page. Not imported by the site any more, excluded
// from tsconfig; kept on disk until the owner approves deleting it. Do not import.

import { io, Socket } from 'socket.io-client';

class SocketService {
  private socket: Socket | null = null;
  private url: string = 'http://localhost:5000'; // Default dev URL

  constructor() {
    // Detect environment to set correct URL
    if (window.location.hostname !== 'localhost') {
      this.url = window.location.origin;
    }
  }

  connect() {
    if (this.socket?.connected) return;

    this.socket = io(this.url, {
      transports: ['websocket'], // Force websocket for stability
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
    });

    this.socket.on('connect', () => {
      console.log('PARADISE SIGNAL: Neural Link Established');
    });

    this.socket.on('connect_error', (err) => {
      console.warn('PARADISE SIGNAL: Link Unstable', err.message);
    });
  }

  disconnect() {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
  }

  emit(event: string, data: any) {
    if (this.socket && this.socket.connected) {
      this.socket.emit(event, data);
    }
  }

  on(event: string, callback: (data: any) => void) {
    if (!this.socket) this.connect();
    this.socket?.on(event, callback);
  }

  off(event: string) {
    this.socket?.off(event);
  }
}

export const socketService = new SocketService();
