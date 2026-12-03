import { useEffect, useState } from 'react';
import { isUsingMocks } from '../services/api';
import { DEFAULT_AI_PROVIDER_INFO, getCachedHealth } from '../services/saasApi';
import type { BackendHealth, BackendHealthAI } from '../types/saas';

export function useAIProviderInfo(): {
  aiInfo: BackendHealthAI;
  health: BackendHealth | null;
} {
  const [aiInfo, setAiInfo] = useState<BackendHealthAI>(DEFAULT_AI_PROVIDER_INFO);
  const [health, setHealth] = useState<BackendHealth | null>(null);

  useEffect(() => {
    if (isUsingMocks()) return;
    let cancelled = false;
    getCachedHealth().then((res) => {
      if (cancelled || !res) return;
      setHealth(res);
      if (res.ai) {
        setAiInfo(res.ai);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return { aiInfo, health };
}
