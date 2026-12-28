/**
 * Gestão Anarosa — cliente das Edge Functions admin-*.
 *
 * Envia sempre `Authorization: Bearer <access_token da sessão>` — a
 * sessão do usuário, nunca um segredo. 401 aqui significa sessão
 * ausente/expirada OU usuário fora da allowlist store_admins; em
 * qualquer um dos dois casos o app trata como "sessão expirada" e
 * volta para a tela de login (não tenta adivinhar qual dos dois foi).
 */
(function () {
  'use strict';

  const cfg = window.ANAROSA_CONFIG || {};
  const baseUrl = cfg.functionsBaseUrl || (cfg.supabaseUrl ? `${cfg.supabaseUrl.replace(/\/+$/, '')}/functions/v1` : '');

  class GestaoApiError extends Error {
    constructor(message, status, payload) {
      super(message);
      this.name = 'GestaoApiError';
      this.status = status;
      this.payload = payload;
    }
  }

  async function call(path, { params, method, body, timeoutMs = 30000 } = {}) {
    if (!baseUrl) throw new GestaoApiError('Backend não configurado (js/config.js).', 0, null);
    const session = await window.GestaoAuth.getSession();
    if (!session) throw new GestaoApiError('Sessão administrativa ausente.', 401, null);

    const url = new URL(`${baseUrl}/${path}`);
    for (const [key, value] of Object.entries(params || {})) {
      if (value != null && value !== '') url.searchParams.set(key, String(value));
    }

    const headers = { Accept: 'application/json', Authorization: `Bearer ${session.access_token}` };
    if (cfg.supabaseAnonKey) headers.apikey = cfg.supabaseAnonKey;
    if (body !== undefined && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';

    let res;
    try {
      res = await fetch(url.toString(), {
        signal: AbortSignal.timeout(timeoutMs),
        method: method || (body !== undefined ? 'POST' : 'GET'),
        headers,
        ...(body !== undefined ? { body: body instanceof FormData ? body : JSON.stringify(body) } : {}),
      });
    } catch (err) {
      throw new GestaoApiError('Falha de rede ao contatar o painel.', 0, null);
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new GestaoApiError(json.message || `HTTP ${res.status}`, res.status, json);
    }
    return json;
  }

  window.GestaoApi = {
    GestaoApiError,
    securityHistory:()=>call('admin-security-history'),
    getProductDetail:(id)=>call('admin-product-detail',{params:{id}}),
    getUnitCost:(id)=>call('admin-product-detail',{params:{id,costOnly:1}}),
    saveUnitCost:(body)=>call('admin-product-update',{body:{...body,action:'unit_cost'}}),
    stockHistory:(id)=>call('admin-stock-history',{params:{id}}),
    getDashboardSummary: () => call('admin-dashboard-summary'),
    listOrders: (params) => call('admin-orders', { params }),
    getOrder: (id) => call('admin-orders', { params: { id } }),
    listProducts: (params) => call('admin-products', { params }),
    listMarketplaceListings: () => call('admin-marketplace-listings'),
    metaAdsStatus: () => call('admin-meta-ads', { params: { action: 'status' } }),
    metaAdsList: () => call('admin-meta-ads', { params: { action: 'list' } }),
    metaAdsAdsets: () => call('admin-meta-ads', { params: { action: 'adsets' } }),
    metaAdsAction: (body) => call('admin-meta-ads', { body }),

    linkMarketplaceListing: (body) => call('admin-marketplace-listings', {method:'POST',body:{...body,action:'link'}}),
    inspectMarketplaceChannels: () => call('admin-marketplace-channels'),
    saveMarketplaceListing: (body) => call('admin-marketplace-listings', { body }),
    listCustomers: (params) => call('admin-customers', { params }),
    crmPage: (params) => call('admin-crm', {params,timeoutMs:45000}),
    marketingList: (params) => call('admin-marketing', {params}),
    marketingAction: (body) => call('admin-marketing', {body}),
    restockList: (params) => call('admin-restock',{params}),
    restockAction: (body) => call('admin-restock',{body}),
    commercialDashboard: (params) => call('admin-commercial-dashboard',{params}),
    recoveryList: (params) => call('admin-cart-recovery',{params}),
    recoveryAction: (body) => call('admin-cart-recovery',{body}),
    vipList: (params) => call('admin-vip-club', {params}),
    vipAction: (body) => call('admin-vip-club', {body}),
    vipGroupProbe: () => call('vip-group-publisher',{body:{action:'probe'},timeoutMs:30000}),
    vipGroupHistory: () => call('vip-group-publisher',{body:{action:'history'},timeoutMs:30000}),
    vipGroupPost: (body) => call('vip-group-publisher',{body,timeoutMs:120000}),
    vipPrivatePlan: () => call('vip-campaign-media'),
    vipPrivateSend: (body) => call('vip-campaign-media',{body,timeoutMs:120000}),
    getIntegrationStatus: () => call('admin-integration-status'),
    getCatalogAudit: () => call('admin-catalog-audit'),
    reconnectBling: () => call('admin-bling-reconnect', { method: 'POST' }),
    mercadoLivreControl: (action, args = {}) => call('mercadolivre-oauth-callback', { method:'POST', body: { action, ...args }, timeoutMs: ['validate_listing','publish_listing','batch_prepare','batch_apply'].includes(action)?110000:30000 }),
    createProduct: (body) => call('admin-product-create', { body }),
    uploadProductImage: (file) => { const body = new FormData(); body.append('photo', file); return call('admin-product-image-upload', { body }); },
    uploadProductVideo: (file) => { const body = new FormData(); body.append('video', file); return call('admin-product-video-upload', { body, timeoutMs: 120000 }); },
    updateProduct: (body) => call('admin-product-update', { body }),
    saveProductMerchandising: (body) => call('admin-product-merchandising', { body }),
    changeProductSituation: (body) => call('admin-product-situacao', { body }),
    deleteProduct: (body) => call('admin-product-delete', { body }),
    adjustStock: (body) => call('admin-stock-adjust', { body }),
    listDeposits: () => call('admin-deposits'),
    createCategory: (body) => call('admin-categories', { body, timeoutMs: 60000 }),
    listCategories: (refresh = false) => call('admin-categories', { params: refresh ? { refresh: 1 } : {} }),
  };
})();
