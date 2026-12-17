import api from './api';

export const documentService = {
  async listDocuments() {
    const { data } = await api.get('/documents');
    return data.documents;
  },

  async uploadDocument(file, tags = '', onProgress = null) {
    const formData = new FormData();
    formData.append('file', file);
    if (tags && tags.trim()) {
      formData.append('tags', tags.trim());
    }

    const { data } = await api.post('/documents/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress: (progressEvent) => {
        if (onProgress && progressEvent.total) {
          const percent = Math.round((progressEvent.loaded * 100) / progressEvent.total);
          onProgress(percent);
        }
      },
    });
    return data.document;
  },

  async deleteDocument(documentId) {
    const { data } = await api.delete(`/documents/${documentId}`);
    return data;
  },

  async summarizeDocument(documentId) {
    const { data } = await api.post(`/documents/${documentId}/summary`);
    return data;
  },

  async generateQuiz(documentId, count = 5) {
    const { data } = await api.post(`/documents/${documentId}/quiz`, { count });
    return data;
  },

  async fetchDocumentFileBuffer(documentId) {
    const { data } = await api.get(`/documents/${documentId}/file`, {
      responseType: 'arraybuffer',
    });
    return new Uint8Array(data);
  },
};
