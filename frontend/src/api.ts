/* Shared API + auth helpers. Backend base defaults to same-origin (vite proxy) or :8000. */
export const API_BASE = "";

export interface Session {
  token: string;
  username: string;
  roles: string[];
  exp?: number; // JWT exp claim (seconds)
}

const KEY = "airgap.session"; // non-secret fields only (username, roles)

export function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

export function saveSession(s: Omit<Session, "token">) {
  localStorage.setItem(KEY, JSON.stringify(s));
}

export function clearSession() {
  localStorage.removeItem(KEY);
}

/** In-memory access token (never written to localStorage). */
let accessToken: string | null = null;
let refreshPromise: Promise<Response | null> | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null) {
  accessToken = token;
}

/** Decode roles from JWT payload without verifying (server verifies). */
export function rolesFromToken(token: string): string[] {
  try {
    const payload = JSON.parse(atob(token.split(".")[1]));
    return Array.isArray(payload.roles) ? payload.roles : [];
  } catch {
    return [];
  }
}

export function tokenExp(token: string): number | null {
  try {
    const payload = JSON.parse(atob(token.split(".")[1]));
    return typeof payload.exp === "number" ? payload.exp : null;
  } catch {
    return null;
  }
}

async function doRefresh(): Promise<Response | null> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: "POST",
      headers: { "X-Requested-With": "XMLHttpRequest" },
      credentials: "include",
      signal: ctrl.signal,
    });
    clearTimeout(t);
    return res;
  } catch {
    return null;
  }
}

/** Single-flight refresh: parallel callers share one promise. */
async function refreshOnce(): Promise<Response | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = doRefresh();
  const res = await refreshPromise;
  refreshPromise = null;
  return res;
}

export async function restoreSession(): Promise<Session | null> {
  const res = await refreshOnce();
  if (!res || !res.ok) {
    setAccessToken(null);
    clearSession();
    return null;
  }
  const j = (await res.json()) as { access_token: string; username?: string; roles?: string[] };
  const token = j.access_token;
  setAccessToken(token);
  const sess: Session = {
    token,
    username: j.username ?? "",
    roles: j.roles ?? rolesFromToken(token),
    exp: tokenExp(token) ?? undefined,
  };
  saveSession({ username: sess.username, roles: sess.roles });
  return sess;
}

export async function api(
  path: string,
  sess: Session | null,
  init: RequestInit = {},
): Promise<Response> {
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined),
  };
  const token = accessToken ?? sess?.token;
  if (token) headers["Authorization"] = `Bearer ${token}`;
  if (init.body) headers["Content-Type"] = "application/json";
  return fetch(`${API_BASE}${path}`, { ...init, credentials: "include", headers });
}

export async function apiJson<T>(
  path: string,
  sess: Session,
  init: RequestInit = {},
): Promise<T> {
  let res = await api(path, sess, init);
  if (res.status === 401) {
    const refreshed = await refreshOnce();
    if (!refreshed || !refreshed.ok) {
      clearSession();
      setAccessToken(null);
      throw new Error("session expired");
    }
    const j = (await refreshed.json()) as { access_token: string };
    const token = j.access_token;
    setAccessToken(token);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`,
      ...(init.headers as Record<string, string> | undefined),
    };
    res = await fetch(`${API_BASE}${path}`, {
      ...init, credentials: "include", headers,
    });
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    return res.json() as Promise<T>;
  }
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

/** Before starting an SSE/streaming request, refresh if token expires within 60s. */
export async function ensureFresh(sess: Session): Promise<Session> {
  if (accessToken) {
    const exp = tokenExp(accessToken);
    if (exp && exp - Date.now() / 1000 < 60) {
      const refreshed = await refreshOnce();
      if (refreshed && refreshed.ok) {
        const j = (await refreshed.json()) as { access_token: string };
        setAccessToken(j.access_token);
        sess = { ...sess, token: j.access_token, exp: tokenExp(j.access_token) ?? undefined };
      }
    }
  } else if (sess.token) {
    setAccessToken(sess.token);
  }
  return sess;
}

export async function logout(): Promise<void> {
  try {
    await fetch(`${API_BASE}/auth/logout`, {
      method: "POST",
      headers: { "X-Requested-With": "XMLHttpRequest" },
      credentials: "include",
    });
  } catch { /* ignore */ }
  setAccessToken(null);
  clearSession();
}

/** Read an SSE event-stream into discrete {event} payloads. */
export async function* sseEvents(res: Response): AsyncGenerator<string> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const parts = buf.split("\n\n");
    buf = parts.pop() ?? "";
    for (const p of parts) {
      if (!p.startsWith("data: ")) continue;
      yield p.slice(6).trim();
    }
  }
}
