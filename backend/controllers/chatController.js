import { Conversation } from '../models/Conversation.js';
import { Document } from '../models/Document.js';
import { Message } from '../models/Message.js';
import { aiServiceClient } from '../services/aiServiceClient.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

const NOT_FOUND_MESSAGE = "I couldn't find this in your notes.";

function sendSse(res, event, payload) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}

function buildConversationTitle(question) {
  const clean = question.replace(/\s+/g, ' ').trim();
  if (!clean) return 'New Chat';
  return clean.length > 55 ? `${clean.slice(0, 52)}...` : clean;
}

function parseSseFrames(buffer, onFrame) {
  let remaining = buffer;
  while (true) {
    const normalized = remaining.replace(/\r\n/g, '\n');
    const boundary = normalized.indexOf('\n\n');
    if (boundary === -1) {
      return normalized;
    }

    const rawFrame = normalized.slice(0, boundary);
    remaining = normalized.slice(boundary + 2);

    let event = 'message';
    const dataLines = [];
    for (const line of rawFrame.split('\n')) {
      if (line.startsWith('event:')) {
        event = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (dataLines.length > 0) {
      try {
        onFrame(event, JSON.parse(dataLines.join('\n')));
      } catch {
        onFrame(event, { raw: dataLines.join('\n') });
      }
    }
  }
}

export async function askQuestion(req, res, next) {
  const userId = req.user.id;
  const { question, conversationId, documentIds } = req.body;

  try {
    // 1. Resolve or create conversation strictly owned by current user
    let conversation;
    if (conversationId) {
      conversation = await Conversation.findOne({ _id: conversationId, userId });
      if (!conversation) {
        throw new AppError('Conversation not found.', 404, 'CONVERSATION_NOT_FOUND');
      }
    }

    // 2. Enforce document scope ownership server-side
    const requestedIds = Array.isArray(documentIds) ? documentIds : [];
    let allowedDocs;

    if (requestedIds.length > 0) {
      const uniqueIds = [...new Set(requestedIds.map(String))];
      const ownedDocs = await Document.find({
        _id: { $in: uniqueIds },
        userId,
      }).select('_id originalName status');

      if (ownedDocs.length !== uniqueIds.length) {
        throw new AppError(
          'One or more selected documents were not found.',
          404,
          'DOCUMENT_NOT_FOUND'
        );
      }

      const unready = ownedDocs.find((d) => d.status !== 'ready');
      if (unready) {
        throw new AppError(
          `Document "${unready.originalName}" is not ready yet (status: ${unready.status}).`,
          400,
          'DOCUMENT_NOT_READY'
        );
      }
      allowedDocs = ownedDocs;
    } else {
      allowedDocs = await Document.find({ userId, status: 'ready' }).select(
        '_id originalName'
      );
    }

    const docNameMap = new Map(allowedDocs.map((d) => [String(d._id), d.originalName]));
    const scopeDocIds = allowedDocs.map((d) => d._id);

    if (!conversation) {
      conversation = await Conversation.create({
        userId,
        title: buildConversationTitle(question),
        documentIds: requestedIds.length > 0 ? scopeDocIds : [],
      });
    } else if (Array.isArray(documentIds)) {
      conversation.documentIds = requestedIds.length > 0 ? scopeDocIds : [];
      await conversation.save();
    }

    // 3. Load recent history BEFORE storing current turn
    const recentMessages = await Message.find({ conversationId: conversation._id })
      .sort({ createdAt: -1 })
      .limit(6)
      .select('role content');

    const history = recentMessages
      .reverse()
      .map((m) => ({ role: m.role, content: m.content }));

    // 4. Persist user message
    await Message.create({
      conversationId: conversation._id,
      role: 'user',
      content: question,
    });

    // 5. Short-circuit cleanly if user has no ready documents at all
    if (allowedDocs.length === 0) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const assistantMsg = await Message.create({
        conversationId: conversation._id,
        role: 'assistant',
        content: NOT_FOUND_MESSAGE,
        sources: [],
      });

      sendSse(res, 'meta', { conversationId: String(conversation._id) });
      sendSse(res, 'token', { token: NOT_FOUND_MESSAGE });
      sendSse(res, 'sources', { sources: [] });
      sendSse(res, 'done', { messageId: String(assistantMsg._id) });
      return res.end();
    }

    // 6. Open Python AI SSE stream BEFORE writing SSE headers so connection errors hit errorHandler
    const upstreamStream = await aiServiceClient.askStream({
      userId,
      question,
      history,
      documentIds: scopeDocIds.map(String),
    });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    sendSse(res, 'meta', { conversationId: String(conversation._id) });

    let sseBuffer = '';
    let fullAnswer = '';
    let rawSources = [];
    let streamError = null;
    let clientClosed = false;

    req.on('close', () => {
      clientClosed = true;
      upstreamStream.destroy?.();
    });

    await new Promise((resolve) => {
      upstreamStream.on('data', (chunk) => {
        if (clientClosed) return;
        sseBuffer += chunk.toString('utf8');
        sseBuffer = parseSseFrames(sseBuffer, (event, data) => {
          if (event === 'token' && typeof data.token === 'string') {
            fullAnswer += data.token;
            sendSse(res, 'token', { token: data.token });
          } else if (event === 'sources' && Array.isArray(data.sources)) {
            rawSources = data.sources.filter((src) => docNameMap.has(String(src.documentId)));
            const enrichedSources = rawSources.map((src) => ({
              documentId: String(src.documentId),
              documentName: docNameMap.get(String(src.documentId)),
              page: Number(src.page) || 1,
              snippet: String(src.snippet || ''),
            }));
            sendSse(res, 'sources', { sources: enrichedSources });
          } else if (event === 'error') {
            streamError = data.message || 'AI streaming failed.';
          }
        });
      });

      upstreamStream.on('end', resolve);
      upstreamStream.on('error', (err) => {
        streamError = err.message || 'AI stream interrupted.';
        resolve();
      });
    });

    if (clientClosed) {
      return res.end();
    }

    if (streamError) {
      logger.warn('AI stream error', { conversationId: String(conversation._id), streamError });
      sendSse(res, 'error', { message: streamError });
      return res.end();
    }

    const finalContent = fullAnswer.trim() || NOT_FOUND_MESSAGE;
    const savedSources =
      finalContent === NOT_FOUND_MESSAGE
        ? []
        : rawSources.map((src) => ({
            documentId: src.documentId,
            page: Number(src.page) || 1,
            snippet: String(src.snippet || ''),
          }));

    const assistantMsg = await Message.create({
      conversationId: conversation._id,
      role: 'assistant',
      content: finalContent,
      sources: savedSources,
    });

    conversation.updatedAt = new Date();
    await conversation.save();

    sendSse(res, 'done', { messageId: String(assistantMsg._id) });
    return res.end();
  } catch (err) {
    if (res.headersSent) {
      sendSse(res, 'error', { message: err.message || 'Unexpected error during chat.' });
      return res.end();
    }
    return next(err);
  }
}
