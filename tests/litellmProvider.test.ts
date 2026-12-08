import { describe, expect, test } from 'bun:test';
import { normalizeConfigResponse } from '../src/services/api/transformers';
import { ROUTING_COMPAT_FAMILIES } from '../src/types/routing';
import { getProviderBehaviorCapabilities } from '../src/features/providers/descriptors';
import {
  buildLiteLLMChatCompletionsEndpoint,
  buildLiteLLMModelsEndpoint,
  isValidLiteLLMRootUrl,
  normalizeLiteLLMRootUrl,
} from '../src/components/providers/utils';

describe('LiteLLM v8 API and routing contract', () => {
  test('normalizes api-keys.litellm groups including keyless, connection-pool, and excluded-models', () => {
    const cfg = normalizeConfigResponse({
      'api-keys': {
        litellm: [
          {
            name: 'primary',
            'base-url': 'https://litellm.example.com/v1',
            prefix: 'lt',
            priority: 5,
            'connection-pool': { enabled: true },
            'excluded-models': ['legacy-*'],
            models: [{ name: 'openai/gpt-4o', alias: 'gpt-4o' }],
            keys: [{ 'api-key': 'sk-1', weight: 2, 'proxy-url': 'http://127.0.0.1:8080' }],
          },
          {
            name: 'keyless',
            'base-url': 'http://localhost:4000',
            keys: [],
          },
        ],
      },
    });

    expect(cfg.litellm).toHaveLength(2);
    expect(cfg.litellm?.[0].name).toBe('primary');
    expect(cfg.litellm?.[0].apiKeyEntries).toHaveLength(1);
    expect(cfg.litellm?.[0].excludedModels).toEqual(['legacy-*']);
    expect(cfg.litellm?.[0].connectionPool?.enabled).toBe(true);
    expect(cfg.litellm?.[1].name).toBe('keyless');
    expect(cfg.litellm?.[1].apiKeyEntries).toEqual([]);
  });

  test('includes litellm in ROUTING_COMPAT_FAMILIES', () => {
    expect(ROUTING_COMPAT_FAMILIES).toContain('litellm');
  });

  test('normalizes LiteLLM root URLs and builds discovery/connectivity endpoints', () => {
    expect(normalizeLiteLLMRootUrl('https://litellm.example.com/v1/')).toBe(
      'https://litellm.example.com'
    );
    expect(normalizeLiteLLMRootUrl('https://proxy.example.com/litellm/V1')).toBe(
      'https://proxy.example.com/litellm'
    );
    expect(buildLiteLLMModelsEndpoint('https://litellm.example.com/v1')).toBe(
      'https://litellm.example.com/v1/models'
    );
    expect(buildLiteLLMChatCompletionsEndpoint('https://litellm.example.com/v1')).toBe(
      'https://litellm.example.com/v1/chat/completions'
    );
    expect(isValidLiteLLMRootUrl('https://litellm.example.com/v1')).toBe(true);
    expect(isValidLiteLLMRootUrl('ftp://litellm.example.com')).toBe(false);
    expect(getProviderBehaviorCapabilities('litellm').supportPromptCacheKey).toBe(false);
  });
});
