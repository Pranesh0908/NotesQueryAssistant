const STATUS_MAP = {
  processing: { label: 'Processing', className: 'badge badge-processing' },
  ready: { label: 'Ready', className: 'badge badge-ready' },
  failed: { label: 'Failed', className: 'badge badge-failed' },
};

export function StatusBadge({ status, errorMessage }) {
  const config = STATUS_MAP[status] || STATUS_MAP.processing;
  return (
    <span className={config.className} title={errorMessage || config.label}>
      {status === 'processing' && <span className="pulse-dot" aria-hidden="true" />}
      {config.label}
    </span>
  );
}
