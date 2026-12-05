import http from 'http';
import request from 'supertest';
import WebSocket from 'ws';
import { app } from '../src/app.js';
import { supportSocketManager } from '../src/modules/support/support.socket.js';

function createSampleOggBuffer(extraBytes = 64): Buffer {
  // Valid OGG magic header ("OggS") + stream payload
  const header = Buffer.from([
    0x4f, 0x67, 0x67, 0x53, 0x00, 0x02, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x01, 0x13, 0x4f, 0x70, 0x75, 0x73, 0x48, 0x65,
    0x61, 0x64, 0x01, 0x01, 0x38, 0x01, 0x80, 0xbb,
  ]);
  const body = Buffer.alloc(extraBytes, 0x55);
  return Buffer.concat([header, body]);
}

function createSampleWebmBuffer(extraBytes = 64): Buffer {
  // EBML header magic bytes (\x1A\x45\xDF\xA3)
  const header = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01]);
  const body = Buffer.alloc(extraBytes, 0x22);
  return Buffer.concat([header, body]);
}

function createSamplePngBuffer(): Buffer {
  return Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
    0x89,
  ]);
}

async function connectWsAndAuth(wsUrl: string): Promise<WebSocket> {
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WS auth_ok timeout')), 5000);
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'auth_ok') {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  return ws;
}

function waitForWsEvent(ws: WebSocket, predicate: (msg: any) => boolean, timeoutMs = 5000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('Timed out waiting for WebSocket event'));
    }, timeoutMs);

    const onMsg = (raw: WebSocket.RawData) => {
      try {
        const parsed = JSON.parse(raw.toString());
        if (predicate(parsed)) {
          clearTimeout(timer);
          ws.off('message', onMsg);
          resolve(parsed);
        }
      } catch {
        // Ignore malformed non-JSON frame
      }
    };

    ws.on('message', onMsg);
  });
}

