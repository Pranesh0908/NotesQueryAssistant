process.env.NODE_ENV = 'test';
process.env.UPLOAD_DIR = 'uploads_test_p6';
process.env.JWT_ACCESS_SECRET = 'test_access_secret_key_for_phase6_tests';
process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_key_for_phase6_tests';
process.env.INTERNAL_API_KEY = 'test_internal_key';

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

const { connectDB, disconnectDB } = await import('../config/db.js');
const { Conversation } = await import('../models/Conversation.js');
const { Document } = await import('../models/Document.js');
const { Message } = await import('../models/Message.js');
const { User } = await import('../models/User.js');
const { app } = await import('../server.js');

let mongod;

async function signupUser(userData) {
  const res = await request(app).post('/api/auth/signup').send(userData);
  assert.equal(res.status, 201);
  return res.body;
}

describe('Phase 6: Message Feedback & Dashboard Stats', () => {
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDB(mongod.getUri());
  });

  beforeEach(async () => {
    await User.deleteMany({});
    await Document.deleteMany({});
    await Conversation.deleteMany({});
    await Message.deleteMany({});
  });

  after(async () => {
    await disconnectDB();
    if (mongod) await mongod.stop();
  });

  it('updates and clears assistant message feedback while enforcing user isolation and role check', async () => {
    const alice = await signupUser({
      name: 'Alice',
      email: 'alice-p6@example.com',
      password: 'Password123!',
    });
    const bob = await signupUser({
      name: 'Bob',
      email: 'bob-p6@example.com',
      password: 'Password123!',
    });

    const conv = await Conversation.create({
      userId: alice.user.id,
      title: 'Feedback Chat',
    });

    const [userMsg, assistantMsg] = await Message.create([
      { conversationId: conv._id, role: 'user', content: 'Explain B-trees' },
      { conversationId: conv._id, role: 'assistant', content: 'B-trees keep keys sorted (p. 2).' },
    ]);

    // Set thumbs up
    const upRes = await request(app)
      .patch(`/api/messages/${assistantMsg._id}/feedback`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ feedback: 'up' });
    assert.equal(upRes.status, 200);
    assert.equal(upRes.body.message.feedback, 'up');

    // Clear feedback back to null
    const clearRes = await request(app)
      .patch(`/api/messages/${assistantMsg._id}/feedback`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ feedback: null });
    assert.equal(clearRes.status, 200);
    assert.equal(clearRes.body.message.feedback, null);

    // Reject feedback on user message
    const userMsgFeedback = await request(app)
      .patch(`/api/messages/${userMsg._id}/feedback`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ feedback: 'down' });
    assert.equal(userMsgFeedback.status, 400);
    assert.equal(userMsgFeedback.body.error.code, 'INVALID_FEEDBACK_TARGET');

    // Bob cannot rate Alice's message
    const bobFeedback = await request(app)
      .patch(`/api/messages/${assistantMsg._id}/feedback`)
      .set('Authorization', `Bearer ${bob.accessToken}`)
      .send({ feedback: 'down' });
    assert.equal(bobFeedback.status, 404);
  });

  it('returns accurate per-user dashboard statistics', async () => {
    const alice = await signupUser({
      name: 'Alice',
      email: 'alice-stats@example.com',
      password: 'Password123!',
    });
    const bob = await signupUser({
      name: 'Bob',
      email: 'bob-stats@example.com',
      password: 'Password123!',
    });

    await Document.create([
      {
        userId: alice.user.id,
        originalName: 'a1.pdf',
        filePath: '/tmp/a1.pdf',
        pageCount: 10,
        size: 1000,
        status: 'ready',
      },
      {
        userId: alice.user.id,
        originalName: 'a2.pdf',
        filePath: '/tmp/a2.pdf',
        pageCount: 5,
        size: 500,
        status: 'ready',
      },
      {
        userId: alice.user.id,
        originalName: 'a3.pdf',
        filePath: '/tmp/a3.pdf',
        pageCount: 0,
        size: 250,
        status: 'failed',
      },
      {
        userId: bob.user.id,
        originalName: 'b1.pdf',
        filePath: '/tmp/b1.pdf',
        pageCount: 99,
        size: 9999,
        status: 'ready',
      },
    ]);

    const aliceConv = await Conversation.create({
      userId: alice.user.id,
      title: 'Alice Conv',
    });
    const bobConv = await Conversation.create({
      userId: bob.user.id,
      title: 'Bob Conv',
    });

    await Message.create([
      { conversationId: aliceConv._id, role: 'user', content: 'Q1' },
      { conversationId: aliceConv._id, role: 'assistant', content: 'A1', feedback: 'up' },
      { conversationId: aliceConv._id, role: 'assistant', content: 'A2', feedback: 'up' },
      { conversationId: aliceConv._id, role: 'assistant', content: 'A3', feedback: 'down' },
      { conversationId: bobConv._id, role: 'assistant', content: 'Bob A1', feedback: 'down' },
    ]);

    const aliceStatsRes = await request(app)
      .get('/api/stats')
      .set('Authorization', `Bearer ${alice.accessToken}`);
    assert.equal(aliceStatsRes.status, 200);

    const { documents, conversations, messages } = aliceStatsRes.body.stats;
    assert.equal(documents.total, 3);
    assert.equal(documents.ready, 2);
    assert.equal(documents.failed, 1);
    assert.equal(documents.totalPages, 15);
    assert.equal(documents.totalSizeBytes, 1750);
    assert.equal(conversations.total, 1);
    assert.equal(messages.total, 4);
    assert.equal(messages.assistantMessages, 3);
    assert.equal(messages.feedbackUp, 2);
    assert.equal(messages.feedbackDown, 1);
    assert.equal(messages.helpfulRate, 67);
  });
});
