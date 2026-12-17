import { useEffect, useRef, useState } from 'react';

export function ScopeSelector({
  documents,
  loading,
  selectedDocumentIds,
  onChange,
  disabled,
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);

  const readyDocs = documents.filter((doc) => doc.status === 'ready');
  const isAllScope = selectedDocumentIds.length === 0;

  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const handleToggleAll = () => {
    onChange([]);
  };

  const handleToggleDoc = (docId) => {
    if (selectedDocumentIds.includes(docId)) {
      onChange(selectedDocumentIds.filter((id) => id !== docId));
    } else {
      onChange([...selectedDocumentIds, docId]);
    }
  };

  const summaryText = loading
    ? 'Loading PDFs...'
    : readyDocs.length === 0
      ? 'No ready PDFs'
      : isAllScope
        ? `All Notes (${readyDocs.length})`
        : selectedDocumentIds.length === 1
          ? readyDocs.find((d) => d.id === selectedDocumentIds[0])?.originalName || '1 PDF'
          : `${selectedDocumentIds.length} PDFs selected`;

  return (
    <div className="scope-dropdown" ref={containerRef}>
      <button
        type="button"
        className={`scope-trigger ${open ? 'open' : ''}`}
        onClick={() => setOpen((prev) => !prev)}
        disabled={disabled}
        aria-expanded={open}
        title="Choose which PDFs to search"
      >
        <span className="scope-trigger-label">{summaryText}</span>
        <span className="scope-caret" aria-hidden="true">
          ▾
        </span>
      </button>

      {open && (
        <div className="scope-popover" role="dialog" aria-label="Search Scope">
          <div className="scope-popover-header">
            <span>Search Scope</span>
            <button
              type="button"
              className="scope-reset-btn"
              onClick={handleToggleAll}
              disabled={isAllScope}
            >
              Use all ({readyDocs.length})
            </button>
          </div>

          {loading ? (
            <p className="muted-text" style={{ padding: '0.5rem' }}>
              Loading indexed PDFs...
            </p>
          ) : readyDocs.length === 0 ? (
            <p className="muted-text" style={{ padding: '0.5rem' }}>
              No ready PDFs yet. Upload one on the Documents page first.
            </p>
          ) : (
            <div className="scope-popover-list">
              <button
                type="button"
                className={`scope-option ${isAllScope ? 'active' : ''}`}
                onClick={handleToggleAll}
              >
                <span className="scope-check">{isAllScope ? '✓' : ''}</span>
                <span className="scope-option-name">All Ready PDFs</span>
                <span className="scope-pages">{readyDocs.length}</span>
              </button>

              <div className="scope-divider" />

              {readyDocs.map((doc) => {
                const active = selectedDocumentIds.includes(doc.id);
                return (
                  <button
                    key={doc.id}
                    type="button"
                    className={`scope-option ${active ? 'active' : ''}`}
                    onClick={() => handleToggleDoc(doc.id)}
                  >
                    <span className="scope-check">{active ? '✓' : ''}</span>
                    <span className="scope-option-name">{doc.originalName}</span>
                    <span className="scope-pages">{doc.pageCount}p</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
