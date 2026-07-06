/**
 * Shared Axiom HTTP client used by every `@john/axiom-*` model in this
 * extension. Bundling inlines this module into each model's bundle so all
 * models share one canonical surface for authentication, error handling, and
 * response parsing without runtime coupling between them.
 *
 * @module
 */

/** Default Axiom REST API base URL. */
export const DEFAULT_API_URL = "https://api.axiom.co";

/** Options accepted by {@link createAxiomClient}. */
export interface CreateClientOptions {
  /** Axiom API token (e.g. `xaat-…`). Never logged. */
  token: string;
  /** Base URL. Defaults to `https://api.axiom.co`. */
  apiUrl?: string;
  /** Organization ID for personal-token requests in multi-org accounts. */
  orgId?: string;
  /** Injected `fetch` implementation. Defaults to the global `fetch` — used by tests. */
  fetcher?: typeof fetch;
}

/** Options for {@link AxiomClient.request}. */
export interface RequestOptions {
  /** HTTP method (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`). */
  method: string;
  /** Path relative to `apiUrl`, including any query string. */
  path: string;
  /** Optional JSON body. Omit (or pass `undefined`) for body-less requests. */
  body?: unknown;
  /** Override the request `Content-Type`. Defaults to `application/json` when `body` is set. */
  contentType?: string;
  /** Override the request body serialisation. When set, `body` is sent verbatim and `contentType` should also be set. */
  rawBody?: BodyInit;
  /** Extra request headers, merged after the defaults. */
  headers?: Record<string, string>;
  /** Override the parsed response — when `false`, returns the raw `Response` instead of parsing JSON. */
  parseJson?: boolean;
}

/**
 * Thin Axiom REST client. Every Axiom-backed model in the extension funnels
 * its HTTP traffic through `request()` so error handling, auth, and org-ID
 * propagation stay consistent.
 */
export interface AxiomClient {
  /** Send a single REST request and parse the JSON response. */
  request<T = unknown>(opts: RequestOptions): Promise<T>;
  /** Send a request and return the raw `Response` (for ingest endpoints that may return non-JSON). */
  requestRaw(opts: RequestOptions): Promise<Response>;
}

/**
 * Error thrown for any non-2xx Axiom HTTP response. The original status code
 * and truncated response body are preserved so the caller can react to scope
 * issues (403), missing resources (404), and validation errors (400/422)
 * without re-parsing the message.
 */
export class AxiomApiError extends Error {
  /**
   * Build an `AxiomApiError` from an HTTP response.
   *
   * @param message - Human-readable description including method, path, and status.
   * @param status - The HTTP status code returned by Axiom.
   * @param body - Truncated response body (≤500 chars) as returned by Axiom.
   */
  constructor(
    message: string,
    public readonly status: number,
    public readonly body: string,
  ) {
    super(message);
    this.name = "AxiomApiError";
  }
}

/** Construct a shared Axiom client for use by a model's execute function. */
export function createAxiomClient(opts: CreateClientOptions): AxiomClient {
  const base = (opts.apiUrl ?? DEFAULT_API_URL).replace(/\/+$/, "");
  const fetcher = opts.fetcher ?? fetch;

  const baseHeaders: Record<string, string> = {
    "Authorization": `Bearer ${opts.token}`,
    "Accept": "application/json",
  };
  if (opts.orgId) baseHeaders["X-Axiom-Org-ID"] = opts.orgId;

  async function requestRaw(o: RequestOptions): Promise<Response> {
    const headers: Record<string, string> = { ...baseHeaders, ...o.headers };
    let payload: BodyInit | undefined;
    if (o.rawBody !== undefined) {
      payload = o.rawBody;
      if (o.contentType) headers["Content-Type"] = o.contentType;
    } else if (o.body !== undefined) {
      headers["Content-Type"] = o.contentType ?? "application/json";
      payload = JSON.stringify(o.body);
    }
    const res = await fetcher(`${base}${o.path}`, {
      method: o.method,
      headers,
      body: payload,
    });
    if (!res.ok) {
      const text = await safeReadBody(res);
      throw new AxiomApiError(
        `Axiom ${o.method} ${o.path} failed: ${res.status} ${res.statusText}${
          text ? ` — ${text}` : ""
        }`,
        res.status,
        text,
      );
    }
    return res;
  }

  return {
    requestRaw,
    async request<T>(o: RequestOptions): Promise<T> {
      const res = await requestRaw(o);
      if (o.parseJson === false) return res as unknown as T;
      if (res.status === 204) return undefined as unknown as T;
      const text = await res.text();
      if (!text) return undefined as unknown as T;
      return JSON.parse(text) as T;
    },
  };
}

async function safeReadBody(res: Response): Promise<string> {
  try {
    const t = await res.text();
    return t.length > 500 ? t.slice(0, 500) + "…" : t;
  } catch {
    return "";
  }
}
