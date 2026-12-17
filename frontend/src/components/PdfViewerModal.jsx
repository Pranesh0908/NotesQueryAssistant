import { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import { extractErrorMessage } from '../services/api';
import { documentService } from '../services/documentService';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

export function PdfViewerModal({
  documentId,
  documentName,
  initialPage = 1,
  snippet = '',
  onClose,
}) {
  const canvasRef = useRef(null);
  const renderTaskRef = useRef(null);
  const pdfDocRef = useRef(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(Math.max(1, Number(initialPage) || 1));
  const [pageInput, setPageInput] = useState(String(Math.max(1, Number(initialPage) || 1)));
  const [scale, setScale] = useState(1.2);
  const [rendering, setRendering] = useState(false);

  const loadPdf = useCallback(async () => {
    if (!documentId) return;
    setLoading(true);
    setError('');
    pdfDocRef.current = null;

    try {
      const buffer = await documentService.fetchDocumentFileBuffer(documentId);
      const loadingTask = pdfjsLib.getDocument({ data: buffer });
      const pdfDoc = await loadingTask.promise;
      pdfDocRef.current = pdfDoc;
      setNumPages(pdfDoc.numPages);

      const clampedPage = Math.min(
        pdfDoc.numPages,
        Math.max(1, Number(initialPage) || 1)
      );
      setPageNumber(clampedPage);
      setPageInput(String(clampedPage));
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to load PDF file.'));
    } finally {
      setLoading(false);
    }
  }, [documentId, initialPage]);

  useEffect(() => {
    loadPdf();
    return () => {
      renderTaskRef.current?.cancel();
      pdfDocRef.current?.destroy?.();
    };
  }, [loadPdf]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;

    async function renderPage() {
      const pdfDoc = pdfDocRef.current;
      const canvas = canvasRef.current;
      if (!pdfDoc || !canvas || loading || error) return;

      renderTaskRef.current?.cancel();
      setRendering(true);

      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const viewport = page.getViewport({ scale });
        const context = canvas.getContext('2d');
        canvas.width = viewport.width;
        canvas.height = viewport.height;

        const task = page.render({ canvasContext: context, viewport });
        renderTaskRef.current = task;
        await task.promise;
      } catch (err) {
        if (err?.name !== 'RenderingCancelledException' && !cancelled) {
          setError('Could not render this PDF page.');
        }
      } finally {
        if (!cancelled) setRendering(false);
      }
    }

    renderPage();
    return () => {
      cancelled = true;
      renderTaskRef.current?.cancel();
    };
  }, [pageNumber, scale, loading, error]);

  const goToPage = (target) => {
    const clamped = Math.min(numPages || 1, Math.max(1, target));
    setPageNumber(clamped);
    setPageInput(String(clamped));
  };

  const handlePageJumpSubmit = (e) => {
    e.preventDefault();
    const parsed = Number.parseInt(pageInput, 10);
    if (!Number.isNaN(parsed)) {
      goToPage(parsed);
    } else {
      setPageInput(String(pageNumber));
    }
  };

  if (!documentId) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`PDF Viewer: ${documentName || 'Document'}`}
    >
      <div className="modal-card pdf-modal-card card">
        <div className="modal-header">
          <div>
            <h2>{documentName || 'PDF Document'}</h2>
            <p className="muted-text">
              {numPages > 0 ? `Viewing page ${pageNumber} of ${numPages}` : 'Loading document...'}
            </p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        {snippet && (
          <div className="pdf-citation-banner">
            <strong>Cited Excerpt (p. {initialPage}):</strong> {snippet}
          </div>
        )}

        <div className="pdf-toolbar">
          <div className="pdf-nav-controls">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={loading || pageNumber <= 1}
              onClick={() => goToPage(pageNumber - 1)}
            >
              Prev
            </button>

            <form onSubmit={handlePageJumpSubmit} className="pdf-page-jump">
              <label htmlFor="pdf-page-input" className="sr-only">
                Page number
              </label>
              <input
                id="pdf-page-input"
                type="number"
                min={1}
                max={numPages || 1}
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                disabled={loading || numPages === 0}
              />
              <span className="muted-text">/ {numPages || '—'}</span>
              <button
                type="submit"
                className="btn btn-secondary btn-sm"
                disabled={loading || numPages === 0}
              >
                Go
              </button>
            </form>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={loading || pageNumber >= numPages}
              onClick={() => goToPage(pageNumber + 1)}
            >
              Next
            </button>
          </div>

          <div className="pdf-zoom-controls">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={loading || scale <= 0.7}
              onClick={() => setScale((s) => Math.max(0.7, Number((s - 0.2).toFixed(1))))}
            >
              −
            </button>
            <span className="pdf-zoom-label">{Math.round(scale * 100)}%</span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={loading || scale >= 2.2}
              onClick={() => setScale((s) => Math.min(2.2, Number((s + 0.2).toFixed(1))))}
            >
              +
            </button>
          </div>
        </div>

        <div className="pdf-canvas-viewport">
          {loading ? (
            <div className="state-box">
              <div className="spinner" style={{ margin: '0 auto 0.6rem' }} />
              <p className="muted-text">Loading PDF pages...</p>
            </div>
          ) : error ? (
            <div className="state-box state-error" role="alert">
              <p>{error}</p>
              <button type="button" className="btn btn-secondary btn-sm" onClick={loadPdf}>
                Retry
              </button>
            </div>
          ) : (
            <div className="pdf-canvas-wrap">
              {rendering && <div className="pdf-rendering-tag">Rendering...</div>}
              <canvas ref={canvasRef} className="pdf-canvas" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
