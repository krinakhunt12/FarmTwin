import axios from 'axios';
import { hadSession, useAuthStore } from '../stores/authStore';
import { toast } from '../stores/toastStore';

const API_BASE = import.meta.env.VITE_API_URL || '/api/v1';

export const api = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().accessToken;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

let refreshing: Promise<string | null> | null = null;

/** One refresh at a time: parallel rotation would look like token reuse to the server. */
export function refreshSession(): Promise<string | null> {
  refreshing ??= axios
    .post(`${API_BASE}/auth/refresh`, {}, { withCredentials: true })
    .then((res) => {
      const { user, accessToken } = res.data.data;
      useAuthStore.getState().setSession(user, accessToken);
      return accessToken as string;
    })
    .catch((err) => {
      // Only a rejected token ends the session; a lost connection or server outage does not.
      const status = axios.isAxiosError(err) ? err.response?.status : undefined;
      if (status === 401 || status === 403) useAuthStore.getState().clearSession();
      else useAuthStore.getState().setReady();
      return null;
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export function restoreSession(): void {
  if (hadSession()) void refreshSession();
  else useAuthStore.getState().setReady();
}

export function getErrorMessage(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (axios.isAxiosError(err)) {
    const body = err.response?.data as { error?: { message?: string; details?: Array<{ path: string; message: string }> } } | undefined;
    const detail = body?.error?.details?.[0];
    if (detail) return `${detail.path}: ${detail.message}`;
    return body?.error?.message || err.message || fallback;
  }
  return err instanceof Error ? err.message : fallback;
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;
    const url = String(original?.url);
    if (error.response?.status === 401 && !original._retry && !url.includes('/auth/')) {
      original._retry = true;
      const token = await refreshSession();
      if (token) return api(original);
    }
    // Failed actions are always shown; failed reads are reported by the query cache.
    if (original?.method !== 'get' && !url.includes('/auth/')) toast('danger', getErrorMessage(error));
    return Promise.reject(error);
  }
);

export async function downloadBlob(url: string, filename: string): Promise<void> {
  const resp = await api.get(url, { responseType: 'blob' });
  const blobUrl = window.URL.createObjectURL(new Blob([resp.data]));
  const link = document.createElement('a');
  link.href = blobUrl;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(blobUrl);
}
