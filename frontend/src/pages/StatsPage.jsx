import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { extractErrorMessage } from '../services/api';
import { statsService } from '../services/statsService';

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function StatsPage() {
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchStats = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await statsService.getStats();
      setStats(data);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to load dashboard statistics.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStats();
  }, [fetchStats]);

  return (
    <main className="page-container">
      <div className="page-header stats-header">
        <div>
          <h1>Dashboard Stats</h1>
          <p className="muted-text">
            Overview of your uploaded PDFs, indexed pages, conversations, and answer feedback.
          </p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={fetchStats} disabled={loading}>
          Refresh
        </button>
      </div>

      {loading ? (
        <div className="stats-grid" aria-label="Loading stats">
          <div className="skeleton-row" />
          <div className="skeleton-row" />
          <div className="skeleton-row" />
          <div className="skeleton-row" />
        </div>
      ) : error ? (
        <div className="card">
          <div className="state-box state-error" role="alert">
            <p>{error}</p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={fetchStats}>
              Retry
            </button>
          </div>
        </div>
      ) : !stats || (stats.documents.total === 0 && stats.conversations.total === 0) ? (
        <div className="card">
          <div className="state-box state-empty">
            <p className="empty-title">No study activity yet</p>
            <p className="muted-text">
              Upload your first PDF and ask a question to populate your workspace statistics.
            </p>
            <Link to="/documents" className="btn btn-primary btn-sm" style={{ marginTop: '0.85rem' }}>
              Upload Notes
            </Link>
          </div>
        </div>
      ) : (
        <div className="stats-sections">
          <div className="stats-grid">
            <article className="card stat-card">
              <span className="stat-label">Total PDFs</span>
              <strong className="stat-value">{stats.documents.total}</strong>
              <span className="muted-text">
                {stats.documents.ready} ready • {stats.documents.processing} processing •{' '}
                {stats.documents.failed} failed
              </span>
            </article>

            <article className="card stat-card">
              <span className="stat-label">Pages Indexed</span>
              <strong className="stat-value">{stats.documents.totalPages}</strong>
              <span className="muted-text">
                Storage used: {formatBytes(stats.documents.totalSizeBytes)}
              </span>
            </article>

            <article className="card stat-card">
              <span className="stat-label">Conversations</span>
              <strong className="stat-value">{stats.conversations.total}</strong>
              <span className="muted-text">
                {stats.messages.total} total messages ({stats.messages.assistantMessages} answers)
              </span>
            </article>

            <article className="card stat-card">
              <span className="stat-label">Helpful Feedback</span>
              <strong className="stat-value">
                {stats.messages.helpfulRate !== null ? `${stats.messages.helpfulRate}%` : '—'}
              </strong>
              <span className="muted-text">
                👍 {stats.messages.feedbackUp} • 👎 {stats.messages.feedbackDown}
              </span>
            </article>
          </div>
        </div>
      )}
    </main>
  );
}
