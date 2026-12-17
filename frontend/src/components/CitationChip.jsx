import { useState } from 'react';

export function CitationChip({ source, onOpenPdf }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="citation-item">
      <div className="citation-chip-group">
        <button
          type="button"
          className="citation-chip"
          onClick={() => onOpenPdf?.(source)}
          title={`Open ${source.documentName || 'document'} at page ${source.page}`}
        >
          <span>{source.documentName || 'Document'}</span>
          <span className="citation-page">p. {source.page}</span>
          <span className="citation-open-label">↗</span>
        </button>

        {source.snippet && (
          <button
            type="button"
            className={`citation-preview-btn ${expanded ? 'active' : ''}`}
            onClick={() => setExpanded((prev) => !prev)}
            title="Toggle excerpt preview"
          >
            {expanded ? 'Hide quote' : 'Quote'}
          </button>
        )}
      </div>

      {expanded && source.snippet && (
        <blockquote className="citation-snippet">{source.snippet}</blockquote>
      )}
    </div>
  );
}
