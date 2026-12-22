export class ApiError extends Error {
  status: number;
  data: any;
  constructor(message: string, status: number, data?: any) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

let inFlight = 0;
const listeners = new Set<(busy: boolean) => void>();

export function subscribeApiBusy(fn: (busy: boolean) => void): () => void {
  listeners.add(fn);
  fn(inFlight > 0);
  return () => listeners.delete(fn);
}

function notifyBusy() {
  const busy = inFlight > 0;
  for (const fn of listeners) fn(busy);
}

export async function apiRequest<T = any>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined),
  };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  inFlight += 1;
  if (inFlight === 1) notifyBusy();

  try {
    const res = await fetch(url, {
      credentials: 'include',
      ...options,
      headers,
    });

    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await res.json() : await res.text();

    if (!res.ok) {
      const message = typeof data === 'object' && data?.error ? data.error : `Lỗi kết nối (${res.status})`;
      throw new ApiError(message, res.status, data);
    }
    return data as T;
  } finally {
    inFlight = Math.max(0, inFlight - 1);
    if (inFlight === 0) notifyBusy();
  }
}

export const api = {
  get: <T = any>(url: string) => apiRequest<T>(url, { method: 'GET' }),
  post: <T = any>(url: string, body?: any) =>
    apiRequest<T>(url, { method: 'POST', body: body !== undefined ? JSON.stringify(body) : undefined }),
  put: <T = any>(url: string, body?: any) =>
    apiRequest<T>(url, { method: 'PUT', body: body !== undefined ? JSON.stringify(body) : undefined }),
  delete: <T = any>(url: string, body?: any) =>
    apiRequest<T>(url, { method: 'DELETE', body: body !== undefined ? JSON.stringify(body) : undefined }),
};
