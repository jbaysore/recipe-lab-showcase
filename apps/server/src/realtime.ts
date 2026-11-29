import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';

type RoomClient = {
  socket: WebSocket;
  role: 'owner' | 'guest';
};

const rooms = new Map<string, Set<RoomClient>>();

export function subscribeRoom(roomId: string, socket: WebSocket, role: 'owner' | 'guest') {
  const clients = rooms.get(roomId) ?? new Set<RoomClient>();
  const client = { socket, role };
  clients.add(client);
  rooms.set(roomId, clients);
  socket.on('close', () => {
    clients.delete(client);
    if (!clients.size) rooms.delete(roomId);
  });
}

export function broadcastRoom(roomId: string, payload: unknown) {
  const clients = rooms.get(roomId);
  if (!clients) return;
  const message = JSON.stringify(payload);
  for (const client of clients) {
    if (client.socket.readyState === 1) client.socket.send(message);
  }
}

export function cookingRoomId(sessionId: string) {
  return `cooking:${sessionId}`;
}

export function shoppingRoomId(tripId: string) {
  return `shopping:${tripId}`;
}

export function registerRealtime(fastify: FastifyInstance) {
  fastify.get('/api/ws/health', async () => ({ ok: true, rooms: rooms.size }));
}
