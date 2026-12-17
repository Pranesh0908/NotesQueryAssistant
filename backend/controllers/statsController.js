import mongoose from 'mongoose';
import { Conversation } from '../models/Conversation.js';
import { Document } from '../models/Document.js';
import { Message } from '../models/Message.js';

export async function getUserStats(req, res, next) {
  try {
    const userObjectId = new mongoose.Types.ObjectId(req.user.id);

    const [docStats, convIds] = await Promise.all([
      Document.aggregate([
        { $match: { userId: userObjectId } },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            ready: { $sum: { $cond: [{ $eq: ['$status', 'ready'] }, 1, 0] } },
            processing: { $sum: { $cond: [{ $eq: ['$status', 'processing'] }, 1, 0] } },
            failed: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
            totalPages: { $sum: '$pageCount' },
            totalSizeBytes: { $sum: '$size' },
          },
        },
      ]),
      Conversation.find({ userId: userObjectId }).distinct('_id'),
    ]);

    const msgStats =
      convIds.length > 0
        ? await Message.aggregate([
            { $match: { conversationId: { $in: convIds } } },
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                assistantMessages: {
                  $sum: { $cond: [{ $eq: ['$role', 'assistant'] }, 1, 0] },
                },
                feedbackUp: {
                  $sum: { $cond: [{ $eq: ['$feedback', 'up'] }, 1, 0] },
                },
                feedbackDown: {
                  $sum: { $cond: [{ $eq: ['$feedback', 'down'] }, 1, 0] },
                },
              },
            },
          ])
        : [];

    const docs = docStats[0] || {
      total: 0,
      ready: 0,
      processing: 0,
      failed: 0,
      totalPages: 0,
      totalSizeBytes: 0,
    };

    const msgs = msgStats[0] || {
      total: 0,
      assistantMessages: 0,
      feedbackUp: 0,
      feedbackDown: 0,
    };

    const totalRated = msgs.feedbackUp + msgs.feedbackDown;
    const helpfulRate =
      totalRated > 0 ? Math.round((msgs.feedbackUp / totalRated) * 100) : null;

    return res.status(200).json({
      stats: {
        documents: {
          total: docs.total,
          ready: docs.ready,
          processing: docs.processing,
          failed: docs.failed,
          totalPages: docs.totalPages,
          totalSizeBytes: docs.totalSizeBytes,
        },
        conversations: {
          total: convIds.length,
        },
        messages: {
          total: msgs.total,
          assistantMessages: msgs.assistantMessages,
          feedbackUp: msgs.feedbackUp,
          feedbackDown: msgs.feedbackDown,
          helpfulRate,
        },
      },
    });
  } catch (err) {
    return next(err);
  }
}
