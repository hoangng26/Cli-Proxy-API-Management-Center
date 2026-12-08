import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { readFileSync } from 'node:fs';
import en from '@/i18n/locales/en.json';
import { apiClient } from '@/services/api/client';
import { apiCallApi, type ApiCallRequest } from '@/services/api/apiCall';
import { providersApi } from '@/services/api/providers';
import { normalizeConfigResponse } from '@/services/api/transformers';
import { useConfigStore } from '@/stores/useConfigStore';
import { configApi } from '@/services/api/config';
import { buildOpenAIChatResponsesEndpoint } from '@/components/providers/utils';
import { openaiChatResponsesToResource } from '@/features/providers/adapters';
import { PROVIDER_LOGOS } from '@/features/providers/brandLogos';
import {
  getProviderBehaviorCapabilities,
  getProviderModelCapabilities,
  PROVIDER_BRAND_ORDER,
  PROVIDER_DESCRIPTORS,
} from '@/features/providers/descriptors';
import { buildOpenAIConfig, buildProviderGroups } from '@/features/providers/useProviderWorkbench';
import { ProviderPicker } from '@/features/providers/components/ProviderPicker';
import { ResourceCard } from '@/features/providers/components/ResourceCard';
import { ResourceDetailView } from '@/features/providers/sheets/ResourceDetailView';
import { BaseProviderForm } from '@/features/providers/sheets/forms/BaseProviderForm';
import {
  MODEL_DISCOVERY_BRANDS,
  useModelDiscovery,
} from '@/features/providers/sheets/forms/useModelDiscovery';
import {
  buildOpenAIConnectivityProbePayload,
  useConnectivityTest,
  type ConnectivityErrorMessages,
} from '@/features/providers/sheets/forms/useConnectivityTest';
import { getProviderKeyCounts } from '@/features/dashboard/hooks/useDashboardOverview';
import { providerLabel } from '@/features/dashboard/utils';
import { buildRoutingPlan, draftFromBoard, moveMember } from '@/features/routing/logic';
import { MemberCard } from '@/features/routing/components/MemberCard';
import {
  RoutingConflictError,
  buildRoutingBoard,
  buildRoutingConfigPatch,
} from '@/services/api/routing';
import type { OpenAIChatResponsesProviderConfig } from '@/types';
import type { RoutingMember } from '@/types/routing';
import { mockConditionalProviderWrites } from './helpers/conditionalProviderWrites';

mockConditionalProviderWrites();

const originalGet = apiClient.get;
const originalPut = apiClient.put;
const originalGetConfig = configApi.getConfig;
let requestSpy: ReturnType<typeof spyOn<typeof apiCallApi, 'request'>> | undefined;

afterEach(() => {
  apiClient.get = originalGet;
  apiClient.put = originalPut;
  configApi.getConfig = originalGetConfig;
  requestSpy?.mockRestore();
  requestSpy = undefined;
  useConfigStore.getState().clearCache();
});

function captureHook<T>(hook: () => T): T {
  let result: T;
  function Harness() {
    result = hook();
    return null;
  }
  renderToStaticMarkup(createElement(Harness));
  return result!;
}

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

    // Verify disable toggle and delete strip auth-index from group and nested keys
    b.groups()[0]['auth-index'] = 'group-meta-before-disable';
    (b.groups()[0].keys as Record<string, unknown>[])[0]['auth-index'] = 'key-meta-before-disable';
    const beforeDisable = (await providersApi.getOpenAIChatResponsesProviders())[0];
    await providersApi.updateOpenAIChatResponsesProviderDisabled(0, true, beforeDisable.source);
    expect(b.groups()[0].disabled).toBe(true);
    expect(b.groups()[0]).not.toHaveProperty('auth-index');
    expect((b.groups()[0].keys as Record<string, unknown>[])[0]).not.toHaveProperty('auth-index');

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

