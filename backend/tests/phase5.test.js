process.env.NODE_ENV = 'test';
process.env.UPLOAD_DIR = 'uploads_test_p5';
process.env.JWT_ACCESS_SECRET = 'test_access_secret_key_for_phase5_tests';
process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_key_for_phase5_tests';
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

async function signupUser(userData) {
  const res = await request(app).post('/api/auth/signup').send(userData);
  assert.equal(res.status, 201);
  return res.body;
}

describe('Phase 5: PDF File Streaming, Range Requests & User Isolation', () => {
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDB(mongod.getUri());
  });

  beforeEach(async () => {
    await User.deleteMany({});
    await Document.deleteMany({});
    aiServiceClient.processPdf = async () => ({ status: 'ready', pageCount: 2, chunkCount: 2 });
  });

  after(async () => {
    aiServiceClient.processPdf = originalProcessPdf;
    await disconnectDB();
    if (mongod) await mongod.stop();
    await fs.rm(env.UPLOAD_ROOT, { recursive: true, force: true });
  });

  it('streams PDF bytes with inline headers and supports HTTP Range 206 requests', async () => {
    const alice = await signupUser({
      name: 'Alice',
      email: 'alice-p5@example.com',
      password: 'Password123!',
    });

    const uploadRes = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .attach('file', VALID_PDF_BUFFER, {
        filename: 'algorithms-ch1.pdf',
        contentType: 'application/pdf',
      });
    assert.equal(uploadRes.status, 202);
    const docId = uploadRes.body.document.id;

    // Full PDF download
    const fullRes = await request(app)
      .get(`/api/documents/${docId}/file`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });

    assert.equal(fullRes.status, 200);
    assert.equal(fullRes.headers['content-type'], 'application/pdf');
    assert.match(fullRes.headers['content-disposition'], /inline; filename="algorithms-ch1\.pdf"/);
    assert.equal(fullRes.headers['accept-ranges'], 'bytes');
    assert.ok(fullRes.body.equals(VALID_PDF_BUFFER));

    // Byte-Range partial content
    const rangeRes = await request(app)
      .get(`/api/documents/${docId}/file`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .set('Range', 'bytes=0-7')
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });

    assert.equal(rangeRes.status, 206);
    assert.equal(
      rangeRes.headers['content-range'],
      `bytes 0-7/${VALID_PDF_BUFFER.length}`
    );
    assert.equal(rangeRes.body.toString('utf8'), '%PDF-1.4');

    // Out-of-bounds range returns 416
    const badRangeRes = await request(app)
      .get(`/api/documents/${docId}/file`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .set('Range', 'bytes=9999-10005');
    assert.equal(badRangeRes.status, 416);
  });

  it('blocks unauthenticated and cross-user PDF file access and handles missing disk file', async () => {
    const alice = await signupUser({
      name: 'Alice',
      email: 'alice-iso-p5@example.com',
      password: 'Password123!',
    });
    const bob = await signupUser({
      name: 'Bob',
      email: 'bob-iso-p5@example.com',
      password: 'Password123!',
    });

    const uploadRes = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .attach('file', VALID_PDF_BUFFER, {
        filename: 'private.pdf',
        contentType: 'application/pdf',
      });
    const docId = uploadRes.body.document.id;

    // Unauthenticated
    const unauthRes = await request(app).get(`/api/documents/${docId}/file`);
    assert.equal(unauthRes.status, 401);

    // Cross-user
    const bobRes = await request(app)
      .get(`/api/documents/${docId}/file`)
      .set('Authorization', `Bearer ${bob.accessToken}`);
    assert.equal(bobRes.status, 404);

    // Missing file on disk
    const docRecord = await Document.findById(docId);
    await fs.unlink(docRecord.filePath);
    const missingRes = await request(app)
      .get(`/api/documents/${docId}/file`)
      .set('Authorization', `Bearer ${alice.accessToken}`);
    assert.equal(missingRes.status, 404);
    assert.equal(missingRes.body.error.code, 'FILE_NOT_FOUND');
  });
});
