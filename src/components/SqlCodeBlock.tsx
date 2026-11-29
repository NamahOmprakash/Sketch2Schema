import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { tokenizeSql, type SqlTokenType } from '../utils/sqlHelpers';

type SqlCodeBlockProps = {
  sql: string;
  label?: string;
  maxHeightClass?: string;
};

const TOKEN_CLASSES: Record<SqlTokenType, string> = {
  keyword: 'text-sky-300 font-medium',
  datatype: 'text-amber-300',
  string: 'text-emerald-300',
  number: 'text-violet-300',
  comment: 'text-slate-400 italic',
  operator: 'text-slate-400',
  plain: 'text-slate-100',
};

export function SqlCodeBlock({
  sql,
  label = 'PostgreSQL DDL',
  maxHeightClass = 'max-h-[480px]',
}: SqlCodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const lines = tokenizeSql(sql);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(sql);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback copy for restricted iframe contexts
      const textarea = document.createElement('textarea');
      textarea.value = sql;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950">
      <div className="flex items-center justify-between gap-4 border-b border-slate-800 bg-slate-900/90 px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs text-slate-300 min-w-0">
          <span className="font-mono font-medium truncate">{label}</span>
          <span aria-hidden="true" className="text-slate-600">
            ·
          </span>
          <span className="font-mono text-slate-400 tabular-nums whitespace-nowrap shrink-0">
            {lines.length} lines
          </span>
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-400" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span>Copy SQL</span>
            </>
          )}
        </button>
      </div>

      <div className={`overflow-auto p-4 ${maxHeightClass}`}>
        <pre className="font-mono text-xs leading-6">
          <code>
            {lines.map((tokens, lineIdx) => (
              <div key={lineIdx} className="table-row">
                <span
                  aria-hidden="true"
                  className="table-cell select-none pr-4 text-right text-slate-600 tabular-nums"
                >
                  {lineIdx + 1}
                </span>
                <span className="table-cell whitespace-pre">
                  {tokens.length === 0
                    ? ' '
                    : tokens.map((token, tokenIdx) => (
                        <span key={tokenIdx} className={TOKEN_CLASSES[token.type]}>
                          {token.value}
                        </span>
                      ))}
                </span>
              </div>
            ))}
          </code>
        </pre>
      </div>
    </div>
  );
}
