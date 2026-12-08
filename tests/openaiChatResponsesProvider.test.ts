import { afterEach, describe, expect, test } from 'bun:test';
import { apiClient } from '@/services/api/client';
import { providersApi } from '@/services/api/providers';
import { normalizeConfigResponse } from '@/services/api/transformers';
import { useConfigStore } from '@/stores/useConfigStore';
import { configApi } from '@/services/api/config';
import type { OpenAIChatResponsesProviderConfig } from '@/types';
import { mockConditionalProviderWrites } from './helpers/conditionalProviderWrites';

mockConditionalProviderWrites();

const originalGet = apiClient.get;
const originalPut = apiClient.put;
const originalGetConfig = configApi.getConfig;

afterEach(() => {
  apiClient.get = originalGet;
  apiClient.put = originalPut;
  configApi.getConfig = originalGetConfig;
  useConfigStore.getState().clearCache();
});

function backend(groups: Record<string, unknown>[] = []) {
  let state = structuredClone(groups);
  const writes: unknown[] = [];
  apiClient.get = (async (url: string) => {
    expect(url).toBe('/config');
    return { 'api-keys': { 'openai-chat-responses': structuredClone(state) } };
  }) as typeof apiClient.get;
  apiClient.put = (async (url: string, data: unknown) => {
    expect(url).toBe('/config/api-keys/openai-chat-responses');
    writes.push(structuredClone(data));
    state = structuredClone(data as Record<string, unknown>[]);
  }) as typeof apiClient.put;
  return { groups: () => state, writes };
}

