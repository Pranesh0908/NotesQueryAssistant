import api from './api';

export const conversationService = {
  async listConversations() {
    const { data } = await api.get('/conversations');
    return data.conversations;
  },

  async createConversation({ title, documentIds = [] } = {}) {
    const { data } = await api.post('/conversations', {
      ...(title ? { title } : {}),
      documentIds,
    });
    return data.conversation;
  },

  async getConversation(conversationId) {
    const { data } = await api.get(`/conversations/${conversationId}`);
    return data;
  },

  async updateConversation(conversationId, payload) {
    const { data } = await api.patch(`/conversations/${conversationId}`, payload);
    return data.conversation;
  },

  async deleteConversation(conversationId) {
    const { data } = await api.delete(`/conversations/${conversationId}`);
    return data;
  },
};
