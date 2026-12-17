import axios from 'axios';
import api, { tokenStorage } from './api';

const API_BASE_URL = import.meta.env.VITE_API_URL || '/api';

async function refreshAccessTokenIfPossible() {
  const refreshToken = tokenStorage.getRefreshToken();
  if (!refreshToken) return null;

  try {
    const { data } = await axios.post(`${API_BASE_URL}/auth/refresh`, { refreshToken });
    tokenStorage.setTokens({
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
    });
    return data.accessToken;
  } catch {
    tokenStorage.clear();
    window.dispatchEvent(new Event('nqa:auth-expired'));
    return null;
  }
}

export const chatService = {
  async askStream({
    question,
    conversationId = null,
    documentIds = [],
    signal = undefined,
    onMeta,
    onToken,
    onSources,
    onDone,
    onError,
  }) {
    const body = JSON.stringify({
      question,
      ...(conversationId ? { conversationId } : {}),
      ...(documentIds.length > 0 ? { documentIds } : {}),
    });

    const executeFetch = (token) =>
      fetch(`${API_BASE_URL}/chat/ask`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body,
        signal,
      });

    let response = await executeFetch(tokenStorage.getAccessToken());
    if (response.status === 401) {
      const nextToken = await refreshAccessTokenIfPossible();
      if (nextToken) {
        response = await executeFetch(nextToken);
      }
    }

    if (!response.ok) {
      let message = `Request failed (${response.status})`;
      try {
        const errBody = await response.json();
        message = errBody?.error?.message || message;
      } catch {
        // Ignore JSON parse failure
      }
      throw new Error(message);
    }

    if (!response.body) {
      throw new Error('Streaming response body is unavailable.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);

        let event = 'message';
        const dataLines = [];
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) {
            event = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trim());
          }
        }

        if (dataLines.length === 0) continue;

        let payload;
        try {
          payload = JSON.parse(dataLines.join('\n'));
        } catch {
          continue;
        }

        if (event === 'meta') onMeta?.(payload);
        else if (event === 'token') onToken?.(payload.token || '');
        else if (event === 'sources') onSources?.(payload.sources || []);
        else if (event === 'done') onDone?.(payload);
        else if (event === 'error') onError?.(payload.message || 'Streaming failed.');
      }
    }
  },

  async submitFeedback(messageId, feedback) {
    const { data } = await api.patch(`/messages/${messageId}/feedback`, { feedback });
    return data.message;
  },
};
