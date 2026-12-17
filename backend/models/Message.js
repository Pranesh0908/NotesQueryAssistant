import mongoose from 'mongoose';

const sourceSchema = new mongoose.Schema(
  {
    documentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Document',
      required: true,
    },
    page: {
      type: Number,
      required: true,
      min: 1,
    },
    snippet: {
      type: String,
      required: true,
      trim: true,
    },
  },
  { _id: false }
);

const messageSchema = new mongoose.Schema(
  {
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Conversation',
      required: true,
      index: true,
    },
    role: {
      type: String,
      enum: ['user', 'assistant'],
      required: true,
    },
    content: {
      type: String,
      required: true,
    },
    sources: {
      type: [sourceSchema],
      default: [],
    },
    feedback: {
      type: String,
      enum: ['up', 'down', null],
      default: null,
    },
    createdAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  {
    versionKey: false,
  }
);

messageSchema.index({ conversationId: 1, createdAt: 1 });

messageSchema.methods.toSafeJSON = function toSafeJSON(docNameMap = null) {
  return {
    id: String(this._id),
    conversationId: String(this.conversationId),
    role: this.role,
    content: this.content,
    sources: (this.sources || []).map((s) => {
      const docId = String(s.documentId);
      return {
        documentId: docId,
        ...(docNameMap && docNameMap.has(docId)
          ? { documentName: docNameMap.get(docId) }
          : {}),
        page: s.page,
        snippet: s.snippet,
      };
    }),
    feedback: this.feedback,
    createdAt: this.createdAt,
  };
};

export const Message = mongoose.model('Message', messageSchema);
