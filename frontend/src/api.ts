/* Shared API + auth helpers. Backend base defaults to same-origin (vite proxy) or :8000. */
export const API_BASE = "";

export interface Session {
  token: string;
  username: string;
  roles: string[];
}

const KEY = "airgap.session";

export function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

export function saveSession(s: Session) {
  localStorage.setItem(KEY, JSON.stringify(s));
}

export function clearSession() {
  localStorage.removeItem(KEY);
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

export async function api(
  path: string,
  sess: Session | null,
  init: RequestInit = {},
): Promise<Response> {
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined),
  };
  if (sess) headers["Authorization"] = `Bearer ${sess.token}`;
  return fetch(`${API_BASE}${path}`, { ...init, headers });
}

export async function apiJson<T>(
  path: string,
  sess: Session,
  init: RequestInit = {},
): Promise<T> {
  const res = await api(path, sess, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init.headers as Record<string, string> | undefined) },
  });
  if (res.status === 401) {
    clearSession();
    window.location.reload();
    throw new Error("session expired");
  }
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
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
