import { useRef, useState } from 'react';
import { extractErrorMessage } from '../services/api';
import { documentService } from '../services/documentService';

const MAX_SIZE_BYTES = 20 * 1024 * 1024;

export function UploadDropzone({ onUploaded }) {
  const inputRef = useRef(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [tags, setTags] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');

  const validateAndSelect = (file) => {
    setError('');
    if (!file) return;

    const isPdfExt = file.name.toLowerCase().endsWith('.pdf');
    const isPdfType = file.type === 'application/pdf' || file.type === '';
    if (!isPdfExt || !isPdfType) {
      setError('Only PDF files (.pdf) are supported.');
      setSelectedFile(null);
      return;
    }

    if (file.size > MAX_SIZE_BYTES) {
      setError('File exceeds the 20 MB maximum upload limit.');
      setSelectedFile(null);
      return;
    }

    setSelectedFile(file);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    validateAndSelect(file);
  };

  const handleUpload = async (e) => {
    e.preventDefault();
    if (!selectedFile || uploading) return;

    setError('');
    setUploading(true);
    setProgress(0);

    try {
      const doc = await documentService.uploadDocument(selectedFile, tags, setProgress);
      setSelectedFile(null);
      setTags('');
      setProgress(0);
      if (inputRef.current) inputRef.current.value = '';
      onUploaded(doc);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to upload PDF.'));
    } finally {
      setUploading(false);
    }
  };

  return (
    <section className="card upload-card">
      <div className="card-header">
        <h2>Upload PDF Notes</h2>
        <p className="muted-text">PDF only, up to 20 MB. Pages are OCR-indexed if scanned.</p>
      </div>

      <form onSubmit={handleUpload} className="upload-form">
        <div
          className={`dropzone ${dragOver ? 'dropzone-active' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          onClick={() => inputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".pdf,application/pdf"
            className="sr-only"
            onChange={(e) => validateAndSelect(e.target.files?.[0])}
          />
          {selectedFile ? (
            <div className="selected-file">
              <strong>{selectedFile.name}</strong>
              <span className="muted-text">
                ({(selectedFile.size / (1024 * 1024)).toFixed(2)} MB)
              </span>
            </div>
          ) : (
            <div>
              <p className="dropzone-title">Drag & drop your PDF here, or click to browse</p>
              <p className="muted-text">Maximum file size: 20 MB</p>
            </div>
          )}
        </div>

        <div className="upload-controls">
          <div className="field-group">
            <label htmlFor="pdf-tags">Tags (optional, comma-separated)</label>
            <input
              id="pdf-tags"
              type="text"
              placeholder="e.g. algorithms, lecture-3, midterm"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              disabled={uploading}
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            disabled={!selectedFile || uploading}
          >
            {uploading ? `Uploading (${progress}%)` : 'Upload & Index'}
          </button>
        </div>

        {uploading && (
          <div className="progress-wrapper" aria-label="Upload progress">
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${progress}%` }} />
            </div>
            <span className="progress-text">{progress}%</span>
          </div>
        )}

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}
      </form>
    </section>
  );
}
