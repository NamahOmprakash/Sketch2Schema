import { useEffect, useState } from 'react';
import { DEFAULT_AI_PROVIDER_INFO, getCachedHealth } from '../services/saasApi';
import type { BackendHealthAI } from '../types/saas';

/** Returns non-sensitive backend AI provider metadata, falling back to configured Ollama defaults. */
export function useAIProviderInfo(): BackendHealthAI {
  const [aiInfo, setAiInfo] = useState<BackendHealthAI>(DEFAULT_AI_PROVIDER_INFO);

  useEffect(() => {
    let cancelled = false;
    getCachedHealth().then((health) => {
      if (!cancelled && health?.ai) {
        setAiInfo(health.ai);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return aiInfo;
}
