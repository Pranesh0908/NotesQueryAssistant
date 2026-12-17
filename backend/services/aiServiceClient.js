import fs from 'node:fs/promises';
import path from 'node:path';
import axios from 'axios';
import { env } from '../config/env.js';

function createJsonClient(timeout = 120000) {
  return axios.create({
    baseURL: env.AI_SERVICE_URL,
    timeout,
    headers: {
      'X-Internal-Key': env.INTERNAL_API_KEY,
      'Content-Type': 'application/json',
    },
  });
}

export const aiServiceClient = {
  async processPdf({ userId, documentId, filePath }) {
    const fileBuffer = await fs.readFile(filePath);
    const form = new FormData();
    form.append('userId', String(userId));
    form.append('documentId', String(documentId));
    form.append(
      'file',
      new Blob([fileBuffer], { type: 'application/pdf' }),
      path.basename(filePath) || 'document.pdf'
    );

    const client = axios.create({
      baseURL: env.AI_SERVICE_URL,
      timeout: 120000,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
      headers: {
        'X-Internal-Key': env.INTERNAL_API_KEY,
      },
    });
    const { data } = await client.post('/process-pdf', form);
    return data;
  },

  async deleteDocumentVectors({ userId, documentId }) {
    const client = createJsonClient();
    const { data } = await client.post('/delete-document', {
      userId: String(userId),
      documentId: String(documentId),
    });
    return data;
  },

  async askStream({ userId, question, history, documentIds }) {
    const client = createJsonClient(180000);
    const response = await client.post(
      '/query',
      {
        userId: String(userId),
        question,
        history,
        documentIds: documentIds.map((id) => String(id)),
      },
      {
        responseType: 'stream',
      }
    );
    return response.data;
  },

  async summarizeDocument({ userId, documentId }) {
    const client = createJsonClient(120000);
    const { data } = await client.post('/summarize', {
      userId: String(userId),
      documentId: String(documentId),
    });
    return data;
  },

  async generateQuiz({ userId, documentId, count = 5 }) {
    const client = createJsonClient(120000);
    const { data } = await client.post('/quiz', {
      userId: String(userId),
      documentId: String(documentId),
      count,
    });
    return data;
  },
};