describe('openaiChatResponses workbench, adapters, discovery, connectivity, dashboard, routing & locales', () => {
  test('openaiChatResponsesToResource maps resource fields, selector, counts, and websockets flag', () => {
    const config: OpenAIChatResponsesProviderConfig = {
      name: 'resp-gw',
      baseUrl: 'https://api.openai.com/v1',
      prefix: 'r',
      priority: 8,
      websockets: true,
      models: [{ name: 'gpt-5' }, { name: 'gpt-5-mini' }],
      headers: { 'X-Org': 'acme' },
      apiKeyEntries: [{ apiKey: 'sk-resp-alpha' }, { apiKey: 'sk-resp-beta' }],
      sourceIndex: 3,
    };

    const resource = openaiChatResponsesToResource(config, 0);
    expect(resource.brand).toBe('openaiChatResponses');
    expect(resource.originalIndex).toBe(3);
    expect(resource.name).toBe('resp-gw');
    expect(resource.modelCount).toBe(2);
    expect(resource.apiKeyEntryCount).toBe(2);
    expect(resource.flags.websockets).toBe(true);
    expect(resource.selector).toEqual({
      brand: 'openaiChatResponses',
      name: 'resp-gw',
      index: 3,
    });

    const groups = buildProviderGroups(
      normalizeConfigResponse({
        'api-keys': {
          'openai-chat-responses': [
            {
              name: 'resp-gw',
              'base-url': 'https://api.openai.com/v1',
              websockets: true,
              keys: [{ 'api-key': 'sk-resp-alpha' }],
            },
          ],
        },
      })
    );
    expect(groups.find((g) => g.id === 'openaiChatResponses')?.resources).toHaveLength(1);
  });

  test('descriptors, capabilities, brand order, and logos register openaiChatResponses', () => {
    const descriptor = PROVIDER_DESCRIPTORS.openaiChatResponses;
    expect(descriptor).toMatchObject({
      id: 'openaiChatResponses',
      supportsName: true,
      supportsBaseUrl: true,
      baseUrlRequired: true,
      supportsApiKeyEntries: true,
      supportsTestModel: true,
      supportsWebsockets: true,
    });
    expect(getProviderBehaviorCapabilities('openaiChatResponses').supportPromptCacheKey).toBe(true);
    expect(getProviderModelCapabilities('openaiChatResponses').modalities).toBe(true);
    expect(PROVIDER_BRAND_ORDER).toContain('openaiChatResponses');
    expect(PROVIDER_LOGOS.openaiChatResponses.src).toBeTruthy();
    expect(PROVIDER_LOGOS.openaiChatResponses.darkSrc).toBeTruthy();
  });

  test('buildOpenAIChatResponsesEndpoint resolves root, /v1, /custom/v1/, /v1/responses, and /responses', () => {
    expect(buildOpenAIChatResponsesEndpoint('')).toBe('');
    expect(buildOpenAIChatResponsesEndpoint('https://api.openai.com')).toBe(
      'https://api.openai.com/v1/responses'
    );
    expect(buildOpenAIChatResponsesEndpoint('https://api.openai.com/v1')).toBe(
      'https://api.openai.com/v1/responses'
    );
    expect(buildOpenAIChatResponsesEndpoint('https://gw.test/custom/v1/')).toBe(
      'https://gw.test/custom/v1/responses'
    );
    expect(buildOpenAIChatResponsesEndpoint('https://api.openai.com/v1/responses')).toBe(
      'https://api.openai.com/v1/responses'
    );
    expect(buildOpenAIChatResponsesEndpoint('https://gw.test/custom/responses')).toBe(
      'https://gw.test/custom/responses'
    );
  });

  test('MODEL_DISCOVERY_BRANDS includes openaiChatResponses and uses /v1/models + unauthenticated fallback', async () => {
    expect(MODEL_DISCOVERY_BRANDS).toContain('openaiChatResponses');

    const requests: ApiCallRequest[] = [];
    requestSpy = spyOn(apiCallApi, 'request').mockImplementation(async (request) => {
      requests.push(request);
      if (requests.length === 1) {
        return { statusCode: 401, header: {}, bodyText: 'unauthorized', body: null };
      }
      return {
        statusCode: 200,
        header: {},
        bodyText: '',
        body: { data: [{ id: 'gpt-5' }] },
      };
    });

    const hook = captureHook(() =>
      useModelDiscovery({
        brand: 'openaiChatResponses',
        baseUrl: 'https://api.openai.com',
        formHeaders: [{ key: 'X-Test', value: '1' }],
        apiKeyEntries: [{ apiKey: 'sk-resp', proxyUrl: ' direct ' }],
      })
    );
    await hook.fetch();

    expect(requests).toHaveLength(2);
    expect(requests[0].url).toBe('https://api.openai.com/v1/models');
    expect(requests[0].header?.Authorization).toBe('Bearer sk-resp');
    expect(requests[0].proxy_url).toBe('direct');
    expect(requests[1].url).toBe('https://api.openai.com/v1/models');
    expect(requests[1].header).toBeUndefined();
    expect(requests[1].authIndex).toBeUndefined();
    expect(requests[1].proxy_url).toBe('direct');

    requests.length = 0;
    const hookWithV1 = captureHook(() =>
      useModelDiscovery({
        brand: 'openaiChatResponses',
        baseUrl: 'https://gw.test/custom/v1',
        formHeaders: [],
        apiKeyEntries: [{ apiKey: 'sk-resp', proxyUrl: '' }],
      })
    );
    await hookWithV1.fetch();
    expect(requests[0].url).toBe('https://gw.test/custom/v1/models');
  });

  test('connectivity probe helper and hook send Responses API payload for openaiChatResponses', async () => {
    expect(buildOpenAIConnectivityProbePayload('openaiChatResponses', 'gpt-5', [])).toEqual({
      model: 'gpt-5',
      input: 'Hi',
      stream: false,
      max_output_tokens: 5,
    });
    expect(
      buildOpenAIConnectivityProbePayload('openaiCompatibility', 'gpt-4o', [
        { name: 'gpt-4o', useMaxCompletionTokens: true },
      ])
    ).toEqual({
      model: 'gpt-4o',
      messages: [{ role: 'user', content: 'Hi' }],
      stream: false,
      max_completion_tokens: 5,
    });

    const messages: ConnectivityErrorMessages = {
      baseUrlRequired: 'base required',
      endpointInvalid: 'invalid endpoint',
      apiKeyRequired: 'key required',
      modelRequired: 'model required',
      timeout: () => 'timeout',
      requestFailed: 'failed',
    };
    requestSpy = spyOn(apiCallApi, 'request').mockResolvedValue({
      statusCode: 200,
      header: {},
      bodyText: '',
      body: { id: 'resp_1' },
    });

    const hook = captureHook(() =>
      useConnectivityTest(
        {
          brand: 'openaiChatResponses',
          baseUrl: 'https://api.openai.com/v1',
          models: [{ name: 'gpt-5', alias: '' }],
          formHeaders: [{ key: 'X-Probe', value: 'yes' }],
          apiKeyEntries: [
            { apiKey: 'sk-first', proxyUrl: 'direct' },
            { apiKey: 'sk-second', proxyUrl: 'http://proxy.invalid:8080' },
          ],
        },
        messages
      )
    );

    expect(await hook.runOpenAIKey(0)).toBe(true);
    await hook.runOpenAIAllKeys();

    expect(requestSpy.mock.calls).toHaveLength(3);
    for (const [req] of requestSpy.mock.calls) {
      expect(req.method).toBe('POST');
      expect(req.url).toBe('https://api.openai.com/v1/responses');
      expect(JSON.parse(req.data!)).toEqual({
        model: 'gpt-5',
        input: 'Hi',
        stream: false,
        max_output_tokens: 5,
      });
    }
    expect(requestSpy.mock.calls[0][0].header?.Authorization).toBe('Bearer sk-first');
    expect(requestSpy.mock.calls[2][0].header?.Authorization).toBe('Bearer sk-second');
    expect(requestSpy.mock.calls[2][0].proxy_url).toBe('http://proxy.invalid:8080');
  });

  test('form, picker, card, detail view, dashboard, routing, and buildOpenAIConfig support openaiChatResponses', async () => {
    const i18n = createInstance();
    await i18n.init({ lng: 'en', resources: { en: { translation: en } } });
    const render = (element: ReturnType<typeof createElement>) =>
      renderToStaticMarkup(createElement(I18nextProvider, { i18n }, element));

    const config: OpenAIChatResponsesProviderConfig = {
      name: 'resp-main',
      baseUrl: 'https://api.openai.com',
      websockets: true,
      connectionPool: { enabled: true },
      supportPromptCacheKey: true,
      models: [{ name: 'gpt-5', image: true }],
      apiKeyEntries: [
        {
          apiKey: 'sk-resp-key-1',
          proxyUrl: 'http://proxy.invalid:8080',
          websockets: false,
          connectionPool: { enabled: false },
        },
      ],
    };
    const resource = openaiChatResponsesToResource(config, 0);

    const pickerHtml = render(
      createElement(ProviderPicker, {
        groups: [{ id: 'openaiChatResponses', resources: [resource] }],
        onPick: () => {},
      })
    );
    expect(pickerHtml).toContain(en.providersPage.picker.custom);
    expect(pickerHtml).toContain(en.providersPage.providerNames.openaiChatResponses);

    const cardHtml = render(
      createElement(ResourceCard, {
        resource,
        selected: false,
        disableMutations: false,
        usage: null,
        onView: () => {},
        onEdit: () => {},
        onDelete: () => {},
        onToggleDisabled: () => {},
      })
    );
    expect(cardHtml).toContain(en.providersPage.table.metrics.keys);
    expect(cardHtml).toContain(en.providersPage.table.websocketsTag);

    const detailHtml = render(createElement(ResourceDetailView, { resource }));
    expect(detailHtml).toContain(en.providersPage.form.apiKeyEntriesSection);

    const formHtml = render(
      createElement(BaseProviderForm, {
        brand: 'openaiChatResponses',
        resource,
        mode: 'edit',
        mutating: false,
        formId: 'ocr-form',
        onSubmit: async () => {},
      })
    );
    expect(formHtml).toContain(en.providersPage.form.websockets);
    expect(formHtml).toContain(en.providersPage.nativeKey.pool);
    expect(formHtml).toContain(en.providersPage.behavior.supportPromptCacheKey);
    expect(formHtml).toContain(en.providersPage.form.openaiChatResponsesBaseUrlHint);

    const built = buildOpenAIConfig(
      {
        apiKey: '',
        name: 'resp-main',
        baseUrl: 'https://api.openai.com',
        proxyUrl: '',
        prefix: '',
        disabled: false,
        websockets: true,
        connectionPool: { enabled: true },
        supportPromptCacheKey: true,
        models: [{ name: 'gpt-5', image: true }],
        headers: [],
        excludedModelsText: '',
        apiKeyEntries: [
          {
            apiKey: '',
            existingApiKey: 'sk-resp-key-1',
            proxyUrl: '',
            websockets: false,
            connectionPool: { enabled: false },
          },
        ],
      },
      config,
      'openaiChatResponses'
    ) as OpenAIChatResponsesProviderConfig;
    expect(built.websockets).toBe(true);
    expect(built.connectionPool).toEqual({ enabled: true });
    expect(built.supportPromptCacheKey).toBe(true);
    expect(built.apiKeyEntries[0].websockets).toBe(false);
    expect(built.apiKeyEntries[0].connectionPool).toEqual({ enabled: false });

    expect(
      getProviderKeyCounts({
        openaiChatResponses: [config],
      }).openaiChatResponses
    ).toBe(1);
    expect(providerLabel('openai-chat-responses', 'Unknown')).toBe('OpenAI Chat Responses');

    const routingMember: RoutingMember = {
      key: 'compat:openai-chat-responses:0',
      kind: 'compat',
      family: 'openai-chat-responses',
      name: 'resp-main',
      detail: 'https://api.openai.com',
      priority: 0,
      weights: [{ index: 0, weight: null, label: 'sk-r...y-1' }],
      keyCount: 1,
      disabled: false,
      locked: false,
      prefix: '',
      excludedModels: [],
      modelSource: { type: 'list', models: ['gpt-5'] },
      unavailable: false,
      cooldowns: null,
      location: {
        kind: 'compat',
        family: 'openai-chat-responses',
        groupIndex: 0,
        name: 'resp-main',
        keys: [{ apiKey: 'sk-resp-key-1', proxyUrl: '' }],
      },
    };
    const memberHtml = render(
      createElement(MemberCard, {
        member: routingMember,
        route: undefined,
        strategy: 'round-robin',
        weights: [null],
        cooldownSeconds: 0,
        theme: 'light',
        canMoveUp: false,
        canMoveDown: false,
        dragging: false,
        onDragStart: () => {},
        onDragEnd: () => {},
        onStep: () => {},
        onEditWeights: () => {},
      })
    );
    expect(memberHtml).toContain('<img');
  });

  test('buildRoutingBoard surfaces openai-chat-responses alongside openai-compatibility and buildRoutingConfigPatch patches api-keys.openai-chat-responses', () => {
    const raw = {
      'api-keys': {
        'openai-compatibility': [
          {
            name: 'compat-main',
            'base-url': 'https://compat.example.invalid/v1',
            priority: 20,
            models: [{ name: 'gpt-4o' }],
            keys: [{ 'api-key': 'sk-compat-1', weight: 1 }],
          },
        ],
        'openai-chat-responses': [
          {
            name: 'resp-main',
            'base-url': 'https://responses.example.invalid/v1',
            priority: 10,
            prefix: 'resp',
            auth_index: 'resp-group-auth',
            models: [{ name: 'gpt-5', alias: 'gpt-5-resp' }],
            keys: [
              { 'api-key': 'sk-resp-1', 'auth-index': 'resp-key-1' },
              { 'api-key': 'sk-resp-2', weight: 2, 'proxy-url': 'http://proxy.invalid:8080' },
            ],
          },
          {
            name: 'resp-keyless',
            'base-url': 'https://keyless.example.invalid/v1',
            priority: 0,
            disabled: true,
            keys: [],
          },
        ],
      },
    };

    const board = buildRoutingBoard(raw, []);
    const byKey = new Map(board.members.map((member) => [member.key, member]));

    const compatMember = byKey.get('compat:0');
    expect(compatMember).toMatchObject({
      kind: 'compat',
      family: 'openai-compatibility',
      name: 'compat-main',
      priority: 20,
      location: { kind: 'compat', family: 'openai-compatibility', groupIndex: 0 },
    });

    const respMember = byKey.get('compat:openai-chat-responses:0');
    expect(respMember).toMatchObject({
      kind: 'compat',
      family: 'openai-chat-responses',
      name: 'resp-main',
      detail: 'responses.example.invalid',
      priority: 10,
      prefix: 'resp',
      keyCount: 2,
      disabled: false,
      modelSource: { type: 'list', models: ['gpt-5-resp'] },
      location: {
        kind: 'compat',
        family: 'openai-chat-responses',
        groupIndex: 0,
        name: 'resp-main',
        keys: [
          { apiKey: 'sk-resp-1', proxyUrl: '' },
          { apiKey: 'sk-resp-2', proxyUrl: 'http://proxy.invalid:8080' },
        ],
      },
    });
    expect(respMember?.weights.map((slot) => slot.weight)).toEqual([null, 2]);

    const keylessRespMember = byKey.get('compat:openai-chat-responses:1');
    expect(keylessRespMember).toMatchObject({
      kind: 'compat',
      family: 'openai-chat-responses',
      name: 'resp-keyless',
      keyCount: 1,
      disabled: true,
    });

    const draft = draftFromBoard(board);
    draft.tiers = moveMember(draft.tiers, 'compat:openai-chat-responses:0', {
      kind: 'tier',
      tierId: 'p20',
    });
    draft.weights['compat:openai-chat-responses:0'] = [5, 2];

    const plan = buildRoutingPlan(board, draft);
    const patch = buildRoutingConfigPatch(raw, board, plan) as Record<string, unknown>;
    const apiKeysPatch = patch['api-keys'] as Record<string, unknown[]>;

    expect(apiKeysPatch['openai-compatibility']).toBeUndefined();
    expect(apiKeysPatch['openai-chat-responses']).toHaveLength(2);
    expect(apiKeysPatch['openai-chat-responses'][0]).toEqual({
      name: 'resp-main',
      'base-url': 'https://responses.example.invalid/v1',
      priority: 20,
      prefix: 'resp',
      models: [{ name: 'gpt-5', alias: 'gpt-5-resp' }],
      keys: [
        { 'api-key': 'sk-resp-1', weight: 5 },
        { 'api-key': 'sk-resp-2', weight: 2, 'proxy-url': 'http://proxy.invalid:8080' },
      ],
    });
    expect(JSON.stringify(patch)).not.toContain('auth_index');
    expect(JSON.stringify(patch)).not.toContain('auth-index');

    const conflicted = structuredClone(raw);
    conflicted['api-keys']['openai-chat-responses'][0].keys.reverse();
    expect(() => buildRoutingConfigPatch(conflicted, board, plan)).toThrow(RoutingConflictError);
  });

  test('all 7 locale JSON files contain openaiChatResponses title, description, and base-URL hint keys', () => {
    for (const locale of ['en', 'ko', 'ru', 'tr', 'vi', 'zh-CN', 'zh-TW'] as const) {
      const messages = JSON.parse(
        readFileSync(`src/i18n/locales/${locale}.json`, 'utf8')
      ) as {
        providersPage: {
          providerNames: Record<string, string>;
          providerDescriptions: Record<string, string>;
          form: Record<string, unknown>;
        };
      };
      expect(messages.providersPage.providerNames.openaiChatResponses?.trim()).toBeTruthy();
      expect(messages.providersPage.providerDescriptions.openaiChatResponses?.trim()).toBeTruthy();
      expect(
        String(messages.providersPage.form.openaiChatResponsesBaseUrlHint ?? '').trim()
      ).toBeTruthy();
    }
  });
});
