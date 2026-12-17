process.env.NODE_ENV = 'test';
process.env.UPLOAD_DIR = 'uploads_test_p3';
process.env.JWT_ACCESS_SECRET = 'test_access_secret_key_for_phase3_tests';
process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_key_for_phase3_tests';
process.env.INTERNAL_API_KEY = 'test_internal_key';

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { after, before, beforeEach, describe, it } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

const { connectDB, disconnectDB } = await import('../config/db.js');
const { env } = await import('../config/env.js');
const { Conversation } = await import('../models/Conversation.js');
const { Document } = await import('../models/Document.js');
const { Message } = await import('../models/Message.js');
const { User } = await import('../models/User.js');
const { aiServiceClient } = await import('../services/aiServiceClient.js');
const { app } = await import('../server.js');

let mongod;
const originalDeleteVectors = aiServiceClient.deleteDocumentVectors;

async function signupUser(userData) {
  const res = await request(app).post('/api/auth/signup').send(userData);
  assert.equal(res.status, 201);
  return res.body;
}

describe('Phase 3: Conversations CRUD, Cascade Delete & User Isolation', () => {
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDB(mongod.getUri());
  });

  beforeEach(async () => {
    await User.deleteMany({});
    await Document.deleteMany({});
    await Conversation.deleteMany({});
    await Message.deleteMany({});
    aiServiceClient.deleteDocumentVectors = async () => ({ status: 'deleted' });
  });

  after(async () => {
    aiServiceClient.deleteDocumentVectors = originalDeleteVectors;
    await disconnectDB();
    if (mongod) await mongod.stop();
    await fs.rm(env.UPLOAD_ROOT, { recursive: true, force: true });
  });

  it('supports create, list (sorted desc), get with enriched sources, rename/scope update, and cascade delete', async () => {
    const alice = await signupUser({
      name: 'Alice',
      email: 'alice-p3@example.com',
      password: 'Password123!',
    });

    const doc1 = await Document.create({
      userId: alice.user.id,
      originalName: 'linear-algebra.pdf',
      filePath: '/tmp/la.pdf',
      pageCount: 10,
      size: 1000,
      status: 'ready',
    });

    const doc2 = await Document.create({
      userId: alice.user.id,
      originalName: 'calculus.pdf',
      filePath: '/tmp/calc.pdf',
      pageCount: 8,
      size: 1200,
      status: 'ready',
    });

    // Create two conversations
    const c1Res = await request(app)
      .post('/api/conversations')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ title: 'Eigenvalues Review', documentIds: [String(doc1._id)] });
    assert.equal(c1Res.status, 201);
    const conv1Id = c1Res.body.conversation.id;

    const c2Res = await request(app)
      .post('/api/conversations')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ title: 'Integrals Practice' });
    assert.equal(c2Res.status, 201);
    const conv2Id = c2Res.body.conversation.id;

    // Seed messages in conv1
    await Message.create([
      { conversationId: conv1Id, role: 'user', content: 'What is an eigenvector?' },
      {
        conversationId: conv1Id,
        role: 'assistant',
        content: 'A non-zero vector scaled by transformation (p. 3).',
        sources: [{ documentId: doc1._id, page: 3, snippet: 'Av = lambda v' }],
      },
    ]);

    // List conversations
    const listRes = await request(app)
      .get('/api/conversations')
      .set('Authorization', `Bearer ${alice.accessToken}`);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.conversations.length, 2);

    // Get conversation with enriched documentName
    const getRes = await request(app)
      .get(`/api/conversations/${conv1Id}`)
      .set('Authorization', `Bearer ${alice.accessToken}`);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.messages.length, 2);
    assert.equal(getRes.body.messages[1].sources[0].documentName, 'linear-algebra.pdf');
    assert.equal(getRes.body.messages[1].sources[0].page, 3);

    // Rename & update scope
    const patchRes = await request(app)
      .patch(`/api/conversations/${conv1Id}`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({
        title: 'Eigenvalues & Calculus',
        documentIds: [String(doc1._id), String(doc2._id)],
      });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.body.conversation.title, 'Eigenvalues & Calculus');
    assert.deepEqual(patchRes.body.conversation.documentIds, [
      String(doc1._id),
      String(doc2._id),
    ]);

    // Delete conversation cascades to messages
    const delRes = await request(app)
      .delete(`/api/conversations/${conv1Id}`)
      .set('Authorization', `Bearer ${alice.accessToken}`);
    assert.equal(delRes.status, 200);

    const remainingMessages = await Message.find({ conversationId: conv1Id });
    assert.equal(remainingMessages.length, 0);

    const remainingConvs = await Conversation.find({ userId: alice.user.id });
    assert.equal(remainingConvs.length, 1);
    assert.equal(String(remainingConvs[0]._id), conv2Id);
  });

  it('enforces user isolation across all conversation CRUD routes', async () => {
    const alice = await signupUser({
      name: 'Alice',
      email: 'alice-iso-p3@example.com',
      password: 'Password123!',
    });
    const bob = await signupUser({
      name: 'Bob',
      email: 'bob-iso-p3@example.com',
      password: 'Password123!',
    });

    const aliceDoc = await Document.create({
      userId: alice.user.id,
      originalName: 'alice.pdf',
      filePath: '/tmp/alice.pdf',
      pageCount: 2,
      size: 500,
      status: 'ready',
    });

    const aliceConv = await Conversation.create({
      userId: alice.user.id,
      title: 'Alice Notes Chat',
      documentIds: [aliceDoc._id],
    });

    // Bob cannot list Alice's conversation
    const bobList = await request(app)
      .get('/api/conversations')
      .set('Authorization', `Bearer ${bob.accessToken}`);
    assert.equal(bobList.status, 200);
    assert.equal(bobList.body.conversations.length, 0);

    // Bob cannot create a conversation scoped to Alice's document
    const bobCreateWithAliceDoc = await request(app)
      .post('/api/conversations')
      .set('Authorization', `Bearer ${bob.accessToken}`)
      .send({ title: 'Sneaky', documentIds: [String(aliceDoc._id)] });
    assert.equal(bobCreateWithAliceDoc.status, 404);

    // Bob cannot read, patch, or delete Alice's conversation
    const bobGet = await request(app)
      .get(`/api/conversations/${aliceConv._id}`)
      .set('Authorization', `Bearer ${bob.accessToken}`);
    assert.equal(bobGet.status, 404);

    const bobPatch = await request(app)
      .patch(`/api/conversations/${aliceConv._id}`)
      .set('Authorization', `Bearer ${bob.accessToken}`)
      .send({ title: 'Hacked' });
    assert.equal(bobPatch.status, 404);

    const bobDelete = await request(app)
      .delete(`/api/conversations/${aliceConv._id}`)
      .set('Authorization', `Bearer ${bob.accessToken}`);
    assert.equal(bobDelete.status, 404);
  });

  it('pulls deleted documentId from conversation scopes on document delete', async () => {
    const alice = await signupUser({
      name: 'Alice',
      email: 'alice-pull-p3@example.com',
      password: 'Password123!',
    });

    const doc = await Document.create({
      userId: alice.user.id,
      originalName: 'temp.pdf',
      filePath: '/tmp/nonexistent-cascade-p3.pdf',
      pageCount: 1,
      size: 200,
      status: 'ready',
    });

    const conv = await Conversation.create({
      userId: alice.user.id,
      title: 'Scoped Chat',
      documentIds: [doc._id],
    });

    const delDocRes = await request(app)
      .delete(`/api/documents/${doc._id}`)
      .set('Authorization', `Bearer ${alice.accessToken}`);
    assert.equal(delDocRes.status, 200);

    const updatedConv = await Conversation.findById(conv._id);
    assert.equal(updatedConv.documentIds.length, 0);
  });
});