describe('Support Chat Telegram UX & Two-Way Voice Tests', () => {
  let adminToken: string;
  let userToken: string;
  let otherUserToken: string;
  let userId: string;
  let username: string;
  let threadId: string;
  let uploadedAudioPath: string;
  let userMsgId: string;
  let adminVoiceMsgId: string;
  let server: http.Server;
  let wsPort: number;
  const openSockets: WebSocket[] = [];

  async function trackWs(wsUrl: string): Promise<WebSocket> {
    const ws = await connectWsAndAuth(wsUrl);
    openSockets.push(ws);
    return ws;
  }

  beforeAll(async () => {
    const adminRes = await request(app)
      .post('/api/admin/login')
      .send({ username: process.env.ADMIN_LOGIN!, password: process.env.TEST_ADMIN_PASSWORD! });
    expect(adminRes.status).toBe(200);
    adminToken = adminRes.body.data.token;

    const uniq = `${Date.now().toString().slice(-6)}_${Math.floor(Math.random() * 900 + 100)}`;
    username = `voicetester_${uniq}`;

    const regRes = await request(app)
      .post('/api/auth/register')
      .send({
        displayName: 'Voice Chat User',
        username,
        loginOrEmail: `${username}@mathcity.ai`,
        password: 'Password123!',
        confirmPassword: 'Password123!',
      });
    expect(regRes.status).toBe(201);
    userToken = regRes.body.data.token;
    userId = regRes.body.data.user.id;

    const regOther = await request(app)
      .post('/api/auth/register')
      .send({
        displayName: 'Other User',
        username: `other_${uniq}`,
        loginOrEmail: `other_${uniq}@mathcity.ai`,
        password: 'Password123!',
        confirmPassword: 'Password123!',
      });
    expect(regOther.status).toBe(201);
    otherUserToken = regOther.body.data.token;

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

  afterEach(() => {
    while (openSockets.length > 0) {
      const s = openSockets.pop();
      try {
        if (s && (s.readyState === WebSocket.OPEN || s.readyState === WebSocket.CONNECTING)) {
          s.terminate();
        }
      } catch {
        // Ignore cleanup errors
      }
    }
  });

  afterAll(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('1. Upload audio validates MIME/magic bytes, enforces 5 MB limit, and serves HTTP 206 byte ranges', async () => {
    // Reject non-audio (PNG uploaded as audio)
    const badRes = await request(app)
      .post('/api/support/upload-audio')
      .set('Authorization', `Bearer ${userToken}`)
      .attach('audio', createSamplePngBuffer(), { filename: 'fake.ogg', contentType: 'audio/ogg' });
    expect([400, 415]).toContain(badRes.status);
    expect(badRes.body.success).toBe(false);

    // Reject oversized audio (> 5 MB)
    const oversizedBuf = createSampleOggBuffer(5 * 1024 * 1024 + 512);
    const bigRes = await request(app)
      .post('/api/support/upload-audio')
      .set('Authorization', `Bearer ${userToken}`)
      .attach('audio', oversizedBuf, { filename: 'toolarge.ogg', contentType: 'audio/ogg' });
    expect([400, 413]).toContain(bigRes.status);
    expect(bigRes.body.success).toBe(false);

    // Accept valid OGG audio from user
    const validOgg = createSampleOggBuffer(512);
    const okRes = await request(app)
      .post('/api/support/upload-audio')
      .set('Authorization', `Bearer ${userToken}`)
      .attach('audio', validOgg, { filename: 'voice_note.ogg', contentType: 'audio/ogg' });
    expect([200, 201]).toContain(okRes.status);
    expect(okRes.body.success).toBe(true);
    const audioUrl: string = okRes.body.data?.url || okRes.body.url;
    expect(audioUrl).toContain('/api/media/files/');
    uploadedAudioPath = new URL(audioUrl, 'http://127.0.0.1').pathname;

    // Serve full audio (200) + Accept-Ranges: bytes
    const getFull = await request(app).get(uploadedAudioPath);
    expect(getFull.status).toBe(200);
    expect(getFull.headers['accept-ranges']).toBe('bytes');

    // Serve partial range (206) for scrubbing/seeking
    const getRange = await request(app)
      .get(uploadedAudioPath)
      .set('Range', 'bytes=0-15');
    expect(getRange.status).toBe(206);
    expect(getRange.headers['accept-ranges']).toBe('bytes');
    expect(getRange.headers['content-range']).toMatch(/^bytes 0-15\//);
    expect(Number(getRange.headers['content-length'])).toBe(16);

    // Admin upload-audio endpoint also works (WebM)
    const adminUpload = await request(app)
      .post('/api/admin/support/upload-audio')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('audio', createSampleWebmBuffer(256), { filename: 'admin_voice.webm', contentType: 'audio/webm' });
    expect([200, 201]).toContain(adminUpload.status);
    expect(adminUpload.body.success).toBe(true);
    expect(adminUpload.body.data?.url || adminUpload.body.url).toContain('/api/media/files/');
  });

  it('2. User sends voice message -> Admin sees thread preview & waveform, replies with quote & voice via multipart', async () => {
    const adminWs = await trackWs(`ws://127.0.0.1:${wsPort}/ws?token=${encodeURIComponent(adminToken)}`);
    const userWs = await trackWs(`ws://127.0.0.1:${wsPort}/ws?token=${encodeURIComponent(userToken)}`);

    const adminNewMsgPromise = waitForWsEvent(
      adminWs,
      (m) => m.type === 'support:new_message' && m.message?.type === 'voice'
    );

    const userVoiceRes = await request(app)
      .post('/api/support/messages')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        type: 'voice',
        audioUrl: uploadedAudioPath,
        duration: 12,
        waveform: [0.2, 0.75, 0.5, 0.9, 0.35],
        message: 'Ovozli savol',
      });

    expect(userVoiceRes.status).toBe(200);
    expect(userVoiceRes.body.success).toBe(true);
    expect(userVoiceRes.body.data.type).toBe('voice');
    expect(userVoiceRes.body.data.durationSec).toBe(12);
    expect(userVoiceRes.body.data.waveform).toEqual([0.2, 0.75, 0.5, 0.9, 0.35]);
    userMsgId = userVoiceRes.body.data.id;
    threadId = userVoiceRes.body.data.threadId;

    const wsEvent = await adminNewMsgPromise;
    expect(wsEvent.message.type).toBe('voice');
    expect(wsEvent.message.attachmentUrl).toContain('/api/media/files/');

    // Thread summary should display voice preview + unreadCount
    const threadsRes = await request(app)
      .get(`/api/admin/support/threads?search=${encodeURIComponent(username)}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(threadsRes.status).toBe(200);
    const thread = threadsRes.body.data.find((t: any) => t.userId === userId);
    expect(thread).toBeDefined();
    expect(thread.lastMessage).toContain('Ovozli xabar');

    // Admin replies with multipart voice + replyToId quoting userMsgId
    const userNewMsgPromise = waitForWsEvent(
      userWs,
      (m) => m.type === 'support:new_message' && m.message?.senderRole === 'ADMIN' && m.message?.type === 'voice'
    );

    const adminReplyRes = await request(app)
      .post(`/api/admin/support/threads/${threadId}/messages`)
      .set('Authorization', `Bearer ${adminToken}`)
      .field('duration', '8')
      .field('waveform', JSON.stringify([0.1, 0.6, 0.8, 0.4]))
      .field('replyToId', userMsgId)
      .attach('audio', createSampleWebmBuffer(320), { filename: 'reply.webm', contentType: 'audio/webm' });

    expect(adminReplyRes.status).toBe(201);
    expect(adminReplyRes.body.success).toBe(true);
    expect(adminReplyRes.body.data.type).toBe('voice');
    expect(adminReplyRes.body.data.durationSec).toBe(8);
    expect(adminReplyRes.body.data.replyToId).toBe(userMsgId);
    expect(adminReplyRes.body.data.status).toBe('DELIVERED');
    adminVoiceMsgId = adminReplyRes.body.data.id;

    const userGotReply = await userNewMsgPromise;
    expect(userGotReply.message.replyToId).toBe(userMsgId);
    expect(userGotReply.message.attachmentUrl).toContain('/api/media/files/');

    adminWs.close();
    userWs.close();
  });

  it('3. Real-time typing indicators, admin presence, read receipts & cursor pagination', async () => {
    const adminWs = await trackWs(`ws://127.0.0.1:${wsPort}/ws?token=${encodeURIComponent(adminToken)}`);
    const userWs = await trackWs(`ws://127.0.0.1:${wsPort}/ws?token=${encodeURIComponent(userToken)}`);

    // Admin sees user typing event
    const adminTypingPromise = waitForWsEvent(
      adminWs,
      (m) => m.type === 'support:typing' && m.senderRole === 'USER' && m.userId === userId
    );
    userWs.send(JSON.stringify({ type: 'typing', isTyping: true }));
    const adminTypingEvt = await adminTypingPromise;
    expect(adminTypingEvt.isTyping).toBe(true);

    // User sees admin typing event
    const userTypingPromise = waitForWsEvent(
      userWs,
      (m) => m.type === 'support:typing' && m.senderRole === 'ADMIN'
    );
    adminWs.send(JSON.stringify({ type: 'typing', targetUserId: userId, isTyping: true }));
    const userTypingEvt = await userTypingPromise;
    expect(userTypingEvt.isTyping).toBe(true);

    // GET /api/support/messages reports adminOnline === true when admin WS connected
    const userHist = await request(app)
      .get('/api/support/messages?limit=1')
      .set('Authorization', `Bearer ${userToken}`);
    expect(userHist.status).toBe(200);
    expect(userHist.body.adminOnline).toBe(true);
    expect(Array.isArray(userHist.body.data)).toBe(true);
    expect(userHist.body.data.length).toBe(1);
    expect(userHist.body.hasMore).toBe(true);
    expect(userHist.body.nextCursor).toBeTruthy();

    // Pagination second page
    const page2 = await request(app)
      .get(`/api/support/messages?limit=5&cursor=${encodeURIComponent(userHist.body.nextCursor)}`)
      .set('Authorization', `Bearer ${userToken}`);
    expect(page2.status).toBe(200);
    expect(page2.body.data.length).toBeGreaterThanOrEqual(1);

    // Admin sends fresh message after pagination read, then POST /api/support/read emits exact ID
    const freshReply = await request(app)
      .post(`/api/admin/support/threads/${threadId}/messages`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ text: 'Read receipt tekshiruvi' });
    expect(freshReply.status).toBe(201);
    const freshMsgId = freshReply.body.data.id;

    // Mark read updates status to READ and emits WS support:user_read to admin
    const adminReadPromise = waitForWsEvent(
      adminWs,
      (m) => m.type === 'support:user_read' && m.userId === userId
    );
    const markRead = await request(app)
      .post('/api/support/read')
      .set('Authorization', `Bearer ${userToken}`);
    expect(markRead.status).toBe(200);
    const readEvt = await adminReadPromise;
    expect(Array.isArray(readEvt.readMessageIds)).toBe(true);
    expect(readEvt.readMessageIds).toContain(freshMsgId);

    adminWs.close();
    userWs.close();
  });

  it('4. Delete message enforces ownership for user, succeeds for owner/admin, and broadcasts deletion', async () => {
    const adminWs = await trackWs(`ws://127.0.0.1:${wsPort}/ws?token=${encodeURIComponent(adminToken)}`);

    // Other user cannot delete user's message
    const forbiddenDel = await request(app)
      .delete(`/api/support/messages/${userMsgId}`)
      .set('Authorization', `Bearer ${otherUserToken}`);
    expect([403, 404]).toContain(forbiddenDel.status);

    // User cannot delete Admin's message
    const userDelAdmin = await request(app)
      .delete(`/api/support/messages/${adminVoiceMsgId}`)
      .set('Authorization', `Bearer ${userToken}`);
    expect([403, 404]).toContain(userDelAdmin.status);

    // User deletes their own message -> broadcasts support:message_deleted to admin
    const adminDelPromise = waitForWsEvent(
      adminWs,
      (m) => m.type === 'support:message_deleted' && m.messageId === userMsgId
    );
    const ownDel = await request(app)
      .delete(`/api/support/messages/${userMsgId}`)
      .set('Authorization', `Bearer ${userToken}`);
    expect(ownDel.status).toBe(200);
    expect(ownDel.body.success).toBe(true);
    await adminDelPromise;

    // Admin deletes admin message
    const adminDel = await request(app)
      .delete(`/api/admin/support/threads/${threadId}/messages/${adminVoiceMsgId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminDel.status).toBe(200);
    expect(adminDel.body.success).toBe(true);

    // History no longer contains deleted messages
    const afterDel = await request(app)
      .get('/api/support/messages')
      .set('Authorization', `Bearer ${userToken}`);
    expect(afterDel.status).toBe(200);
    const ids = (afterDel.body.data || []).map((m: any) => m.id);
    expect(ids).not.toContain(userMsgId);
    expect(ids).not.toContain(adminVoiceMsgId);

    adminWs.close();
  });
});
