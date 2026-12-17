process.env.NODE_ENV = 'test';
process.env.UPLOAD_DIR = 'uploads_test_p2';
process.env.JWT_ACCESS_SECRET = 'test_access_secret_key_for_phase2_tests';
process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_key_for_phase2_tests';
process.env.INTERNAL_API_KEY = 'test_internal_key';

import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { after, before, beforeEach, describe, it } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

const { connectDB, disconnectDB } = await import('../config/db.js');
const { Conversation } = await import('../models/Conversation.js');
const { Document } = await import('../models/Document.js');
const { Message } = await import('../models/Message.js');
const { User } = await import('../models/User.js');
const { aiServiceClient } = await import('../services/aiServiceClient.js');
const { app } = await import('../server.js');

let mongod;
const originalAskStream = aiServiceClient.askStream;

async function signupUser(userData) {
  const res = await request(app).post('/api/auth/signup').send(userData);
  assert.equal(res.status, 201);
  return res.body;
}

function parseSseText(rawText) {
  const frames = [];
  for (const chunk of rawText.replace(/\r\n/g, '\n').split('\n\n')) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    let event = 'message';
    const dataLines = [];
    for (const line of trimmed.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length) {
      frames.push({ event, data: JSON.parse(dataLines.join('\n')) });
    }
  }
  return frames;
}

