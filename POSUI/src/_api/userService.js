import apiClient from './apiClient';

export const userService = {
  getUsers: async (page = 1, pageSize = 50) => {
    const params = new URLSearchParams();
    if (page) params.append('page', page);
    if (pageSize) params.append('pageSize', pageSize);

    const data = await apiClient.get(`/api/users?${params.toString()}`);
    return Array.isArray(data) ? data : (data?.data || []);
  },

  getUserStats: async () => {
    return await apiClient.get('/api/users/stats');
  },

  inviteUser: async (userData) => {
    return await apiClient.post('/api/users', userData);
  },

  updateUser: async (userId, userData) => {
    return await apiClient.put(`/api/users/${userId}`, userData);
  },

  updateUserRole: async (userId, role) => {
    return await apiClient.put(`/api/users/${userId}/role`, { role });
  },

  deleteUser: async (userId) => {
    await apiClient.delete(`/api/users/${userId}`);
    return true;
  },

  getPermissionsMatrix: async () => {
    const data = await apiClient.get('/api/users/permissions-matrix');
    if (Array.isArray(data)) {
      const parsePerm = (val, fallback) => typeof val === 'string' ? JSON.parse(val) : (val || fallback);
      return data.map(row => ({
        module: row.module || row.Module,
        admin: parsePerm(row.admin, { view: true, create: true, edit: true, delete: true, export: true }),
        storeManager: parsePerm(row.manager || row.storeManager, { view: true, create: true, edit: true, delete: false, export: true }),
        cashier: parsePerm(row.cashier, { view: false, create: false, edit: false, delete: false, export: false }),
        inventory: parsePerm(row.inventory, { view: false, create: false, edit: false, delete: false, export: false })
      }));
    }
    return [];
  },

  savePermissionsMatrix: async (matrix) => {
    const payload = Array.isArray(matrix)
      ? matrix.map(row => ({
          Module: row.module || row.Module,
          Admin: row.admin,
          Manager: row.storeManager || row.manager,
          Cashier: row.cashier,
          Inventory: row.inventory
        }))
      : matrix;
    return await apiClient.post('/api/users/permissions-matrix/bulk', payload);
  },

  updatePermission: async (moduleOrIndex, roleKey, actionKey, value) => {
    const payload = typeof moduleOrIndex === 'number'
      ? { moduleIndex: moduleOrIndex, role: roleKey, roleKey, action: actionKey, actionKey, value }
      : { module: moduleOrIndex, role: roleKey, action: actionKey, value };
    return await apiClient.put('/api/users/permissions-matrix', payload);
  }
};

export default userService;
