import http from 'http';
import request from 'supertest';
import WebSocket from 'ws';
import { app } from '../src/app.js';
import { repository } from '../src/utils/repository.js';
import { supportSocketManager } from '../src/modules/support/support.socket.js';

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
      .send({ username: 'admin', password: 'mirzobek507230475' });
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
});
