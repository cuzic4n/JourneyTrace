import { describe, expect, it } from 'vitest';
import { parseInlineTokens, parseMarkdownBlocks } from '@/lib/ai/markdown';

describe('AI Debugger Markdown parser', () => {
  it('parses headings, nested ordered and unordered lists, and paragraphs', () => {
    const sample = [
      'This journey failed in **`Save Login`** after Step #19.',
      '',
      '### Root Cause',
      '1. **Authentication Succeeded:** Verified identity.',
      '  - User (`cuzic4n@gmail.com`) passed WebAuthn.',
      '  - Payload used `location`, not `geoLocation`.',
      '2. Next step threw a `TypeError`.',
    ].join('\n');

    const blocks = parseMarkdownBlocks(sample);
    expect(blocks).toEqual([
      {
        type: 'paragraph',
        text: 'This journey failed in **`Save Login`** after Step #19.',
      },
      { type: 'heading', level: 3, text: 'Root Cause' },
      {
        type: 'ol',
        items: [
          { depth: 0, text: '**Authentication Succeeded:** Verified identity.' },
        ],
      },
      {
        type: 'ul',
        items: [
          { depth: 1, text: 'User (`cuzic4n@gmail.com`) passed WebAuthn.' },
          { depth: 1, text: 'Payload used `location`, not `geoLocation`.' },
        ],
      },
      {
        type: 'ol',
        items: [{ depth: 0, text: 'Next step threw a `TypeError`.' }],
      },
    ]);
  });

  it('parses closed and unclosed streaming fenced code blocks safely', () => {
    const closed = parseMarkdownBlocks('```javascript\nvar x = 1;\n```');
    expect(closed).toEqual([{ type: 'code', language: 'javascript', code: 'var x = 1;' }]);

    const streaming = parseMarkdownBlocks('```js\nvar y = 2;');
    expect(streaming).toEqual([{ type: 'code', language: 'js', code: 'var y = 2;' }]);
  });

  it('tokenizes inline code, bold-wrapped code, bold, and italic text', () => {
    const tokens = parseInlineTokens(
      'In **`Save Login`**, **Root Cause**: `geoLocation` is *null*.',
    );
    expect(tokens).toEqual([
      { type: 'text', text: 'In ' },
      { type: 'bold_code', text: 'Save Login' },
      { type: 'text', text: ', ' },
      { type: 'bold', text: 'Root Cause' },
      { type: 'text', text: ': ' },
      { type: 'code', text: 'geoLocation' },
      { type: 'text', text: ' is ' },
      { type: 'italic', text: 'null' },
      { type: 'text', text: '.' },
    ]);
  });
});
