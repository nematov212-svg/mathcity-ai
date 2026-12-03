import { Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import jwt from 'jsonwebtoken';
import { config } from '../../config/env.js';
import { repository } from '../../utils/repository.js';
import { notifyUserOnAdminSupportMessage, cancelSupportSmsTimersForUser } from './supportSmsNotifier.js';

interface ClientMeta {
  ws: WebSocket;
  userId?: string;
  isAdmin?: boolean;
  username?: string;
  displayName?: string;
  lastMessageTime?: number;
  messageCountLastMin?: number;
  minuteWindowStart?: number;
}

export class SupportSocketManager {
  private static instance: SupportSocketManager;
  private wss: WebSocketServer | null = null;
  private userSockets = new Map<string, Set<WebSocket>>();
  private adminSockets = new Set<WebSocket>();
  private clientMetaMap = new WeakMap<WebSocket, ClientMeta>();

  private constructor() { }

  public static getInstance(): SupportSocketManager {
    if (!SupportSocketManager.instance) {
      SupportSocketManager.instance = new SupportSocketManager();
    }
    return SupportSocketManager.instance;
  }

  /**
   * Escape potential HTML/XSS characters
   */
  public sanitizeText(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  public init(server: HttpServer): void {
    this.wss = new WebSocketServer({ server, path: '/ws' });

    // Expose global helper for instant plan/coin updates
    (global as any).broadcastUserUpdate = (userId: string, data: any) => {
      this.sendToUser(userId, { type: 'user_update', data });
    };

    this.wss.on('connection', (ws: WebSocket, req) => {
      const meta: ClientMeta = { ws };
      this.clientMetaMap.set(ws, meta);

      // Authenticate via query string token if present (e.g. /ws?token=...)
      try {
        const url = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);
        const token = url.searchParams.get('token');
        if (token) {
          const ok = this.authenticateClient(ws, token);
          if (!ok) {
            setTimeout(() => {
              try { ws.close(4001, 'Unauthorized'); } catch (_) { }
            }, 50);
          }
        }
      } catch (_) { }

      // Heartbeat ping-pong
      (ws as any).isAlive = true;
      ws.on('pong', () => {
        (ws as any).isAlive = true;
      });

      ws.on('message', async (data) => {
        try {
          const raw = data.toString();
          const parsed = JSON.parse(raw);
          await this.handleClientMessage(ws, parsed);
        } catch (err: any) {
          ws.send(JSON.stringify({ type: 'error', message: 'Noto‘g‘ri formatdagi ma’lumot' }));
        }
      });

      ws.on('close', () => {
        this.removeSocket(ws);
      });

      ws.on('error', () => {
        this.removeSocket(ws);
      });
    });

    // Connection health monitor ping every 30s
    setInterval(() => {
      if (!this.wss) return;
      for (const client of this.wss.clients) {
        if ((client as any).isAlive === false) {
          client.terminate();
          continue;
        }
        (client as any).isAlive = false;
        client.ping();
      }
    }, 30000);

    console.log('🔌 [WebSocket] Real-time Support va bildirishnomalar serveri ishga tushdi (/ws).');
  }

  private authenticateClient(ws: WebSocket, token: string): boolean {
    const meta = this.clientMetaMap.get(ws);
    if (!meta) return false;

    try {
      const decoded = jwt.verify(token, config.jwtSecret) as any;
      if (decoded.role === 'ADMIN' || decoded.role === 'SUPER_ADMIN' || decoded.isAdmin === true || decoded.id === 'admin-01' || decoded.sub === 'admin') {
        meta.isAdmin = true;
        meta.userId = decoded.id || decoded.sub || 'admin';
        const wasOffline = this.adminSockets.size === 0;
        this.adminSockets.add(ws);
        ws.send(JSON.stringify({ type: 'auth_ok', authenticated: true, role: 'ADMIN' }));
        ws.send(JSON.stringify({ type: 'authenticated', role: 'ADMIN' }));
        if (wasOffline) {
          this.broadcastAllUsers({ type: 'support:admin_presence', isOnline: true });
        }
        return true;
      } else if (decoded.sub || decoded.userId) {
        const uid = String(decoded.sub || decoded.userId);
        const user = repository.getUserById(uid);
        if (user) {
          user.lastActiveAt = new Date().toISOString();
        } else {
          repository.ensureUserLoaded(uid).catch(() => { });
        }
        meta.userId = uid;
        meta.username = user?.username;
        meta.displayName = user?.displayName;
        meta.isAdmin = false;

        let set = this.userSockets.get(uid);
        const wasOffline = !set || set.size === 0;
        if (!set) {
          set = new Set();
          this.userSockets.set(uid, set);
        }
        set.add(ws);

        const activePlan = repository.getUserPlan(user);
        const adminOnline = this.isAdminOnline();
        ws.send(JSON.stringify({
          type: 'auth_ok',
          authenticated: true,
          role: 'USER',
          userId: uid,
          plan: activePlan,
          adminOnline,
        }));
        ws.send(JSON.stringify({
          type: 'authenticated',
          role: 'USER',
          userId: uid,
          plan: activePlan,
          adminOnline,
        }));

        if (wasOffline) {
          this.sendToAdmins({
            type: 'support:presence',
            userId: uid,
            isOnline: true,
            lastActiveAt: user?.lastActiveAt || new Date().toISOString(),
          });
        }

        // Upgrade pending SENT admin messages to DELIVERED when user connects
        repository.markSupportMessagesDelivered(uid, 'ADMIN').then((delivRes) => {
          if (delivRes.markedCount > 0) {
            this.sendToAdmins({
              type: 'support:messages_delivered',
              userId: uid,
              deliveredAt: delivRes.deliveredAt,
              deliveredIds: delivRes.deliveredIds,
            });
          }
        }).catch(() => {});
        return true;
      }
    } catch (_) {
      try {
        ws.send(JSON.stringify({ type: 'auth_error', message: 'Token yaroqsiz yoki muddati tugagan' }));
      } catch (_) { }
    }
    return false;
  }

  private async handleClientMessage(ws: WebSocket, payload: any): Promise<void> {
    const meta = this.clientMetaMap.get(ws);
    if (!meta) return;

    // 1. Explicit Auth payload
    if (payload.type === 'auth') {
      if (payload.token) {
        this.authenticateClient(ws, payload.token);
      }
      return;
    }

    // 2. User sending a message to Support
    if (payload.type === 'user_message') {
      if (!meta.userId || meta.isAdmin) {
        ws.send(JSON.stringify({ type: 'error', message: 'Avtorizatsiyadan o‘tish talab qilinadi' }));
        return;
      }

      const rawText = String(payload.text || payload.message || '').trim();
      if (!rawText) {
        ws.send(JSON.stringify({ type: 'error', message: 'Xabar bo‘sh bo‘lishi mumkin emas' }));
        return;
      }

      if (rawText.length > 1000) {
        ws.send(JSON.stringify({ type: 'error', message: 'Xabar uzunligi 1000 belgidan oshmasligi kerak' }));
        return;
      }

      // Rate limit check: min 2s between messages, max 10 msgs per minute
      const now = Date.now();
      if (meta.lastMessageTime && now - meta.lastMessageTime < 1500) {
        ws.send(JSON.stringify({ type: 'error', message: 'Iltimos, biroz kuting (rate limit)' }));
        return;
      }

      if (!meta.minuteWindowStart || now - meta.minuteWindowStart > 60000) {
        meta.minuteWindowStart = now;
        meta.messageCountLastMin = 1;
      } else {
        meta.messageCountLastMin = (meta.messageCountLastMin || 0) + 1;
        if (meta.messageCountLastMin > 10) {
          ws.send(JSON.stringify({ type: 'error', message: 'Bir daqiqada ko‘pi bilan 10 ta xabar yuborish mumkin' }));
          return;
        }
      }

      meta.lastMessageTime = now;
      const sanitized = this.sanitizeText(rawText);

      // Persist in DB
      const user = await repository.ensureUserLoaded(meta.userId);
      const msg = await repository.createSupportMessage(meta.userId, 'USER', sanitized, {
        replyToId: payload.replyToId ? String(payload.replyToId) : undefined,
        initialStatus: this.isAdminOnline() ? 'DELIVERED' : 'SENT',
      });

      // Confirm back to user
      ws.send(JSON.stringify({ type: 'message_sent', data: msg, message: msg }));

      // Broadcast real-time to all connected Admins
      this.sendToAdmins({
        type: 'support:new_message',
        threadId: msg.threadId,
        userId: meta.userId,
        message: msg,
        data: msg,
        user: {
          id: meta.userId,
          username: user?.username || meta.username || 'user',
          displayName: user?.displayName || meta.displayName || 'O‘quvchi',
          avatarUrl: user?.avatarUrl,
          plan: repository.getUserPlan(user),
        },
      });

      return;
    }

    // 2b. Typing indicator (User <-> Admin)
    if (payload.type === 'typing' || payload.type === 'support:typing') {
      const isTyping = payload.isTyping !== false && payload.typing !== false;
      if (meta.isAdmin) {
        const rawTarget = String(payload.targetUserId || payload.userId || payload.threadId || '').trim();
        if (!rawTarget) return;
        const targetUserId = await repository.resolveSupportUserIdAsync(rawTarget);
        if (targetUserId) {
          this.sendToUser(targetUserId, {
            type: 'support:typing',
            targetUserId,
            senderRole: 'ADMIN',
            isTyping,
          });
        }
      } else if (meta.userId) {
        this.sendToAdmins({
          type: 'support:typing',
          userId: meta.userId,
          senderRole: 'USER',
          isTyping,
        });
      }
      return;
    }

    // 3. Admin replying to a User
    if (payload.type === 'admin_reply') {
      if (!meta.isAdmin) {
        ws.send(JSON.stringify({ type: 'error', message: 'Faqat admin roli javob yoza oladi' }));
        return;
      }

      const rawTarget = String(payload.targetUserId || payload.userId || payload.threadId || '').trim();
      const targetUserId = await repository.resolveSupportUserIdAsync(rawTarget);
      const rawText = String(payload.text || payload.message || '').trim();

      if (!targetUserId || !rawText) {
        ws.send(JSON.stringify({ type: 'error', message: 'Foydalanuvchi va xabar matni kiritilishi shart' }));
        return;
      }

      const sanitized = this.sanitizeText(rawText);
      const msg = await repository.createSupportMessage(targetUserId, 'ADMIN', sanitized, {
        senderId: meta.userId || 'admin',
        replyToId: payload.replyToId ? String(payload.replyToId) : undefined,
        initialStatus: this.isUserOnline(targetUserId) ? 'DELIVERED' : 'SENT',
      });

      // Send to Admin confirmation
      ws.send(JSON.stringify({ type: 'admin_reply_sent', data: msg, message: msg, targetUserId, threadId: msg.threadId }));

      // Broadcast to User's active sockets in REAL TIME!
      this.sendToUser(targetUserId, {
        type: 'support:new_message',
        conversationId: msg.threadId,
        threadId: msg.threadId,
        message: msg,
        data: msg,
      });

      // Broadcast to all other Admins so their view updates
      this.sendToAdmins({
        type: 'support_thread_updated',
        conversationId: msg.threadId,
        threadId: msg.threadId,
        message: msg,
        data: msg,
        targetUserId,
      });

      repository.ensureUserLoaded(targetUserId).then((u) => {
        if (u) notifyUserOnAdminSupportMessage(u, msg).catch(() => { });
      }).catch(() => { });

      return;
    }

    // 4. Mark read
    if (payload.type === 'mark_read') {
      if (meta.isAdmin && payload.targetUserId) {
        const markRes = await repository.markSupportMessagesRead(payload.targetUserId, 'USER');
        this.sendToUser(payload.targetUserId, { type: 'support:messages_read', userId: payload.targetUserId, readAt: markRes.readAt, readMessageIds: markRes.readMessageIds });
        this.sendToUser(payload.targetUserId, { type: 'read', userId: payload.targetUserId, readAt: markRes.readAt, readMessageIds: markRes.readMessageIds });
        this.sendToAdmins({ type: 'thread_read', userId: payload.targetUserId, unreadCount: 0, readAt: markRes.readAt, readMessageIds: markRes.readMessageIds });
      } else if (meta.userId) {
        const markRes = await repository.markSupportMessagesRead(meta.userId, 'ADMIN');
        cancelSupportSmsTimersForUser(meta.userId);
        this.sendToUser(meta.userId, { type: 'messages_read', readAt: markRes.readAt, readMessageIds: markRes.readMessageIds });
        this.sendToUser(meta.userId, { type: 'read', readAt: markRes.readAt, readMessageIds: markRes.readMessageIds });
        this.sendToAdmins({ type: 'support:user_read', userId: meta.userId, readAt: markRes.readAt, readMessageIds: markRes.readMessageIds });
      }
      return;
    }
  }

  public isAdminOnline(): boolean {
    for (const ws of this.adminSockets) {
      if (ws.readyState === WebSocket.OPEN) return true;
    }
    return false;
  }

  public broadcastAllUsers(data: any): void {
    const msgStr = JSON.stringify(data);
    for (const sockets of this.userSockets.values()) {
      for (const ws of sockets) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(msgStr);
        }
      }
    }
  }

  public isUserOnline(userId: string): boolean {
    const sockets = this.userSockets.get(userId);
    if (!sockets || sockets.size === 0) return false;
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) return true;
    }
    return false;
  }

  public sendToUser(userId: string, data: any): void {
    const sockets = this.userSockets.get(userId);
    if (!sockets) return;
    const msgStr = JSON.stringify(data);
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(msgStr);
      }
    }
  }

  public sendToAdmins(data: any): void {
    const msgStr = JSON.stringify(data);
    for (const ws of this.adminSockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(msgStr);
      }
    }
  }

  public broadcastAll(data: any): void {
    const msgStr = JSON.stringify(data);
    if (!this.wss) return;
    for (const ws of this.wss.clients) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(msgStr);
      }
    }
  }

  private removeSocket(ws: WebSocket): void {
    const meta = this.clientMetaMap.get(ws);
    if (meta) {
      if (meta.isAdmin) {
        this.adminSockets.delete(ws);
        if (!this.isAdminOnline()) {
          this.broadcastAllUsers({ type: 'support:admin_presence', isOnline: false });
        }
      }
      if (meta.userId && !meta.isAdmin) {
        const set = this.userSockets.get(meta.userId);
        if (set) {
          set.delete(ws);
          if (set.size === 0) {
            this.userSockets.delete(meta.userId);
            const nowIso = new Date().toISOString();
            const user = repository.getUserById(meta.userId);
            if (user) {
              user.lastActiveAt = nowIso;
            }
            this.sendToAdmins({
              type: 'support:presence',
              userId: meta.userId,
              isOnline: false,
              lastActiveAt: nowIso,
            });
          }
        }
      }
    }
  }
}

export const supportSocketManager = SupportSocketManager.getInstance();
