import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Server,
  Sparkles,
  Wifi,
  X,
} from 'lucide-react';
import { testAIConfiguration } from '../services/api';
import type { AITestResult } from '../services/saasApi';
import type { BackendHealthAI } from '../types/saas';
import type { AIConfigMode, AIModelConfig, AIProviderKind } from '../types/workflow';

export const DEFAULT_LOCAL_QWEN_CONFIG: AIModelConfig = {
  mode: 'local_ollama',
  vision_provider: 'ollama',
  vision_model: 'qwen2.5vl:7b',
  reasoning_provider: 'ollama',
  reasoning_model: 'qwen3:8b',
  ollama_base_url: 'http://localhost:11434',
  persist_in_session: false,
};

export const DEFAULT_SERVER_AI_CONFIG: AIModelConfig = {
  mode: 'server',
  vision_provider: 'gemini',
  vision_model: 'gemini-3.8-flash',
  reasoning_provider: 'gemini',
  reasoning_model: 'gemini-3.8-flash',
  ollama_base_url: 'http://localhost:11434',
  persist_in_session: false,
};

const PROVIDER_PRESETS: Record<
  AIProviderKind,
  {
    label: string;
    visionModels: string[];
    reasoningModels: string[];
    keyPlaceholder: string;
  }
> = {
  gemini: {
    label: 'Google Gemini',
    visionModels: ['gemini-3.8-flash', 'gemini-3-flash-preview', 'gemini-3.5-flash', 'gemini-3.1-pro-preview'],
    reasoningModels: ['gemini-3.8-flash', 'gemini-3-flash-preview', 'gemini-3.5-flash', 'gemini-3.1-pro-preview'],
    keyPlaceholder: 'AIza... or AQ....',
  },
  anthropic: {
    label: 'Anthropic Claude',
    visionModels: ['claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-3-7-sonnet-latest'],
    reasoningModels: ['claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-3-7-sonnet-latest'],
    keyPlaceholder: 'sk-ant-api03-...',
  },
  openai: {
    label: 'OpenAI / Compatible',
    visionModels: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o'],
    reasoningModels: ['gpt-4.1-mini', 'gpt-4.1', 'o4-mini', 'gpt-4o'],
    keyPlaceholder: 'sk-...',
  },
  ollama: {
    label: 'Local Ollama',
    visionModels: ['qwen2.5vl:7b', 'qwen2.5vl:32b', 'llama3.2-vision:11b'],
    reasoningModels: ['qwen3:8b', 'qwen3:14b', 'deepseek-r1:8b'],
    keyPlaceholder: '',
  },
};

type AIModelModalProps = {
  open: boolean;
  config: AIModelConfig;
  serverAiInfo?: BackendHealthAI;
  serverKeyConfigured?: boolean;
  isLiveBackend: boolean;
  promptReason?: string | null;
  preferredTab?: AIConfigMode | null;
  onSave: (nextConfig: AIModelConfig) => void;
  onClose: () => void;
};

