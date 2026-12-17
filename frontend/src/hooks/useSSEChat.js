import { useCallback, useRef, useState } from 'react';
import { extractErrorMessage } from '../services/api';
import { chatService } from '../services/chatService';
import { conversationService } from '../services/conversationService';

export function useSSEChat({ onConversationSynced } = {}) {
  const [conversationId, setConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [selectedDocumentIds, setSelectedDocumentIds] = useState([]);
  const [streaming, setStreaming] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [error, setError] = useState('');
  const abortRef = useRef(null);

  const startNewChat = useCallback(() => {
    abortRef.current?.abort();
    setConversationId(null);
    setMessages([]);
    setError('');
    setStreaming(false);
  }, []);

  const loadConversation = useCallback(async (targetId) => {
    if (!targetId) return;
    abortRef.current?.abort();
    setStreaming(false);
    setLoadingHistory(true);
    setError('');

    try {
      const data = await conversationService.getConversation(targetId);
      setConversationId(data.conversation.id);
      setSelectedDocumentIds(data.conversation.documentIds || []);
      setMessages(data.messages || []);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to load conversation history.'));
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  const sendMessage = useCallback(
    async (questionText) => {
      const trimmed = questionText.trim();
      if (!trimmed || streaming) return;

      setError('');
      setStreaming(true);

      const userMsgId = `user-${Date.now()}`;
      const assistantMsgId = `assistant-${Date.now()}`;
      let activeConvId = conversationId;

      setMessages((prev) => [
        ...prev,
        { id: userMsgId, role: 'user', content: trimmed, sources: [] },
        { id: assistantMsgId, role: 'assistant', content: '', sources: [], isStreaming: true },
      ]);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        await chatService.askStream({
          question: trimmed,
          conversationId,
          documentIds: selectedDocumentIds,
          signal: controller.signal,
          onMeta: (meta) => {
            if (meta?.conversationId) {
              activeConvId = meta.conversationId;
              setConversationId(meta.conversationId);
              onConversationSynced?.(meta.conversationId);
            }
          },
          onToken: (token) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, content: m.content + token } : m
              )
            );
          },
          onSources: (sources) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantMsgId ? { ...m, sources } : m))
            );
          },
          onDone: (doneMeta) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      id: doneMeta?.messageId || m.id,
                      isStreaming: false,
                    }
                  : m
              )
            );
            onConversationSynced?.(activeConvId);
          },
          onError: (errMsg) => {
            setError(errMsg);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, isStreaming: false } : m
              )
            );
          },
        });
      } catch (err) {
        if (err.name !== 'AbortError') {
          setError(extractErrorMessage(err, 'Failed to get an answer from your notes.'));
          setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId || m.content));
        }
      } finally {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantMsgId ? { ...m, isStreaming: false } : m))
        );
        setStreaming(false);
        abortRef.current = null;
      }
    },
    [conversationId, selectedDocumentIds, streaming, onConversationSynced]
  );

  const toggleFeedback = useCallback(async (messageId, choice) => {
    let previousFeedback = null;
    let nextFeedback = choice;

    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId) return m;
        previousFeedback = m.feedback ?? null;
        nextFeedback = previousFeedback === choice ? null : choice;
        return { ...m, feedback: nextFeedback };
      })
    );

    try {
      await chatService.submitFeedback(messageId, nextFeedback);
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, feedback: previousFeedback } : m))
      );
      setError(extractErrorMessage(err, 'Failed to save feedback.'));
    }
  }, []);

  return {
    conversationId,
    messages,
    selectedDocumentIds,
    setSelectedDocumentIds,
    streaming,
    loadingHistory,
    error,
    setError,
    sendMessage,
    startNewChat,
    loadConversation,
    toggleFeedback,
  };
}
