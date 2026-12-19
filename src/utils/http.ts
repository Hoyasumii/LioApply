export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const DEFAULT_USER_AGENT =
  'LioApply/1.0 (+https://github.com/LioApply/LioApply)';

const resolveHttpTimeoutMs = (fallbackMs: number): number => {
  const raw = Number(process.env.LLM_HTTP_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallbackMs;
};

export const postJson = (
  url: string,
  headers: Record<string, string>,
  body: unknown,
  timeoutMs = 30000,
) =>
  fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': DEFAULT_USER_AGENT,
      ...headers,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });

/** POSTs JSON and returns the parsed response body, throwing a labeled error on non-2xx. */
export async function postChatJson<T>(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  label: string,
  timeoutMs = resolveHttpTimeoutMs(90000),
): Promise<T> {
  const res = await postJson(url, headers, body, timeoutMs);
  if (!res.ok)
    throw new Error(
      `Erro na API do ${label} (${res.status}): ${await res.text()}`,
    );
  return (await res.json()) as T;
}