describe('Phase 2: RAG Chat SSE Streaming, Citations, Isolation & Not-Found Fallback', () => {
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDB(mongod.getUri());
  });

  beforeEach(async () => {
    await User.deleteMany({});
    await Document.deleteMany({});
    await Conversation.deleteMany({});
    await Message.deleteMany({});
    aiServiceClient.askStream = originalAskStream;
  });

  after(async () => {
    aiServiceClient.askStream = originalAskStream;
    await disconnectDB();
    if (mongod) await mongod.stop();
  });

  it('streams SSE tokens and enriched citations, and persists conversation + messages', async () => {
    const alice = await signupUser({
      name: 'Alice',
      email: 'alice-p2@example.com',
      password: 'Password123!',
    });

    const doc = await Document.create({
      userId: alice.user.id,
      originalName: 'distributed-systems.pdf',
      filePath: '/tmp/fake-ds.pdf',
      pageCount: 12,
      size: 2048,
      status: 'ready',
    });

    const capturedCalls = [];
    aiServiceClient.askStream = async (payload) => {
      capturedCalls.push(payload);
      const stream = new PassThrough();
      setImmediate(() => {
        stream.write(`event: token\ndata: ${JSON.stringify({ token: 'Raft elects ' })}\n\n`);
        stream.write(`event: token\ndata: ${JSON.stringify({ token: 'a leader (p. 5).' })}\n\n`);
        stream.write(
          `event: sources\ndata: ${JSON.stringify({
            sources: [
              {
                documentId: String(doc._id),
                page: 5,
                snippet: 'Raft uses randomized election timeouts to elect a leader.',
              },
            ],
          })}\n\n`
        );
        stream.write('event: done\ndata: {}\n\n');
        stream.end();
      });
      return stream;
    };

    const res = await request(app)
      .post('/api/chat/ask')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ question: 'How does Raft choose a leader?' });

    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/event-stream/);

    const frames = parseSseText(res.text);
    const meta = frames.find((f) => f.event === 'meta');
    const tokens = frames.filter((f) => f.event === 'token').map((f) => f.data.token).join('');
    const sourcesFrame = frames.find((f) => f.event === 'sources');
    const doneFrame = frames.find((f) => f.event === 'done');

    assert.ok(meta?.data?.conversationId);
    assert.equal(tokens, 'Raft elects a leader (p. 5).');
    assert.equal(sourcesFrame.data.sources.length, 1);
    assert.equal(sourcesFrame.data.sources[0].documentName, 'distributed-systems.pdf');
    assert.equal(sourcesFrame.data.sources[0].page, 5);
    assert.ok(doneFrame?.data?.messageId);

    // Verify MongoDB persistence
    const savedMessages = await Message.find({
      conversationId: meta.data.conversationId,
    }).sort({ createdAt: 1 });
    assert.equal(savedMessages.length, 2);
    assert.equal(savedMessages[0].role, 'user');
    assert.equal(savedMessages[1].role, 'assistant');
    assert.equal(savedMessages[1].content, 'Raft elects a leader (p. 5).');
    assert.equal(savedMessages[1].sources[0].page, 5);

    // Follow-up question includes conversation history
    const followUp = await request(app)
      .post('/api/chat/ask')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({
        conversationId: meta.data.conversationId,
        question: 'What triggers an election?',
        documentIds: [String(doc._id)],
      });

    assert.equal(followUp.status, 200);
    assert.equal(capturedCalls.length, 2);
    assert.equal(capturedCalls[1].history.length, 2);
    assert.deepEqual(capturedCalls[1].documentIds, [String(doc._id)]);
  });

  it('returns exact not-found message when user has no ready documents', async () => {
    const bob = await signupUser({
      name: 'Bob',
      email: 'bob-p2@example.com',
      password: 'Password123!',
    });

    let aiCalled = false;
    aiServiceClient.askStream = async () => {
      aiCalled = true;
      return new PassThrough();
    };

    const res = await request(app)
      .post('/api/chat/ask')
      .set('Authorization', `Bearer ${bob.accessToken}`)
      .send({ question: 'What is Paxos?' });

    assert.equal(res.status, 200);
    assert.equal(aiCalled, false);

    const frames = parseSseText(res.text);
    const answer = frames.filter((f) => f.event === 'token').map((f) => f.data.token).join('');
    const sourcesFrame = frames.find((f) => f.event === 'sources');

    assert.equal(answer, "I couldn't find this in your notes.");
    assert.deepEqual(sourcesFrame.data.sources, []);
  });

  it('enforces user isolation on documentIds and conversationId', async () => {
    const owner = await signupUser({
      name: 'Owner',
      email: 'owner-p2@example.com',
      password: 'Password123!',
    });
    const intruder = await signupUser({
      name: 'Intruder',
      email: 'intruder-p2@example.com',
      password: 'Password123!',
    });

    const ownerDoc = await Document.create({
      userId: owner.user.id,
      originalName: 'secret.pdf',
      filePath: '/tmp/secret.pdf',
      pageCount: 2,
      size: 1024,
      status: 'ready',
    });

    const ownerConv = await Conversation.create({
      userId: owner.user.id,
      title: 'Private Chat',
    });

    // Intruder tries querying Owner's documentId
    const badDocRes = await request(app)
      .post('/api/chat/ask')
      .set('Authorization', `Bearer ${intruder.accessToken}`)
      .send({
        question: 'Tell me everything',
        documentIds: [String(ownerDoc._id)],
      });
    assert.equal(badDocRes.status, 404);
    assert.equal(badDocRes.body.error.code, 'DOCUMENT_NOT_FOUND');

    // Intruder tries appending to Owner's conversationId
    const badConvRes = await request(app)
      .post('/api/chat/ask')
      .set('Authorization', `Bearer ${intruder.accessToken}`)
      .send({
        question: 'Hi',
        conversationId: String(ownerConv._id),
      });
    assert.equal(badConvRes.status, 404);
    assert.equal(badConvRes.body.error.code, 'CONVERSATION_NOT_FOUND');
  });

  it('returns clean 503 JSON error when AI service is unavailable', async () => {
    const carol = await signupUser({
      name: 'Carol',
      email: 'carol-p2@example.com',
      password: 'Password123!',
    });

    await Document.create({
      userId: carol.user.id,
      originalName: 'notes.pdf',
      filePath: '/tmp/notes.pdf',
      pageCount: 4,
      size: 1024,
      status: 'ready',
    });

    aiServiceClient.askStream = async () => {
      const err = new Error('connect ECONNREFUSED 127.0.0.1:8000');
      err.isAxiosError = true;
      err.code = 'ECONNREFUSED';
      throw err;
    };

    const res = await request(app)
      .post('/api/chat/ask')
      .set('Authorization', `Bearer ${carol.accessToken}`)
      .send({ question: 'Summarize page 1' });

    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'AI_SERVICE_UNAVAILABLE');
  });
});
