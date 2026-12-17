import { StatusBadge } from './StatusBadge';

function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DocumentList({
  documents,
  loading,
  error,
  deletingId,
  onRetry,
  onDelete,
  onOpenStudyTool,
  onAskSuggested,
  onViewPdf,
}) {
  if (loading) {
    return (
      <section className="card">
        <h2>Your Documents</h2>
        <div className="skeleton-list" aria-label="Loading documents">
          <div className="skeleton-row" />
          <div className="skeleton-row" />
          <div className="skeleton-row" />
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <section className="card">
        <h2>Your Documents</h2>
        <div className="state-box state-error" role="alert">
          <p>{error}</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
            Retry
          </button>
        </div>
      </section>
    );
  }

  if (documents.length === 0) {
    return (
      <section className="card">
        <h2>Your Documents</h2>
        <div className="state-box state-empty">
          <p className="empty-title">No PDF notes uploaded yet</p>
          <p className="muted-text">
            Upload your first PDF above to extract pages, run OCR if scanned, and index chunks.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="card">
      <div className="list-header">
        <h2>Your Documents ({documents.length})</h2>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
          Refresh
        </button>
      </div>

      <div className="doc-list">
        {documents.map((doc) => (
          <article key={doc.id} className="doc-item">
            <div className="doc-main">
              <div className="doc-title-row">
                <h3 className="doc-title">{doc.originalName}</h3>
                <StatusBadge status={doc.status} errorMessage={doc.errorMessage} />
              </div>

              <div className="doc-meta">
                <span>{formatBytes(doc.size)}</span>
                <span>•</span>
                <span>{doc.pageCount > 0 ? `${doc.pageCount} pages` : 'Pending pages'}</span>
                <span>•</span>
                <span>{new Date(doc.uploadedAt).toLocaleString()}</span>
              </div>

              {doc.tags?.length > 0 && (
                <div className="tag-list">
                  {doc.tags.map((tag) => (
                    <span key={tag} className="tag-chip">
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              {doc.status === 'ready' && doc.suggestedQuestions?.length > 0 && (
                <div className="doc-suggestions">
                  <span className="doc-suggestions-label">Suggested questions:</span>
                  <div className="suggestions-list">
                    {doc.suggestedQuestions.map((q) => (
                      <button
                        key={q}
                        type="button"
                        className="suggestion-chip"
                        onClick={() => onAskSuggested?.(doc.id, q)}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {doc.status === 'failed' && doc.errorMessage && (
                <p className="doc-error-text">{doc.errorMessage}</p>
              )}
            </div>

            <div className="doc-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onViewPdf?.(doc)}
              >
                View PDF
              </button>
              {doc.status === 'ready' && (
                <>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => onOpenStudyTool?.(doc, 'summary')}
                  >
                    Summary
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => onOpenStudyTool?.(doc, 'quiz')}
                  >
                    Quiz / Cards
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={deletingId === doc.id}
                onClick={() => onDelete(doc)}
              >
                {deletingId === doc.id ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
