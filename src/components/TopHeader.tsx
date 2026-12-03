import { Check, Clock, Cpu, Database, RotateCcw, Sparkles, User } from 'lucide-react';
import type { AuthUser, BackendHealthAI } from '../types/saas';
import type { AIModelConfig, WizardStep } from '../types/workflow';

type TopHeaderProps = {
  currentStep: WizardStep;
  clarificationSkipped: boolean;
  hasError: boolean;
  canReset: boolean;
  onReset: () => void;
  isLiveBackend?: boolean;
  user?: AuthUser | null;
  aiInfo?: BackendHealthAI;
  aiConfig?: AIModelConfig;
  onOpenAIModal?: () => void;
  onOpenAuth?: () => void;
  onOpenConnections?: () => void;
  onOpenHistory?: () => void;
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
  isLiveBackend = false,
  user = null,
  aiInfo,
  aiConfig,
  onOpenAIModal,
  onOpenAuth,
  onOpenConnections,
  onOpenHistory,
}: TopHeaderProps) {
  const aiButtonLabel = (() => {
    if (aiConfig?.mode === 'local_ollama') return 'Qwen Local';
    if (aiConfig?.mode === 'byok') {
      const p = aiConfig.vision_provider;
      return p === 'anthropic' ? 'BYOK Claude' : p === 'openai' ? 'BYOK OpenAI' : 'BYOK Gemini';
    }
    if (!isLiveBackend) return 'AI Engine';
    return aiInfo?.vision_provider === 'gemini' ? 'Gemini' : 'Ollama';
  })();
  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#080A0C]/95">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6 lg:px-8">
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          onClick={canReset ? onReset : undefined}
          className={`flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5] focus-visible:ring-offset-2 focus-visible:ring-offset-[#080A0C] rounded-[2px] ${
            canReset ? 'cursor-pointer' : 'cursor-default'
          }`}
          aria-label="Sketch2Schema home"
        >
          <span className="font-mono text-sm font-semibold tracking-[0.14em] text-[#E9EEEF]">
            SKETCH2SCHEMA
          </span>
        </button>

        {/* Zone 2: 5-Step Precision Progress Stepper */}
        <nav
          aria-label="Workflow steps"
          className="hidden lg:flex items-center gap-0.5 min-w-0 overflow-x-auto"
        >
          <ol className="flex items-center gap-0.5">
            {STEPS.map((step, index) => {
              const isCompleted = !hasError && currentStep > step.id;
              const isActive = !hasError && currentStep === step.id;
              const isSkipped = step.id === 3 && clarificationSkipped && currentStep > 3;

              return (
                <li key={step.id} className="flex items-center">
                  <div
                    aria-current={isActive ? 'step' : undefined}
                    className={`flex items-center gap-1.5 rounded-[2px] px-2 py-1 font-mono text-[11px] whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-[#78E3F5] text-[#080A0C] font-semibold'
                        : isCompleted && !isSkipped
                        ? 'text-[#E9EEEF]'
                        : 'text-[#63727D]'
                    }`}
                  >
                    <span
                      className={`flex h-4 w-4 items-center justify-center rounded-[2px] text-[10px] font-mono tabular-nums ${
                        isActive
                          ? 'bg-[#080A0C]/15 text-[#080A0C]'
                          : isCompleted && !isSkipped
                          ? 'bg-[#78E3F5]/15 text-[#78E3F5]'
                          : 'border border-white/15 text-[#8896A0]'
                      }`}
                    >
                      {isCompleted && !isSkipped ? (
                        <Check className="h-2.5 w-2.5" strokeWidth={3} />
                      ) : (
                        step.id
                      )}
                    </span>
                    <span className={isSkipped ? 'line-through text-[#63727D]' : ''}>
                      {step.label}
                    </span>
                  </div>
                  {index < STEPS.length - 1 && (
                    <span
                      aria-hidden="true"
                      className={`mx-0.5 h-px w-2.5 shrink-0 ${
                        !hasError && currentStep > step.id
                          ? 'bg-[#78E3F5]/45'
                          : 'bg-white/10'
                      }`}
                    />
                  )}
                </li>
              );
            })}
          </ol>
        </nav>

        {/* Zone 3: Workspace Controls & Single Contextual Action */}
        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenAIModal && (
            <button
              type="button"
              onClick={onOpenAIModal}
              title="Configure Local Qwen (Ollama) or BYOK Cloud API Keys"
              className="inline-flex items-center gap-1 rounded-[2px] border border-[#78E3F5]/35 bg-[#78E3F5]/10 px-2 py-1 font-mono text-[10px] font-medium uppercase tracking-wider text-[#78E3F5] hover:bg-[#78E3F5]/20 transition-colors"
            >
              {aiConfig?.mode === 'local_ollama' ? (
                <Cpu className="h-3 w-3" />
              ) : (
                <Sparkles className="h-3 w-3" />
              )}
              <span>{aiButtonLabel}</span>
            </button>
          )}

          {isLiveBackend && (
            <>
              {user && onOpenConnections && (
                <button
                  type="button"
                  onClick={onOpenConnections}
                  className="inline-flex items-center gap-1 rounded-[2px] border border-white/[0.12] bg-[#0D1115] px-2 py-1 font-mono text-[11px] text-[#C8D2D8] hover:border-[#78E3F5]/55 hover:text-[#78E3F5] transition-colors"
                >
                  <Database className="h-3 w-3" />
                  <span className="hidden sm:inline">DB</span>
                </button>
              )}

              {user && onOpenHistory && (
                <button
                  type="button"
                  onClick={onOpenHistory}
                  className="inline-flex items-center gap-1 rounded-[2px] border border-white/[0.12] bg-[#0D1115] px-2 py-1 font-mono text-[11px] text-[#C8D2D8] hover:border-[#78E3F5]/55 hover:text-[#78E3F5] transition-colors"
                >
                  <Clock className="h-3 w-3" />
                  <span className="hidden lg:inline">History</span>
                </button>
              )}

              {onOpenAuth && (
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="inline-flex items-center gap-1 rounded-[2px] border border-white/[0.12] bg-[#0D1115] px-2 py-1 font-mono text-[11px] text-[#E9EEEF] hover:border-[#78E3F5]/55 hover:text-[#78E3F5] transition-colors max-w-[110px]"
                >
                  <User className="h-3 w-3 shrink-0 text-[#78E3F5]" />
                  <span className="truncate">
                    {user ? user.full_name.split(' ')[0] : 'Sign In'}
                  </span>
                </button>
              )}
            </>
          )}

          {canReset ? (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1 rounded-[2px] border border-white/[0.16] bg-[#0D1115] px-2.5 py-1 font-mono text-[11px] font-medium text-[#E9EEEF] hover:border-[#78E3F5]/60 hover:text-[#78E3F5] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#78E3F5]"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Start Over</span>
            </button>
          ) : (
            <span className="font-mono text-[11px] text-[#8896A0] tabular-nums whitespace-nowrap shrink-0">
              Step {currentStep} of 5
            </span>
          )}
        </div>
      </div>

      {/* Compact mobile progress strip */}
      <div className="border-t border-white/[0.06] bg-[#0A0D10] px-4 py-2 lg:hidden">
        <div className="flex items-center justify-between text-xs">
          <span className="font-mono text-[#E9EEEF]">
            {hasError
              ? 'Pipeline Halted'
              : `Step ${currentStep} of 5 · ${STEPS[currentStep - 1].label}`}
          </span>
          <div className="flex items-center gap-1" aria-hidden="true">
            {STEPS.map((step) => (
              <span
                key={step.id}
                className={`h-1 w-5 rounded-[1px] ${
                  hasError && currentStep === step.id
                    ? 'bg-red-400'
                    : currentStep >= step.id
                    ? 'bg-[#78E3F5]'
                    : 'bg-white/15'
                }`}
              />
            ))}
          </div>
        </div>
      </div>
    </header>
  );
}