export function AIModelModal({
  open,
  config,
  serverAiInfo,
  serverKeyConfigured = true,
  isLiveBackend,
  promptReason,
  preferredTab,
  onSave,
  onClose,
}: AIModelModalProps) {
  const [draft, setDraft] = useState<AIModelConfig>(config);
  const [splitReasoning, setSplitReasoning] = useState(
    config.vision_provider !== config.reasoning_provider,
  );
  const [showKey, setShowKey] = useState(false);
  const [showReasoningKey, setShowReasoningKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<AITestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTestResult(null);
    setTestError(null);
    if (preferredTab && preferredTab !== config.mode) {
      if (preferredTab === 'byok') {
        const cloudProvider: AIProviderKind =
          config.vision_provider !== 'ollama' ? config.vision_provider : 'gemini';
        setDraft({
          ...config,
          mode: 'byok',
          vision_provider: cloudProvider,
          vision_model: PROVIDER_PRESETS[cloudProvider].visionModels[0],
          reasoning_provider: cloudProvider,
          reasoning_model: PROVIDER_PRESETS[cloudProvider].reasoningModels[0],
        });
        setSplitReasoning(false);
      } else if (preferredTab === 'local_ollama') {
        setDraft({
          ...DEFAULT_LOCAL_QWEN_CONFIG,
          ollama_base_url: config.ollama_base_url || 'http://localhost:11434',
        });
        setSplitReasoning(false);
      }
    } else {
      setDraft(config);
      setSplitReasoning(config.vision_provider !== config.reasoning_provider);
    }
  }, [open, preferredTab, config]);

  if (!open) return null;

  const switchMode = (nextMode: AIConfigMode) => {
    setTestResult(null);
    setTestError(null);
    if (nextMode === 'server') {
      setDraft({
        ...DEFAULT_SERVER_AI_CONFIG,
        vision_provider: (serverAiInfo?.vision_provider as AIProviderKind) || 'gemini',
        vision_model: serverAiInfo?.vision_model || 'gemini-3.8-flash',
        reasoning_provider: (serverAiInfo?.reasoning_provider as AIProviderKind) || 'gemini',
        reasoning_model: serverAiInfo?.reasoning_model || 'gemini-3.8-flash',
      });
      setSplitReasoning(false);
    } else if (nextMode === 'local_ollama') {
      setDraft({
        ...DEFAULT_LOCAL_QWEN_CONFIG,
        ollama_base_url: draft.ollama_base_url || 'http://localhost:11434',
        vision_model:
          draft.vision_provider === 'ollama' && draft.vision_model
            ? draft.vision_model
            : 'qwen2.5vl:7b',
        reasoning_model:
          draft.reasoning_provider === 'ollama' && draft.reasoning_model
            ? draft.reasoning_model
            : 'qwen3:8b',
      });
      setSplitReasoning(false);
    } else {
      const cloudProvider: AIProviderKind =
        draft.vision_provider !== 'ollama' ? draft.vision_provider : 'gemini';
      setDraft({
        ...draft,
        mode: 'byok',
        vision_provider: cloudProvider,
        vision_model:
          draft.vision_provider === cloudProvider && draft.vision_model
            ? draft.vision_model
            : PROVIDER_PRESETS[cloudProvider].visionModels[0],
        reasoning_provider: splitReasoning ? draft.reasoning_provider : cloudProvider,
        reasoning_model: splitReasoning
          ? draft.reasoning_model
          : PROVIDER_PRESETS[cloudProvider].reasoningModels[0],
      });
    }
  };

  const handleCloudProviderChange = (provider: AIProviderKind) => {
    setTestResult(null);
    setTestError(null);
    const nextVisionModel = PROVIDER_PRESETS[provider].visionModels[0];
    const nextReasoningModel = PROVIDER_PRESETS[provider].reasoningModels[0];
    setDraft((prev) => ({
      ...prev,
      vision_provider: provider,
      vision_model: nextVisionModel,
      reasoning_provider: splitReasoning ? prev.reasoning_provider : provider,
      reasoning_model: splitReasoning ? prev.reasoning_model : nextReasoningModel,
    }));
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    setTestError(null);
    try {
      const normalized: AIModelConfig = {
        ...draft,
        reasoning_provider: splitReasoning ? draft.reasoning_provider : draft.vision_provider,
      };
      const res = await testAIConfiguration(normalized);
      setTestResult(res);
    } catch (err) {
      setTestError(
        err instanceof Error
          ? err.message
          : 'Sign in first or check backend connectivity before testing AI.',
      );
    } finally {
      setTesting(false);
    }
  };

  const handleApply = (e: React.FormEvent) => {
    e.preventDefault();
    const finalConfig: AIModelConfig = {
      ...draft,
      reasoning_provider: splitReasoning ? draft.reasoning_provider : draft.vision_provider,
    };
    onSave(finalConfig);
    onClose();
  };

  const visionPreset = PROVIDER_PRESETS[draft.vision_provider];
  const reasoningProvider = splitReasoning ? draft.reasoning_provider : draft.vision_provider;
  const reasoningPreset = PROVIDER_PRESETS[reasoningProvider];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vacua-ai-modal-title"
    >
      <div className="w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-[2px] border border-white/[0.12] bg-[#0D1115] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4 sticky top-0 bg-[#0D1115] z-10">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-[2px] border border-[#78E3F5]/35 bg-[#78E3F5]/10 text-[#78E3F5]">
              <Cpu className="h-3.5 w-3.5" />
            </span>
            <div>
              <h2 id="vacua-ai-modal-title" className="text-sm font-semibold text-[#E9EEEF]">
                AI Engine &amp; BYOK Configuration
              </h2>
              <p className="font-mono text-[11px] text-[#8896A0]">
                Local Ollama (Qwen 2.5VL + Qwen 3) or Bring Your Own Key (Gemini / Claude / OpenAI)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI configuration modal"
            className="rounded-[2px] p-1.5 text-[#8896A0] hover:bg-white/[0.06] hover:text-[#E9EEEF]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleApply} className="p-5 space-y-5">
          {promptReason && (
            <div className="rounded-[2px] border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              {promptReason}
            </div>
          )}

          {/* Mode Switcher */}
          <div className="grid grid-cols-3 rounded-[2px] border border-white/[0.1] bg-[#080A0C] p-1 gap-1">
            <button
              type="button"
              onClick={() => switchMode('server')}
              className={`flex items-center justify-center gap-1.5 rounded-[2px] px-2 py-2 font-mono text-[11px] font-medium transition-colors ${
                draft.mode === 'server'
                  ? 'bg-[#78E3F5] text-[#080A0C] font-semibold'
                  : 'text-[#8896A0] hover:text-[#E9EEEF]'
              }`}
            >
              <Server className="h-3.5 w-3.5" />
              <span>Server Default</span>
            </button>
            <button
              type="button"
              onClick={() => switchMode('local_ollama')}
              className={`flex items-center justify-center gap-1.5 rounded-[2px] px-2 py-2 font-mono text-[11px] font-medium transition-colors ${
                draft.mode === 'local_ollama'
                  ? 'bg-[#78E3F5] text-[#080A0C] font-semibold'
                  : 'text-[#8896A0] hover:text-[#E9EEEF]'
              }`}
            >
              <Cpu className="h-3.5 w-3.5" />
              <span>Local Qwen</span>
            </button>
            <button
              type="button"
              onClick={() => switchMode('byok')}
              className={`flex items-center justify-center gap-1.5 rounded-[2px] px-2 py-2 font-mono text-[11px] font-medium transition-colors ${
                draft.mode === 'byok'
                  ? 'bg-[#78E3F5] text-[#080A0C] font-semibold'
                  : 'text-[#8896A0] hover:text-[#E9EEEF]'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>BYOK (Cloud)</span>
            </button>
          </div>

          {/* Mode 1: Server Default */}
          {draft.mode === 'server' && (
            <div className="rounded-[2px] border border-white/[0.08] bg-[#080A0C] p-4 space-y-3">
              <div className="flex items-center gap-2 font-mono text-xs text-[#78E3F5]">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Using Server Environment Configuration</span>
              </div>
              <p className="text-xs text-[#8896A0] leading-relaxed">
                {isLiveBackend && serverAiInfo
                  ? `Active backend defaults: ${serverAiInfo.vision_provider} (${serverAiInfo.vision_model} Vision · ${serverAiInfo.reasoning_model} Reasoning).`
                  : 'Uses the configured backend .env provider (or simulated demo pipeline in mock mode).'}
              </p>
              {isLiveBackend && !serverKeyConfigured && (
                <div className="rounded-[2px] border border-amber-500/35 bg-amber-500/10 p-3 space-y-2">
                  <p className="text-xs text-amber-200">
                    No server API key is configured on this host. Add your own key in BYOK (Cloud) or connect your local/tunneled Ollama endpoint to run live diagram extraction.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => switchMode('byok')}
                      className="rounded-[2px] bg-[#78E3F5] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#080A0C]"
                    >
                      Add Your Own Key (BYOK)
                    </button>
                    <button
                      type="button"
                      onClick={() => switchMode('local_ollama')}
                      className="rounded-[2px] border border-white/[0.14] bg-[#0D1115] px-2.5 py-1 font-mono text-[11px] text-[#E9EEEF]"
                    >
                      Connect Local Qwen
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Mode 2: Local Ollama (qwen2.5vl:7b + qwen3:8b) */}
          {draft.mode === 'local_ollama' && (
            <div className="space-y-4 rounded-[2px] border border-white/[0.08] bg-[#080A0C] p-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="ollama-url-input" className="text-xs font-medium text-[#E9EEEF]">
                    Local Ollama Base URL
                  </label>
                  <div className="flex items-center gap-1.5 font-mono text-[10px]">
                    {[
                      { label: 'localhost', url: 'http://localhost:11434' },
                      { label: 'docker-mac', url: 'http://host.docker.internal:11434' },
                      { label: 'docker-svc', url: 'http://ollama:11434' },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({ ...prev, ollama_base_url: preset.url }))
                        }
                        className={`rounded-[2px] border px-1.5 py-0.5 transition-colors ${
                          draft.ollama_base_url === preset.url
                            ? 'border-[#78E3F5]/60 bg-[#78E3F5]/10 text-[#78E3F5]'
                            : 'border-white/[0.1] text-[#8896A0] hover:text-[#E9EEEF]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  id="ollama-url-input"
                  type="url"
                  required
                  value={draft.ollama_base_url}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, ollama_base_url: e.target.value }))
                  }
                  placeholder="http://localhost:11434"
                  className="w-full rounded-[2px] border border-white/[0.14] bg-[#0D1115] px-3 py-2 font-mono text-xs text-[#E9EEEF] focus:border-[#78E3F5] focus:outline-none"
                />
                <p className="font-mono text-[10px] text-[#6E7C86]">
                  Use http://localhost:11434 locally, or an HTTPS tunnel URL (e.g. Cloudflare Tunnel / ngrok) when deployed on Vercel.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="ollama-vision-model" className="block text-xs font-medium text-[#E9EEEF]">
                    Vision Model
                  </label>
                  <input
                    id="ollama-vision-model"
                    type="text"
                    required
                    value={draft.vision_model}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, vision_model: e.target.value }))
                    }
                    list="ollama-vision-presets"
                    placeholder="qwen2.5vl:7b"
                    className="w-full rounded-[2px] border border-white/[0.14] bg-[#0D1115] px-3 py-2 font-mono text-xs text-[#78E3F5] focus:border-[#78E3F5] focus:outline-none"
                  />
                  <datalist id="ollama-vision-presets">
                    {PROVIDER_PRESETS.ollama.visionModels.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                  <p className="font-mono text-[10px] text-[#6E7C86]">
                    Default: qwen2.5vl:7b (ER extraction)
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="ollama-reasoning-model" className="block text-xs font-medium text-[#E9EEEF]">
                    Reasoning Model
                  </label>
                  <input
                    id="ollama-reasoning-model"
                    type="text"
                    required
                    value={draft.reasoning_model}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, reasoning_model: e.target.value }))
                    }
                    list="ollama-reasoning-presets"
                    placeholder="qwen3:8b"
                    className="w-full rounded-[2px] border border-white/[0.14] bg-[#0D1115] px-3 py-2 font-mono text-xs text-[#78E3F5] focus:border-[#78E3F5] focus:outline-none"
                  />
                  <datalist id="ollama-reasoning-presets">
                    {PROVIDER_PRESETS.ollama.reasoningModels.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                  <p className="font-mono text-[10px] text-[#6E7C86]">
                    Default: qwen3:8b (clarification &amp; audit)
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Mode 3: BYOK (Gemini, Claude, OpenAI/Compatible) */}
          {draft.mode === 'byok' && (
            <div className="space-y-4 rounded-[2px] border border-white/[0.08] bg-[#080A0C] p-4">
              <div className="space-y-2">
                <span className="block text-xs font-medium text-[#E9EEEF]">
                  Cloud AI Provider (BYOK)
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {(['gemini', 'anthropic', 'openai'] as const).map((prov) => (
                    <button
                      key={prov}
                      type="button"
                      onClick={() => handleCloudProviderChange(prov)}
                      className={`rounded-[2px] border px-2.5 py-2 font-mono text-[11px] transition-colors ${
                        draft.vision_provider === prov
                          ? 'border-[#78E3F5] bg-[#78E3F5]/12 text-[#78E3F5] font-semibold'
                          : 'border-white/[0.1] bg-[#0D1115] text-[#8896A0] hover:text-[#E9EEEF]'
                      }`}
                    >
                      {PROVIDER_PRESETS[prov].label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="byok-api-key" className="block text-xs font-medium text-[#E9EEEF]">
                  API Key <span className="font-mono text-[10px] text-[#8896A0]">(sent in-memory per request, never saved to DB)</span>
                </label>
                <div className="relative">
                  <input
                    id="byok-api-key"
                    type={showKey ? 'text' : 'password'}
                    required
                    value={draft.api_key ?? ''}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, api_key: e.target.value }))
                    }
                    placeholder={visionPreset.keyPlaceholder}
                    className="w-full rounded-[2px] border border-white/[0.14] bg-[#0D1115] py-2 pl-3 pr-9 font-mono text-xs text-[#E9EEEF] placeholder:text-[#55626B] focus:border-[#78E3F5] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((prev) => !prev)}
                    aria-label={showKey ? 'Hide API key' : 'Show API key'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8896A0] hover:text-[#E9EEEF]"
                  >
                    {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>

              {draft.vision_provider === 'openai' && (
                <div className="space-y-1.5">
                  <label htmlFor="byok-openai-base" className="block text-xs font-medium text-[#E9EEEF]">
                    OpenAI-Compatible Base URL <span className="font-mono text-[10px] text-[#8896A0]">(optional, e.g. OpenRouter/Groq)</span>
                  </label>
                  <input
                    id="byok-openai-base"
                    type="url"
                    value={draft.openai_base_url ?? ''}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, openai_base_url: e.target.value }))
                    }
                    placeholder="https://api.openai.com/v1"
                    className="w-full rounded-[2px] border border-white/[0.14] bg-[#0D1115] px-3 py-2 font-mono text-xs text-[#E9EEEF] placeholder:text-[#55626B] focus:border-[#78E3F5] focus:outline-none"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="byok-vision-model" className="block text-xs font-medium text-[#E9EEEF]">
                    Vision Model
                  </label>
                  <input
                    id="byok-vision-model"
                    type="text"
                    required
                    value={draft.vision_model}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, vision_model: e.target.value }))
                    }
                    list="byok-vision-list"
                    className="w-full rounded-[2px] border border-white/[0.14] bg-[#0D1115] px-3 py-2 font-mono text-xs text-[#78E3F5] focus:border-[#78E3F5] focus:outline-none"
                  />
                  <datalist id="byok-vision-list">
                    {visionPreset.visionModels.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="byok-reasoning-model" className="block text-xs font-medium text-[#E9EEEF]">
                    Reasoning Model
                  </label>
                  <input
                    id="byok-reasoning-model"
                    type="text"
                    required
                    value={draft.reasoning_model}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, reasoning_model: e.target.value }))
                    }
                    list="byok-reasoning-list"
                    className="w-full rounded-[2px] border border-white/[0.14] bg-[#0D1115] px-3 py-2 font-mono text-xs text-[#78E3F5] focus:border-[#78E3F5] focus:outline-none"
                  />
                  <datalist id="byok-reasoning-list">
                    {reasoningPreset.reasoningModels.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="border-t border-white/[0.06] pt-3 space-y-3">
                <label className="flex items-center gap-2 text-xs text-[#C8D2D8] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={splitReasoning}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setSplitReasoning(next);
                      if (!next) {
                        setDraft((prev) => ({
                          ...prev,
                          reasoning_provider: prev.vision_provider,
                          reasoning_api_key: '',
                        }));
                      }
                    }}
                    className="h-3.5 w-3.5 accent-[#78E3F5]"
                  />
                  <span>Use a different provider for Reasoning (e.g., Claude + Gemini or Local Qwen 3)</span>
                </label>

                {splitReasoning && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 rounded-[2px] border border-white/[0.08] bg-[#0D1115] p-3">
                    <div className="space-y-1">
                      <label className="block text-[11px] text-[#8896A0]">Reasoning Provider</label>
                      <select
                        value={draft.reasoning_provider}
                        onChange={(e) => {
                          const p = e.target.value as AIProviderKind;
                          setDraft((prev) => ({
                            ...prev,
                            reasoning_provider: p,
                            reasoning_model: PROVIDER_PRESETS[p].reasoningModels[0],
                          }));
                        }}
                        className="w-full rounded-[2px] border border-white/[0.12] bg-[#080A0C] px-2.5 py-1.5 font-mono text-xs text-[#E9EEEF]"
                      >
                        <option value="gemini">Google Gemini</option>
                        <option value="anthropic">Anthropic Claude</option>
                        <option value="openai">OpenAI / Compatible</option>
                        <option value="ollama">Local Ollama</option>
                      </select>
                    </div>

                    {draft.reasoning_provider !== 'ollama' &&
                      draft.reasoning_provider !== draft.vision_provider && (
                        <div className="space-y-1">
                          <label className="block text-[11px] text-[#8896A0]">
                            Reasoning API Key
                          </label>
                          <div className="relative">
                            <input
                              type={showReasoningKey ? 'text' : 'password'}
                              value={draft.reasoning_api_key ?? ''}
                              onChange={(e) =>
                                setDraft((prev) => ({
                                  ...prev,
                                  reasoning_api_key: e.target.value,
                                }))
                              }
                              placeholder="Optional separate key"
                              className="w-full rounded-[2px] border border-white/[0.12] bg-[#080A0C] py-1.5 pl-2.5 pr-8 font-mono text-xs text-[#E9EEEF]"
                            />
                            <button
                              type="button"
                              onClick={() => setShowReasoningKey((prev) => !prev)}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8896A0]"
                            >
                              {showReasoningKey ? (
                                <EyeOff className="h-3 w-3" />
                              ) : (
                                <Eye className="h-3 w-3" />
                              )}
                            </button>
                          </div>
                        </div>
                      )}
                  </div>
                )}

                <label className="flex items-center gap-2 text-xs text-[#8896A0] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(draft.persist_in_session)}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, persist_in_session: e.target.checked }))
                    }
                    className="h-3.5 w-3.5 accent-[#78E3F5]"
                  />
                  <span>Keep key in browser sessionStorage until tab closes</span>
                </label>
              </div>
            </div>
          )}

          {/* Test Result / Error Feedback */}
          {testError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[2px] border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{testError}</span>
            </div>
          )}

          {testResult && (
            <div
              className={`flex items-start gap-2 rounded-[2px] border px-3.5 py-2.5 text-xs ${
                testResult.status === 'connected'
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                  : 'border-amber-500/35 bg-amber-500/10 text-amber-200'
              }`}
            >
              {testResult.status === 'connected' ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              ) : (
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              )}
              <div className="space-y-1 min-w-0">
                <p>{testResult.message}</p>
                {testResult.available_models.length > 0 && (
                  <p className="font-mono text-[10px] opacity-80 truncate">
                    Installed Ollama models: {testResult.available_models.join(', ')}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-4">
            <button
              type="button"
              onClick={handleTest}
              disabled={testing}
              className="inline-flex items-center gap-1.5 rounded-[2px] border border-white/[0.16] bg-[#080A0C] px-3.5 py-2 font-mono text-xs text-[#E9EEEF] hover:border-[#78E3F5]/60 disabled:opacity-60"
            >
              {testing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#78E3F5]" />
              ) : (
                <Wifi className="h-3.5 w-3.5 text-[#78E3F5]" />
              )}
              <span>Test AI Connection</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-[2px] border border-white/[0.12] px-3.5 py-2 font-mono text-xs text-[#8896A0] hover:text-[#E9EEEF]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-[2px] bg-[#78E3F5] px-4 py-2 font-mono text-xs font-semibold text-[#080A0C] hover:bg-[#9BEBF8]"
              >
                Apply Engine
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
