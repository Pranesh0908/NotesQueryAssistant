process.env.NODE_ENV = 'test';
process.env.UPLOAD_DIR = 'uploads_test_p4';
process.env.JWT_ACCESS_SECRET = 'test_access_secret_key_for_phase4_tests';
process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_key_for_phase4_tests';
process.env.INTERNAL_API_KEY = 'test_internal_key';

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { after, before, beforeEach, describe, it } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

const { connectDB, disconnectDB } = await import('../config/db.js');
const { env } = await import('../config/env.js');
const { Document } = await import('../models/Document.js');
const { User } = await import('../models/User.js');
const { aiServiceClient } = await import('../services/aiServiceClient.js');
const { app } = await import('../server.js');

const VALID_PDF_BUFFER = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n'
);

let mongod;
const originalProcessPdf = aiServiceClient.processPdf;
const originalSummarize = aiServiceClient.summarizeDocument;
const originalQuiz = aiServiceClient.generateQuiz;

async function signupUser(userData) {
  const res = await request(app).post('/api/auth/signup').send(userData);
  assert.equal(res.status, 201);
  return res.body;
}

describe('Phase 4: Document Summary, Quiz & Suggested Questions', () => {
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDB(mongod.getUri());
  });

  beforeEach(async () => {
    await User.deleteMany({});
    await Document.deleteMany({});
    aiServiceClient.processPdf = originalProcessPdf;
    aiServiceClient.summarizeDocument = originalSummarize;
    aiServiceClient.generateQuiz = originalQuiz;
  });

  after(async () => {
    aiServiceClient.processPdf = originalProcessPdf;
    aiServiceClient.summarizeDocument = originalSummarize;
    aiServiceClient.generateQuiz = originalQuiz;
    await disconnectDB();
    if (mongod) await mongod.stop();
    await fs.rm(env.UPLOAD_ROOT, { recursive: true, force: true });
  });

  it('persists suggestedQuestions returned from async PDF ingestion', async () => {
    aiServiceClient.processPdf = async () => ({
      status: 'ready',
      pageCount: 5,
      chunkCount: 6,
      suggestedQuestions: [
        'What is the CAP theorem?',
        'How does Raft handle split votes?',
      ],
    });

    const alice = await signupUser({
      name: 'Alice',
      email: 'alice-p4-suggest@example.com',
      password: 'Password123!',
    });

    const uploadRes = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .attach('file', VALID_PDF_BUFFER, {
        filename: 'cap-notes.pdf',
        contentType: 'application/pdf',
      });
    assert.equal(uploadRes.status, 202);

    await new Promise((r) => setTimeout(r, 120));

    const listRes = await request(app)
      .get('/api/documents')
      .set('Authorization', `Bearer ${alice.accessToken}`);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.documents[0].status, 'ready');
    assert.deepEqual(listRes.body.documents[0].suggestedQuestions, [
      'What is the CAP theorem?',
      'How does Raft handle split votes?',
    ]);
  });

  it('generates summary and quiz for ready owned documents and blocks unready or unowned docs', async () => {
    const alice = await signupUser({
      name: 'Alice',
      email: 'alice-p4@example.com',
      password: 'Password123!',
    });
    const bob = await signupUser({
      name: 'Bob',
      email: 'bob-p4@example.com',
      password: 'Password123!',
    });

    const readyDoc = await Document.create({
      userId: alice.user.id,
      originalName: 'os-notes.pdf',
      filePath: '/tmp/os.pdf',
      pageCount: 8,
      size: 2048,
      status: 'ready',
    });

    const processingDoc = await Document.create({
      userId: alice.user.id,
      originalName: 'pending.pdf',
      filePath: '/tmp/pending.pdf',
      pageCount: 0,
      size: 1024,
      status: 'processing',
    });

    aiServiceClient.summarizeDocument = async ({ userId, documentId }) => {
      assert.equal(userId, alice.user.id);
      assert.equal(documentId, String(readyDoc._id));
      return {
        summary: '- Processes isolate memory (p. 1)\n- Context switches save CPU state (p. 3)',
        suggestedQuestions: ['What does a context switch save?'],
      };
    };

    aiServiceClient.generateQuiz = async ({ count }) => {
      assert.equal(count, 4);
      return {
        items: [
          {
            question: 'What is saved during a context switch?',
            options: ['CPU registers and PC', 'Disk cache', 'DNS table', 'Printer queue'],
            answer: 'CPU registers and PC',
            explanation: 'Page 3 explains PCB state saving.',
            page: 3,
          },
        ],
      };
    };

    // Summary succeeds for Alice's ready doc
    const sumRes = await request(app)
      .post(`/api/documents/${readyDoc._id}/summary`)
      .set('Authorization', `Bearer ${alice.accessToken}`);
    assert.equal(sumRes.status, 200);
    assert.match(sumRes.body.summary, /Context switches/);
    assert.deepEqual(sumRes.body.suggestedQuestions, ['What does a context switch save?']);

    // Quiz succeeds with validated count
    const quizRes = await request(app)
      .post(`/api/documents/${readyDoc._id}/quiz`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ count: 4 });
    assert.equal(quizRes.status, 200);
    assert.equal(quizRes.body.items.length, 1);
    assert.equal(quizRes.body.items[0].page, 3);

    // Rejects processing doc
    const unreadyRes = await request(app)
      .post(`/api/documents/${processingDoc._id}/summary`)
      .set('Authorization', `Bearer ${alice.accessToken}`);
    assert.equal(unreadyRes.status, 400);
    assert.equal(unreadyRes.body.error.code, 'DOCUMENT_NOT_READY');

    // Enforces user isolation (Bob cannot summarize or quiz Alice's doc)
    const bobSum = await request(app)
      .post(`/api/documents/${readyDoc._id}/summary`)
      .set('Authorization', `Bearer ${bob.accessToken}`);
    assert.equal(bobSum.status, 404);

    const bobQuiz = await request(app)
      .post(`/api/documents/${readyDoc._id}/quiz`)
      .set('Authorization', `Bearer ${bob.accessToken}`);
    assert.equal(bobQuiz.status, 404);
  });

  it('maps AI service timeout on quiz/summary to 504 cleanly', async () => {
    const alice = await signupUser({
      name: 'Alice',
      email: 'alice-timeout-p4@example.com',
      password: 'Password123!',
    });

    const doc = await Document.create({
      userId: alice.user.id,
      originalName: 'ml.pdf',
      filePath: '/tmp/ml.pdf',
      pageCount: 4,
      size: 1024,
      status: 'ready',
    });

    aiServiceClient.generateQuiz = async () => {
      const err = new Error('timeout of 120000ms exceeded');
      err.isAxiosError = true;
      err.code = 'ECONNABORTED';
      throw err;
    };

    const res = await request(app)
      .post(`/api/documents/${doc._id}/quiz`)
      .set('Authorization', `Bearer ${alice.accessToken}`);
    assert.equal(res.status, 504);
    assert.equal(res.body.error.code, 'AI_SERVICE_TIMEOUT');
  });
});
