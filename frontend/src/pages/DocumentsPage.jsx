import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DocumentList } from '../components/DocumentList';
import { PdfViewerModal } from '../components/PdfViewerModal';
import { StudyToolsModal } from '../components/StudyToolsModal';
import { UploadDropzone } from '../components/UploadDropzone';
import { useDocumentPolling } from '../hooks/useDocumentPolling';
import { extractErrorMessage } from '../services/api';
import { documentService } from '../services/documentService';

export function DocumentsPage() {
  const navigate = useNavigate();
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [deletingId, setDeletingId] = useState(null);
  const [studyModal, setStudyModal] = useState({ doc: null, tab: 'summary' });
  const [pdfDoc, setPdfDoc] = useState(null);

  const fetchDocuments = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }

    try {
      const list = await documentService.listDocuments();
      setDocuments(list);
    } catch (err) {
      if (!silent) {
        setError(extractErrorMessage(err, 'Failed to load your documents.'));
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  useDocumentPolling(documents, fetchDocuments);

  const handleUploaded = (newDoc) => {
    setActionError('');
    setDocuments((prev) => [newDoc, ...prev]);
  };

  const handleDelete = async (doc) => {
    const confirmed = window.confirm(
      `Delete "${doc.originalName}"? This removes the file and all indexed vectors permanently.`
    );
    if (!confirmed) return;

    setActionError('');
    setDeletingId(doc.id);

    try {
      await documentService.deleteDocument(doc.id);
      setDocuments((prev) => prev.filter((item) => item.id !== doc.id));
    } catch (err) {
      setActionError(extractErrorMessage(err, 'Failed to delete document.'));
    } finally {
      setDeletingId(null);
    }
  };

  const handleAskSuggested = (docId, question) => {
    setStudyModal({ doc: null, tab: 'summary' });
    navigate(`/chat?docId=${encodeURIComponent(docId)}&q=${encodeURIComponent(question)}`);
  };

  const handleSuggestionsUpdated = useCallback((docId, questions) => {
    setDocuments((prev) =>
      prev.map((d) => (d.id === docId ? { ...d, suggestedQuestions: questions } : d))
    );
  }, []);

  return (
    <main className="page-container">
      <div className="page-header">
        <div>
          <h1>Your Study Notes</h1>
          <p className="muted-text">
            Upload PDF lecture notes, track indexing status, and generate summaries or quizzes.
          </p>
        </div>
      </div>

      {actionError && (
        <div className="alert alert-error" role="alert">
          {actionError}
        </div>
      )}

      <div className="docs-layout">
        <UploadDropzone onUploaded={handleUploaded} />
        <DocumentList
          documents={documents}
          loading={loading}
          error={error}
          deletingId={deletingId}
          onRetry={() => fetchDocuments()}
          onDelete={handleDelete}
          onOpenStudyTool={(doc, tab) => setStudyModal({ doc, tab })}
          onAskSuggested={handleAskSuggested}
          onViewPdf={(doc) => setPdfDoc(doc)}
        />
      </div>

      {studyModal.doc && (
        <StudyToolsModal
          document={studyModal.doc}
          initialTab={studyModal.tab}
          onClose={() => setStudyModal({ doc: null, tab: 'summary' })}
          onAskSuggested={handleAskSuggested}
          onSuggestionsUpdated={handleSuggestionsUpdated}
        />
      )}

      {pdfDoc && (
        <PdfViewerModal
          documentId={pdfDoc.id}
          documentName={pdfDoc.originalName}
          initialPage={1}
          onClose={() => setPdfDoc(null)}
        />
      )}
    </main>
  );
}
