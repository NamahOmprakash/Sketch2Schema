import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { tokenizeSql, type SqlTokenType } from '../utils/sqlHelpers';

type SqlCodeBlockProps = {
  sql: string;
  label?: string;
  maxHeightClass?: string;
};

const TOKEN_CLASSES: Record<SqlTokenType, string> = {
  keyword: 'text-[#78E3F5] font-medium',
  datatype: 'text-[#A5C8FF]',
  string: 'text-emerald-300',
  number: 'text-amber-300',
  comment: 'text-[#5E6E78] italic',
  operator: 'text-[#8896A0]',
  plain: 'text-[#E9EEEF]',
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
    <div className="overflow-hidden rounded-[2px] border border-white/[0.1] bg-[#0A0D10]">
      <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] bg-[#0D1115] px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs text-[#E9EEEF] min-w-0">
          <span className="font-mono font-medium truncate">{label}</span>
          <span aria-hidden="true" className="text-white/20">
            ·
          </span>
          <span className="font-mono text-[#8896A0] tabular-nums whitespace-nowrap shrink-0">
            {lines.length} lines
          </span>
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded-[2px] border border-white/[0.14] bg-[#12181F] px-2.5 py-1 font-mono text-xs font-medium text-[#E9EEEF] hover:border-[#78E3F5]/60 hover:text-[#78E3F5] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5]"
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
                  className="table-cell select-none pr-4 text-right text-[#46535C] tabular-nums"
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
