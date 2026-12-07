import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { normalizeConfigResponse } from '@/services/api/transformers';
import { isNativeFamily } from '@/features/providers/nativeSections';
import { PROVIDER_DESCRIPTORS } from '@/features/providers/descriptors';
import { commandcodeToResource } from '@/features/providers/adapters';
import { modelsApi } from '@/services/api/models';
import { apiCallApi } from '@/services/api/apiCall';
import { ROUTING_KEY_FAMILIES } from '@/types/routing';

describe('commandcode provider', () => {
  const restoreFns: Array<() => void> = [];

  afterEach(() => {
    while (restoreFns.length) {
      restoreFns.pop()?.();
    }
  });

  it('normalizes v8 api-keys.commandcode into commandcodeApiKeys and providerGroups.commandcode', () => {
    const config = normalizeConfigResponse({
      'api-keys': {
        commandcode: [
          {
            name: 'primary',
            'base-url': 'https://api.commandcode.ai',
            keys: [{ 'api-key': 'user_1', weight: 2 }],
          },
        ],
      },
    });

    expect(config.commandcodeApiKeys).toHaveLength(1);
    expect(config.commandcodeApiKeys?.[0]).toMatchObject({
      apiKey: 'user_1',
      baseUrl: 'https://api.commandcode.ai',
      weight: 2,
    });
    expect(config.providerGroups?.commandcode).toHaveLength(1);
    expect(config.providerGroups?.commandcode?.[0]).toMatchObject({
      name: 'primary',
      'base-url': 'https://api.commandcode.ai',
    });
  });

  it('registers commandcode as a native family with expected descriptor flags and resource adapter', () => {
    expect(isNativeFamily('commandcode')).toBe(true);
    expect(PROVIDER_DESCRIPTORS.commandcode.supportsTestModel).toBe(false);
    expect(PROVIDER_DESCRIPTORS.commandcode.baseUrlRequired).toBe(false);

    const resource = commandcodeToResource(
      {
        apiKey: 'user_1',
        baseUrl: 'https://api.commandcode.ai',
        weight: 2,
      },
      0
    );
    expect(resource.brand).toBe('commandcode');
    expect(resource.baseUrl).toBe('https://api.commandcode.ai');
  });

  it('fetches commandcode models via apiCallApi GET {baseUrl}/provider/v1/models', async () => {
    const spy = spyOn(apiCallApi, 'request').mockResolvedValue({
      statusCode: 200,
      header: {},
      bodyText: '',
      body: {
        data: [
          { id: 'cc-sonnet', name: 'Command Code Sonnet' },
          { id: 'cc-opus', name: 'Command Code Opus' },
        ],
      },
    });
    restoreFns.push(() => spy.mockRestore());

    const models = await modelsApi.fetchCommandCodeModelsViaApiCall(
      'https://api.commandcode.ai',
      'user_1'
    );

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        url: 'https://api.commandcode.ai/provider/v1/models',
        header: expect.objectContaining({
          Authorization: 'Bearer user_1',
        }),
      })
    );
    expect(models.map((m) => m.name)).toEqual(['cc-sonnet', 'cc-opus']);
  });

  it('includes commandcode in ROUTING_KEY_FAMILIES', () => {
    expect(ROUTING_KEY_FAMILIES).toContain('commandcode');
  });
});
