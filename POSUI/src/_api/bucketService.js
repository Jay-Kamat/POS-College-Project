import apiClient from './apiClient';

export const bucketService = {
  getBuckets: async () => {
    try {
      const data = await apiClient.get('/api/buckets');
      return Array.isArray(data) ? data : [];
    } catch (e) {
      console.warn('Fallback getting local buckets:', e.message);
      try {
        return JSON.parse(localStorage.getItem('pos_held_buckets') || '[]');
      } catch (err) {
        return [];
      }
    }
  },

  saveBucket: async (bucket) => {
    try {
      const saved = await apiClient.post('/api/buckets', bucket);
      return saved;
    } catch (e) {
      console.warn('Fallback saving local bucket:', e.message);
      return bucket;
    }
  },

  reserveItem: async ({ productId, quantity = 1, labelUnitId = null, labelCode = null, storeId = null }) => {
    const query = storeId ? `?storeId=${encodeURIComponent(storeId)}` : '';
    const res = await apiClient.post(`/api/buckets/reserve${query}`, { productId, quantity, labelUnitId, labelCode });
    return {
      success: res?.success === true || res?.status === 'success',
      status: res?.status || 'success',
      message: res?.message || 'Stock reserved successfully',
      newStock: res?.newStock
    };
  },

  releaseItem: async ({ productId, quantity = 1, labelUnitId = null, labelCode = null, storeId = null }) => {
    const query = storeId ? `?storeId=${encodeURIComponent(storeId)}` : '';
    const res = await apiClient.post(`/api/buckets/release${query}`, { productId, quantity, labelUnitId, labelCode });
    return {
      success: res?.success === true || res?.status === 'success',
      status: res?.status || 'success',
      message: res?.message || 'Stock released successfully',
      newStock: res?.newStock
    };
  },

  releaseAll: async (items = [], storeId = null) => {
    const query = storeId ? `?storeId=${encodeURIComponent(storeId)}` : '';
    const res = await apiClient.post(`/api/buckets/release-all${query}`, { items });
    return {
      success: res?.success === true || res?.status === 'success',
      status: res?.status || 'success',
      message: res?.message || 'Items released successfully'
    };
  },

  deleteBucket: async (id, { revertStock = true } = {}) => {
    try {
      await apiClient.delete(`/api/buckets/${id}?revertStock=${revertStock}`);
      return true;
    } catch (e) {
      console.warn('Fallback deleting local bucket:', e.message);
      return false;
    }
  }
};

export default bucketService;
