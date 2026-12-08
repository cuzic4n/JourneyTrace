export type MarkdownInlineToken =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'bold_code'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'italic'; text: string };

export interface MarkdownListItem {
  text: string;
  depth: number;
}

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { type: 'code'; language: string; code: string }
  | { type: 'blockquote'; lines: string[] }
  | { type: 'ul'; items: MarkdownListItem[] }
  | { type: 'ol'; items: MarkdownListItem[] }
  | { type: 'hr' }
  | { type: 'paragraph'; text: string };

const INLINE_TOKEN_RE =
  /\*\*`([^`]+)`\*\*|`([^`]+)`|\*\*([^*\n]+?)\*\*|\*([^*\n]+?)\*/g;

/**
 * Parses inline markdown spans (`code`, **`code`**, **bold**, *italic*) safely
 * into typed tokens with plain-text fallback for unclosed streaming delimiters.
 */
export function parseInlineTokens(input: string): MarkdownInlineToken[] {
  if (!input) {
    return [];
  }

  const tokens: MarkdownInlineToken[] = [];
  let cursor = 0;

  INLINE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_TOKEN_RE.exec(input)) !== null) {
    if (match.index > cursor) {
      tokens.push({ type: 'text', text: input.slice(cursor, match.index) });
    }

    if (match[1] !== undefined) {
      tokens.push({ type: 'bold_code', text: match[1] });
    } else if (match[2] !== undefined) {
      tokens.push({ type: 'code', text: match[2] });
    } else if (match[3] !== undefined) {
      tokens.push({ type: 'bold', text: match[3] });
    } else if (match[4] !== undefined) {
      tokens.push({ type: 'italic', text: match[4] });
    }

    cursor = match.index + match[0].length;
  }

  if (cursor < input.length) {
    tokens.push({ type: 'text', text: input.slice(cursor) });
  }

  return tokens;
}

const HEADING_RE = /^(#{1,4})\s+(.+)$/;
const FENCE_OPEN_RE = /^```([a-zA-Z0-9_+-]*)\s*$/;
const FENCE_CLOSE_RE = /^```\s*$/;
const HR_RE = /^(?:---|\*\*\*|___)\s*$/;
const UL_ITEM_RE = /^(\s*)[-*+]\s+(.+)$/;
const OL_ITEM_RE = /^(\s*)\d+\.\s+(.+)$/;
const BLOCKQUOTE_RE = /^>\s?(.*)$/;

function isBlockStarter(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  return (
    FENCE_OPEN_RE.test(trimmed) ||
    HEADING_RE.test(trimmed) ||
    HR_RE.test(trimmed) ||
    UL_ITEM_RE.test(line) ||
    OL_ITEM_RE.test(line) ||
    BLOCKQUOTE_RE.test(trimmed)
  );
}

/**
 * Parses streamed AI Markdown output into structured block nodes without raw HTML injection.
 */
export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  if (!markdown || !markdown.trim()) {
    return [];
  }

  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    const fenceMatch = FENCE_OPEN_RE.exec(trimmed);
    if (fenceMatch) {
      const language = fenceMatch[1] ?? '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !FENCE_CLOSE_RE.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && FENCE_CLOSE_RE.test(lines[i].trim())) {
        i += 1;
      }
      blocks.push({
        type: 'code',
        language,
        code: codeLines.join('\n'),
      });
      continue;
    }

    const headingMatch = HEADING_RE.exec(trimmed);
    if (headingMatch) {
      const level = Math.min(4, Math.max(1, headingMatch[1].length)) as 1 | 2 | 3 | 4;
      blocks.push({
        type: 'heading',
        level,
        text: headingMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    if (HR_RE.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    if (BLOCKQUOTE_RE.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qm = BLOCKQUOTE_RE.exec(lines[i].trim());
        if (!qm) break;
        quoteLines.push(qm[1]);
        i += 1;
      }
      blocks.push({ type: 'blockquote', lines: quoteLines });
      continue;
    }

    if (UL_ITEM_RE.test(line)) {
      const items: MarkdownListItem[] = [];
      while (i < lines.length) {
        const ulm = UL_ITEM_RE.exec(lines[i]);
        if (ulm) {
          items.push({
            depth: Math.min(3, Math.floor(ulm[1].length / 2)),
            text: ulm[2].trim(),
          });
          i += 1;
        } else if (
          items.length > 0 &&
          lines[i].trim() !== '' &&
          /^\s{2,}\S/.test(lines[i]) &&
          !OL_ITEM_RE.test(lines[i]) &&
          !FENCE_OPEN_RE.test(lines[i].trim())
        ) {
          items[items.length - 1].text += ` ${lines[i].trim()}`;
          i += 1;
        } else {
          break;
        }
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    if (OL_ITEM_RE.test(line)) {
      const items: MarkdownListItem[] = [];
      while (i < lines.length) {
        const olm = OL_ITEM_RE.exec(lines[i]);
        if (olm) {
          items.push({
            depth: Math.min(3, Math.floor(olm[1].length / 2)),
            text: olm[2].trim(),
          });
          i += 1;
        } else if (
          items.length > 0 &&
          lines[i].trim() !== '' &&
          /^\s{2,}\S/.test(lines[i]) &&
          !UL_ITEM_RE.test(lines[i]) &&
          !FENCE_OPEN_RE.test(lines[i].trim())
        ) {
          items[items.length - 1].text += ` ${lines[i].trim()}`;
          i += 1;
        } else {
          break;
        }
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    const paraLines: string[] = [trimmed];
    i += 1;
    while (i < lines.length && !isBlockStarter(lines[i])) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push({
      type: 'paragraph',
      text: paraLines.join(' '),
    });
  }

  return blocks;
}
