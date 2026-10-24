import apiClient from './apiClient';

export const labelService = {
  /**
   * Look up serialized label unit by unique code (e.g. 200100008401-B0007-001)
   * Returns: { status: 'success', data: { id, code, status, product, batch } }
   * If sold/void/returned, backend returns HTTP 400 with status='error' and isSold/isVoid flags
   */
  getLabelByCode: async (code, storeId = null) => {
    if (!code) return null;
    const clean = encodeURIComponent(String(code).trim());
    const params = storeId ? `?storeId=${encodeURIComponent(storeId)}` : '';
    return await apiClient.get(`/api/labels/${clean}${params}`);
  },

  /**
   * Retrieve paginated list of serialized label units for a GRN docket, batch, or product
   */
  getLabels: async ({
    storeId = null,
    grnId = null,
    batchId = null,
    productId = null,
    status = null,
    search = null,
    page = 1,
    pageSize = 100
  } = {}) => {
    const params = new URLSearchParams();
    if (storeId) params.append('storeId', storeId);
    if (grnId) params.append('grnId', grnId);
    if (batchId) params.append('batchId', batchId);
    if (productId) params.append('productId', productId);
    if (status) params.append('status', status);
    if (search) params.append('search', search);
    params.append('page', page);
    params.append('pageSize', pageSize);

    const res = await apiClient.get(`/api/labels?${params.toString()}`);
    return res;
  }
};

export default labelService;
