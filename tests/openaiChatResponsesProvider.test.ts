import { describe, expect, test } from 'bun:test';
import { normalizeOpenAIChatResponsesProvider } from '@/services/api/transformers';
import { openaiChatResponsesToResource } from '@/features/providers/adapters';
import {
  buildOpenAIChatResponsesEndpoint,
  isValidOpenAIChatResponsesRootUrl,
} from '@/components/providers/utils';
import { isModelDiscoveryBrand } from '@/features/providers/sheets/forms/useModelDiscovery';
import { supportsDisableCoolingForBrand } from '@/features/providers/sheets/forms/providerFormCapabilities';

describe('OpenAI Chat Responses provider', () => {
  test('normalizes the kebab-case management contract', () => {
    const provider = normalizeOpenAIChatResponsesProvider({
      name: ' production ',
      'base-url': 'https://api.openai.com',
      'api-key-entries': [{ 'api-key': 'secret', weight: 2 }],
      models: [{ name: 'gpt-5', alias: 'public-gpt' }],
      'request-retry': 2,
    }, 4);

    expect(provider).toEqual(expect.objectContaining({
      name: 'production',
      baseUrl: 'https://api.openai.com',
      requestRetry: 2,
      sourceIndex: 4,
    }));
    expect(provider?.apiKeyEntries[0]).toEqual(expect.objectContaining({ apiKey: 'secret', weight: 2 }));
    expect(provider?.models?.[0]).toEqual(expect.objectContaining({ name: 'gpt-5', alias: 'public-gpt' }));
  });

  test('builds the Responses root endpoint and rejects /v1 roots', () => {
    expect(isValidOpenAIChatResponsesRootUrl('https://api.openai.com')).toBe(true);
    expect(isValidOpenAIChatResponsesRootUrl('https://api.openai.com/v1')).toBe(false);
    expect(buildOpenAIChatResponsesEndpoint('https://api.openai.com/')).toBe('https://api.openai.com/v1/responses');
  });

  test('exposes a named workbench resource', () => {
    const resource = openaiChatResponsesToResource({
      name: 'production',
      baseUrl: 'https://api.openai.com',
      apiKeyEntries: [{ apiKey: 'secret' }],
      models: [{ name: 'gpt-5', alias: 'public-gpt' }],
      sourceIndex: 2,
    }, 0);

    expect(resource.brand).toBe('openaiChatResponses');
    expect(resource.selector).toEqual({ brand: 'openaiChatResponses', name: 'production', index: 2 });
    expect(resource.modelCount).toBe(1);
    expect(resource.apiKeyEntryCount).toBe(1);
  });

  test('exposes disable cooling and model discovery controls', () => {
    expect(supportsDisableCoolingForBrand('openaiChatResponses')).toBe(true);
    expect(isModelDiscoveryBrand('openaiChatResponses')).toBe(true);
  });
});
