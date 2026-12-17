import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CitationChip } from './CitationChip';

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;

export function ChatMessage({ message, onOpenCitation, onFeedback }) {
  const [copied, setCopied] = useState(false);
  const isUser = message.role === 'user';
  const canRate =
    !isUser && !message.isStreaming && OBJECT_ID_REGEX.test(String(message.id || ''));

  const handleCopy = async () => {
    if (!message.content) return;
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard errors
    }
  };

  if (isUser) {
    return (
      <article className="gpt-msg-row gpt-msg-user">
        <div className="gpt-user-pill">
          <div className="chat-content">{message.content}</div>
        </div>
      </article>
    );
  }

  return (
    <article className="gpt-msg-row gpt-msg-assistant">
      <div className="gpt-assistant-avatar" aria-hidden="true">
        NQ
      </div>

      <div className="gpt-assistant-body">
        <div className="gpt-assistant-text markdown-body">
          {message.content ? (
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {message.content}
            </ReactMarkdown>
          ) : message.isStreaming ? null : (
            '—'
          )}
          {message.isStreaming && <span className="typing-cursor" aria-hidden="true" />}
        </div>

        {message.sources?.length > 0 && (
          <div className="gpt-citations">
            <div className="citations-list gpt-citations-list">
              {message.sources.map((source, idx) => (
                <CitationChip
                  key={`${source.documentId}-${source.page}-${idx}`}
                  source={source}
                  onOpenPdf={onOpenCitation}
                />
              ))}
            </div>
          </div>
        )}

        {!message.isStreaming && message.content && (
          <div className="gpt-msg-actions">
            <button
              type="button"
              className="gpt-action-btn"
              onClick={handleCopy}
              title="Copy answer"
            >
              {copied ? '✓ Copied' : 'Copy'}
            </button>

            {canRate && onFeedback && (
              <>
                <button
                  type="button"
                  className={`gpt-action-btn ${message.feedback === 'up' ? 'active-up' : ''}`}
                  onClick={() => onFeedback(message.id, 'up')}
                  aria-label="Thumbs up"
                  aria-pressed={message.feedback === 'up'}
                  title="Helpful answer"
                >
                  👍
                </button>
                <button
                  type="button"
                  className={`gpt-action-btn ${message.feedback === 'down' ? 'active-down' : ''}`}
                  onClick={() => onFeedback(message.id, 'down')}
                  aria-label="Thumbs down"
                  aria-pressed={message.feedback === 'down'}
                  title="Not helpful"
                >
                  👎
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
