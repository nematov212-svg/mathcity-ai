import request from 'supertest';
import { app } from '../src/app.js';
import { inspectAudioBuffer } from '../src/utils/cloudStorage.js';

function createSampleWebmBuffer(): Buffer {
  return Buffer.concat([
    Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01]),
    Buffer.alloc(64, 0x22),
  ]);
}

describe('Support voice multipart uploads', () => {
  let authToken: string;
  let userId: string;

  beforeAll(async () => {
    const username = `voice_multipart_${Date.now().toString().slice(-6)}`;
    const registration = await request(app)
      .post('/api/auth/register')
      .send({
        displayName: 'Voice Multipart Tester',
        username,
        loginOrEmail: `${username}@mathcity.ai`,
        password: 'TestPass123!',
        confirmPassword: 'TestPass123!',
      });

    expect(registration.status).toBe(201);
    authToken = registration.body.data.token;
    userId = registration.body.data.user.id;
  });

  it('accepts WebM, OGG, MP4/M4A, and MP3 audio containers', () => {
    const mp4 = Buffer.alloc(32);
    mp4.write('ftyp', 4, 'ascii');
    const mp3 = Buffer.alloc(32);
    mp3.write('ID3', 0, 'ascii');
    const formats = [
      [createSampleWebmBuffer(), 'audio/webm', 'voice.webm'],
      [Buffer.from('OggS' + 'x'.repeat(28)), 'audio/ogg', 'voice.ogg'],
      [mp4, 'audio/mp4', 'voice.mp4'],
      [mp4, 'audio/x-m4a', 'voice.m4a'],
      [mp3, 'audio/mpeg', 'voice.mp3'],
    ] as const;

    for (const [buffer, mime, filename] of formats) {
      expect(inspectAudioBuffer(buffer, mime, filename).valid).toBe(true);
    }
  });

  it('accepts an audio multipart message with empty text and keeps its metadata', async () => {
    const waveform = [0.2, 0.75, 0.5, 0.9, 0.35];
    const response = await request(app)
      .post('/api/support/messages')
      .set('Authorization', `Bearer ${authToken}`)
      .field('type', 'voice')
      .field('message', '')
      .field('duration', '12')
      .field('waveform', JSON.stringify(waveform))
      .attach('audio', createSampleWebmBuffer(), {
        filename: 'user_voice.webm',
        contentType: 'audio/webm',
      });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.data.type).toBe('voice');
    expect(response.body.data.userId).toBe(userId);
    expect(response.body.data.senderId).toBe(userId);
    expect(response.body.data.durationSec).toBe(12);
    expect(response.body.data.waveform).toEqual(waveform);
    expect(response.body.data.attachmentUrl).toContain('/api/media/files/');
  });
});
