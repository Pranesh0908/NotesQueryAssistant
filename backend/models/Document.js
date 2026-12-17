import mongoose from 'mongoose';

const documentSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    originalName: {
      type: String,
      required: true,
      trim: true,
    },
    filePath: {
      type: String,
      required: true,
    },
    pageCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    size: {
      type: Number,
      required: true,
      min: 0,
    },
    status: {
      type: String,
      enum: ['processing', 'ready', 'failed'],
      default: 'processing',
      index: true,
    },
    errorMessage: {
      type: String,
      default: null,
    },
    tags: {
      type: [String],
      default: [],
    },
    suggestedQuestions: {
      type: [String],
      default: [],
    },
    uploadedAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  {
    versionKey: false,
  }
);

documentSchema.index({ userId: 1, uploadedAt: -1 });

documentSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: String(this._id),
    userId: String(this.userId),
    originalName: this.originalName,
    pageCount: this.pageCount,
    size: this.size,
    status: this.status,
    errorMessage: this.errorMessage,
    tags: this.tags,
    suggestedQuestions: this.suggestedQuestions || [],
    uploadedAt: this.uploadedAt,
  };
};

export const Document = mongoose.model('Document', documentSchema);
