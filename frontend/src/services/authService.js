import api, { tokenStorage } from './api';

export const authService = {
  async signup({ name, email, password }) {
    const { data } = await api.post('/auth/signup', { name, email, password });
    tokenStorage.setTokens({
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
    });
    return data.user;
  },

  async login({ email, password }) {
    const { data } = await api.post('/auth/login', { email, password });
    tokenStorage.setTokens({
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
    });
    return data.user;
  },

  async logout() {
    const refreshToken = tokenStorage.getRefreshToken();
    try {
      await api.post('/auth/logout', { refreshToken });
    } finally {
      tokenStorage.clear();
    }
  },

  async getProfile() {
    const { data } = await api.get('/auth/profile');
    return data.user;
  },
};
