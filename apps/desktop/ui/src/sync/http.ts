// Every sync HTTP call goes through @tauri-apps/plugin-http, never the
// webview's raw fetch, so src-tauri/capabilities/default.json's URL
// allow-list actually applies. In Chrome there is only the browser's own.
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { WEB_MODE } from "../web/mode";

export type HttpResult<T> = {
  ok: boolean;
  status: number;
  data: T | null;
};

export type HttpOptions = {
  baseUrl: string;
  path: string;
  method?: string;
  token?: string | null;
  body?: unknown;
};

function url(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${path}`;
}

export async function httpRequest<T>(options: HttpOptions): Promise<HttpResult<T>> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;

  const response = await (WEB_MODE ? window.fetch.bind(window) : tauriFetch)(url(options.baseUrl, options.path), {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  let data: T | null = null;
  try {
    data = (await response.json()) as T;
  } catch {
    data = null;
  }

  return { ok: response.ok, status: response.status, data };
}
