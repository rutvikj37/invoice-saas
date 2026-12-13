const API_BASE = '/api';
const COMPANY_KEY = 'techx_company_id';

export function getToken() {
  return localStorage.getItem('techx_token');
}

export function setToken(token) {
  if (token) localStorage.setItem('techx_token', token);
  else localStorage.removeItem('techx_token');
}

/** The active company for multi-company accounts (sent as X-Company-Id). */
export function getActiveCompanyId() {
  return localStorage.getItem(COMPANY_KEY);
}

export function setActiveCompanyId(id) {
  if (id) localStorage.setItem(COMPANY_KEY, String(id));
  else localStorage.removeItem(COMPANY_KEY);
}

/**
 * The active branch inside the active company (sent as X-Branch-Id).
 * 'all' (or nothing) means every branch: lists show all, new documents go to the head office.
 */
function branchKey() {
  return `techx_branch_${getActiveCompanyId() || 'default'}`;
}

export function getActiveBranchId() {
  return localStorage.getItem(branchKey()) || 'all';
}

export function setActiveBranchId(id) {
  if (id && id !== 'all') localStorage.setItem(branchKey(), String(id));
  else localStorage.removeItem(branchKey());
}

function authHeaders(extra = {}) {
  const headers = { ...extra };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const companyId = getActiveCompanyId();
  if (companyId) headers['X-Company-Id'] = companyId;
  const branchId = getActiveBranchId();
  if (branchId && branchId !== 'all') headers['X-Branch-Id'] = branchId;
  return headers;
}

export async function apiRequest(path, { method = 'GET', body, isFormData = false, rawText = false } = {}) {
  const headers = authHeaders(isFormData ? {} : { 'Content-Type': 'application/json' });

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

/** Fetches an authenticated binary (PDF, attachment) as a Blob. */
export async function apiBlob(path) {
  const res = await fetch(`${API_BASE}${path}`, { headers: authHeaders() });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Download failed (${res.status})`);
  }
  return res.blob();
}

/** Opens an authenticated file in a new tab, or saves it when `fileName` is given. */
export async function openBlob(path, fileName = null) {
  const blob = await apiBlob(path);
  const url = URL.createObjectURL(blob);
  if (fileName) {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } else {
    window.open(url, '_blank', 'noopener');
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function downloadText(text, fileName, type = 'text/csv;charset=utf-8;') {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}
