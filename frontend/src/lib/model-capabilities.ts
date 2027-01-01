const EMBEDDING_MODEL_PREFIXES = [
  'all-minilm',
  'bge-',
  'bge_',
  'e5-',
  'e5_',
  'gte-',
  'gte_',
  'jina-embeddings',
  'nomic-bert',
  'sentence-transformers',
];

export function isEmbedOnlyModel(modelId: string): boolean {
  const name = (modelId || '').trim().toLowerCase();
  const leaf = name.slice(name.lastIndexOf('/') + 1).split(':')[0];
  return (
    leaf.includes('embed') ||
    leaf.includes('minilm') ||
    EMBEDDING_MODEL_PREFIXES.some((prefix) => leaf.startsWith(prefix))
  );
}

// Mirrors openjarvis.server.cloud_router.get_provider: cloud models are routed
// directly and never advertised in /v1/models, so a selection for one must not
// be treated as a deleted local model when the installed-model list refreshes.
const CLOUD_MODEL_PREFIXES = [
  'gpt-',
  'o1-',
  'o3-',
  'o4-',
  'chatgpt-',
  'claude-',
  'gemini-',
  'minimax-',
  'atlascloud/',
  '9router/',
  'oc/',
  'opencode/',
  'openrouter/',
];

const LOCAL_HF_ORGS = [
  'mlx-community/',
  'bartowski/',
  'unsloth/',
  'lmstudio-community/',
];

export function isCloudModelId(modelId: string): boolean {
  const name = (modelId || '').trim();
  if (!name) return false;
  if (name === 'gpt-oss' || name.startsWith('gpt-oss:') || name.startsWith('gpt-oss-')) {
    return false;
  }
  if (name === 'my-combo') return true;
  if (name.toLowerCase().startsWith('minimax-')) return true;
  if (CLOUD_MODEL_PREFIXES.some((prefix) => name.startsWith(prefix))) return true;
  if (LOCAL_HF_ORGS.some((org) => name.startsWith(org))) return false;
  return name.includes('/');
}
