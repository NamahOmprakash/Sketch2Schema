import { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  FileImage,
  Maximize2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { AgentStepLog, ClarificationQuestion } from '../types/workflow';
import { AgentTraceLog } from './AgentTraceLog';

type Step3ClarificationProps = {
  previewUrl: string | null;
  fileName?: string;
  questions: ClarificationQuestion[];
  logs: AgentStepLog[];
  onSubmitClarifications: (answers: Record<string, string>) => void;
};

export function Step3Clarification({
  previewUrl,
  fileName,
  questions,
  logs,
  onSubmitClarifications,
}: Step3ClarificationProps) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [zoom, setZoom] = useState<number>(1);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);

  const handleSelectAnswer = (id: string, value: string) => {
    setAnswers((prev) => ({ ...prev, [id]: value }));
    setValidationError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const unanswered = questions.filter((q) => !(answers[q.id] ?? '').trim());
    if (unanswered.length > 0) {
      setValidationError(
        `Please answer all ${questions.length} clarification ${
          questions.length === 1 ? 'question' : 'questions'
        } before continuing.`,
      );
      return;
    }
    setValidationError(null);
    const trimmed: Record<string, string> = {};
    for (const q of questions) {
      trimmed[q.id] = (answers[q.id] ?? '').trim();
    }
    onSubmitClarifications(trimmed);
  };

  const zoomPercent = Math.round(zoom * 100);

  return (
    <div className="space-y-6">
      <div className="border-b border-white/[0.08] pb-5 space-y-1.5">
        <p className="font-mono text-xs tracking-[0.12em] text-[#78E3F5]">
          Human-in-the-Loop Disambiguation
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-[#E9EEEF] sm:text-3xl">
          Human-in-the-Loop Clarification
        </h1>
        <p className="text-sm text-[#8896A0]">
          The agent flagged ambiguities in your diagram. Confirm the intended semantics below so
          the compiler emits exact PostgreSQL DDL.
        </p>
      </div>

      {/* Split-Screen Layout */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left: Zoomable Uploaded ER Diagram */}
        <section className="lg:col-span-6 overflow-hidden rounded-[2px] border border-white/[0.1] bg-[#0D1115]">
          <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] bg-[#11161C] px-4 py-2.5">
            <span className="font-mono text-xs font-medium text-[#E9EEEF] truncate">
              {fileName || 'Uploaded ER Diagram'}
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.25).toFixed(2))))}
                aria-label="Zoom out diagram"
                className="rounded-[2px] p-1.5 text-[#8896A0] hover:bg-white/[0.08] hover:text-[#E9EEEF] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5]"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <span className="min-w-[44px] text-center font-mono text-xs text-[#78E3F5] tabular-nums">
                {zoomPercent}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
                aria-label="Zoom in diagram"
                className="rounded-[2px] p-1.5 text-[#8896A0] hover:bg-white/[0.08] hover:text-[#E9EEEF] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5]"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                aria-label="Reset diagram zoom"
                className="rounded-[2px] p-1.5 text-[#8896A0] hover:bg-white/[0.08] hover:text-[#E9EEEF] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5]"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="h-[380px] sm:h-[480px] overflow-auto bg-[#080A0C] p-4 flex items-center justify-center">
            {previewUrl && !imgError ? (
              <img
                src={previewUrl}
                alt="Uploaded ER diagram for clarification review"
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                style={{
                  transform: `scale(${zoom})`,
                  transformOrigin: 'center center',
                }}
                className="max-h-full max-w-full object-contain transition-transform duration-150"
              />
            ) : (
              <div className="flex flex-col items-center gap-2 text-[#5E6E78]">
                <FileImage className="h-8 w-8" />
                <span className="text-xs">Diagram preview unavailable</span>
              </div>
            )}
          </div>
        </section>

        {/* Right: Focused Agent Questions */}
        <form
          onSubmit={handleSubmit}
          noValidate
          className="lg:col-span-6 rounded-[2px] border border-white/[0.08] bg-[#0D1115] p-6 space-y-6"
        >
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[#E9EEEF]">
              Questions from the Agent ({questions.length})
            </h2>
            <p className="text-xs text-[#8896A0]">
              Select the intended relationship cardinality or supply missing key identifiers.
            </p>
          </div>

          <div className="space-y-6">
            {questions.map((q, index) => (
              <fieldset
                key={q.id}
                className="space-y-3 border-t border-white/[0.08] pt-5 first:border-t-0 first:pt-0"
              >
                <legend className="text-sm font-medium text-[#E9EEEF] leading-relaxed">
                  <span className="mr-1.5 font-mono text-xs text-[#78E3F5] tabular-nums">
                    0{index + 1}.
                  </span>
                  {q.question}
                </legend>

                {q.type === 'choice' && q.options && q.options.length > 0 ? (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {q.options.map((option) => {
                      const checked = answers[q.id] === option;
                      return (
                        <label
                          key={option}
                          className={`flex cursor-pointer items-center justify-center gap-2 rounded-[2px] border px-3.5 py-2.5 text-sm font-mono font-medium transition-colors ${
                            checked
                              ? 'border-[#78E3F5] bg-[#78E3F5]/12 text-[#E9EEEF]'
                              : 'border-white/[0.12] bg-[#0A0D10] text-[#8896A0] hover:border-white/25 hover:text-[#E9EEEF]'
                          }`}
                        >
                          <input
                            type="radio"
                            name={`question-${q.id}`}
                            value={option}
                            checked={checked}
                            onChange={() => handleSelectAnswer(q.id, option)}
                            className="h-4 w-4 accent-[#78E3F5]"
                          />
                          <span>{option}</span>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <div>
                    <label htmlFor={`answer-${q.id}`} className="sr-only">
                      {q.question}
                    </label>
                    <input
                      id={`answer-${q.id}`}
                      type="text"
                      value={answers[q.id] ?? ''}
                      onChange={(e) => handleSelectAnswer(q.id, e.target.value)}
                      placeholder="Enter column or identifier name (e.g. enrollment_id)"
                      className="w-full rounded-[2px] border border-white/[0.14] bg-[#0A0D10] px-3.5 py-2.5 font-mono text-sm text-[#E9EEEF] placeholder:font-sans placeholder:text-[#5E6E78] focus:border-[#78E3F5] focus:outline-none focus:ring-2 focus:ring-[#78E3F5]/25"
                    />
                  </div>
                )}
              </fieldset>
            ))}
          </div>

          {validationError && (
            <p
              role="alert"
              className="flex items-center gap-2 rounded-[2px] border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-300"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{validationError}</span>
            </p>
          )}

          <div className="pt-2">
            <button
              type="submit"
              className="flex w-full items-center justify-center gap-2 rounded-[2px] bg-[#78E3F5] px-5 py-3 font-mono text-xs font-semibold tracking-[0.04em] text-[#080A0C] hover:bg-[#9BEBF8] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0D1115]"
            >
              <span>Submit Clarifications &amp; Continue</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </form>
      </div>

      <AgentTraceLog logs={logs} defaultExpanded={false} />
    </div>
  );
}
