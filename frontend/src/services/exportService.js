function sanitizeFilename(title) {
  return (
    (title || 'notes-chat')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'notes-chat'
  );
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function exportChatAsMarkdown(title, messages) {
  const safeTitle = title || 'Notes Query Chat';
  const lines = [
    `# ${safeTitle}`,
    `Exported: ${new Date().toLocaleString()}`,
    '',
  ];

  for (const msg of messages) {
    const speaker = msg.role === 'user' ? 'You' : 'Notes Query Assistant';
    lines.push(`## ${speaker}`);
    lines.push(msg.content || '');
    lines.push('');

    if (msg.role === 'assistant' && msg.sources?.length > 0) {
      lines.push('**Sources:**');
      for (const src of msg.sources) {
        const docName = src.documentName || 'Document';
        lines.push(`- **${docName}** (Page ${src.page}): "${src.snippet || ''}"`);
      }
      lines.push('');
    }
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${sanitizeFilename(safeTitle)}.md`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function exportChatAsPdf(title, messages) {
  const safeTitle = escapeHtml(title || 'Notes Query Chat');
  const messageHtml = messages
    .map((msg) => {
      const speaker = msg.role === 'user' ? 'You' : 'Notes Query Assistant';
      const sourcesHtml =
        msg.role === 'assistant' && msg.sources?.length > 0
          ? `<div class="sources"><strong>Sources:</strong><ul>${msg.sources
              .map(
                (src) =>
                  `<li><strong>${escapeHtml(src.documentName || 'Document')}</strong> (p. ${Number(src.page) || 1}): ${escapeHtml(src.snippet || '')}</li>`
              )
              .join('')}</ul></div>`
          : '';

      return `<div class="msg ${msg.role}">
        <div class="role">${speaker}</div>
        <div class="body">${escapeHtml(msg.content || '').replace(/\n/g, '<br/>')}</div>
        ${sourcesHtml}
      </div>`;
    })
    .join('');

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; margin: 32px; line-height: 1.55; }
    h1 { margin: 0 0 4px; font-size: 20px; }
    .meta { color: #64748b; font-size: 12px; margin-bottom: 24px; }
    .msg { border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px 14px; margin-bottom: 14px; page-break-inside: avoid; }
    .msg.user { background: #eff6ff; border-color: #bfdbfe; }
    .role { font-size: 11px; font-weight: 700; text-transform: uppercase; color: #475569; margin-bottom: 4px; }
    .sources { margin-top: 10px; padding-top: 8px; border-top: 1px solid #e2e8f0; font-size: 12px; color: #334155; }
    .sources ul { margin: 4px 0 0 18px; padding: 0; }
  </style>
</head>
<body>
  <h1>${safeTitle}</h1>
  <div class="meta">Exported from Notes Query Assistant on ${escapeHtml(new Date().toLocaleString())}</div>
  ${messageHtml}
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.srcdoc = html;
  document.body.appendChild(iframe);

  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    }
  };
}
