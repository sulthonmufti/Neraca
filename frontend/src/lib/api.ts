import axios from 'axios';

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1',
  headers: {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  },
});

export function isNetworkError(error: unknown): boolean {
  if (!navigator.onLine) return true;
  if (axios.isAxiosError(error)) {
    return !error.response && error.code !== 'ERR_CANCELED';
  }
  return false;
}

// Sisipkan Bearer Token dan Idempotency-Key otomatis
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('neraca_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  if (
    config.method?.toLowerCase() === 'post' &&
    config.url?.startsWith('/sales') &&
    config.data &&
    typeof config.data === 'object' &&
    'uuid' in config.data &&
    config.data.uuid &&
    !config.headers['Idempotency-Key']
  ) {
    config.headers['Idempotency-Key'] = String(config.data.uuid);
  }

  return config;
});

// Tangani respons 401 (Unauthenticated)
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      localStorage.removeItem('neraca_token');
      localStorage.removeItem('neraca_user');
      if (window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);