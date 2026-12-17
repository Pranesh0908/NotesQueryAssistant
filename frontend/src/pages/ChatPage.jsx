import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChatMessage } from '../components/ChatMessage';
import { ConversationSidebar } from '../components/ConversationSidebar';
import { PdfViewerModal } from '../components/PdfViewerModal';
import { ScopeSelector } from '../components/ScopeSelector';
import { useSSEChat } from '../hooks/useSSEChat';
import { extractErrorMessage } from '../services/api';
import { conversationService } from '../services/conversationService';
import { documentService } from '../services/documentService';
import { exportChatAsMarkdown, exportChatAsPdf } from '../services/exportService';

export function ChatPage() {
  const [documents, setDocuments] = useState([]);
  const [docsLoading, setDocsLoading] = useState(true);
  const [docsError, setDocsError] = useState('');

  const [conversations, setConversations] = useState([]);
  const [convsLoading, setConvsLoading] = useState(true);
  const [convsError, setConvsError] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth > 900);

  const [input, setInput] = useState('');
  const [pdfModal, setPdfModal] = useState(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const threadEndRef = useRef(null);
  const textareaRef = useRef(null);

  const loadConversations = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setConvsLoading(true);
      setConvsError('');
    }
    try {
      const list = await conversationService.listConversations();
      setConversations(list);
    } catch (err) {
      if (!silent) {
        setConvsError(extractErrorMessage(err, 'Unable to load conversation history.'));
      }
    } finally {
      if (!silent) {
        setConvsLoading(false);
      }
    }
  }, []);

  const handleConversationSynced = useCallback(() => {
    loadConversations({ silent: true });
  }, [loadConversations]);

  const {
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
  } = useSSEChat({ onConversationSynced: handleConversationSynced });

  const loadDocuments = useCallback(async () => {
    setDocsLoading(true);
    setDocsError('');
    try {
      const list = await documentService.listDocuments();
      setDocuments(list);
    } catch (err) {
      setDocsError(extractErrorMessage(err, 'Unable to load your documents.'));
    } finally {
      setDocsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDocuments();
    loadConversations();
  }, [loadDocuments, loadConversations]);

  useEffect(() => {
    const paramDocId = searchParams.get('docId');
    const paramQuestion = searchParams.get('q');
    if (paramDocId || paramQuestion) {
      startNewChat();
      if (paramDocId) setSelectedDocumentIds([paramDocId]);
      if (paramQuestion) setInput(paramQuestion);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams, startNewChat, setSelectedDocumentIds]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [input]);

  const handleScopeChange = async (nextIds) => {
    setSelectedDocumentIds(nextIds);
    if (conversationId) {
      try {
        const updated = await conversationService.updateConversation(conversationId, {
          documentIds: nextIds,
        });
        setConversations((prev) =>
          prev.map((c) => (c.id === updated.id ? updated : c))
        );
      } catch (err) {
        setError(extractErrorMessage(err, 'Failed to update conversation scope.'));
      }
    }
  };

  const handleRenameConversation = async (convId, newTitle) => {
    try {
      const updated = await conversationService.updateConversation(convId, {
        title: newTitle,
      });
      setConversations((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c))
      );
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to rename conversation.'));
      throw err;
    }
  };

  const handleDeleteConversation = async (conv) => {
    const confirmed = window.confirm(`Delete conversation "${conv.title}"?`);
    if (!confirmed) return;

    try {
      await conversationService.deleteConversation(conv.id);
      setConversations((prev) => prev.filter((c) => c.id !== conv.id));
      if (conversationId === conv.id) {
        startNewChat();
      }
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to delete conversation.'));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!input.trim() || streaming) return;
    const question = input;
    setInput('');
    await sendMessage(question);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e);
    }
  };

  const readyCount = documents.filter((d) => d.status === 'ready').length;
  const activeConversation = conversations.find((c) => c.id === conversationId);
  const activeChatTitle = activeConversation?.title || 'Notes Query Chat';

  const starterQuestions = useMemo(() => {
    const scopedDocs =
      selectedDocumentIds.length > 0
        ? documents.filter((d) => selectedDocumentIds.includes(d.id))
        : documents.filter((d) => d.status === 'ready');
    return scopedDocs
      .flatMap((d) => (d.suggestedQuestions || []).map((q) => ({ docId: d.id, docName: d.originalName, q })))
      .slice(0, 4);
  }, [documents, selectedDocumentIds]);

  return (
    <div className="gpt-shell">
      <ConversationSidebar
        conversations={conversations}
        activeId={conversationId}
        loading={convsLoading}
        error={convsError}
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onSelect={loadConversation}
        onNewChat={startNewChat}
        onRename={handleRenameConversation}
        onDelete={handleDeleteConversation}
        onRetry={() => loadConversations()}
        disabled={streaming}
      />

      <main className="gpt-main">
        <div className="gpt-topbar">
          <div className="gpt-topbar-left">
            {!sidebarOpen && (
              <button
                type="button"
                className="gpt-icon-btn"
                onClick={() => setSidebarOpen(true)}
                aria-label="Open sidebar"
                title="Open sidebar"
              >
                ◧
              </button>
            )}

            {docsError ? (
              <button
                type="button"
                className="scope-trigger"
                onClick={loadDocuments}
                title={docsError}
              >
                Reload PDFs ↻
              </button>
            ) : (
              <ScopeSelector
                documents={documents}
                loading={docsLoading}
                selectedDocumentIds={selectedDocumentIds}
                onChange={handleScopeChange}
                disabled={streaming || loadingHistory}
              />
            )}
          </div>

          <div className="gpt-topbar-right">
            {messages.length > 0 && (
              <>
                <button
                  type="button"
                  className="gpt-subtle-btn"
                  onClick={() => exportChatAsMarkdown(activeChatTitle, messages)}
                  disabled={streaming}
                >
                  Export .md
                </button>
                <button
                  type="button"
                  className="gpt-subtle-btn"
                  onClick={() => exportChatAsPdf(activeChatTitle, messages)}
                  disabled={streaming}
                >
                  Export PDF
                </button>
              </>
            )}
          </div>
        </div>

        <div className="gpt-thread-scroll">
          <div className="gpt-thread-inner">
            {loadingHistory ? (
              <div className="gpt-center-state">
                <div className="spinner" aria-label="Loading conversation" />
                <p className="muted-text">Loading conversation...</p>
              </div>
            ) : messages.length === 0 ? (
              <div className="gpt-welcome">
                <div className="gpt-welcome-logo">NQ</div>
                <h1>What can I help you find in your notes?</h1>
                <p className="muted-text">
                  {readyCount > 0
                    ? 'Ask anything grounded in your selected PDFs with clickable page citations.'
                    : 'Upload your PDF notes first to start asking questions.'}
                </p>

                {readyCount === 0 && !docsLoading && (
                  <Link
                    to="/documents"
                    className="btn btn-primary"
                    style={{ marginTop: '1rem' }}
                  >
                    Upload PDF Notes
                  </Link>
                )}

                {starterQuestions.length > 0 && (
                  <div className="gpt-starter-grid">
                    {starterQuestions.map(({ docId, docName, q }) => (
                      <button
                        key={`${docId}-${q}`}
                        type="button"
                        className="gpt-starter-card"
                        onClick={() => sendMessage(q)}
                      >
                        <span className="gpt-starter-q">{q}</span>
                        <span className="gpt-starter-doc">{docName}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="gpt-messages-stack">
                {messages.map((msg) => (
                  <ChatMessage
                    key={msg.id}
                    message={msg}
                    onFeedback={toggleFeedback}
                    onOpenCitation={(src) =>
                      setPdfModal({
                        documentId: src.documentId,
                        documentName: src.documentName,
                        page: src.page,
                        snippet: src.snippet,
                      })
                    }
                  />
                ))}
              </div>
            )}
            <div ref={threadEndRef} />
          </div>
        </div>

        <div className="gpt-composer-dock">
          <div className="gpt-composer-inner">
            {error && (
              <div className="alert alert-error gpt-inline-error" role="alert">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="gpt-composer-pill">
              <textarea
                ref={textareaRef}
                rows={1}
                placeholder="Ask anything about your PDF notes..."
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={streaming || loadingHistory}
              />
              <button
                type="submit"
                className="gpt-send-btn"
                disabled={!input.trim() || streaming || loadingHistory}
                aria-label="Send message"
                title="Send (Enter)"
              >
                {streaming ? '■' : '↑'}
              </button>
            </form>

            <p className="gpt-disclaimer">
              Answers are generated strictly from your uploaded PDFs with page citations.
            </p>
          </div>
        </div>
      </main>

      {pdfModal && (
        <PdfViewerModal
          documentId={pdfModal.documentId}
          documentName={pdfModal.documentName}
          initialPage={pdfModal.page}
          snippet={pdfModal.snippet}
          onClose={() => setPdfModal(null)}
        />
      )}
    </div>
  );
}
