import { useEffect, useRef } from 'react';

export function useDocumentPolling(documents, refreshDocuments, intervalMs = 3000) {
  const hasProcessing = documents.some((doc) => doc.status === 'processing');
  const timerRef = useRef(null);

  useEffect(() => {
    if (!hasProcessing) {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return undefined;
    }

    timerRef.current = setInterval(() => {
      refreshDocuments({ silent: true });
    }, intervalMs);

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [hasProcessing, refreshDocuments, intervalMs]);
}
