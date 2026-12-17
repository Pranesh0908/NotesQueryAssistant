process.env.NODE_ENV = 'test';
process.env.UPLOAD_DIR = 'uploads_test';
process.env.JWT_ACCESS_SECRET = 'test_access_secret_key_for_phase1_tests';
process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_key_for_phase1_tests';
process.env.INTERNAL_API_KEY = 'test_internal_key';

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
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
const FAKE_PDF_BUFFER = Buffer.from('NOT A REAL PDF FILE CONTENT');

let mongod;
const originalProcessPdf = aiServiceClient.processPdf;
const originalDeleteVectors = aiServiceClient.deleteDocumentVectors;

async function signupUser(userData) {
  const res = await request(app).post('/api/auth/signup').send(userData);
  assert.equal(res.status, 201);
  return res.body;
}

function waitForTick(ms = 80) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('Phase 1: Auth, Upload Validation, User Isolation & Cascade Delete', () => {
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDB(mongod.getUri());
  });

  beforeEach(async () => {
    await User.deleteMany({});
    await Document.deleteMany({});
    aiServiceClient.processPdf = async () => ({ status: 'ready', pageCount: 3, chunkCount: 4 });
    aiServiceClient.deleteDocumentVectors = async () => ({ status: 'deleted' });
  });

  after(async () => {
    aiServiceClient.processPdf = originalProcessPdf;
    aiServiceClient.deleteDocumentVectors = originalDeleteVectors;
    await disconnectDB();
    if (mongod) await mongod.stop();
    await fs.rm(env.UPLOAD_ROOT, { recursive: true, force: true });
  });

  describe('Authentication', () => {
    it('supports signup, duplicate rejection, login, profile, refresh rotation, and logout', async () => {
      const signupRes = await request(app).post('/api/auth/signup').send({
        name: 'Alice Notes',
        email: 'alice@example.com',
        password: 'Password123!',
      });

      assert.equal(signupRes.status, 201);
      assert.ok(signupRes.body.accessToken);
      assert.ok(signupRes.body.refreshToken);
      assert.equal(signupRes.body.user.email, 'alice@example.com');
      assert.equal(signupRes.body.user.passwordHash, undefined);

      // Duplicate signup rejected
      const dupRes = await request(app).post('/api/auth/signup').send({
        name: 'Alice Two',
        email: 'alice@example.com',
        password: 'Password123!',
      });
      assert.equal(dupRes.status, 409);

      // Wrong password rejected
      const badLogin = await request(app).post('/api/auth/login').send({
        email: 'alice@example.com',
        password: 'WrongPassword',
      });
      assert.equal(badLogin.status, 401);

      // Valid login succeeds
      const loginRes = await request(app).post('/api/auth/login').send({
        email: 'alice@example.com',
        password: 'Password123!',
      });
      assert.equal(loginRes.status, 200);
      const { accessToken, refreshToken } = loginRes.body;

      // Profile requires valid token
      const unauthProfile = await request(app).get('/api/auth/profile');
      assert.equal(unauthProfile.status, 401);

      const profileRes = await request(app)
        .get('/api/auth/profile')
        .set('Authorization', `Bearer ${accessToken}`);
      assert.equal(profileRes.status, 200);
      assert.equal(profileRes.body.user.email, 'alice@example.com');

      // Refresh rotates token and invalidates old refresh token
      const refreshRes = await request(app).post('/api/auth/refresh').send({ refreshToken });
      assert.equal(refreshRes.status, 200);
      assert.ok(refreshRes.body.accessToken);
      assert.ok(refreshRes.body.refreshToken);
      assert.notEqual(refreshRes.body.refreshToken, refreshToken);

      const reusedOldRefresh = await request(app).post('/api/auth/refresh').send({ refreshToken });
      assert.equal(reusedOldRefresh.status, 401);

      // Logout revokes current refresh token
      const logoutRes = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${refreshRes.body.accessToken}`)
        .send({ refreshToken: refreshRes.body.refreshToken });
      assert.equal(logoutRes.status, 200);

      const postLogoutRefresh = await request(app)
        .post('/api/auth/refresh')
        .send({ refreshToken: refreshRes.body.refreshToken });
      assert.equal(postLogoutRefresh.status, 401);
    });
  });

  describe('PDF Upload Validation & Async Ingestion', () => {
    it('rejects non-PDF MIME types and invalid magic bytes, cleaning up invalid files', async () => {
      const { accessToken, user } = await signupUser({
        name: 'Bob',
        email: 'bob@example.com',
        password: 'Password123!',
      });

      const nonPdfMime = await request(app)
        .post('/api/documents/upload')
        .set('Authorization', `Bearer ${accessToken}`)
        .attach('file', Buffer.from('hello world'), {
          filename: 'notes.txt',
          contentType: 'text/plain',
        });
      assert.equal(nonPdfMime.status, 400);
      assert.equal(nonPdfMime.body.error.code, 'INVALID_FILE_TYPE');

      const fakePdf = await request(app)
        .post('/api/documents/upload')
        .set('Authorization', `Bearer ${accessToken}`)
        .attach('file', FAKE_PDF_BUFFER, {
          filename: 'spoofed.pdf',
          contentType: 'application/pdf',
        });
      assert.equal(fakePdf.status, 400);
      assert.equal(fakePdf.body.error.code, 'INVALID_PDF_SIGNATURE');

      const userDir = path.join(env.UPLOAD_ROOT, user.id);
      const filesLeft = await fs.readdir(userDir).catch(() => []);
      assert.equal(filesLeft.length, 0);
    });

    it('accepts valid PDFs, creates processing record, and transitions to ready asynchronously', async () => {
      const { accessToken } = await signupUser({
        name: 'Carol',
        email: 'carol@example.com',
        password: 'Password123!',
      });

      const uploadRes = await request(app)
        .post('/api/documents/upload')
        .set('Authorization', `Bearer ${accessToken}`)
        .field('tags', 'cs101, week1')
        .attach('file', VALID_PDF_BUFFER, {
          filename: 'lecture1.pdf',
          contentType: 'application/pdf',
        });

      assert.equal(uploadRes.status, 202);
      assert.equal(uploadRes.body.document.status, 'processing');
      assert.deepEqual(uploadRes.body.document.tags, ['cs101', 'week1']);

      await waitForTick(120);

      const listRes = await request(app)
        .get('/api/documents')
        .set('Authorization', `Bearer ${accessToken}`);
      assert.equal(listRes.status, 200);
      assert.equal(listRes.body.documents.length, 1);
      assert.equal(listRes.body.documents[0].status, 'ready');
      assert.equal(listRes.body.documents[0].pageCount, 3);
    });

    it('marks document as failed when AI service ingestion fails', async () => {
      aiServiceClient.processPdf = async () => {
        throw new Error('Corrupt PDF stream');
      };

      const { accessToken } = await signupUser({
        name: 'Dan',
        email: 'dan@example.com',
        password: 'Password123!',
      });

      const uploadRes = await request(app)
        .post('/api/documents/upload')
        .set('Authorization', `Bearer ${accessToken}`)
        .attach('file', VALID_PDF_BUFFER, {
          filename: 'broken.pdf',
          contentType: 'application/pdf',
        });
      assert.equal(uploadRes.status, 202);

      await waitForTick(120);

      const listRes = await request(app)
        .get('/api/documents')
        .set('Authorization', `Bearer ${accessToken}`);
      assert.equal(listRes.status, 200);
      assert.equal(listRes.body.documents[0].status, 'failed');
      assert.match(listRes.body.documents[0].errorMessage, /Corrupt PDF stream/);
    });
  });

  describe('User Data Isolation & Cascade Delete', () => {
    it('prevents User B from viewing or deleting User A documents', async () => {
      const userA = await signupUser({
        name: 'User A',
        email: 'usera@example.com',
        password: 'Password123!',
      });
      const userB = await signupUser({
        name: 'User B',
        email: 'userb@example.com',
        password: 'Password123!',
      });

      const uploadRes = await request(app)
        .post('/api/documents/upload')
        .set('Authorization', `Bearer ${userA.accessToken}`)
        .attach('file', VALID_PDF_BUFFER, {
          filename: 'private-notes.pdf',
          contentType: 'application/pdf',
        });
      const docId = uploadRes.body.document.id;

      await waitForTick(80);

      // User B sees zero documents
      const listB = await request(app)
        .get('/api/documents')
        .set('Authorization', `Bearer ${userB.accessToken}`);
      assert.equal(listB.status, 200);
      assert.equal(listB.body.documents.length, 0);

      // User B cannot delete User A's document
      const deleteByB = await request(app)
        .delete(`/api/documents/${docId}`)
        .set('Authorization', `Bearer ${userB.accessToken}`);
      assert.equal(deleteByB.status, 404);

      const docInDb = await Document.findById(docId);
      assert.ok(docInDb);
    });

    it('cascades delete to ChromaDB vectors, disk file, and MongoDB record', async () => {
      const deletedVectorCalls = [];
      aiServiceClient.deleteDocumentVectors = async (payload) => {
        deletedVectorCalls.push(payload);
        return { status: 'deleted' };
      };

      const userA = await signupUser({
        name: 'Owner',
        email: 'owner@example.com',
        password: 'Password123!',
      });

      const uploadRes = await request(app)
        .post('/api/documents/upload')
        .set('Authorization', `Bearer ${userA.accessToken}`)
        .attach('file', VALID_PDF_BUFFER, {
          filename: 'cascade.pdf',
          contentType: 'application/pdf',
        });
      const docId = uploadRes.body.document.id;
      await waitForTick(80);

      const docBefore = await Document.findById(docId);
      assert.ok(docBefore);
      await fs.access(docBefore.filePath);

      const deleteRes = await request(app)
        .delete(`/api/documents/${docId}`)
        .set('Authorization', `Bearer ${userA.accessToken}`);
      assert.equal(deleteRes.status, 200);

      // 1. ChromaDB vector delete called with exact userId + documentId
      assert.equal(deletedVectorCalls.length, 1);
      assert.deepEqual(deletedVectorCalls[0], {
        userId: userA.user.id,
        documentId: docId,
      });

      // 2. Physical PDF removed from disk
      await assert.rejects(fs.access(docBefore.filePath));

      // 3. MongoDB record deleted
      const docAfter = await Document.findById(docId);
      assert.equal(docAfter, null);
    });
  });
});
