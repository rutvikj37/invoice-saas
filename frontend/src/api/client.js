const API_BASE = '/api';

export function getToken() {
  return localStorage.getItem('techx_token');
}

export function setToken(token) {
  if (token) localStorage.setItem('techx_token', token);
  else localStorage.removeItem('techx_token');
}

export async function apiRequest(path, { method = 'GET', body, isFormData = false, rawText = false } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (!isFormData) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body ? (isFormData ? body : JSON.stringify(body)) : undefined,
  });

  const contentType = res.headers.get('content-type') || '';
  if (rawText || contentType.includes('text/csv') || contentType.includes('xml')) {
    if (!res.ok) throw new Error('Export failed');
    return res.text();
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}
