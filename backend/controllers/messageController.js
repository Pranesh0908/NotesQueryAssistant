import { Conversation } from '../models/Conversation.js';
import { Message } from '../models/Message.js';
import { AppError } from '../utils/AppError.js';

export async function updateMessageFeedback(req, res, next) {
  try {
    const userId = req.user.id;
    const { feedback } = req.body;

    const message = await Message.findById(req.params.id);
    if (!message) {
      throw new AppError('Message not found.', 404, 'MESSAGE_NOT_FOUND');
    }

    const conversation = await Conversation.findOne({
      _id: message.conversationId,
      userId,
    });
    if (!conversation) {
      throw new AppError('Message not found.', 404, 'MESSAGE_NOT_FOUND');
    }

    if (message.role !== 'assistant') {
      throw new AppError(
        'Feedback can only be submitted on assistant responses.',
        400,
        'INVALID_FEEDBACK_TARGET'
      );
    }

    message.feedback = feedback;
    await message.save();

    return res.status(200).json({
      message: message.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
}
