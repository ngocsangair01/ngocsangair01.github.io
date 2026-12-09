export class ApiError extends Error {
  constructor(code) {
    super(code);
    this.name = 'ApiError';
    this.code = code;
  }
}

export class NetworkError extends Error {
  constructor(message = 'network_error') {
    super(message);
    this.name = 'NetworkError';
    this.code = 'network_error';
  }
}

/**
 * createClient({fetch, url, getToken}) -> {get(action, params), post(action, payload)}.
 * Throws ApiError on {ok:false} and NetworkError on transport/HTTP/parse failures.
 */
export function createClient({ fetch: fetchFn = globalThis.fetch, url, getToken = () => '' } = {}) {
  async function request(makeRequest) {
    if (!url) throw new ApiError('not_configured');
    let res;
    try {
      res = await fetchFn(...makeRequest());
    } catch (err) {
      throw new NetworkError(err && err.message ? String(err.message) : undefined);
    }
    if (!res || !res.ok) throw new NetworkError(`http_${res ? res.status : 'none'}`);
    let body;
    try {
      body = await res.json();
    } catch {
      throw new NetworkError('invalid_response');
    }
    if (!body || typeof body !== 'object' || typeof body.ok !== 'boolean') throw new NetworkError('invalid_response');
    if (!body.ok) throw new ApiError(typeof body.error === 'string' ? body.error : 'internal_error');
    return body.data;
  }

  return {
    get(action, params = {}) {
      return request(() => {
        const u = new URL(url, globalThis.location ? globalThis.location.href : undefined);
        u.searchParams.set('action', action);
        for (const [k, v] of Object.entries(params)) {
          if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
        }
        return [u.toString()];
      });
    },
    post(action, payload) {
      return request(() => [
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ action, token: getToken(), payload }),
        },
      ]);
    },
  };
}
