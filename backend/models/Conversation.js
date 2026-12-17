import mongoose from 'mongoose';

const conversationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
      default: 'New Chat',
    },
    documentIds: {
      type: [
        {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'Document',
        },
      ],
      default: [],
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

conversationSchema.index({ userId: 1, updatedAt: -1 });

conversationSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: String(this._id),
    userId: String(this.userId),
    title: this.title,
    documentIds: (this.documentIds || []).map((id) => String(id)),
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

export const Conversation = mongoose.model('Conversation', conversationSchema);
