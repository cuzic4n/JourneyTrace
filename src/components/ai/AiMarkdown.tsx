'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { parseInlineTokens, parseMarkdownBlocks } from '@/lib/ai/markdown';

function InlineMarkdownText({ text }: { text: string }) {
  const tokens = parseInlineTokens(text);
  return (
    <>
      {tokens.map((tok, idx) => {
        if (tok.type === 'code') {
          return (
            <code
              key={idx}
              className="break-all rounded bg-slate-200/75 px-1.5 py-0.5 font-mono text-[0.9em] text-slate-900 dark:bg-slate-800 dark:text-slate-100"
            >
              {tok.text}
            </code>
          );
        }
        if (tok.type === 'bold_code') {
          return (
            <code
              key={idx}
              className="break-all rounded bg-slate-200/85 px-1.5 py-0.5 font-mono text-[0.9em] font-semibold text-slate-950 dark:bg-slate-800 dark:text-white"
            >
              {tok.text}
            </code>
          );
        }
        if (tok.type === 'bold') {
          return (
            <strong key={idx} className="font-semibold text-slate-950 dark:text-white">
              {tok.text}
            </strong>
          );
        }
        if (tok.type === 'italic') {
          return (
            <em key={idx} className="italic">
              {tok.text}
            </em>
          );
        }
        return <span key={idx}>{tok.text}</span>;
      })}
    </>
  );
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  async function handleCopy() {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  }

  return (
    <div className="my-2 overflow-hidden rounded-lg border border-slate-800 bg-slate-950 text-slate-100">
      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/90 px-3 py-1.5 text-[10px] text-slate-400">
        <span className="font-mono uppercase tracking-wider">{language || 'code'}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" aria-hidden="true" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="max-h-72 overflow-x-auto p-3 font-mono text-[11px] leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
}

const DEPTH_PADDING_CLASS = ['pl-0', 'pl-4', 'pl-8', 'pl-12'] as const;

export function AiMarkdown({
  content,
  isExpanded = false,
}: {
  content: string;
  isExpanded?: boolean;
}) {
  const blocks = parseMarkdownBlocks(content);
  const textScaleClass = isExpanded ? 'text-[13px] leading-relaxed' : 'text-xs leading-relaxed';

  return (
    <div className={`space-y-2.5 text-slate-800 dark:text-slate-200 ${textScaleClass}`}>
      {blocks.map((block, idx) => {
        if (block.type === 'code') {
          return <CodeBlock key={idx} language={block.language} code={block.code} />;
        }

        if (block.type === 'heading') {
          const headingClass =
            block.level === 1
              ? 'mt-3 text-sm font-bold text-slate-950 dark:text-white'
              : block.level === 2
                ? 'mt-3 text-[13px] font-bold text-slate-950 dark:text-white'
                : 'mt-2.5 text-xs font-semibold text-slate-900 dark:text-slate-100';
          return (
            <h4 key={idx} className={headingClass}>
              <InlineMarkdownText text={block.text} />
            </h4>
          );
        }

        if (block.type === 'hr') {
          return <hr key={idx} className="my-2 border-slate-200 dark:border-slate-800" />;
        }

        if (block.type === 'blockquote') {
          return (
            <blockquote
              key={idx}
              className="border-l-2 border-blue-400 bg-blue-50/40 py-1 pl-3 text-slate-700 dark:border-blue-600 dark:bg-blue-950/25 dark:text-slate-300"
            >
              {block.lines.map((line, lIdx) => (
                <p key={lIdx}>
                  <InlineMarkdownText text={line} />
                </p>
              ))}
            </blockquote>
          );
        }

        if (block.type === 'ul') {
          return (
            <ul key={idx} className="space-y-1.5 pl-4">
              {block.items.map((item, iIdx) => (
                <li
                  key={iIdx}
                  className={`list-disc marker:text-slate-400 ${DEPTH_PADDING_CLASS[item.depth] ?? ''}`}
                >
                  <InlineMarkdownText text={item.text} />
                </li>
              ))}
            </ul>
          );
        }

        if (block.type === 'ol') {
          return (
            <ol key={idx} className="space-y-1.5 pl-5">
              {block.items.map((item, iIdx) => (
                <li
                  key={iIdx}
                  className={`list-decimal marker:font-semibold marker:text-slate-500 ${DEPTH_PADDING_CLASS[item.depth] ?? ''}`}
                >
                  <InlineMarkdownText text={item.text} />
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={idx} className="break-words">
            <InlineMarkdownText text={block.text} />
          </p>
        );
      })}
    </div>
  );
}
