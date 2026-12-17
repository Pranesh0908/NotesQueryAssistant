import { Conversation } from '../models/Conversation.js';
import { Document } from '../models/Document.js';
import { Message } from '../models/Message.js';
import { AppError } from '../utils/AppError.js';

async function validateOwnedDocumentIds(userId, documentIds) {
  if (!Array.isArray(documentIds) || documentIds.length === 0) {
    return [];
  }
  const uniqueIds = [...new Set(documentIds.map(String))];
  const ownedCount = await Document.countDocuments({
    _id: { $in: uniqueIds },
    userId,
  });

  if (ownedCount !== uniqueIds.length) {
    throw new AppError(
      'One or more selected documents were not found.',
      404,
      'DOCUMENT_NOT_FOUND'
    );
  }
  return uniqueIds;
}

export async function createConversation(req, res, next) {
  try {
    const userId = req.user.id;
    const { title, documentIds } = req.body;
    const validatedDocIds = await validateOwnedDocumentIds(userId, documentIds);

    const conversation = await Conversation.create({
      userId,
      title: title?.trim() || 'New Chat',
      documentIds: validatedDocIds,
    });

    return res.status(201).json({
      conversation: conversation.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
}

export async function listConversations(req, res, next) {
  try {
    const conversations = await Conversation.find({ userId: req.user.id }).sort({
      updatedAt: -1,
    });
    return res.status(200).json({
      conversations: conversations.map((c) => c.toSafeJSON()),
    });
  } catch (err) {
    return next(err);
  }
}

export async function getConversation(req, res, next) {
  try {
    const userId = req.user.id;
    const conversation = await Conversation.findOne({
      _id: req.params.id,
      userId,
    });

    if (!conversation) {
      throw new AppError('Conversation not found.', 404, 'CONVERSATION_NOT_FOUND');
    }

    const messages = await Message.find({ conversationId: conversation._id }).sort({
      createdAt: 1,
    });

    const citedDocIds = [
      ...new Set(
        messages.flatMap((m) => (m.sources || []).map((s) => String(s.documentId)))
      ),
    ];

    const docNameMap = new Map();
    if (citedDocIds.length > 0) {
      const docs = await Document.find({
        _id: { $in: citedDocIds },
        userId,
      }).select('_id originalName');
      docs.forEach((d) => docNameMap.set(String(d._id), d.originalName));
    }

    return res.status(200).json({
      conversation: conversation.toSafeJSON(),
      messages: messages.map((m) => m.toSafeJSON(docNameMap)),
    });
  } catch (err) {
    return next(err);
  }
}

export async function updateConversation(req, res, next) {
  try {
    const userId = req.user.id;
    const { title, documentIds } = req.body;

    const conversation = await Conversation.findOne({
      _id: req.params.id,
      userId,
    });

    if (!conversation) {
      throw new AppError('Conversation not found.', 404, 'CONVERSATION_NOT_FOUND');
    }

    if (typeof title === 'string') {
      conversation.title = title.trim();
    }

    if (Array.isArray(documentIds)) {
      conversation.documentIds = await validateOwnedDocumentIds(userId, documentIds);
    }

    await conversation.save();

    return res.status(200).json({
      conversation: conversation.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
}

export async function deleteConversation(req, res, next) {
  try {
    const userId = req.user.id;
    const conversation = await Conversation.findOne({
      _id: req.params.id,
      userId,
    });

    if (!conversation) {
      throw new AppError('Conversation not found.', 404, 'CONVERSATION_NOT_FOUND');
    }

    await Message.deleteMany({ conversationId: conversation._id });
    await Conversation.deleteOne({ _id: conversation._id, userId });

    return res.status(200).json({
      message: 'Conversation deleted successfully.',
      conversationId: String(conversation._id),
    });
  } catch (err) {
    return next(err);
  }
}
