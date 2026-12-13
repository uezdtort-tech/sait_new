// Embedding-провайдер с абстракцией (мастер-промпт §17/ТЗ 3.1 §16):
//   - 'local-hash-ru' — детерминированная локальная модель dev-среды (hash trick, 384d, cosine);
//   - внешняя API-модель подключается через EMBEDDING_PROVIDER_API_KEY (не настроено → честный fallback).
// Смена модели требует управляемой переиндексации; смешивание векторов разных моделей запрещено
// (model/version фиксируется в каждой строке knowledge_embeddings и проверяется при поиске).
export const EMBEDDING_MODEL = 'local-hash-ru';
export const EMBEDDING_VERSION = 'v1';
export const EMBEDDING_DIMS = 384;

function normalize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-zа-яё0-9\s-]/gi, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1);
}

// Простое усечение русских окончаний для устойчивости к словоформам (глаголы с -ся/-ет/-ит и падежи)
function stemRu(word: string): string {
  if (word.length <= 5) return word;
  return word
    .replace(/(ся|сь)$/, '')
    .replace(/(ет|ит|ат|ят|ла|ло|ли|л)$/, '')
    .replace(/(ами|ями|ов|ев|ей|ой|ый|ий|ая|яя|ое|ее|ые|ие|ом|ем|ах|ях|у|ю|а|я|о|е|ы|и|ь)$/, '');
}

function hashToken(token: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function embed(text: string): number[] {
  const vec = new Array<number>(EMBEDDING_DIMS).fill(0);
  const words = normalize(text).map(stemRu);
  const seen = new Map<string, number>();
  for (const w of words) seen.set(w, (seen.get(w) ?? 0) + 1);
  for (const [w, tf] of seen) {
    const idx = hashToken(w, 0) % EMBEDDING_DIMS;
    const sign = hashToken(w, 1) % 2 === 0 ? 1 : -1;
    vec[idx] = (vec[idx] ?? 0) + sign * (1 + Math.log(tf));
  }
  // биграммы слов для контекста
  for (let i = 0; i < words.length - 1; i++) {
    const w1 = words[i];
    const w2 = words[i + 1];
    if (!w1 || !w2) continue;
    const bg = `${w1}_${w2}`;
    const idx = hashToken(bg, 2) % EMBEDDING_DIMS;
    const sign = hashToken(bg, 3) % 2 === 0 ? 1 : -1;
    vec[idx] = (vec[idx] ?? 0) + sign * 0.5;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => v / norm);
}

export function embeddingProviderConfigured(): boolean {
  return Boolean(process.env.EMBEDDING_PROVIDER_API_KEY);
}

export function activeModelInfo(): { provider: string; model: string; version: string; dims: number } {
  return embeddingProviderConfigured()
    ? { provider: 'external', model: 'external-provider', version: 'api', dims: EMBEDDING_DIMS }
    : { provider: 'local', model: EMBEDDING_MODEL, version: EMBEDDING_VERSION, dims: EMBEDDING_DIMS };
}
