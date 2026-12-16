const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000';

export function apiUrl(path) {
  return `${API_BASE_URL}${path}`;
}

export function clearAuthSession() {
  sessionStorage.removeItem('medvision_token');
  sessionStorage.removeItem('medvision_role');
  sessionStorage.removeItem('medvision_active_portal');
  sessionStorage.removeItem('medvision_authorized_roles');
}

export async function apiFetch(path, options = {}) {
  const headers = new Headers(options.headers || {});
  headers.set('Accept', 'application/json');
  const token = sessionStorage.getItem('medvision_token');

  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(apiUrl(path), { ...options, headers });
  if (response.status === 401) {
    clearAuthSession();
    window.dispatchEvent(new Event('medvision:session-expired'));
  }

  if (!response.ok) {
    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      throw new Error(`Request failed (${response.status}); the server returned an invalid response.`);
    }
    const detail = payload.detail;
    const message = typeof detail === 'string'
      ? detail
      : detail?.message || payload.message || `Request failed (${response.status}).`;
    throw new Error(message);
  }

  return response;
}

export async function apiRequest(path, options = {}) {
  const response = await apiFetch(path, options);
  if (response.status === 204) return null;
  try {
    return await response.json();
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Error('The server returned an invalid response.');
  }
}

export function apiUpload(path, formData, onProgress) {
  const token = sessionStorage.getItem('medvision_token');
  if (!token) return Promise.reject(new Error('Sign in before uploading a patient MRI.'));

  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', apiUrl(path));
    request.setRequestHeader('Accept', 'application/json');
    request.setRequestHeader('Authorization', `Bearer ${token}`);
    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    });
    request.addEventListener('load', () => {
      let payload;
      try {
        payload = JSON.parse(request.responseText);
      } catch (error) {
        if (!(error instanceof SyntaxError)) {
          reject(error);
          return;
        }
        reject(new Error('The server returned an invalid response.'));
        return;
      }

      if (request.status === 401) {
        clearAuthSession();
        window.dispatchEvent(new Event('medvision:session-expired'));
      }
      if (request.status < 200 || request.status >= 300) {
        const detail = payload.detail;
        const error = new Error(
          typeof detail === 'string'
            ? detail
            : detail?.message || payload.message || `Upload failed (${request.status}).`,
        );
        error.analysisId = detail?.analysis_id;
        reject(error);
        return;
      }
      resolve(payload);
    });
    request.addEventListener('error', () => reject(new Error('Unable to connect to the MedVision API.')));
    request.addEventListener('abort', () => reject(new Error('The upload was cancelled.')));
    request.send(formData);
  });
}

export async function downloadFile(path, fallbackName) {
  const response = await apiFetch(path);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fallbackName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