describe('openai-chat-responses v8 normalization, store, and CRUD', () => {
  test('normalizeConfigResponse maps api-keys.openai-chat-responses into config.openaiChatResponses', () => {
    const rawGroup = {
      name: 'responses-primary',
      'base-url': 'https://responses.example.invalid/v1',
      prefix: 'resp',
      priority: 9,
      disabled: false,
      'disable-cooling': true,
      'support-prompt-cache-key': true,
      websockets: true,
      'connection-pool': {
        enabled: true,
        'idle-conn-timeout': '90s',
        'max-idle-conns-per-host': 16,
      },
      'request-retry': 2,
      'request-scoped-errors': [
        { status: 429, match: ['rate limit'], 'match-regexr': ['(?i)quota'], action: 'continue' },
      ],
      headers: { 'X-Resp': 'yes' },
      models: [
        {
          name: 'gpt-5',
          alias: 'gpt-5-resp',
          priority: 10,
          image: true,
          'display-name': 'GPT-5 Responses',
          'max-context-length': 200000,
          thinking: { levels: ['low', 'high'] },
        },
      ],
      keys: [
        {
          'api-key': 'sk-resp-1',
          weight: 3,
          'proxy-url': 'http://proxy.invalid:8080',
          websockets: false,
          'connection-pool': { enabled: false },
          'auth-index': 'ocr-auth-1',
        },
        {
          'api-key': 'sk-resp-2',
          websockets: null,
        },
        {
          weight: 5,
          'connection-pool': { enabled: true },
        },
      ],
    };
    const keylessGroup = {
      name: 'responses-keyless',
      'base-url': 'https://keyless.example.invalid/v1',
      websockets: true,
      'auth-index': 'ocr-keyless-auth',
      keys: [],
    };

    const config = normalizeConfigResponse({
      'api-keys': {
        'openai-chat-responses': [rawGroup, keylessGroup],
      },
    });

    expect(config.openaiChatResponses).toHaveLength(2);
    expect(config.openaiChatResponses?.[0]).toMatchObject({
      name: 'responses-primary',
      baseUrl: 'https://responses.example.invalid/v1',
      prefix: 'resp',
      priority: 9,
      disabled: false,
      disableCooling: true,
      supportPromptCacheKey: true,
      websockets: true,
      connectionPool: {
        enabled: true,
        idleConnTimeout: '90s',
        maxIdleConnsPerHost: 16,
      },
      requestRetry: 2,
      requestScopedErrors: [
        {
          status: 429,
          match: ['rate limit'],
          matchRegex: ['(?i)quota'],
          action: 'continue',
        },
      ],
      headers: { 'X-Resp': 'yes' },
      models: [
        {
          sourceIndex: 0,
          name: 'gpt-5',
          alias: 'gpt-5-resp',
          priority: 10,
          image: true,
          displayName: 'GPT-5 Responses',
          maxContextLength: 200000,
          thinking: { levels: ['low', 'high'] },
        },
      ],
      apiKeyEntries: [
        {
          sourceIndex: 0,
          apiKey: 'sk-resp-1',
          weight: 3,
          proxyUrl: 'http://proxy.invalid:8080',
          websockets: false,
          connectionPool: { enabled: false },
          authIndex: 'ocr-auth-1',
        },
        {
          sourceIndex: 1,
          apiKey: 'sk-resp-2',
          websockets: null,
        },
      ],
      sourceIndex: 0,
      source: { groupIndex: 0, group: rawGroup },
    });

    expect(config.openaiChatResponses?.[1]).toMatchObject({
      name: 'responses-keyless',
      baseUrl: 'https://keyless.example.invalid/v1',
      websockets: true,
      authIndex: 'ocr-keyless-auth',
      apiKeyEntries: [],
      sourceIndex: 1,
    });
  });

  test('useConfigStore updateConfigValue handles openai-chat-responses without mutating raw', async () => {
    const raw = {
      'config-version': 8,
      'api-keys': {
        'openai-chat-responses': [
          {
            name: 'resp',
            'base-url': 'https://responses.example.invalid/v1',
            keys: [{ 'api-key': 'sk-resp-1' }],
          },
        ],
      },
    };
    configApi.getConfig = (async () => normalizeConfigResponse(raw)) as typeof configApi.getConfig;
    await useConfigStore.getState().fetchConfig();

    const updated: OpenAIChatResponsesProviderConfig[] = [
      {
        name: 'resp',
        baseUrl: 'https://responses.example.invalid/v1',
        websockets: true,
        apiKeyEntries: [{ apiKey: 'sk-resp-1', websockets: false }],
      },
    ];
    useConfigStore.getState().updateConfigValue('openai-chat-responses', updated);

    expect(useConfigStore.getState().config?.openaiChatResponses).toEqual(updated);
    expect(useConfigStore.getState().config?.raw).toEqual(raw);
    expect(useConfigStore.getState().isCacheValid()).toBe(false);
  });

  test('create, update, disable, and delete preserve unknown fields, keyless members, per-key websockets & connectionPool, runtimePolicy intent, and strip auth-index', async () => {
    const b = backend();

    await providersApi.createOpenAIChatResponsesProvider({
      name: 'primary',
      baseUrl: 'https://responses.example.invalid/v1',
      websockets: true,
      connectionPool: { enabled: true, idleConnTimeout: '60s', maxIdleConnsPerHost: 8 },
      requestRetry: 3,
      disableCooling: false,
      requestScopedErrors: [{ status: 429, matchRegex: ['(?i)limit'], action: 'continue' }],
      models: [{ name: 'gpt-5', alias: 'g5', image: true }],
      apiKeyEntries: [
        {
          apiKey: 'sk-1',
          weight: 2,
          websockets: false,
          connectionPool: { enabled: false },
        },
        {
          apiKey: 'sk-2',
          websockets: null,
        },
      ],
    });

    expect(b.groups()).toEqual([
      {
        name: 'primary',
        'base-url': 'https://responses.example.invalid/v1',
        websockets: true,
        'connection-pool': {
          enabled: true,
          'idle-conn-timeout': '60s',
          'max-idle-conns-per-host': 8,
        },
        'request-retry': 3,
        'disable-cooling': false,
        'request-scoped-errors': [
          { status: 429, 'match-regexr': ['(?i)limit'], action: 'continue' },
        ],
        models: [{ name: 'gpt-5', alias: 'g5', image: true }],
        keys: [
          {
            'api-key': 'sk-1',
            weight: 2,
            websockets: false,
            'connection-pool': { enabled: false },
          },
          {
            'api-key': 'sk-2',
            websockets: null,
          },
        ],
      },
    ]);

    // Seed unknown fields, keyless members, model metadata, response auth-index, and explicit null runtimePolicy
    const hiddenBefore = { weight: 4, 'connection-pool': { enabled: true }, 'auth-index': 'hid-1' };
    const hiddenTail = { 'api-key': '', 'proxy-url': 'direct' };
    b.groups()[0] = {
      ...b.groups()[0],
      'future-group': 'keep-group',
      'auth-index': 'group-response-meta',
      'test-model': 'obsolete',
      headers: { 'auth-index': 'keep-header', 'X-Keep': '1' },
      models: [
        {
          name: 'gpt-5',
          alias: 'g5',
          image: true,
          'display-name': 'Keep Display',
          'future-model': 'keep-model',
          'test-model': 'obsolete',
          'auth-index': 'keep-model-field',
        },
      ],
      keys: [
        hiddenBefore,
        {
          'api-key': 'sk-1',
          weight: 2,
          websockets: false,
          'connection-pool': { enabled: false, 'future-pool': 'keep' },
          'auth-index': 'key-response-meta-1',
          'future-key': 'keep-key-1',
        },
        {
          'api-key': 'sk-2',
          'auth-index': 'key-response-meta-2',
          'future-key': 'keep-key-2',
        },
        hiddenTail,
      ],
    };

    const current = (await providersApi.getOpenAIChatResponsesProviders())[0];
    expect(current.apiKeyEntries.map((entry) => entry.sourceIndex)).toEqual([1, 2]);

    await providersApi.updateOpenAIChatResponsesProvider(current.name, 0, {
      ...current,
      requestRetry: undefined,
      disableCooling: undefined,
      requestScopedErrors: undefined,
      inheritFields: ['request-retry', 'disable-cooling', 'request-scoped-errors'],
      headers: { ...current.headers, 'X-Added': '2' },
      models: [{ ...current.models![0], name: 'gpt-5.1' }],
      apiKeyEntries: [
        // Restore inheritance on sk-1 (websockets: null, connectionPool: undefined -> null because group has connection-pool)
        {
          ...current.apiKeyEntries[0],
          websockets: null,
          connectionPool: undefined,
          weight: 5,
        },
        // Explicitly set websockets: false on sk-2 which previously omitted websockets!
        {
          ...current.apiKeyEntries[1],
          websockets: false,
        },
        // Add a brand new entry
        {
          apiKey: 'sk-3',
          websockets: true,
          connectionPool: { enabled: true, maxIdleConnsPerHost: 4 },
        },
      ],
    });

    const updated = b.groups()[0];
    expect(updated['future-group']).toBe('keep-group');
    expect(updated).not.toHaveProperty('auth-index');
    expect(updated).not.toHaveProperty('test-model');
    expect(updated).not.toHaveProperty('request-retry');
    expect(updated).not.toHaveProperty('disable-cooling');
    expect(updated).not.toHaveProperty('request-scoped-errors');
    expect(updated.headers).toEqual({
      'auth-index': 'keep-header',
      'X-Keep': '1',
      'X-Added': '2',
    });
    expect(updated.models).toEqual([
      {
        name: 'gpt-5.1',
        alias: 'g5',
        image: true,
        'display-name': 'Keep Display',
        'future-model': 'keep-model',
        'auth-index': 'keep-model-field',
      },
    ]);
    expect(updated.keys).toEqual([
      hiddenBefore,
      {
        'api-key': 'sk-1',
        weight: 5,
        websockets: null,
        'connection-pool': null,
        'future-key': 'keep-key-1',
      },
      {
        'api-key': 'sk-2',
        websockets: false,
        'future-key': 'keep-key-2',
      },
      hiddenTail,
      {
        'api-key': 'sk-3',
        websockets: true,
        'connection-pool': { enabled: true, 'max-idle-conns-per-host': 4 },
      },
    ]);
    expect(JSON.stringify(b.writes)).not.toContain('sourceIndex');

    // Verify priority-only edit strips group & visible key auth-index while retaining headers & keyless members
    const beforePriorityEdit = {
      ...b.groups()[0],
      'auth-index': 'group-meta-again',
      keys: [
        hiddenBefore,
        { ...(b.groups()[0].keys as Record<string, unknown>[])[1], 'auth-index': 'key-meta-again' },
        ...(b.groups()[0].keys as Record<string, unknown>[]).slice(2),
      ],
    };
    b.groups()[0] = beforePriorityEdit;
    const afterInherit = (await providersApi.getOpenAIChatResponsesProviders())[0];
    await providersApi.updateOpenAIChatResponsesProvider(afterInherit.name, 0, {
      ...afterInherit,
      priority: 12,
    });
    expect(b.groups()[0].priority).toBe(12);
    expect(b.groups()[0]).not.toHaveProperty('auth-index');
    expect((b.groups()[0].keys as Record<string, unknown>[])[1]).not.toHaveProperty('auth-index');
    expect((b.groups()[0].keys as Record<string, unknown>[])[1].websockets).toBeNull();
    expect((b.groups()[0].keys as Record<string, unknown>[])[1]['connection-pool']).toBeNull();

    // Verify reordering identical-looking keys without changing weights preserves per-key metadata
    const reorderGroup = {
      name: 'same-keys',
      'base-url': 'https://responses.example.invalid/v1',
      keys: [
        { 'api-key': 'same', custom: 'first' },
        { 'api-key': 'same', custom: 'second' },
      ],
    };
    b.groups().splice(0, b.groups().length, reorderGroup);
    const [sameConfig] = await providersApi.getOpenAIChatResponsesProviders();
    await providersApi.updateOpenAIChatResponsesProvider(sameConfig.name, 0, {
      ...sameConfig,
      apiKeyEntries: [sameConfig.apiKeyEntries[1], sameConfig.apiKeyEntries[0]],
    });
    expect(b.groups()[0].keys).toEqual([
      { 'api-key': 'same', custom: 'second' },
      { 'api-key': 'same', custom: 'first' },
    ]);

    // Verify disable toggle and delete
    b.groups()[0]['auth-index'] = 'group-meta-before-disable';
    const beforeDisable = (await providersApi.getOpenAIChatResponsesProviders())[0];
    await providersApi.updateOpenAIChatResponsesProviderDisabled(0, true, beforeDisable.source);
    expect(b.groups()[0].disabled).toBe(true);
    expect(b.groups()[0]).not.toHaveProperty('auth-index');

    const beforeDelete = (await providersApi.getOpenAIChatResponsesProviders())[0];
    await providersApi.deleteOpenAIChatResponsesProvider(0, beforeDelete.source);
    expect(b.groups()).toEqual([]);
  });

  test('preserves untouched explicit null runtimePolicy and clears key websockets when set to undefined', async () => {
    const group = {
      name: 'policy-nulls',
      'base-url': 'https://responses.example.invalid/v1',
      'request-retry': null,
      'disable-cooling': null,
      'request-scoped-errors': null,
      keys: [
        {
          'api-key': 'sk-1',
          websockets: true,
        },
      ],
    };
    const b = backend([group]);
    const current = (await providersApi.getOpenAIChatResponsesProviders())[0];

    await providersApi.updateOpenAIChatResponsesProvider(current.name, 0, {
      ...current,
      priority: 4,
      inheritFields: ['request-retry', 'disable-cooling', 'request-scoped-errors'],
      apiKeyEntries: [{ ...current.apiKeyEntries[0], websockets: undefined }],
    });

    expect(b.groups()[0]).toEqual({
      name: 'policy-nulls',
      'base-url': 'https://responses.example.invalid/v1',
      priority: 4,
      'request-retry': null,
      'disable-cooling': null,
      'request-scoped-errors': null,
      keys: [{ 'api-key': 'sk-1' }],
    });
  });

  test('rejects concurrent modification and invalid source without writing', async () => {
    const group = {
      name: 'concurrent',
      'base-url': 'https://responses.example.invalid/v1',
      keys: [{ 'api-key': 'sk-1' }],
    };
    const b = backend([group]);
    const [config] = await providersApi.getOpenAIChatResponsesProviders();

    const put = apiClient.put;
    apiClient.put = (async (url, data, options) => {
      if (options?.headers?.['If-Match'] === '"fixture"') throw new Error('412');
      return put(url, data, options);
    }) as typeof put;

    await expect(
      providersApi.updateOpenAIChatResponsesProvider(config.name, 0, { ...config, priority: 1 })
    ).rejects.toThrow('412');
    expect(b.writes).toEqual([]);

    apiClient.put = put;
    await expect(
      providersApi.updateOpenAIChatResponsesProvider(config.name, 0, {
        ...config,
        apiKeyEntries: [{ ...config.apiKeyEntries[0], sourceIndex: 99 }],
      })
    ).rejects.toThrow();
    expect(b.writes).toEqual([]);
  });
});
