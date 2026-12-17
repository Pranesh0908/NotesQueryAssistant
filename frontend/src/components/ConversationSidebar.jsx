import { useState } from 'react';

export function ConversationSidebar({
  conversations,
  activeId,
  loading,
  error,
  isOpen,
  onClose,
  onSelect,
  onNewChat,
  onRename,
  onDelete,
  onRetry,
  disabled,
}) {
  const [editingId, setEditingId] = useState(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [savingId, setSavingId] = useState(null);

  const startEditing = (conv) => {
    setEditingId(conv.id);
    setDraftTitle(conv.title);
  };

  const cancelEditing = () => {
    setEditingId(null);
    setDraftTitle('');
  };

  const submitRename = async (convId) => {
    const trimmed = draftTitle.trim();
    if (!trimmed) return;
    setSavingId(convId);
    try {
      await onRename(convId, trimmed);
      setEditingId(null);
      setDraftTitle('');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <>
      {isOpen && <div className="sidebar-backdrop" onClick={onClose} aria-hidden="true" />}
      <aside
        className={`gpt-sidebar ${isOpen ? 'open' : 'collapsed'}`}
        aria-label="Chat history"
      >
        <div className="gpt-sidebar-top">
          <button
            type="button"
            className="gpt-new-chat-btn"
            onClick={() => {
              onNewChat();
              if (window.innerWidth <= 900) onClose?.();
            }}
            disabled={disabled}
          >
            <span aria-hidden="true">＋</span>
            <span>New chat</span>
          </button>

          <button
            type="button"
            className="gpt-icon-btn"
            onClick={onClose}
            aria-label="Close sidebar"
            title="Close sidebar"
          >
            ◧
          </button>
        </div>

        <div className="gpt-sidebar-scroll">
          {loading ? (
            <div className="skeleton-list" style={{ marginTop: 0 }}>
              <div className="skeleton-row sidebar-skeleton" />
              <div className="skeleton-row sidebar-skeleton" />
              <div className="skeleton-row sidebar-skeleton" />
            </div>
          ) : error ? (
            <div className="state-box state-error" role="alert">
              <p>{error}</p>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
                Retry
              </button>
            </div>
          ) : conversations.length === 0 ? (
            <div className="gpt-sidebar-empty">
              <p className="muted-text">No previous chats yet</p>
            </div>
          ) : (
            <>
              <div className="gpt-sidebar-section-label">Recent</div>
              <ul className="gpt-conv-list">
                {conversations.map((conv) => {
                  const isActive = conv.id === activeId;
                  const isEditing = editingId === conv.id;

                  return (
                    <li key={conv.id} className={`gpt-conv-item ${isActive ? 'active' : ''}`}>
                      {isEditing ? (
                        <div className="conv-edit-row">
                          <input
                            type="text"
                            value={draftTitle}
                            maxLength={120}
                            onChange={(e) => setDraftTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') submitRename(conv.id);
                              if (e.key === 'Escape') cancelEditing();
                            }}
                            autoFocus
                            disabled={savingId === conv.id}
                          />
                          <div className="conv-edit-actions">
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => submitRename(conv.id)}
                              disabled={!draftTitle.trim() || savingId === conv.id}
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={cancelEditing}
                              disabled={savingId === conv.id}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="gpt-conv-row">
                          <button
                            type="button"
                            className="gpt-conv-select"
                            onClick={() => {
                              onSelect(conv.id);
                              if (window.innerWidth <= 900) onClose?.();
                            }}
                            disabled={disabled}
                            title={conv.title}
                          >
                            <span className="gpt-conv-title">{conv.title}</span>
                          </button>

                          <div className="gpt-conv-actions">
                            <button
                              type="button"
                              className="icon-btn"
                              title="Rename conversation"
                              aria-label={`Rename ${conv.title}`}
                              onClick={() => startEditing(conv)}
                              disabled={disabled}
                            >
                              ✎
                            </button>
                            <button
                              type="button"
                              className="icon-btn icon-btn-danger"
                              title="Delete conversation"
                              aria-label={`Delete ${conv.title}`}
                              onClick={() => onDelete(conv)}
                              disabled={disabled}
                            >
                              🗑
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      </aside>
    </>
  );
}
