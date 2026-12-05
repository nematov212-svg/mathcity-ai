import http from 'http';
import request from 'supertest';
import WebSocket from 'ws';
import { app } from '../src/app.js';
import { repository } from '../src/utils/repository.js';
import { supportSocketManager } from '../src/modules/support/support.socket.js';
import { smsService } from '../src/modules/sms/sms.service.js';
import {
  SUPPORT_SMS_ALERT_TEXT,
  SUPPORT_SMS_COOLDOWN_MS,
  cancelSupportSmsTimersForUser,
  notifyUserOnAdminSupportMessage,
  resetSupportSmsCooldowns,
} from '../src/modules/support/supportSmsNotifier.js';

describe('Support Chat & Gift Plan Full-Stack Flow', () => {
  let adminToken: string;
  let userToken: string;
  let userId: string;
  let username: string;
  let threadId: string;
  let server: http.Server;
  let wsPort: number;

  beforeAll(async () => {
    // 1. Admin login
    const adminRes = await request(app)
      .post('/api/admin/login')
      .send({ username: process.env.ADMIN_LOGIN!, password: process.env.TEST_ADMIN_PASSWORD! });
    expect(adminRes.status).toBe(200);
    adminToken = adminRes.body.data.token;

    // 2. Student registration
    const uniq = Date.now().toString().slice(-6);
    username = `suppuser_${uniq}`;
    const regRes = await request(app)
      .post('/api/auth/register')
      .send({
        displayName: 'Support Flow User',
        username,
        loginOrEmail: `suppflow_${uniq}@mathcity.ai`,
        password: 'Password123!',
        confirmPassword: 'Password123!',
      });
    expect(regRes.status).toBe(201);
    userToken = regRes.body.data.token;
    userId = regRes.body.data.user.id;
    username = regRes.body.data.user.username || username;

    // 3. Spin up ephemeral HTTP + WebSocket server for realtime tests
    server = http.createServer(app);
    supportSocketManager.init(server);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        wsPort = addr.port;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
  });

  it('1. User sends "Salom" -> persists and Admin receives thread with username and realtime support:new_message WS event', async () => {
    const adminWs = new WebSocket(`ws://127.0.0.1:${wsPort}/ws?token=${encodeURIComponent(adminToken)}`);
    const receivedEvents: any[] = [];

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Admin WS connect timeout')), 5000);
      adminWs.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        receivedEvents.push(msg);
        if (msg.type === 'auth_ok') {
          clearTimeout(timeout);
          resolve();
        }
      });
    });

    const msgPromise = new Promise<any>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Did not receive support:new_message')), 5000);
      adminWs.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'support:new_message') {
          clearTimeout(timeout);
          resolve(msg);
        }
      });
    });

    const sendRes = await request(app)
      .post('/api/support/messages')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ message: 'Salom' });

    expect(sendRes.status).toBe(200);
    expect(sendRes.body.success).toBe(true);
    expect(sendRes.body.data.message).toBe('Salom');
    expect(sendRes.body.data.threadId).toBeDefined();
    threadId = sendRes.body.data.threadId;

    const wsEvent = await msgPromise;
    expect(wsEvent.type).toBe('support:new_message');
    expect(wsEvent.user?.username).toBe(username);
    expect(wsEvent.message?.text || wsEvent.message?.message).toBe('Salom');

    adminWs.close();

    // Admin fetches threads with search & filter
    const threadsRes = await request(app)
      .get(`/api/admin/support/threads?search=${encodeURIComponent(username)}&filter=unread`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(threadsRes.status).toBe(200);
    expect(threadsRes.body.success).toBe(true);
    const found = threadsRes.body.data.find((t: any) => t.userId === userId);
    expect(found).toBeDefined();
    expect(found.username).toBe(username);
    expect(found.unreadCount).toBeGreaterThanOrEqual(1);
    expect(found.lastMessage).toContain('Salom');
    threadId = found.threadId;
  });

  it('2. Admin reads thread messages via /messages & replies -> User receives realtime event and history persists', async () => {
    const userWs = new WebSocket(`ws://127.0.0.1:${wsPort}/ws?token=${encodeURIComponent(userToken)}`);
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('User WS auth timeout')), 5000);
      userWs.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'auth_ok') {
          clearTimeout(timeout);
          resolve();
        }
      });
    });

    const getRes = await request(app)
      .get(`/api/admin/support/threads/${threadId}/messages`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.user.username).toBe(username);
    expect(getRes.body.data.messages.some((m: any) => (m.text || m.message) === 'Salom')).toBe(true);

    const userEventPromise = new Promise<any>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('User did not receive admin reply WS event')), 5000);
      userWs.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'support:new_message') {
          clearTimeout(timeout);
          resolve(msg);
        }
      });
    });

    const replyRes = await request(app)
      .post(`/api/admin/support/threads/${threadId}/messages`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ text: 'Vaalaykum salom! Qanday yordam bera olaman?' });

    expect(replyRes.status).toBe(201);
    expect(replyRes.body.success).toBe(true);

    const userEvent = await userEventPromise;
    expect(userEvent.message.senderRole).toBe('ADMIN');
    expect(userEvent.message.text).toContain('Vaalaykum salom');

    userWs.close();

    // User fetches chat history + marks read
    const userHistRes = await request(app)
      .get('/api/support/messages')
      .set('Authorization', `Bearer ${userToken}`);
    expect(userHistRes.status).toBe(200);
    expect(userHistRes.body.data.some((m: any) => m.text.includes('Vaalaykum salom'))).toBe(true);

    const readRes = await request(app)
      .post('/api/support/read')
      .set('Authorization', `Bearer ${userToken}`);
    expect(readRes.status).toBe(200);
  });

  it('3. Admin gifts PRO (30d) and MAX (14d custom) without adding revenue to reports/finance/dashboard', async () => {
    const beforeReports = await request(app)
      .get('/api/admin/reports/plans?range=all')
      .set('Authorization', `Bearer ${adminToken}`);
    const beforeDash = await request(app)
      .get('/api/admin/dashboard')
      .set('Authorization', `Bearer ${adminToken}`);
    const beforeFinance = await request(app)
      .get('/api/admin/finance/overview')
      .set('Authorization', `Bearer ${adminToken}`);

    const revBeforeReports = beforeReports.body.data.totalRevenueUzs;
    const revBeforeDash = beforeDash.body.data.verifiedRevenueUzs;
    const revBeforeFin = beforeFinance.body.data.verifiedRevenueUzs;

    // Gift PRO 30 days
    const proGiftRes = await request(app)
      .post(`/api/admin/users/${userId}/gift-plan`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ plan: 'PRO', days: 30 });

    expect(proGiftRes.status).toBe(200);
    expect(proGiftRes.body.success).toBe(true);
    expect(proGiftRes.body.data.plan).toBe('PRO');
    expect(proGiftRes.body.data.transaction.paymentMethod).toBe('GIFT');
    expect(proGiftRes.body.data.transaction.status).toBe('GIFT');
    expect(proGiftRes.body.data.transaction.amountUzs).toBe(0);

    let u = repository.getUserById(userId)!;
    expect(repository.getUserPlan(u)).toBe('PRO');

    // Gift MAX custom 14 days
    const maxGiftRes = await request(app)
      .post(`/api/admin/users/${userId}/gift-plan`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ plan: 'MAX', days: 14 });

    expect(maxGiftRes.status).toBe(200);
    expect(maxGiftRes.body.data.plan).toBe('MAX');

    u = repository.getUserById(userId)!;
    expect(repository.getUserPlan(u)).toBe('MAX');

    // Chat history should contain gift notifications
    const userMsgs = await request(app)
      .get('/api/support/messages')
      .set('Authorization', `Bearer ${userToken}`);
    expect(
      userMsgs.body.data.some((m: any) => m.text.includes('Pro') && m.text.includes('sovg‘a qilindi'))
    ).toBe(true);
    expect(
      userMsgs.body.data.some((m: any) => m.text.includes('Max') && m.text.includes('sovg‘a qilindi'))
    ).toBe(true);

    // Verify GIFT appears in payment transactions ledger with 0 UZS & status=GIFT
    const txRes = await request(app)
      .get('/api/admin/payments/transactions')
      .set('Authorization', `Bearer ${adminToken}`);
    const giftTxs = txRes.body.data.transactions.filter(
      (t: any) => t.userId === userId && t.status === 'GIFT'
    );
    expect(giftTxs.length).toBeGreaterThanOrEqual(2);

    // Verify Revenue totals DID NOT CHANGE
    const afterReports = await request(app)
      .get('/api/admin/reports/plans?range=all')
      .set('Authorization', `Bearer ${adminToken}`);
    const afterDash = await request(app)
      .get('/api/admin/dashboard')
      .set('Authorization', `Bearer ${adminToken}`);
    const afterFinance = await request(app)
      .get('/api/admin/finance/overview')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(afterReports.body.data.totalRevenueUzs).toBe(revBeforeReports);
    expect(afterDash.body.data.verifiedRevenueUzs).toBe(revBeforeDash);
    expect(afterFinance.body.data.verifiedRevenueUzs).toBe(revBeforeFin);

    // Simulate expiration -> automatically reverts to FREE
    u.planExpiresAt = new Date(Date.now() - 1000).toISOString();
    u.subscription.proExpiresAt = u.planExpiresAt;
    expect(repository.getUserPlan(u)).toBe('FREE');
  });

  it('4. Strict per-user isolation: Admin->User1 message NEVER leaks to User2 (HTTP, WS, or conversations)', async () => {
    const uniq = `${Date.now().toString().slice(-6)}_${Math.floor(Math.random() * 1000)}`;
    const reg2 = await request(app)
      .post('/api/auth/register')
      .send({
        displayName: 'Isolated User Two',
        username: `isouser2_${uniq}`,
        loginOrEmail: `isouser2_${uniq}@mathcity.ai`,
        password: 'Password123!',
        confirmPassword: 'Password123!',
      });
    expect(reg2.status).toBe(201);
    const user2Token = reg2.body.data.token as string;
    const user2Id = reg2.body.data.user.id as string;

    // Connect WS for both users
    const connectUserWs = async (tok: string) => {
      const ws = new WebSocket(`ws://127.0.0.1:${wsPort}/ws?token=${encodeURIComponent(tok)}`);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('WS auth timeout')), 5000);
        ws.on('message', (raw) => {
          const d = JSON.parse(raw.toString());
          if (d.type === 'auth_ok') {
            clearTimeout(timer);
            resolve();
          }
        });
      });
      return ws;
    };

    const ws1 = await connectUserWs(userToken);
    const ws2 = await connectUserWs(user2Token);
    const user2Events: any[] = [];
    ws2.on('message', (raw) => {
      user2Events.push(JSON.parse(raw.toString()));
    });

    const user1Promise = new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('User1 WS reply timeout')), 5000);
      ws1.on('message', (raw) => {
        const d = JSON.parse(raw.toString());
        if (d.type === 'support:new_message') {
          clearTimeout(timer);
          resolve(d);
        }
      });
    });

    const secretText = `Faqat birinchi foydalanuvchi uchun maxfiy javob ${uniq}`;
    const sendRes = await request(app)
      .post(`/api/admin/support/${userId}/messages`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ text: secretText });

    expect(sendRes.status).toBe(201);
    const ws1Payload = await user1Promise;
    expect(ws1Payload.message.text).toBe(secretText);

    // Wait briefly to guarantee user2 did NOT receive anything over WS
    await new Promise((r) => setTimeout(r, 150));
    expect(user2Events.some((e) => JSON.stringify(e).includes(secretText))).toBe(false);

    ws1.close();
    ws2.close();

    // Check unread-count BEFORE GET /messages (since GET /messages auto-marks read)
    const unreadRes = await request(app)
      .get('/api/support/unread-count')
      .set('Authorization', `Bearer ${userToken}`);
    expect(unreadRes.status).toBe(200);
    expect(unreadRes.body.data.unreadCount).toBeGreaterThanOrEqual(1);

    await request(app)
      .post('/api/support/read')
      .set('Authorization', `Bearer ${userToken}`);
    const clearedUnread = await request(app)
      .get('/api/support/unread-count')
      .set('Authorization', `Bearer ${userToken}`);
    expect(clearedUnread.body.data.unreadCount).toBe(0);

    // HTTP checks: User1 sees it; User2 does NOT see it; /conversations separates both
    const u1Msgs = await request(app)
      .get('/api/support/messages')
      .set('Authorization', `Bearer ${userToken}`);
    expect(u1Msgs.status).toBe(200);
    expect(u1Msgs.body.data.some((m: any) => m.text === secretText)).toBe(true);

    const u2Msgs = await request(app)
      .get('/api/support/messages')
      .set('Authorization', `Bearer ${user2Token}`);
    expect(u2Msgs.status).toBe(200);
    expect(u2Msgs.body.data.some((m: any) => m.text === secretText)).toBe(false);

    const u2AdminView = await request(app)
      .get(`/api/admin/support/${user2Id}/messages`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(u2AdminView.status).toBe(200);
    expect(u2AdminView.body.data.messages.some((m: any) => m.text === secretText)).toBe(false);

    const convs = await request(app)
      .get('/api/admin/support/conversations?filter=all')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(convs.status).toBe(200);
    expect(convs.body.data.some((c: any) => c.userId === userId)).toBe(true);

    // Non-admin and IDOR checks
    const studentOnAdmin = await request(app)
      .post(`/api/admin/support/${userId}/messages`)
      .set('Authorization', `Bearer ${user2Token}`)
      .send({ text: 'Unauthorized admin post' });
    expect(studentOnAdmin.status).toBe(403);

    const studentListAdmin = await request(app)
      .get('/api/admin/support/conversations')
      .set('Authorization', `Bearer ${user2Token}`);
    expect(studentListAdmin.status).toBe(403);

    const idorRead = await request(app)
      .get(`/api/support/messages?userId=${userId}`)
      .set('Authorization', `Bearer ${user2Token}`);
    expect(idorRead.status).toBe(403);

    const idorUnread = await request(app)
      .get(`/api/support/unread-count?userId=${userId}`)
      .set('Authorization', `Bearer ${user2Token}`);
    expect(idorUnread.status).toBe(403);

    const idorPost = await request(app)
      .post('/api/support/messages')
      .set('Authorization', `Bearer ${user2Token}`)
      .send({ message: 'IDOR attempt', userId });
    expect(idorPost.status).toBe(403);
  });

  it('5. Cursor pagination, XSS sanitization, and offline/unread 30m cooldown SMS alerts only notify target user', async () => {
    resetSupportSmsCooldowns();

    // Send XSS-containing payload via admin route -> sanitized & persisted
    const xssSend = await request(app)
      .post(`/api/admin/support/${userId}/messages`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ text: '<script>alert("xss")</script>' });
    expect(xssSend.status).toBe(201);
    expect(xssSend.body.data.text).not.toContain('<script>');
    expect(xssSend.body.data.text).toContain('&lt;script&gt;');

    // Cursor pagination check (?limit=2 -> nextCursor)
    const page1 = await request(app)
      .get(`/api/admin/support/${userId}/messages?limit=2`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(page1.status).toBe(200);
    expect(page1.body.data.messages.length).toBeLessThanOrEqual(2);
    expect(page1.body.data.hasMore).toBe(true);
    expect(page1.body.data.nextCursor).toBeTruthy();

    const page2 = await request(app)
      .get(`/api/admin/support/${userId}/messages?limit=2&cursor=${encodeURIComponent(page1.body.data.nextCursor)}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(page2.status).toBe(200);
    const page1Ids = new Set(page1.body.data.messages.map((m: any) => m.id));
    for (const m of page2.body.data.messages) {
      expect(page1Ids.has(m.id)).toBe(false);
    }

    // SMS isolation & 30-min rate limit checks
    const u1 = repository.getUserById(userId)!;
    u1.phone = '+998901234567';

    // Ensure a second user with a phone is NOT messaged when replying to user1
    const uniqSms = Date.now().toString().slice(-6);
    const otherReg = await request(app)
      .post('/api/auth/register')
      .send({
        displayName: 'Other SMS User',
        username: `othersms_${uniqSms}`,
        loginOrEmail: `othersms_${uniqSms}@mathcity.ai`,
        password: 'Password123!',
        confirmPassword: 'Password123!',
      });
    expect(otherReg.status).toBe(201);
    const otherUser = repository.getUserById(otherReg.body.data.user.id)!;
    otherUser.phone = '+998907654321';

    const smsSpy = jest.spyOn(smsService, 'sendSms');
    smsSpy.mockClear();

    // User1 is offline -> admin reply immediately sends SMS ONLY to u1.phone
    const smsReply1 = await request(app)
      .post(`/api/admin/support/${userId}/messages`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ text: 'Offline SMS tekshiruvi' });
    expect(smsReply1.status).toBe(201);

    // Wait a tick for non-blocking notifier promise
    await new Promise((r) => setTimeout(r, 40));

    expect(smsSpy).toHaveBeenCalledTimes(1);
    expect(smsSpy).toHaveBeenCalledWith(u1.id, '+998901234567', SUPPORT_SMS_ALERT_TEXT);
    expect(smsSpy).not.toHaveBeenCalledWith(otherUser.id, expect.anything(), expect.anything());

    // Second admin reply within 30m -> blocked by cooldown (0 new SMS), chat still succeeds 201
    smsSpy.mockClear();
    const smsReply2 = await request(app)
      .post(`/api/admin/support/${userId}/messages`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ text: 'Ikkinchi xabar cooldown ichida' });
    expect(smsReply2.status).toBe(201);
    await new Promise((r) => setTimeout(r, 40));
    expect(smsSpy).not.toHaveBeenCalled();

    // Online user with unread message triggers SMS after delay; passing cooldown allows send
    const onlineSpy = jest.spyOn(supportSocketManager, 'isUserOnline').mockReturnValue(true);
    const createdAdminMsg = await repository.createSupportMessage(
      u1.id,
      'ADMIN',
      'Online unread delayed check'
    );

    const futureNow = Date.now() + SUPPORT_SMS_COOLDOWN_MS + 1000;
    const sched = await notifyUserOnAdminSupportMessage(u1, createdAdminMsg, {
      unreadDelayMs: 60,
      nowMs: futureNow,
    });
    expect(sched.scheduled).toBe(true);
    await new Promise((r) => setTimeout(r, 120));
    expect(smsSpy).toHaveBeenCalledTimes(1);
    expect(smsSpy).toHaveBeenCalledWith(u1.id, '+998901234567', SUPPORT_SMS_ALERT_TEXT);

    // SMS error isolation: failing SMS provider never throws
    smsSpy.mockRejectedValueOnce(new Error('Provider network error'));
    const createdAdminMsg2 = await repository.createSupportMessage(
      u1.id,
      'ADMIN',
      'Error isolation check'
    );
    await expect(
      notifyUserOnAdminSupportMessage(u1, createdAdminMsg2, {
        unreadDelayMs: 40,
        nowMs: futureNow + SUPPORT_SMS_COOLDOWN_MS + 1000,
      })
    ).resolves.toMatchObject({ scheduled: true });
    await new Promise((r) => setTimeout(r, 90));

    cancelSupportSmsTimersForUser(u1.id);
    onlineSpy.mockRestore();
    smsSpy.mockRestore();
  });

  it('8. Admin revoking MAX clears plan/expiry, reverts AI & 5x perks, logs audit, sends Support Chat system notice & real-time WS events', async () => {
    // 1. Grant MAX to userId first
    const giftMaxRes = await request(app)
      .post(`/api/admin/users/${userId}/gift-plan`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ plan: 'MAX', days: 30, reason: 'Revoke test MAX' });
    expect(giftMaxRes.status).toBe(200);

    const beforeProfile = await request(app)
      .get('/api/profile/summary')
      .set('Authorization', `Bearer ${userToken}`);
    expect(beforeProfile.body.data.plan).toBe('MAX');
    expect(beforeProfile.body.data.isMax).toBe(true);
    expect(beforeProfile.body.data.coinMultiplier).toBe(5);

    const beforeAi = await request(app)
      .get('/api/ai/quota')
      .set('Authorization', `Bearer ${userToken}`);
    expect(beforeAi.body.data.isUnlimited).toBe(true);

    // 2. Connect real-time user WebSocket client
    const userWs = new WebSocket(`ws://127.0.0.1:${wsPort}/ws?token=${encodeURIComponent(userToken)}`);
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('WS auth timeout')), 5000);
      userWs.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'auth_ok') {
          clearTimeout(timeout);
          resolve();
        }
      });
    });

    const receivedTypes: Record<string, any> = {};
    const waitAllWs = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Missing WS events, got: ${Object.keys(receivedTypes).join(',')}`)), 5000);
      userWs.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type) receivedTypes[msg.type] = msg;
        if (
          receivedTypes['user_updated'] &&
          receivedTypes['subscription_revoked'] &&
          receivedTypes['support:new_message']
        ) {
          clearTimeout(timeout);
          resolve();
        }
      });
    });

    // 3. Unauthenticated request must fail (401)
    const unauthRevoke = await request(app)
      .post(`/api/admin/users/${userId}/subscription/revoke`)
      .send({});
    expect(unauthRevoke.status).toBe(401);

    // 4. Admin revokes MAX
    const revokeRes = await request(app)
      .post(`/api/admin/users/${userId}/subscription/revoke`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Admin test bekor qilish' });
    expect(revokeRes.status).toBe(200);
    expect(revokeRes.body.data.previousPlan).toBe('MAX');
    expect(revokeRes.body.data.plan).toBe('FREE');
    expect(revokeRes.body.data.planExpiresAt).toBeNull();
    expect(revokeRes.body.data.supportMessage?.text).toBe('Tarifingiz admin tomonidan bekor qilindi');

    await waitAllWs;
    userWs.close();

    // 5. Verify real-time WS payloads received by Flutter app
    expect(receivedTypes['user_updated'].data.plan).toBe('FREE');
    expect(receivedTypes['user_updated'].data.isProActive).toBe(false);
    expect(receivedTypes['user_updated'].data.isMaxActive).toBe(false);
    expect(receivedTypes['user_updated'].data.planExpiresAt).toBeNull();
    expect(receivedTypes['subscription_revoked'].previousPlan).toBe('MAX');
    expect(receivedTypes['support:new_message'].message.text).toBe('Tarifingiz admin tomonidan bekor qilindi');

    // 6. Verify persistent state when app reopens (HTTP endpoints)
    const afterProfile = await request(app)
      .get('/api/profile/summary')
      .set('Authorization', `Bearer ${userToken}`);
    expect(afterProfile.body.data.plan).toBe('FREE');
    expect(afterProfile.body.data.isMax).toBe(false);
    expect(afterProfile.body.data.isPro).toBe(false);
    expect(afterProfile.body.data.coinMultiplier).toBe(1);
    expect(afterProfile.body.data.xpMultiplier).toBe(1);
    expect(afterProfile.body.data.planExpiresAt).toBeUndefined();

    const afterAi = await request(app)
      .get('/api/ai/quota')
      .set('Authorization', `Bearer ${userToken}`);
    expect(afterAi.body.data.plan).toBe('FREE');
    expect(afterAi.body.data.limit).toBe(5);
    expect(afterAi.body.data.isUnlimited).toBe(false);

    const afterAch = await request(app)
      .get('/api/achievements')
      .set('Authorization', `Bearer ${userToken}`);
    expect(afterAch.body.isPro).toBe(false);

    const claimBlocked = await request(app)
      .post('/api/achievements/first_solve/claim')
      .set('Authorization', `Bearer ${userToken}`);
    expect(claimBlocked.status).toBe(400);
    expect(claimBlocked.body.error).toContain('Pro');

    // 7. Verify Support Chat persisted system message & Admin thread badge cleared
    const adminThreads = await request(app)
      .get(`/api/admin/support/threads?search=${encodeURIComponent(username)}`)
      .set('Authorization', `Bearer ${adminToken}`);
    const th = adminThreads.body.data.find((t: any) => t.userId === userId);
    expect(th.plan).toBe('FREE');
    expect(th.lastMessage).toContain('Tarifingiz admin tomonidan bekor qilindi');

    // 8. Verify Audit log recorded action cleanly
    const auditRes = await request(app)
      .get('/api/admin/audit-logs?action=REVOKE_SUBSCRIPTION')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(auditRes.status).toBe(200);
    const logs = auditRes.body.data?.logs || auditRes.body.data || [];
    const matchingAudit = logs.find((l: any) => l.targetId === userId && l.action === 'REVOKE_SUBSCRIPTION');
    expect(matchingAudit).toBeDefined();
    expect(matchingAudit.details?.previousPlan).toBe('MAX');
    expect(matchingAudit.details?.newPlan).toBe('FREE');
  });

  it('9. Admin revoking PRO moves user to FREE, marks history CANCELED, and rejects revoking FREE', async () => {
    const giftProRes = await request(app)
      .post(`/api/admin/users/${userId}/gift-plan`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ plan: 'PRO', days: 30, reason: 'Revoke test PRO' });
    expect(giftProRes.status).toBe(200);

    const revokeProRes = await request(app)
      .post(`/api/admin/users/${userId}/subscription/revoke`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Pro bekor qilindi' });
    expect(revokeProRes.status).toBe(200);
    expect(revokeProRes.body.data.previousPlan).toBe('PRO');
    expect(revokeProRes.body.data.plan).toBe('FREE');

    const history = repository.getUserTariffHistory(userId);
    expect(history.filter((h) => h.status === 'ACTIVE').length).toBe(0);
    expect(history.some((h) => h.status === 'CANCELED' && h.plan === 'PRO')).toBe(true);

    // Revoking again when already FREE returns 400
    const doubleRevoke = await request(app)
      .post(`/api/admin/users/${userId}/subscription/revoke`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(doubleRevoke.status).toBe(400);
  });

  it('10. Support Chat unread count (1 & 3 messages), readAt=now in single GET /messages, filter/sidebar decrease, refresh persistence & WS read event', async () => {
    const uniq = `${Date.now()}_read`;
    const rUser = await request(app)
      .post('/api/auth/register')
      .send({
        displayName: 'Unread Badge User',
        username: `unread_${uniq}`,
        loginOrEmail: `unread_${uniq}@mathcity.ai`,
        password: 'Password123!',
        confirmPassword: 'Password123!',
      });
    expect(rUser.status).toBe(201);
    const rToken = rUser.body.data.token;
    const rUserId = rUser.body.data.user.id;
    const rUsername = rUser.body.data.user.username;

    // 1. User sends 1st message -> readAt must be undefined/null, unreadCount === 1
    const m1 = await request(app)
      .post('/api/support/messages')
      .set('Authorization', `Bearer ${rToken}`)
      .send({ message: 'Birinchi savol' });
    expect(m1.status).toBe(200);
    expect(m1.body.data.readAt).toBeUndefined();

    const list1 = await request(app)
      .get(`/api/admin/support/threads?search=${encodeURIComponent(rUsername)}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(list1.body.data[0].unreadCount).toBe(1);

    // 2. User sends 2 more messages -> total unread === 3
    await request(app)
      .post('/api/support/messages')
      .set('Authorization', `Bearer ${rToken}`)
      .send({ message: 'Ikkinchi savol' });
    await request(app)
      .post('/api/support/messages')
      .set('Authorization', `Bearer ${rToken}`)
      .send({ message: 'Uchinchi savol' });

    const list3 = await request(app)
      .get(`/api/admin/support/threads?search=${encodeURIComponent(rUsername)}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(list3.body.data[0].unreadCount).toBe(3);

    const unreadFilterBefore = await request(app)
      .get('/api/admin/support/threads?filter=unread')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(unreadFilterBefore.body.data.some((t: any) => t.userId === rUserId)).toBe(true);
    const totalBefore = unreadFilterBefore.body.totalUnread;
    expect(totalBefore).toBeGreaterThanOrEqual(3);

    // 3. Connect real-time user WebSocket client to listen for 'read' / 'support:messages_read'
    const userWs = new WebSocket(`ws://127.0.0.1:${wsPort}/ws?token=${encodeURIComponent(rToken)}`);
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('User WS auth timeout')), 5000);
      userWs.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'auth_ok') {
          clearTimeout(timeout);
          resolve();
        }
      });
    });

    const readEvents: Record<string, any> = {};
    const waitReadWs = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Missing WS read events: ${Object.keys(readEvents).join(',')}`)), 5000);
      userWs.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'read' || msg.type === 'support:messages_read') {
          readEvents[msg.type] = msg;
        }
        if (readEvents['read'] && readEvents['support:messages_read']) {
          clearTimeout(timeout);
          resolve();
        }
      });
    });

    // 4. Admin opens thread in ONE request -> marks all 3 unread messages readAt=now & emits WS 'read'
    const openRes = await request(app)
      .get(`/api/admin/support/${rUserId}/messages`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(openRes.status).toBe(200);
    expect(openRes.body.data.markedCount).toBe(3);
    expect(openRes.body.data.unreadCount).toBe(0);
    expect(openRes.body.data.readAt).toBeTruthy();
    const returnedMsgs = openRes.body.data.messages.filter((m: any) => m.senderRole === 'USER');
    expect(returnedMsgs.length).toBe(3);
    expect(returnedMsgs.every((m: any) => m.status === 'READ' && Boolean(m.readAt))).toBe(true);

    await waitReadWs;
    userWs.close();
    expect(readEvents['read'].readAt).toBeTruthy();
    expect(readEvents['support:messages_read'].userId).toBe(rUserId);

    // 5. Simulate page refresh: threads list has unreadCount=0, unread filter excludes user, totalUnread decreased by 3
    const listAfterRefresh = await request(app)
      .get(`/api/admin/support/threads?search=${encodeURIComponent(rUsername)}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listAfterRefresh.body.data[0].unreadCount).toBe(0);
    expect(listAfterRefresh.body.totalUnread).toBe(totalBefore - 3);

    const unreadFilterAfter = await request(app)
      .get('/api/admin/support/threads?filter=unread')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(unreadFilterAfter.body.data.some((t: any) => t.userId === rUserId)).toBe(false);
  });
});
