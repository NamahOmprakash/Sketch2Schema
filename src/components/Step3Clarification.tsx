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
      <div className="border-b border-slate-200 pb-5 space-y-1.5">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Human-in-the-Loop Clarification
        </h1>
        <p className="text-sm text-slate-600">
          The agent flagged ambiguities in your diagram. Confirm the intended semantics below so
          the compiler emits exact PostgreSQL DDL.
        </p>
      </div>

      {/* Split-Screen Layout */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left: Zoomable Uploaded ER Diagram */}
        <section className="lg:col-span-6 overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
            <span className="text-xs font-medium text-slate-700 truncate">
              {fileName || 'Uploaded ER Diagram'}
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.25).toFixed(2))))}
                aria-label="Zoom out diagram"
                className="rounded-md p-1.5 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <span className="min-w-[44px] text-center font-mono text-xs text-slate-600 tabular-nums">
                {zoomPercent}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
                aria-label="Zoom in diagram"
                className="rounded-md p-1.5 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                aria-label="Reset diagram zoom"
                className="rounded-md p-1.5 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="h-[380px] sm:h-[480px] overflow-auto bg-slate-100 p-4 flex items-center justify-center">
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
                className="max-h-full max-w-full rounded object-contain transition-transform duration-150"
              />
            ) : (
              <div className="flex flex-col items-center gap-2 text-slate-500">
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
          className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-6 space-y-6"
        >
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">
              Questions from the Agent ({questions.length})
            </h2>
            <p className="text-xs text-slate-500">
              Select the intended relationship cardinality or supply missing key identifiers.
            </p>
          </div>

          <div className="space-y-6">
            {questions.map((q, index) => (
              <fieldset key={q.id} className="space-y-3 border-t border-slate-100 pt-5 first:border-t-0 first:pt-0">
                <legend className="text-sm font-medium text-slate-900 leading-relaxed">
                  <span className="mr-1.5 font-mono text-xs text-slate-400 tabular-nums">
                    {index + 1}.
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
                          className={`flex cursor-pointer items-center justify-center gap-2 rounded-lg border px-3.5 py-2.5 text-sm font-mono font-medium transition-colors ${
                            checked
                              ? 'border-blue-600 bg-blue-50 text-blue-900'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          <input
                            type="radio"
                            name={`question-${q.id}`}
                            value={option}
                            checked={checked}
                            onChange={() => handleSelectAnswer(q.id, option)}
                            className="h-4 w-4 accent-blue-600"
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
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                  </div>
                )}
              </fieldset>
            ))}
          </div>

          {validationError && (
            <p
              role="alert"
              className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{validationError}</span>
            </p>
          )}

          <div className="pt-2">
            <button
              type="submit"
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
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
