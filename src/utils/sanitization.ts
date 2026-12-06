import DOMPurify from 'dompurify';

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '`': '&#96;',
};

/**
 * Escapes plain text before inserting into HTML contexts.
 */
export function escapeHtmlText(value: unknown): string {
  return String(value ?? '').replace(/[&<>"'`]/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

/**
 * Prevents spreadsheet/CSV formula injection by prefixing cells that start with
 * =, +, -, @, tab, or carriage return (including after leading whitespace/control chars)
 * with a single quote `'`.
 */
export function neutralizeSpreadsheetFormula(value: unknown): string {
  const str = String(value ?? '');
  if (/^(?:[=+\-@\t\r]|[\s\u0000-\u001f]+[=+\-@])/.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Encodes a single CSV cell per RFC 4180 while neutralizing formula injection payloads.
 */
export function sanitizeCsvCell(value: unknown): string {
  const neutralized = neutralizeSpreadsheetFormula(value);
  if (
    neutralized.includes(',') ||
    neutralized.includes('"') ||
    neutralized.includes('\n') ||
    neutralized.includes('\r')
  ) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

/**
 * Sanitizes rich-text HTML fragments using DOMPurify with a strict inline formatting allowlist.
 * Falls back to full HTML escaping in non-DOM test runtimes where DOMPurify has no window.
 */
export function sanitizeRichTextHtml(dirtyHtml: unknown): string {
  const raw = String(dirtyHtml ?? '');
  if (!DOMPurify.isSupported) {
    return escapeHtmlText(raw);
  }
  return DOMPurify.sanitize(raw, {
    ALLOWED_TAGS: ['b', 'strong', 'i', 'em', 'u', 'p', 'br', 'ul', 'ol', 'li', 'span', 'code'],
    ALLOWED_ATTR: [],
    ALLOW_DATA_ATTR: false,
  });
}

/**
 * Sanitizes a full printable/spreadsheet HTML document via DOMPurify, blocking scripts,
 * iframes, event handlers, and external active resources.
 */
export function sanitizePrintableDocumentHtml(dirtyDocumentHtml: string): string {
  if (!DOMPurify.isSupported) {
    return dirtyDocumentHtml
      .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
      .replace(/\son[a-z]+\s*=/gi, ' data-blocked-event=');
  }
  return DOMPurify.sanitize(dirtyDocumentHtml, {
    WHOLE_DOCUMENT: true,
    ALLOWED_TAGS: [
      'html',
      'head',
      'meta',
      'title',
      'style',
      'body',
      'h1',
      'h2',
      'h3',
      'p',
      'b',
      'strong',
      'div',
      'table',
      'thead',
      'tbody',
      'tr',
      'th',
      'td',
      'br',
    ],
    ALLOWED_ATTR: ['charset', 'border', 'cellspacing', 'cellpadding', 'class'],
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'svg', 'math', 'form', 'input', 'link', 'base'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'style', 'href', 'src'],
    ALLOW_DATA_ATTR: false,
  });
}

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\s]+$/i;
const SAFE_DATA_PDF_RE = /^data:application\/pdf;base64,[a-z0-9+/=\s]+$/i;

/**
 * Validates URLs rendered in <img src>, <image href>, <iframe src>, or <a> elements,
 * rejecting javascript:, vbscript:, data:text/html, and data:image/svg+xml payloads.
 */
export function sanitizeDisplayUrl(
  rawUrl: unknown,
  options?: {
    allowBlob?: boolean;
    allowDataImage?: boolean;
    allowDataPdf?: boolean;
  }
): string | undefined {
  if (typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!trimmed) return undefined;

  // Safe site-relative paths (reject protocol-relative `//evil.com`)
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('blob:')) {
    return options?.allowBlob === false ? undefined : trimmed;
  }

  if (lower.startsWith('data:')) {
    if (options?.allowDataImage !== false && SAFE_DATA_IMAGE_RE.test(trimmed)) {
      return trimmed;
    }
    if (options?.allowDataPdf && SAFE_DATA_PDF_RE.test(trimmed)) {
      return trimmed;
    }
    return undefined;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}
