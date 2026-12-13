// The client talks to the API through kintone's server-side proxy, so the API key never reaches a browser:
// the key is stored once in the plugin's proxy settings (kintone.plugin.app.setProxyConfig) and kintone adds it to the request itself.
// This turns kintone.plugin.app.proxy into a fetch-shaped function for the shared client (createClient({ keyless: true, fetch })).
export type ProxyFn = (pluginId: string, url: string, method: string, headers: Record<string, string>, data: unknown) => Promise<[string, number, Record<string, string>]>;

const NULL_BODY = new Set([101, 204, 205, 304]);

export function proxyFetch(proxy: ProxyFn, pluginId: string): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const signal = init?.signal ?? undefined;
    const abortError = () => new DOMException("Aborted", "AbortError");
    if (signal?.aborted) throw abortError();

    // the page never sets the key: whatever Authorization the client carries is dropped, the proxy settings supply it
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) if (k.toLowerCase() !== "authorization") headers[k] = v;

    let data: unknown = {};
    try {
      data = init?.body ? JSON.parse(String(init.body)) : {};
    } catch {
      data = {};
    }

    const call = proxy(pluginId, String(input), init?.method ?? "POST", headers, data);
    let onAbort: (() => void) | null = null;
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(abortError());
      signal?.addEventListener("abort", onAbort, { once: true });
    });
    let result: [string, number, Record<string, string>];
    try {
      result = await (signal ? Promise.race([call, aborted]) : call);
    } finally {
      if (onAbort) signal?.removeEventListener("abort", onAbort);
    }

    const [body, rawStatus, rawHeaders] = result;
    const status = rawStatus >= 200 && rawStatus <= 599 ? rawStatus : 502;
    const h = new Headers();
    for (const [k, v] of Object.entries(rawHeaders ?? {})) {
      try { h.set(k, String(v)); } catch { /* a header name the browser refuses: not needed */ }
    }
    return new Response(NULL_BODY.has(status) ? null : body, { status, headers: h });
  }) as typeof fetch;
}
