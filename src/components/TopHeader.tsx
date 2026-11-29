import { Check, RotateCcw } from 'lucide-react';
import type { WizardStep } from '../types/workflow';

type TopHeaderProps = {
  currentStep: WizardStep;
  clarificationSkipped: boolean;
  hasError: boolean;
  canReset: boolean;
  onReset: () => void;
};

const STEPS: { id: WizardStep; label: string }[] = [
  { id: 1, label: 'Upload' },
  { id: 2, label: 'Analyze' },
  { id: 3, label: 'Clarify' },
  { id: 4, label: 'Approve SQL' },
  { id: 5, label: 'Results' },
];

export function TopHeader({
  currentStep,
  clarificationSkipped,
  hasError,
  canReset,
  onReset,
}: TopHeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-6 px-4 py-3.5 sm:px-6 lg:px-8">
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          onClick={canReset ? onReset : undefined}
          className={`flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 rounded-md ${
            canReset ? 'cursor-pointer' : 'cursor-default'
          }`}
          aria-label="Sketch2Schema home"
        >
          <span
            aria-hidden="true"
            className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-900 text-white"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <rect x="1.5" y="2" width="5" height="4" rx="0.75" stroke="currentColor" strokeWidth="1.5" />
              <rect x="9.5" y="10" width="5" height="4" rx="0.75" stroke="currentColor" strokeWidth="1.5" />
              <path d="M6.5 4H10.5L12 6.5L10.5 9H9.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M4 6V12H9.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <span className="font-[var(--font-display)] text-base font-bold tracking-tight text-slate-900">
            Sketch2Schema
          </span>
        </button>

        {/* Zone 2: 5-Step Progress Stepper */}
        <nav
          aria-label="Workflow steps"
          className="hidden md:flex items-center gap-1.5 overflow-x-auto"
        >
          <ol className="flex items-center gap-1">
            {STEPS.map((step, index) => {
              const isCompleted = !hasError && currentStep > step.id;
              const isActive = !hasError && currentStep === step.id;
              const isSkipped = step.id === 3 && clarificationSkipped && currentStep > 3;

              return (
                <li key={step.id} className="flex items-center">
                  <div
                    aria-current={isActive ? 'step' : undefined}
                    className={`flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-slate-900 text-white'
                        : isCompleted && !isSkipped
                        ? 'text-slate-900'
                        : 'text-slate-400'
                    }`}
                  >
                    <span
                      className={`flex h-4 w-4 items-center justify-center rounded-full text-[11px] font-mono tabular-nums ${
                        isActive
                          ? 'bg-white/20 text-white'
                          : isCompleted && !isSkipped
                          ? 'bg-emerald-600 text-white'
                          : 'border border-slate-300 text-slate-500'
                      }`}
                    >
                      {isCompleted && !isSkipped ? (
                        <Check className="h-2.5 w-2.5" strokeWidth={3} />
                      ) : (
                        step.id
                      )}
                    </span>
                    <span className={isSkipped ? 'line-through text-slate-400' : ''}>
                      {step.label}
                    </span>
                  </div>
                  {index < STEPS.length - 1 && (
                    <span
                      aria-hidden="true"
                      className={`mx-0.5 h-px w-4 shrink-0 ${
                        !hasError && currentStep > step.id ? 'bg-slate-400' : 'bg-slate-200'
                      }`}
                    />
                  )}
                </li>
              );
            })}
          </ol>
        </nav>

        {/* Zone 3: Single Primary Contextual Action */}
        <div className="flex items-center shrink-0">
          {canReset ? (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Start Over</span>
            </button>
          ) : (
            <span className="text-xs font-medium text-slate-500 whitespace-nowrap shrink-0">
              Step {currentStep} of 5
            </span>
          )}
        </div>
      </div>

      {/* Compact mobile progress strip */}
      <div className="border-t border-slate-100 bg-slate-50 px-4 py-2 md:hidden">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-slate-900">
            {hasError
              ? 'Pipeline Halted'
              : `Step ${currentStep} of 5 · ${STEPS[currentStep - 1].label}`}
          </span>
          <div className="flex items-center gap-1" aria-hidden="true">
            {STEPS.map((step) => (
              <span
                key={step.id}
                className={`h-1.5 w-5 rounded-full ${
                  hasError && currentStep === step.id
                    ? 'bg-red-600'
                    : currentStep >= step.id
                    ? 'bg-slate-900'
                    : 'bg-slate-200'
                }`}
              />
            ))}
          </div>
        </div>
      </div>
    </header>
  );
}
