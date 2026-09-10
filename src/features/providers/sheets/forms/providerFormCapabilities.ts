import type { ProviderBrand } from '../../types';

const CLAUDE_LIKE_BRANDS: ReadonlySet<ProviderBrand> = new Set(['claude', 'claudeApi']);

export const supportsDisableCoolingForBrand = (brand: ProviderBrand): boolean =>
  brand === 'gemini' ||
  brand === 'interactions' ||
  brand === 'codex' ||
  brand === 'xai' ||
  brand === 'commandcode' ||
  CLAUDE_LIKE_BRANDS.has(brand) ||
  brand === 'openaiCompatibility' ||
  brand === 'litellm' ||
  brand === 'openaiChatResponses';
