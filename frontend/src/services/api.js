import axios from 'axios';

const api = axios.create({
  baseURL: process.env.REACT_APP_API_URL || 'http://localhost:5000/api',
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 15000 // 15-second timeout to prevent hung requests
});

// Automatically inject JWT token from localStorage and allow multipart boundary for FormData
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    if (typeof FormData !== 'undefined' && config.data instanceof FormData && config.headers) {
      delete config.headers['Content-Type'];
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Unified error response handler with secure session expiry handling
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response && error.response.status === 401) {
      // Do not wipe active session on password verification prompts or unauthenticated login/reactivation checks
      const isLoginRequest = error.config?.url?.includes('/auth/login');
      const isReactivateRequest = error.config?.url?.includes('/auth/reactivate-account');
      const isIncorrectDeletePassword =
        error.config?.url?.includes('/auth/account') &&
        error.response?.data?.message === 'Current password is incorrect';
      const isIncorrectArchivePassword =
        error.config?.url?.includes('/auth/archive-account') &&
        error.response?.data?.message === 'Current password is incorrect';

      if (
        !isLoginRequest &&
        !isReactivateRequest &&
        !isIncorrectDeletePassword &&
        !isIncorrectArchivePassword
      ) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        localStorage.removeItem('selectedPatientProfileId');
        // Notify application components of session termination
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('auth:expired'));
        }
      }
    }
    return Promise.reject(error);
  }
);

export default api;
