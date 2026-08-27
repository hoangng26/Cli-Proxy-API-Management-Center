import { apiClient } from './client';
import { isRecord } from '@/utils/helpers';
import { readCredentialWeight } from '@/utils/credentialWeight';
import type { ApiKeyEntry, LiteLLMProviderConfig, ModelAlias } from '@/types';

const normalizeModelAliases = (models: unknown): ModelAlias[] => {
  if (!Array.isArray(models)) return [];
  return models
    .filter(isRecord)
    .map((item) => ({
      name: String(item.name ?? '').trim(),
      ...(item.alias ? { alias: String(item.alias).trim() } : {}),
      ...(item.thinking && isRecord(item.thinking) ? { thinking: item.thinking } : {}),
    }))
    .filter((item) => item.name);
};

const normalizeEntry = (entry: unknown): ApiKeyEntry | null => {
  if (!isRecord(entry)) return null;
  const apiKey = String(entry['api-key'] ?? '').trim();
  if (!apiKey) return null;
  const weight = readCredentialWeight(entry.weight);
  return {
    apiKey,
    ...(entry['proxy-url'] ? { proxyUrl: String(entry['proxy-url']).trim() } : {}),
    ...(weight !== undefined ? { weight } : {}),
    ...(entry['auth-index'] ? { authIndex: String(entry['auth-index']).trim() } : {}),
  };
};

export const normalizeLiteLLMProvider = (
  raw: unknown,
  sourceIndex?: number
): LiteLLMProviderConfig | null => {
  if (!isRecord(raw)) return null;
  const name = String(raw.name ?? '').trim();
  const baseUrl = String(raw['base-url'] ?? '').trim();
  if (!name || !baseUrl) return null;
  const entries = Array.isArray(raw['api-key-entries'])
    ? raw['api-key-entries'].map(normalizeEntry).filter(Boolean) as ApiKeyEntry[]
    : [];
  return {
    name,
    baseUrl,
    apiKeyEntries: entries,
    ...(raw.prefix ? { prefix: String(raw.prefix).trim() } : {}),
    ...(typeof raw.disabled === 'boolean' ? { disabled: raw.disabled } : {}),
    ...(typeof raw.priority === 'number' ? { priority: raw.priority } : {}),
    ...(isRecord(raw.headers) ? { headers: raw.headers as Record<string, string> } : {}),
    ...(normalizeModelAliases(raw.models).length ? { models: normalizeModelAliases(raw.models) } : {}),
    ...(typeof raw['disable-cooling'] === 'boolean' ? { disableCooling: raw['disable-cooling'] } : {}),
    ...(typeof raw['request-retry'] === 'number' ? { requestRetry: raw['request-retry'] } : {}),
    ...(Array.isArray(raw['request-scoped-errors']) ? { requestScopedErrors: raw['request-scoped-errors'] } : {}),
    ...(sourceIndex !== undefined ? { sourceIndex } : {}),
  };
};

const serializeEntry = (entry: ApiKeyEntry) => ({
  'api-key': entry.apiKey,
  ...(entry.proxyUrl ? { 'proxy-url': entry.proxyUrl } : {}),
  ...(entry.weight !== undefined ? { weight: entry.weight } : {}),
});

const serializeProvider = (provider: LiteLLMProviderConfig) => ({
  name: provider.name,
  'base-url': provider.baseUrl.trim(),
  'api-key-entries': provider.apiKeyEntries.map(serializeEntry),
  ...(provider.prefix ? { prefix: provider.prefix.trim() } : {}),
  ...(provider.disabled !== undefined ? { disabled: provider.disabled } : {}),
  ...(provider.priority !== undefined ? { priority: provider.priority } : {}),
  ...(provider.headers ? { headers: provider.headers } : {}),
  ...(provider.models?.length ? { models: provider.models } : {}),
  ...(provider.disableCooling !== undefined ? { 'disable-cooling': provider.disableCooling } : {}),
  ...(provider.requestRetry !== undefined ? { 'request-retry': provider.requestRetry } : {}),
  ...(provider.requestScopedErrors ? { 'request-scoped-errors': provider.requestScopedErrors } : {}),
});

export const litellmApi = {
  async list(): Promise<LiteLLMProviderConfig[]> {
    const response = await apiClient.get('/litellm');
    const records = isRecord(response) && Array.isArray(response.litellm) ? response.litellm : [];
    return records.map((item, index) => normalizeLiteLLMProvider(item, index)).filter(Boolean) as LiteLLMProviderConfig[];
  },
  async replace(providers: LiteLLMProviderConfig[]) {
    return apiClient.put('/litellm', providers.map(serializeProvider));
  },
  async patch(index: number, value: Partial<LiteLLMProviderConfig>) {
    return apiClient.patch('/litellm', { index, value });
  },
  async remove(name?: string, index?: number) {
    const params = new URLSearchParams();
    if (name?.trim()) params.set('name', name.trim());
    else if (index !== undefined) params.set('index', String(index));
    const query = params.toString();
    return apiClient.delete(`/litellm${query ? `?${query}` : ''}`);
  },
};
