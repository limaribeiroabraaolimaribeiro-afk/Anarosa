/**
 * Gestão Anarosa — app principal (/gestao/index.html).
 * Sem framework: DOM puro, roteamento por hash, mesmo espírito do
 * resto do site. Todo texto vindo de dados (nome/telefone de cliente,
 * nome de produto etc.) passa por escapeHtml() antes de ir para o DOM
 * — esses campos vêm do checkout público, então são entrada não
 * confiável.
 */
(function () {
  'use strict';

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function escapeHtml(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  function fmtMoney(v) {
    return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('pt-BR');
  }

  const toastEl = $('[data-toast]');
  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('is-visible');
    setTimeout(() => toastEl.classList.remove('is-visible'), 2600);
  }

  async function operationIdentity(scope,payload){
    const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(payload))))).map(b=>b.toString(16).padStart(2,'0')).join('');
    const session=await window.GestaoAuth.getSession();
    const storageKey=`anarosa_admin_intent:${session?.user?.id||'session'}:${scope}`;
    let saved;try{saved=JSON.parse(sessionStorage.getItem(storageKey));}catch{}
    if(!saved||saved.fingerprint!==fingerprint){saved={fingerprint,key:crypto.randomUUID()};try{sessionStorage.setItem(storageKey,JSON.stringify(saved));}catch{}}
    return {key:saved.key,clear:()=>{try{sessionStorage.removeItem(storageKey);}catch{}}};
  }

  /**
   * Traduz um erro da API para uma mensagem amigável (FASE A / A6) —
   * nunca mostra nome de operação técnica ("products.update"), código
   * HTTP cru ou texto vindo direto do Bling. O detalhe técnico vai
   * SEMPRE para o console (sanitizado — a API nunca devolve segredo em
   * mensagem de erro), nunca para a tela.
   */
  function friendlyErrorMessage(err, fallback) {
    console.error('[Gestao]', err);
    if (err?.name === 'ProductEditorValidationError') return err.message;
    if (err && err.name === 'GestaoApiError') {
      if (err.status === 400 && err.payload && err.payload.error === 'validation_error') {
        const fieldErrors = err.payload.details && Array.isArray(err.payload.details.errors)
          ? err.payload.details.errors
          : null;
        if (fieldErrors && fieldErrors.length) return fieldErrors.join(' ');
        if (typeof err.payload.message === 'string' && err.payload.message) return err.payload.message;
      }
      if (err.status === 404) return 'Não encontrado — pode já ter sido alterado. Atualize a lista e tente de novo.';
      if (err.status === 401 || err.status === 403) return 'Sessão expirada ou sem permissão. Faça login novamente.';
      if (err.status === 429) return 'Muitas tentativas em seguida. Aguarde um instante e tente de novo.';
      if (err.status === 0) return 'Falha de conexão. Verifique sua internet e tente novamente.';
    }
    return fallback;
  }

  // ---------------------------------------------------------------
  // Estados (loading / vazio / erro) — reutilizado por toda tela
  // ---------------------------------------------------------------
  function renderState(page, kind, message) {
    const el = $(`[data-state="${page}"]`);
    if (!el) return;
    if (!kind) { el.innerHTML = ''; el.hidden = true; return; }
    el.hidden = false;
    const labels = {
      loading: `<div class="gestao-state-box is-loading">Carregando…</div>`,
      empty: `<div class="gestao-state-box is-empty">${escapeHtml(message || 'Nada encontrado.')}</div>`,
      error: `<div class="gestao-state-box is-error">${escapeHtml(message || 'Não foi possível carregar. Tente novamente.')}</div>`,
    };
    el.innerHTML = labels[kind] || '';
  }

  // ---------------------------------------------------------------
  // Sessão / login
  // ---------------------------------------------------------------
  const loginView = $('[data-view="login"]');
  const appView = $('[data-view="app"]');
  const loginForm = $('[data-login-form]');
  const loginError = $('[data-login-error]');
  const recoveryForm = $('[data-recovery-form]');
  const recoveryMessage = $('[data-recovery-message]');
  const sessionBanner = $('[data-session-banner]');

  // Lock the UI as well as the server's request-based session limits.
  let lastPanelInteraction=Date.now(),panelLockInProgress=false;
  for(const type of ['pointerdown','keydown','touchstart'])document.addEventListener(type,()=>{if(!appView.hidden)lastPanelInteraction=Date.now();},{passive:true});
  async function lockInactivePanel(){
    if(appView.hidden||panelLockInProgress||Date.now()-lastPanelInteraction<30*60*1000)return;
    panelLockInProgress=true;
    showLogin('Sessão encerrada por inatividade. Entre novamente.');
    try{await window.GestaoAuth.signOut();}catch{ /* server-side session rules remain in force */ }
    finally{panelLockInProgress=false;}
  }
  setInterval(lockInactivePanel,15000);
  document.addEventListener('visibilitychange',lockInactivePanel);
  let pendingFactor=null,securityEpoch=0;
  const mfaLogin=$('[data-mfa-login]');
  function needsMfa(m){return m.current!=='aal2'&&(m.next==='aal2'||m.factors.length>0);}
  function clearEnrollment(){
    pendingFactor=null;
    $('[data-mfa-enrollment]').reset();$('[data-mfa-enrollment]').hidden=true;
    $('[data-mfa-qr]').removeAttribute('src');$('[data-mfa-secret]').textContent='';
    $('[data-mfa-current-password]').value='';
  }
  function leaveSecurity(){
    securityEpoch++;
    const factor=pendingFactor;
    clearEnrollment();$('[data-mfa-start]').hidden=true;
    $('[data-security-message]').hidden=true;
    $('[data-security-history]').replaceChildren();
    const settings=$('[data-page="configuracoes"]');
    settings.querySelectorAll('details[open]').forEach(d=>{d.open=false;});
    $('[data-password-change-form]').reset();
    $('[data-password-feedback]').hidden=true;
    $('[data-settings-email]').textContent='—';
    $('[data-settings-email-mask]').textContent='—';
    if(factor&&!factor.busy)window.GestaoAuth.cancelMfa(factor.id).catch(()=>{});
  }
  async function authorizePanel(){
    const state=await window.GestaoAuth.mfaState();
    if(needsMfa(state)){
      if(!state.factors.length)throw Error('Autenticador não compatível.');
      appView.hidden=true;loginView.hidden=false;loginForm.reset();loginForm.hidden=true;recoveryForm.hidden=true;mfaLogin.hidden=false;
      const select=$('[data-mfa-factor]');select.replaceChildren();
      for(const f of state.factors){const o=document.createElement('option');o.value=f.id;o.textContent=f.friendly_name||'Aplicativo autenticador';select.append(o);}
      $('[data-mfa-code]').value='';$('[data-mfa-error]').hidden=true;$('[data-mfa-code]').focus();return false;
    }
    await window.GestaoApi.getDashboardSummary();
    mfaLogin.hidden=true;return true;
  }
  mfaLogin.addEventListener('submit',async e=>{
    e.preventDefault();const b=$('[data-mfa-submit]'),err=$('[data-mfa-error]');if(b.disabled)return;
    b.disabled=true;err.hidden=true;
    try{
      await window.GestaoAuth.verifyMfa($('[data-mfa-factor]').value,$('[data-mfa-code]').value.trim());
      if(await authorizePanel()){mfaLogin.reset();showApp();startApp();}
    }catch{err.textContent='Não foi possível confirmar o acesso. Confira o código e tente novamente.';err.hidden=false;}
    finally{b.disabled=false;}
  });
  $('[data-mfa-back]').addEventListener('click',async()=>{try{await window.GestaoAuth.signOut();}finally{showLogin();}});
  function securityMessage(message,error=false){const el=$('[data-security-message]');el.textContent=message;el.dataset.kind=error?'error':'success';el.hidden=false;}
  async function loadSecurity(){
    const epoch=++securityEpoch,status=$('[data-mfa-status]'),start=$('[data-mfa-start]'),revoke=$('[data-security-revoke]'),history=$('[data-security-history]');
    const active=()=>epoch===securityEpoch&&!appView.hidden&&currentPage()==='configuracoes';
    status.textContent='Consultando…';start.hidden=true;revoke.disabled=true;history.textContent='Consultando…';
    const [m,h]=await Promise.allSettled([window.GestaoAuth.mfaState(),window.GestaoApi.securityHistory()]);
    if(!active())return;
    if(m.status==='fulfilled'){
      const enabled=m.value.factors.length>0||m.value.next==='aal2';
      status.textContent=enabled?'Ativada':'Não configurada';status.dataset.enabled=String(enabled);
      $('[data-mfa-description]').textContent=enabled?'Seu acesso requer um código temporário. Se perder o autenticador, procure o responsável pela conta.':'Use um aplicativo autenticador para proteger o acesso.';
      start.hidden=enabled||Boolean(pendingFactor);revoke.disabled=false;
    }else status.textContent='Indisponível';
    if(h.status!=='fulfilled'||!Array.isArray(h.value.events)){history.textContent='Não foi possível consultar o histórico.';return;}
    history.replaceChildren();
    const labels={session_started:'Acesso autorizado',revoked:'Sessão revogada ou inexistente',idle:'Sessão expirada por inatividade',max_age:'Sessão expirada pelo limite de tempo',mfa_required:'Segundo fator necessário'};
    if(!h.value.events.length){history.textContent='Nenhum acesso registrado.';return;}
    const list=document.createElement('ul');list.className='security-history-list';
    for(const event of h.value.events){const row=document.createElement('li'),title=document.createElement('strong'),time=document.createElement('small');title.textContent=labels[event.event]||'Evento de segurança';time.textContent=fmtDate(event.occurred_at);row.append(title,time);list.append(row);}history.append(list);
  }
  $('[data-mfa-start]').addEventListener('submit',async e=>{
    e.preventDefault();const form=e.currentTarget,b=$('[data-mfa-start-submit]'),input=$('[data-mfa-current-password]'),password=input.value,epoch=securityEpoch;
    if(b.disabled||pendingFactor)return;
    if(!password)return securityMessage('Informe sua senha atual.',true);
    input.value='';b.disabled=true;
    try{
      const d=await window.GestaoAuth.enrollMfa(password);
      if(epoch!==securityEpoch||currentPage()!=='configuracoes'||appView.hidden){await window.GestaoAuth.cancelMfa(d.id);return;}
      const qr=d?.totp?.qr_code;
      if(typeof qr!=='string'||!/^data:image\/svg\+xml[;,]/i.test(qr)||typeof d.totp.secret!=='string'){await window.GestaoAuth.cancelMfa(d.id);throw Error('QR inválido');}
      pendingFactor={id:d.id,busy:false};
      $('[data-mfa-qr]').src=qr;$('[data-mfa-secret]').textContent=d.totp.secret;
      $('[data-mfa-enrollment]').hidden=false;form.hidden=true;$('[data-security-message]').hidden=true;
    }catch(err){if(epoch===securityEpoch)securityMessage(err?.message==='A senha atual está incorreta.'?err.message:'Não foi possível iniciar a configuração do autenticador.',true);}
    finally{b.disabled=false;}
  });
  $('[data-mfa-enrollment]').addEventListener('submit',async e=>{
    e.preventDefault();const f=pendingFactor,b=$('[data-mfa-enroll-submit]'),cancel=$('[data-mfa-enroll-cancel]');
    if(!f||f.busy)return;f.busy=true;b.disabled=true;cancel.disabled=true;
    try{
      await window.GestaoAuth.verifyMfa(f.id,$('[data-mfa-enroll-code]').value.trim());
      if(pendingFactor===f){clearEnrollment();securityMessage('Autenticador ativado.');await loadSecurity();}
    }catch{if(pendingFactor===f)securityMessage('Não foi possível validar o código. Confira e tente novamente.',true);}
    finally{f.busy=false;b.disabled=false;cancel.disabled=false;}
  });
  $('[data-mfa-enroll-cancel]').addEventListener('click',async()=>{
    const f=pendingFactor;if(!f||f.busy)return;f.busy=true;
    try{await window.GestaoAuth.cancelMfa(f.id);if(pendingFactor===f){clearEnrollment();await loadSecurity();}}
    catch{if(pendingFactor===f)securityMessage('Não foi possível cancelar. Tente novamente.',true);}
    finally{f.busy=false;}
  });
  $('[data-security-revoke]').addEventListener('click',async()=>{
    if(!confirm('Encerrar as outras sessões? Isso pode desconectar o MCP desta conta.'))return;
    try{await window.GestaoAuth.revokeOtherSessions();securityMessage('Outras sessões encerradas.');await loadSecurity();}
    catch{securityMessage('Não foi possível encerrar as outras sessões.',true);}
  });
  $('[data-security-refresh]').addEventListener('click',()=>loadSecurity());

  function showLogin(message) {
    appView.hidden = true;
    mfaLogin.hidden=true;mfaLogin.reset();leaveSecurity();
    for(const name of ['order','product','stock']){
      const drawer=$('[data-'+name+'-drawer]'),overlay=$('[data-'+name+'-drawer-overlay]');
      if(drawer)drawer.hidden=true;if(overlay)overlay.hidden=true;
    }
    document.body.classList.remove('product-editor-open');
    loginForm.password.value = '';
    window.AnarosaPassword?.hide(loginForm);
    loginView.hidden = false;
    loginForm.hidden = false;
    recoveryForm.hidden = true;
    if (message) {
      loginError.textContent = message;
      loginError.hidden = false;
    } else {
      loginError.hidden = true;
      loginError.textContent = '';
    }
  }

  function showApp() {
    lastPanelInteraction=Date.now();
    loginView.hidden = true;
    appView.hidden = false;
  }

  async function handleSessionExpired(context) {
    showLogin('Sessão expirada. Faça login novamente.');
    try{await window.GestaoAuth.signOut();}catch{/* keep UI locked if network fails */}
    showLogin('Sessão expirada. Faça login novamente.');
    console.warn(`[Gestao] sessão expirada em ${context}`);
  }

  loginForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submitBtn = $('[data-login-submit]');
    loginError.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Entrando…';

    const email = loginForm.email.value.trim();
    const password = loginForm.password.value;
    if (!email || !loginForm.email.checkValidity() || !password) {
      loginError.textContent = !email || !loginForm.email.checkValidity() ? 'Informe um e-mail válido.' : 'Informe sua senha.';
      loginError.hidden = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Entrar';
      return;
    }

    let passwordAccepted = false;
    try {
      await window.GestaoAuth.signIn(email, password);
      passwordAccepted = true;
      // Um login válido no Supabase Auth não basta: a Edge Function
      // verifica separadamente a permissão em store_admins.
      if(!await authorizePanel())return;
      loginForm.reset();
      showApp();
      startApp();
    } catch (err) {
      // Nunca dizer "senha inválida" quando a autenticação já passou
      // e o problema foi a autorização ou a conexão com o dashboard.
      let message;
      if (passwordAccepted) {
        if (err?.status === 401 || err?.status === 403) {
          message = 'Senha aceita, mas esta conta não tem acesso ao painel. Verifique a permissão administrativa.';
        } else {
          message = 'Senha aceita, mas não foi possível abrir o painel. Verifique sua conexão e tente novamente.';
        }
      } else if (err?.code === 'invalid_credentials' || err?.status === 400) {
        message = 'E-mail ou senha inválidos.';
      } else if (err?.status === 429 || err?.code === 'over_request_rate_limit') {
        message = 'Muitas tentativas de login. Aguarde alguns minutos e tente novamente.';
      } else {
        message = 'Não foi possível contatar o serviço de login. Verifique a conexão e tente novamente.';
      }
      try {
        await window.GestaoAuth.signOut();
      } catch (_) {
        // Não substituir o diagnóstico original por erro no logout.
      }
      loginError.textContent = message;
      loginError.hidden = false;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Entrar';
    }
  });

  // Recuperação de senha sem mostrar se o e-mail existe no Supabase Auth.
  $('[data-forgot-password]')?.addEventListener('click', () => {
    recoveryForm.email.value = loginForm.email.value.trim();
    recoveryMessage.hidden = true;
    recoveryMessage.textContent = '';
    loginForm.hidden = true;
    recoveryForm.hidden = false;
    recoveryForm.email.focus();
  });

  $('[data-back-to-login]')?.addEventListener('click', () => showLogin());

  recoveryForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = recoveryForm.email.value.trim();
    const submit = $('[data-recovery-submit]');
    const feedback = (text, kind) => {
      recoveryMessage.textContent = text;
      recoveryMessage.dataset.kind = kind;
      recoveryMessage.hidden = false;
    };
    if (!email || !recoveryForm.email.checkValidity()) {
      feedback('Informe um e-mail válido.', 'error');
      return;
    }
    recoveryMessage.hidden = true;
    submit.disabled = true;
    submit.textContent = 'Enviando…';
    try {
      await window.GestaoAuth.requestPasswordReset(email);
      feedback('Se este e-mail estiver cadastrado, você receberá um link para redefinir sua senha. Verifique também o spam.', 'success');
    } catch (err) {
      feedback('Não foi possível enviar o link. Verifique sua conexão e tente novamente mais tarde.', 'error');
    } finally {
      submit.disabled = false;
      submit.textContent = 'Enviar link';
    }
  });

  function wireLogout() {
    const doLogout = async () => {
      await window.GestaoAuth.signOut();
      showLogin();
    };
    $('[data-logout]')?.addEventListener('click', doLogout);
    $('[data-logout-settings]')?.addEventListener('click', doLogout);
  }
  wireLogout();

  // ---------------------------------------------------------------
  // Sidebar mobile
  // ---------------------------------------------------------------
  const sidebar = $('[data-sidebar]');
  const sidebarOverlay = $('[data-sidebar-overlay]');
  $('[data-hamburger]')?.addEventListener('click', () => {
    if (window.matchMedia('(min-width: 900px)').matches) {
      document.body.classList.toggle('sidebar-collapsed');
      return;
    }
    const open = sidebar.classList.toggle('is-open');
    sidebarOverlay.classList.toggle('is-open', open);
    $('[data-hamburger]').setAttribute('aria-expanded', String(open));
  });
  sidebarOverlay?.addEventListener('click', () => {
    sidebar.classList.remove('is-open');
    sidebarOverlay.classList.remove('is-open');
  });

  // ---------------------------------------------------------------
  // Roteamento por hash
  // ---------------------------------------------------------------
  const PAGE_TITLES = {
    dashboard: 'Visão geral', pedidos: 'Pedidos', produtos: 'Produtos', anuncios: 'Anúncios',
    clientes: 'Clientes', comercial: 'Inteligência comercial', crm: 'CRM e Marketing', marketing: 'Campanhas e cupons', reposicoes: 'Reposições', recuperacao: 'Carrinhos e recuperação', vip: 'Clube VIP', integracao: 'Integrações', configuracoes: 'Configurações',
  };
  const LOADERS = {
    dashboard: loadDashboard, pedidos: loadOrders, produtos: loadProducts, anuncios: () => { window.MarketplaceListings?.load(); window.AnarosaMetaAds?.load(); },
    clientes: loadCustomers, comercial: () => window.AnarosaCommercial?.load(), crm: () => window.AnarosaCRM?.enter(), marketing: () => window.AnarosaMarketing?.load(), reposicoes: () => window.AnarosaRestock?.load(), recuperacao: () => window.AnarosaRecovery?.load(), vip: () => window.AnarosaVip?.load(), integracao: loadIntegration, configuracoes: loadSettings,
  };

  function currentPage() {
    const hash = window.location.hash.replace(/^#\/?/, '');
    return PAGE_TITLES[hash] ? hash : 'dashboard';
  }

  function renderRoute() {
    if(appView.hidden)return;
    closeProductDrawer();
    const page = currentPage();
    $('[data-view="app"]').classList.toggle('is-products-route', page === 'produtos');
    $('.gestao-main').scrollTop = 0;
    $$('[data-page]').forEach((el) => { el.hidden = el.dataset.page !== page; });
    $$('[data-nav]').forEach((el) => el.classList.toggle('is-active', el.dataset.nav === page));
    $('[data-page-title]').textContent = PAGE_TITLES[page];
    sidebar.classList.remove('is-open');
    sidebarOverlay.classList.remove('is-open');
    $('[data-hamburger]').setAttribute('aria-expanded', 'false');
    if(page!=='configuracoes')leaveSecurity();
    if(page!=='vip')window.AnarosaVip?.clear();
    if(page!=='crm')window.AnarosaCRM?.clear();
    if(page!=='marketing')window.AnarosaMarketing?.clear();
    if(page!=='reposicoes')window.AnarosaRestock?.clear();
    if(page!=='recuperacao')window.AnarosaRecovery?.clear();
    if(page!=='comercial')window.AnarosaCommercial?.clear();
    const loader = LOADERS[page];
    if (loader) loader();
  }
  window.addEventListener('hashchange', renderRoute);
  // Selecionar a página atual também fecha o menu; o hash não muda nesse caso.
  $$('[data-nav]').forEach((link) => link.addEventListener('click', (e) => {
    if (link.dataset.nav !== currentPage() || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (document.body.classList.contains('product-editor-open')) renderRoute();
    else {
      sidebar.classList.remove('is-open');
      sidebarOverlay.classList.remove('is-open');
      $('[data-hamburger]').setAttribute('aria-expanded', 'false');
    }
  }));
  $('[data-global-search]').addEventListener('submit', (e) => {
    e.preventDefault();
    const scope = $('[data-global-scope]').value;
    const input = { produtos: '[data-products-search]', pedidos: '[data-orders-search]', clientes: '[data-customers-search]' }[scope];
    $(input).value = $('[data-global-query]').value.trim();
    if (currentPage() === scope) renderRoute();
    else window.location.hash = '#/' + scope;
  });

  // ---------------------------------------------------------------
  // DASHBOARD
  // ---------------------------------------------------------------

  let dashboardSequence=0, dashboardChartSequence=0;
  const dashboardIcons={"bag":"<svg class=\"icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M5 7h14l1 14H4Z M8 8V6a4 4 0 0 1 8 0v2\"/></svg>","box":"<svg class=\"icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"m3 7 9-4 9 4v10l-9 4-9-4Z M3 7l9 4 9-4 M12 11v10 M7 5l10 5v4\"/></svg>","users":"<svg class=\"icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M16 21v-3a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v3 M10 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M17 4a4 4 0 0 1 0 7 M18 14a4 4 0 0 1 3 4v3\"/></svg>","wallet":"<svg class=\"icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M3 5h16a2 2 0 0 1 2 2v12H3V5z M3 5l14-3v3 M21 10h-6v5h6 M17 12.5h1\"/></svg>","chart":"<svg class=\"icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 20h16 M7 16V10 M12 16V5 M17 16V8\"/></svg>","bolt":"<svg class=\"icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"m13 2-9 12h7l-1 8 10-13h-7z\"/></svg>","tag":"<svg class=\"icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M3 3h8l10 10-8 8L3 11z M7 7h.01\"/></svg>","link":"<svg class=\"icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"m8 12 5-5a4 4 0 0 1 6 6l-3 3 M16 12l-5 5a4 4 0 0 1-6-6l3-3\"/></svg>","clock":"<svg class=\"icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5 M12 7v6l4 2\"/></svg>","alert":"<svg class=\"icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"m12 3 10 18H2z M12 9v4 M12 17h.01\"/></svg>","check":"<svg class=\"icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 12l5 5L20 6\"/></svg>","out":"<svg class=\"icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M5 5l14 14 M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20\"/></svg>"};
  function dashboardSeries(orders,days,now=new Date()){
 const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'});
 const key=d=>{const p=fmt.formatToParts(d);return ['year','month','day'].map(k=>p.find(x=>x.type===k).value).join('-');};
 const today=key(now),map=new Map();
 for(let n=days-1;n>=0;n--){const d=new Date(today+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-n);map.set(d.toISOString().slice(0,10),0);}
 for(const o of orders){const date=new Date(o.createdAt);if(o.status==='cancelled'||!Number.isFinite(date.getTime())||o.total==null||!Number.isFinite(Number(o.total)))continue;const k=key(date);if(map.has(k))map.set(k,map.get(k)+Math.round(Number(o.total)*100));}
 return [...map].map(([date,cents])=>({date,value:cents/100}));
}
  function dashboardNumber(value,money=false){
    if(value==null||!Number.isFinite(Number(value)))return '—';
    return money?fmtMoney(value):Number(value).toLocaleString('pt-BR');
  }
  function renderDashboardChart(series){
    const el=$('[data-dashboard-chart]'),total=series.reduce((s,d)=>s+Math.round(d.value*100),0)/100;
    $('[data-dashboard-chart-total]').textContent=fmtMoney(total);
    const W=360,H=144,L=47,R=12,T=10,B=27, baseline=H-B;
    const max=Math.max(1,...series.map(d=>d.value)),min=Math.min(0,...series.map(d=>d.value)),range=max-min;
    const x=i=>L+(W-L-R)*(i/(series.length-1||1));
    const y=v=>T+(max-v)/range*(baseline-T);
    const pts=series.map((d,i)=>[x(i),y(d.value)]);
    const path=pts.map((p,i)=>(i?'L':'M')+p[0].toFixed(2)+' '+p[1].toFixed(2)).join(' ');
    const axis=Array.from({length:4},(_,i)=>{const v=min+range*i/3,yy=y(v);return '<line x1="'+L+'" y1="'+yy+'" x2="'+(W-R)+'" y2="'+yy+'" stroke="#e9dfd0"/><text x="'+(L-5)+'" y="'+(yy+3)+'" text-anchor="end" fill="#786954" font-size="9">'+escapeHtml(new Intl.NumberFormat('pt-BR',{notation:'compact',maximumFractionDigits:1}).format(v))+'</text>';}).join('');
    const labels=series.map((d,i)=>((series.length<=7||i===0||i===series.length-1||i%7===0)?'<text x="'+x(i)+'" y="'+(H-8)+'" text-anchor="middle" fill="#786954" font-size="9">'+d.date.slice(8)+'/'+d.date.slice(5,7)+'</text>':'')).join('');
    const dots=pts.map((p,i)=>'<circle cx="'+p[0]+'" cy="'+p[1]+'" r="'+(series.length<=7?3:1.8)+'" fill="white" stroke="#89652e" stroke-width="1.5"><title>'+escapeHtml(series[i].date+' · '+fmtMoney(series[i].value))+'</title></circle>').join('');
    el.innerHTML='<svg class="dash-line-chart" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Valor diário dos pedidos em reais"><defs><linearGradient id="dash-area" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#b88c45" stop-opacity=".32"/><stop offset="100%" stop-color="#b88c45" stop-opacity=".03"/></linearGradient></defs>'+axis+'<path d="'+path+' L'+x(series.length-1)+' '+y(0)+' L'+x(0)+' '+y(0)+' Z" fill="url(#dash-area)"/><path d="'+path+'" fill="none" stroke="#89652e" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>'+dots+labels+'</svg>'+(series.every(d=>d.value===0)?'<p class="dash-chart-empty">Nenhum valor registrado no período.</p>':'')+'<details class="dash-chart-data"><summary>Ver valores por dia</summary><ul>'+series.map(d=>'<li><span>'+d.date.slice(8)+'/'+d.date.slice(5,7)+'</span><strong>'+fmtMoney(d.value)+'</strong></li>').join('')+'</ul></details>';
  }
  async function loadDashboardChart(){
    const token=++dashboardChartSequence,epoch=dashboardSequence,el=$('[data-dashboard-chart]');
    const active=()=>token===dashboardChartSequence&&epoch===dashboardSequence&&currentPage()==='dashboard';
    $('[data-dashboard-chart-total]').textContent='—';el.textContent='Carregando gráfico…';
    try{
      const period=$('[data-dashboard-period]').value==='30'?'30':'7',now=new Date(),dates=orderDates(period,'','',now);
      const rows=[],ids=new Set(),batch=100,cap=2000;
      for(let offset=0;;offset+=batch){
        const data=await window.GestaoApi.listOrders({...dates,limit:batch,offset});
        if(!active())return;
        if(!Array.isArray(data.items)||!Number.isInteger(data.total)||data.total<0)throw Error('invalid');
        if(data.total>cap)throw Error('limit');
        for(const o of data.items){if(!o?.id||ids.has(o.id))throw Error('changed');ids.add(o.id);rows.push(o);}
        if(rows.length===data.total)break;
        if(rows.length>data.total||data.items.length<batch)throw Error('incomplete');
      }
      if(active())renderDashboardChart(dashboardSeries(rows,Number(period),now));
    }catch(err){if(!active())return;if(err.status===401)return handleSessionExpired('dashboard');el.textContent=err.message==='limit'?'Muitos pedidos neste período. Selecione 7 dias.':'Não foi possível carregar o gráfico.';}
  }
  async function loadDashboardRecent(epoch){
    const el=$('[data-dashboard-recent]');el.textContent='Carregando pedidos…';
    try{
      const data=await window.GestaoApi.listOrders({limit:3,offset:0});
      if(epoch!==dashboardSequence||currentPage()!=='dashboard')return;
      if(!Array.isArray(data.items))throw Error('invalid');
      if(!data.items.length){el.innerHTML='<div class="dash-recent-empty">'+dashboardIcons.bag+'<p>Nenhum pedido registrado.</p></div>';return;}
      el.innerHTML=data.items.slice(0,3).map(o=>'<button type="button" class="dash-recent-row" data-dash-order="'+escapeHtml(o.id)+'"><span class="dash-recent-icon">'+dashboardIcons.bag+'</span><span class="dash-recent-main"><strong>Pedido #'+escapeHtml(o.orderNumber||String(o.id).slice(0,8))+'</strong><small>'+escapeHtml(fmtDate(o.createdAt))+'</small></span><span class="dash-recent-value"><strong>'+dashboardNumber(o.total,true)+'</strong>'+paymentStatusBadgeHTML(o.paymentStatus)+'</span><span aria-hidden="true" class="dash-arrow">›</span></button>').join('');
      el.querySelectorAll('[data-dash-order]').forEach(btn=>btn.addEventListener('click',()=>openOrderDrawer(btn.dataset.dashOrder)));
    }catch(err){if(epoch!==dashboardSequence||currentPage()!=='dashboard')return;if(err.status===401)return handleSessionExpired('dashboard');el.textContent='Não foi possível carregar os últimos pedidos.';}
  }
  async function loadDashboard(){
    const epoch=++dashboardSequence;
    dashboardChartSequence++;
    renderState('dashboard','loading');
    $('[data-dashboard-stats]').hidden=true;$('[data-dashboard-extra]').hidden=true;
    const refresh=$('[data-dashboard-refresh]');refresh.disabled=true;
    try{
      const {summary}=await window.GestaoApi.getDashboardSummary();
      if(epoch!==dashboardSequence||currentPage()!=='dashboard')return;
      if(!summary)throw Error('invalid');
      const cards=[['Pedidos novos',summary.newOrders,'bag',false],['Pedidos hoje',summary.ordersToday,'box',false],['Clientes',summary.customers,'users',false],['Vendas hoje',summary.revenueToday,'wallet',true],['Vendas no mês',summary.revenueMonth,'chart',true]];
      $('[data-dashboard-stats]').innerHTML=cards.map(([label,value,ic,money])=>'<div class="gestao-stat-card dash-kpi '+(money?'dash-kpi-money':'')+'"><span class="dash-kpi-icon">'+dashboardIcons[ic]+'</span><span class="dash-kpi-label">'+escapeHtml(label)+'</span><strong>'+escapeHtml(dashboardNumber(value,money))+'</strong></div>').join('');
      for(const key of ['lowStockProducts','outOfStockProducts','activeProducts','pendingPayments','paidToday','blingSyncFailed'])$('[data-stat="'+key+'"]').textContent=dashboardNumber(summary[key]);
      $('[data-stat="blingConnectedLabel"]').textContent=summary.blingConnected?'Conectado':'Não conectado';
      $('[data-stat="lastSyncAtLabel"]').textContent=fmtDate(summary.lastSyncAt);
      $('[data-stat="lastWebhookAtLabel"]').textContent=fmtDate(summary.lastWebhookAt);
      renderState('dashboard',null);
      $('[data-dashboard-stats]').hidden=false;$('[data-dashboard-extra]').hidden=false;
      await Promise.all([loadDashboardChart(),loadDashboardRecent(epoch)]);
    }catch(err){if(epoch!==dashboardSequence||currentPage()!=='dashboard')return;if(err.status===401)return handleSessionExpired('dashboard');renderState('dashboard','error','Não foi possível carregar o resumo agora.');}
    finally{if(epoch===dashboardSequence)refresh.disabled=false;}
  }
  $('[data-dashboard-refresh]').addEventListener('click',()=>loadDashboard());
  $('[data-dashboard-period]').addEventListener('change',()=>loadDashboardChart());
  $('[data-dash-new]').addEventListener('click',()=>openProductDrawer('create',null));
  $$('[data-dash-stock]').forEach(btn=>btn.addEventListener('click',()=>{
    const filter=btn.dataset.dashStock;
    $('[data-products-active]').value='true';
    $('[data-products-stock]').value=filter==='active'?'':filter;
    $('[data-products-photo]').value='all';
    $('[data-products-group]').checked=true;
    $('[data-products-search]').value='';
    window.location.hash='#/produtos';
  }));

  // ---------------------------------------------------------------
  // PEDIDOS
  // ---------------------------------------------------------------
  let ordersOffset = 0;
  const ORDERS_PAGE_SIZE = 20;
  const STATUS_LABELS = { draft: 'Rascunho', pending: 'Novo', confirmed: 'Confirmado', paid: 'Pago', shipped: 'Enviado', delivered: 'Concluído', cancelled: 'Cancelado' };
  const SHIPPING_LABELS = { pickup: 'Retirada', delivery: 'Entrega' };
  const PAYMENT_LABELS = { pix: 'Pix', card_on_pickup: 'Cartão na retirada', whatsapp: 'WhatsApp' };
  const ORIGIN_LABELS = { site: 'Site', shopee: 'Shopee', mercado_livre: 'Mercado Livre', manual: 'Manual', bling_import: 'Bling', other: 'Outro' };
  const PAYMENT_STATUS_LABELS = { pending: 'Pendente', paid: 'Pago', failed: 'Atenção', cancelled: 'Cancelado' };
  const CAPTURE_METHOD_LABELS = { pix: 'Pix', credit_card: 'Cartão' };

  function originBadgeHTML(origin) {
    return `<span class="gestao-badge gestao-badge--origin-${escapeHtml(origin)}">${escapeHtml(ORIGIN_LABELS[origin] || origin)}</span>`;
  }
  function paymentStatusBadgeHTML(paymentStatus) {
    return `<span class="gestao-badge gestao-badge--pay-${escapeHtml(paymentStatus)}">${escapeHtml(PAYMENT_STATUS_LABELS[paymentStatus] || paymentStatus)}</span>`;
  }

  function orderRowHTML(o) {
    return `
      <tr data-order-row="${escapeHtml(o.id)}" tabindex="0">
        <td data-label="Pedido">${escapeHtml(o.orderNumber || o.id.slice(0, 8))}</td>
        <td data-label="Data">${fmtDate(o.createdAt)}</td>
        <td data-label="Origem">${originBadgeHTML(o.origin)}</td>
        <td data-label="Cliente">${escapeHtml(o.customerName || '—')}</td>
        <td data-label="Telefone">${escapeHtml(o.customerPhone || '—')}</td>
        <td data-label="Itens">${escapeHtml(o.itemCount)}</td>
        <td data-label="Total">${fmtMoney(o.total)}</td>
        <td data-label="Entrega">${escapeHtml(SHIPPING_LABELS[o.shippingMethod] || o.shippingMethod || '—')}</td>
        <td data-label="Pagamento">${paymentStatusBadgeHTML(o.paymentStatus)}${o.paymentCaptureMethod ? ` <small>${escapeHtml(CAPTURE_METHOD_LABELS[o.paymentCaptureMethod] || o.paymentCaptureMethod)}</small>` : ''}</td>
        <td data-label="Status"><span class="gestao-badge gestao-badge--${escapeHtml(o.status)}">${escapeHtml(STATUS_LABELS[o.status] || o.status)}</span></td>
      </tr>`;
  }


  let ordersLoadSequence=0;
  function orderDates(period,from,to,now=new Date()){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const get=k=>parts.find(p=>p.type===k).value;
  const today=get('year')+'-'+get('month')+'-'+get('day');
  const dayBefore=n=>{const d=new Date(today+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-n);return d.toISOString().slice(0,10);};
  if(period==='today'){from=today;to=today;}
  else if(period==='7'||period==='30'){from=dayBefore(Number(period)-1);to=today;}
  else if(period!=='custom'){from='';to='';}
  if(from&&to&&from>to)throw Error('A data inicial não pode ser posterior à final.');
  return {from:from?from+'T00:00:00-03:00':undefined,to:to?to+'T23:59:59.999999-03:00':undefined};
}
  function orderMatches(o, payment, search){
  if(payment&&o.paymentStatus!==payment)return false;
  const norm=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
  const q=norm(search);
  if(!q)return true;
  const digits=q.replace(/\D/g,'');
  return [o.customerName,o.customerPhone,o.orderNumber,o.id].some(v=>norm(v).includes(q)) ||
    (/^[+\d().\s-]+$/.test(q)&&digits.length>0&&String(o.customerPhone??'').replace(/\D/g,'').includes(digits));
}
  function syncOrderPeriod(){
    $('[data-orders-dates]').hidden=$('[data-orders-period]').value!=='custom';
  }
  function resetOrderFilters(){
    $('[data-orders-form]').reset();
    syncOrderPeriod();
  }
  function syncOrderQuick(){
    const status=$('[data-orders-status]').value, period=$('[data-orders-period]').value,
      payment=$('[data-orders-payment]').value,search=$('[data-orders-search]').value.trim();
    let key='';
    if(!status&&!search){
      if(!period&&!payment)key='all';
      else if(!period&&['pending','paid'].includes(payment))key=payment;
      else if(period==='today'&&!payment)key='today';
    }
    $$('[data-orders-quick]').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.ordersQuick===key)));
  }
  function renderOrdersEmpty(filtered){
    const el=$('[data-state="pedidos"]');
    el.hidden=false;
    el.innerHTML='<div class="gestao-state-box is-empty orders-empty"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 7 9-4 9 4v10l-9 4-9-4Z M3 7l9 4 9-4 M12 11v10 M7 5l10 5v4"/></svg><h2>Nenhum pedido encontrado</h2><p>'+(filtered?'Ajuste os filtros para encontrar seus pedidos.':'Os novos pedidos aparecerão aqui.')+'</p></div>';
  }
  async function loadOrders(resetOffset) {
    const seq=++ordersLoadSequence;
    if(resetOffset!==false)ordersOffset=0;
    renderState('pedidos','loading');
    $('[data-orders-table-wrap]').hidden=true;
    $('[data-orders-pagination]').hidden=true;
    const count=$('[data-orders-count]');count.hidden=true;
    syncOrderQuick();
    try {
      const period=$('[data-orders-period]').value,payment=$('[data-orders-payment]').value,search=$('[data-orders-search]').value.trim();
      const dates=orderDates(period,$('[data-orders-from]').value,$('[data-orders-to]').value);
      const params={status:$('[data-orders-status]').value||undefined,...dates};
      let items,total;
      // A API atual filtra status e datas. Pagamento e busca por número são
      // aplicados à coleção completa do recorte antes da paginação visual.
      if(payment||search){
        const rows=[],seen=new Set(),batch=100,cap=2000;
        for(let offset=0;;offset+=batch){
          const data=await window.GestaoApi.listOrders({...params,limit:batch,offset});
          if(seq!==ordersLoadSequence)return;
          if(!Array.isArray(data.items)||!Number.isInteger(data.total)||data.total<0)throw Error('Resposta de pedidos inválida.');
          if(data.total>cap)throw Error('ORDER_FILTER_LIMIT');
          for(const o of data.items){if(!o?.id||seen.has(o.id))throw Error('Lista de pedidos alterada durante a consulta.');seen.add(o.id);rows.push(o);}
          if(rows.length===data.total)break;
          if(rows.length>data.total||data.items.length<batch)throw Error('Consulta de pedidos incompleta.');
        }
        const matches=rows.filter(o=>orderMatches(o,payment,search));
        total=matches.length;
        if(ordersOffset>=total)ordersOffset=0;
        items=matches.slice(ordersOffset,ordersOffset+ORDERS_PAGE_SIZE);
      }else{
        const data=await window.GestaoApi.listOrders({...params,limit:ORDERS_PAGE_SIZE,offset:ordersOffset});
        if(seq!==ordersLoadSequence)return;
        items=data.items;total=data.total;
        if(!items.length&&total>0&&ordersOffset>0){ordersOffset=0;return loadOrders(false);}
      }
      if(seq!==ordersLoadSequence)return;
      count.textContent=total+(total===1?' pedido encontrado':' pedidos encontrados');
      count.hidden=false;
      if(!items.length){renderOrdersEmpty(Boolean(params.status||period||payment||search));return;}
      renderState('pedidos',null);
      $('[data-orders-tbody]').innerHTML=items.map(orderRowHTML).join('');
      $('[data-orders-table-wrap]').hidden=false;
      $$('[data-order-row]').forEach(row=>{
        row.addEventListener('click',()=>openOrderDrawer(row.dataset.orderRow));
        row.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openOrderDrawer(row.dataset.orderRow);}});
      });
      const pageEl=$('[data-orders-pagination]');
      pageEl.hidden=false;
      pageEl.innerHTML='<button type="button" class="btn btn-outline" data-orders-prev '+(ordersOffset===0?'disabled':'')+'>‹ Anterior</button><span>'+(ordersOffset+1)+'–'+(ordersOffset+items.length)+' de '+total+'</span><button type="button" class="btn btn-outline" data-orders-next '+(ordersOffset+items.length>=total?'disabled':'')+'>Próxima ›</button>';
      $('[data-orders-prev]').addEventListener('click',()=>{ordersOffset=Math.max(0,ordersOffset-ORDERS_PAGE_SIZE);loadOrders(false);});
      $('[data-orders-next]').addEventListener('click',()=>{ordersOffset+=ORDERS_PAGE_SIZE;loadOrders(false);});
    }catch(err){
      if(seq!==ordersLoadSequence)return;
      if(err.status===401)return handleSessionExpired('pedidos');
      const msg=err.message==='ORDER_FILTER_LIMIT'?'Selecione um período menor para buscar ou filtrar por pagamento.':err.message==='A data inicial não pode ser posterior à final.'?err.message:'Não foi possível carregar os pedidos agora.';
      renderState('pedidos','error',msg);
    }
  }
  $('[data-orders-form]').addEventListener('submit',e=>{e.preventDefault();loadOrders(true);});
  $('[data-orders-period]').addEventListener('change',syncOrderPeriod);
  $('[data-orders-clear]').addEventListener('click',()=>{resetOrderFilters();loadOrders(true);});
  $$('[data-orders-quick]').forEach(btn=>btn.addEventListener('click',()=>{
    resetOrderFilters();
    const key=btn.dataset.ordersQuick;
    if(key==='today')$('[data-orders-period]').value='today';
    else if(key==='pending'||key==='paid')$('[data-orders-payment]').value=key;
    syncOrderPeriod();loadOrders(true);
  }));
  syncOrderPeriod();

  // Drawer de detalhe do pedido
  const orderDrawer = $('[data-order-drawer]');
  const orderDrawerOverlay = $('[data-order-drawer-overlay]');
  function closeOrderDrawer() {
    orderDrawer.hidden = true;
    orderDrawerOverlay.hidden = true;
  }
  $('[data-order-drawer-close]')?.addEventListener('click', closeOrderDrawer);
  orderDrawerOverlay?.addEventListener('click', closeOrderDrawer);

  async function openOrderDrawer(id) {
    orderDrawer.hidden = false;
    orderDrawerOverlay.hidden = false;
    $('[data-order-drawer-body]').innerHTML = '<div class="gestao-state-box is-loading">Carregando…</div>';
    try {
      const { order } = await window.GestaoApi.getOrder(id);
      const itemsHTML = order.items.map((it) => `
        <tr><td>${escapeHtml(it.name)}</td><td>${escapeHtml(it.sku || '—')}</td><td>${escapeHtml(it.quantity)}</td><td>${fmtMoney(it.unitPrice)}</td><td>${fmtMoney(it.total)}</td></tr>
      `).join('');
      const addr = order.shipping && order.shipping.address;
      $('[data-order-drawer-body]').innerHTML = `
        <dl class="gestao-detail-grid">
          <div><dt>Pedido</dt><dd>${escapeHtml(order.orderNumber || order.id)}</dd></div>
          <div><dt>Data</dt><dd>${fmtDate(order.createdAt)}</dd></div>
          <div><dt>Status</dt><dd><span class="gestao-badge gestao-badge--${escapeHtml(order.status)}">${escapeHtml(STATUS_LABELS[order.status] || order.status)}</span></dd></div>
          <div><dt>Cliente</dt><dd>${escapeHtml(order.customerName || '—')}</dd></div>
          <div><dt>Telefone</dt><dd>${escapeHtml(order.customerPhone || '—')}</dd></div>
          <div><dt>E-mail</dt><dd>${escapeHtml(order.customerEmail || '—')}</dd></div>
          <div><dt>Origem</dt><dd>${originBadgeHTML(order.origin)}${order.externalOrderId ? ` <small>(${escapeHtml(order.externalOrderId)})</small>` : ''}</dd></div>
          <div><dt>Entrega</dt><dd>${escapeHtml(SHIPPING_LABELS[order.shippingMethod] || order.shippingMethod || '—')}${addr ? ` — ${escapeHtml(addr.street || '')}, ${escapeHtml(addr.number || '')} (${escapeHtml(addr.city || '')}/${escapeHtml(addr.state || '')})` : ''}</dd></div>
          <div><dt>Preferência de pagamento</dt><dd>${escapeHtml(PAYMENT_LABELS[order.paymentMethod] || order.paymentMethod || '—')}</dd></div>
          <div><dt>Status do pagamento</dt><dd>${paymentStatusBadgeHTML(order.paymentStatus)}${order.paymentCaptureMethod ? ` <small>${escapeHtml(CAPTURE_METHOD_LABELS[order.paymentCaptureMethod] || order.paymentCaptureMethod)}${order.paymentInstallments > 1 ? ` em ${order.paymentInstallments}x` : ''}</small>` : ''}</dd></div>
          ${order.paymentPaidAt ? `<div><dt>Pago em</dt><dd>${fmtDate(order.paymentPaidAt)}</dd></div>` : ''}
          ${order.paymentReceiptUrl ? `<div><dt>Comprovante</dt><dd><a href="${escapeHtml(order.paymentReceiptUrl)}" target="_blank" rel="noopener noreferrer">Ver comprovante</a></dd></div>` : ''}
          ${order.paymentStatus === 'failed' ? `<div><dt>Pendência de pagamento</dt><dd class="gestao-text-danger">${escapeHtml(order.paymentFailureReason || 'motivo não especificado')}</dd></div>` : ''}
          <div><dt>Sincronização Bling</dt><dd>${order.blingSyncStatus === 'disabled' ? 'Desativada (nenhum pedido é criado no Bling ainda)' : escapeHtml(order.blingSyncStatus)}${order.blingId ? ` <small>(Bling #${escapeHtml(order.blingId)})</small>` : ''}</dd></div>
          ${order.blingSyncStatus === 'failed' ? `<div><dt>Erro de sincronização</dt><dd class="gestao-text-danger">${escapeHtml(order.blingSyncError || 'erro não especificado')} (${escapeHtml(order.blingSyncAttempts)} tentativa(s))</dd></div>` : ''}
        </dl>
        <h3>Itens</h3>
        <table class="gestao-table gestao-table--compact">
          <thead><tr><th>Produto</th><th>SKU</th><th>Qtd</th><th>Unitário</th><th>Total</th></tr></thead>
          <tbody>${itemsHTML}</tbody>
        </table>
        <dl class="gestao-detail-grid">
          <div><dt>Subtotal</dt><dd>${fmtMoney(order.subtotal)}</dd></div>
          <div><dt>Desconto</dt><dd>${fmtMoney(order.discount)}</dd></div>
          <div><dt>Frete</dt><dd>${fmtMoney(order.shippingCost)}</dd></div>
          <div><dt>Total</dt><dd><strong>${fmtMoney(order.total)}</strong></dd></div>
        </dl>
        ${order.notes ? `<p class="gestao-note"><strong>Observações:</strong> ${escapeHtml(order.notes)}</p>` : ''}
      `;
    } catch (err) {
      if (err.status === 401) { closeOrderDrawer(); return handleSessionExpired('detalhe do pedido'); }
      $('[data-order-drawer-body]').innerHTML = '<div class="gestao-state-box is-error">Não foi possível carregar este pedido.</div>';
    }
  }

  // ---------------------------------------------------------------
  // PRODUTOS
  // ---------------------------------------------------------------
  function catalogView(rows, filters) {
  const normalize = v => String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
  const hasPhoto = p => typeof p.image==='string' && p.image.trim()!=='' && !/placeholder|sem[-_ ]foto/i.test(p.image);
  const list=[...new Map(rows.filter(p=>p&&p.blingId!=null).map(p=>[String(p.blingId),p])).values()];
  const owners=new Map();
  for(const p of list) for(const v of (p.variants||[])) {
    if(v.blingId==null || String(v.blingId)===String(p.blingId))continue;
    const id=String(v.blingId), pid=String(p.blingId);
    if(!owners.has(id))owners.set(id,new Set());
    owners.get(id).add(pid);
  }
  const grouped=filters.group?list.filter(p=>!(p.variants||[]).length&&owners.get(String(p.blingId))?.size===1?false:true):list;
  const search=normalize(filters.search);
  const codes=p=>[p.sku,p.gtin,p.ean,p.barcode,...(p.variants||[]).flatMap(v=>[v.sku,v.gtin,v.ean,v.barcode])].map(normalize).filter(Boolean);
  const exact=search?grouped.filter(p=>codes(p).includes(search)):[];
  const matched=grouped.filter(p=>{
    if(filters.active==='true'&&p.active!==true || filters.active==='false'&&p.active!==false)return false;
    const n=p.availableStock;
    if(filters.stock==='baixo'&&!(n!=null&&n>0&&n<=5))return false;
    if(filters.stock==='esgotado'&&!(n!=null&&n<=0))return false;
    if(filters.stock==='disponivel'&&!(n!=null&&n>0))return false;
    if(search&&!search.split(/\s+/).every(term=>normalize([p.name,...codes(p),...(p.variants||[]).flatMap(v=>[v.name,v.color,v.size])].join(' ')).includes(term)))return false;
    return true;
  });
  const missing=matched.filter(p=>!hasPhoto(p)).length;
  const normal=matched.filter(p=>filters.photo==='with'?hasPhoto(p):filters.photo==='without'?!hasPhoto(p):true);
  const exactOutsideFilters=exact.some(p=>!normal.includes(p));
  const items=exact.length?exact:normal;
  if(filters.sort==='name')items.sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''),'pt-BR'));
  if(filters.sort==='price')items.sort((a,b)=>Number(a.promotionalPrice??a.price??0)-Number(b.promotionalPrice??b.price??0));
  return {items,missing,exactOutsideFilters};
}

  let productsOffset=0, productsLoadSequence=0, catalogRows=[], catalogReady=false;
  const PRODUCTS_PAGE_SIZE=24;
  let productsByBlingId=new Map();
  function productDataset(card){return {blingId:card.dataset.productBlingId,hasVariants:card.dataset.productHasVariants==='1'};}
  function productCardHTML(p) {
    const n=p.availableStock, variants=(p.variants||[]).length;
    const stockLabel=n==null?'Estoque a confirmar':n<=0?'Esgotado':n+' em estoque';
    const stockClass=n==null?'':n<=0?'is-out':n<=5?'is-low':'';
    const sizes=[...new Set((p.variants||[]).map(v=>String(v.size||'').trim()).filter(Boolean))];
    const icon=(d)=>'<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="'+d+'"/></svg>';
    const esc=escapeHtml, fallback='../assets/products/placeholder.svg';
    const photo=p.image&& !/placeholder|sem[-_ ]foto/i.test(p.image)?p.image:fallback;
    return '<article class="gestao-product-card" data-product-bling-id="'+esc(p.blingId)+'" data-product-has-variants="'+(variants?'1':'0')+'">'+
      '<figure><img src="'+esc(photo)+'" alt="'+esc(p.name)+'" loading="lazy" onerror="this.onerror=null;this.src=\'../assets/products/placeholder.svg\';"></figure>'+
      '<div class="gestao-product-info"><div class="product-card-heading"><p class="gestao-product-name" title="'+esc(p.name)+'">'+esc(p.name)+'</p><span class="product-active-label '+(p.active?'is-active':'is-inactive')+'">'+(p.active?'Ativo':'Inativo')+'</span></div>'+
      '<p class="gestao-product-meta product-visible-sku">SKU: '+esc(p.sku||'—')+'</p>'+
      '<p class="gestao-product-price">'+fmtMoney(p.promotionalPrice??p.price)+(p.promotionalPrice!=null?' <s>'+fmtMoney(p.price)+'</s>':'')+'</p>'+
      '<div class="product-card-facts"><span class="gestao-stock-pill '+stockClass+'">'+esc(stockLabel)+'</span>'+(variants?'<span class="product-variant-pill">'+esc(sizes.length?sizes.join(' · '):variants+(variants===1?' variação':' variações'))+'</span>':'')+'</div>'+
      '<div class="gestao-product-actions"><button type="button" class="btn btn-outline" data-product-edit aria-label="Editar '+esc(p.name)+'" title="Editar">'+icon('m13 6 5 5 M4 20l4-1 12-12-3-3L5 16z')+'<span>Editar</span></button>'+
      '<button type="button" class="btn btn-outline" data-product-stock aria-label="Ajustar estoque de '+esc(p.name)+'" title="Estoque">'+icon('m3 7 9-4 9 4v10l-9 4-9-4Z M3 7l9 4 9-4 M12 11v10 M7 5l10 5v4')+'<span>Estoque</span></button>'+
      '<details class="product-card-more"><summary class="btn btn-outline" aria-label="Mais opções de '+esc(p.name)+'" title="Mais opções"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/></svg></summary><div class="product-card-extra"><p class="gestao-product-meta">SKU: '+esc(p.sku||'—')+'</p><p class="gestao-product-meta">'+esc(p.category||'Sem categoria')+' · '+esc(fmtDate(p.updatedAt))+'</p><button type="button" class="btn btn-outline" data-product-toggle-active>'+(p.active?'Desativar':'Ativar')+'</button><button type="button" class="btn btn-outline gestao-btn-delete" data-product-delete aria-label="Excluir produto '+esc(p.name)+'">Excluir</button></div></details></div></div>'+
      (variants?'<details class="product-variation-details"><summary>Ver variações e detalhes <span aria-hidden="true">⌄</span></summary><div class="product-variation-list">'+(p.variants||[]).map(v=>'<div><span><strong>'+esc([v.size,v.color].filter(Boolean).join(' · ')||v.name||'Variação')+'</strong><small>SKU: '+esc(v.sku||'—')+'</small></span><span>'+esc(v.availableStock==null?'A confirmar':v.availableStock+' em estoque')+'</span></div>').join('')+'</div></details>':'')+'</article>';
  }
  function readProductFilters(){
    return {active:$('[data-products-active]').value,stock:$('[data-products-stock]').value,photo:$('[data-products-photo]').value,group:$('[data-products-group]').checked,search:$('[data-products-search]').value.trim(),sort:$('[data-products-sort]').value};
  }
  function syncProductSearchControls(filters){
    $('[data-products-clear-search]').hidden=!filters.search;
    $$('[data-products-stock-chip]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.productsStockChip===filters.stock)));
  }
  function renderProductList(resetOffset=false){
    if(!catalogReady)return;
    if(resetOffset){productsOffset=0;$('.gestao-main').scrollTop=0;}
    const filters=readProductFilters(), view=catalogView(catalogRows,filters), total=view.items.length;
    syncProductSearchControls(filters);
    const notice=$('[data-products-search-notice]');notice.hidden=!view.exactOutsideFilters;notice.textContent=view.exactOutsideFilters?'SKU localizado fora dos filtros selecionados.':'';
    $('[data-products-empty-reset]').hidden=total>0;
    if(productsOffset>=total)productsOffset=Math.max(0,Math.floor((total-1)/PRODUCTS_PAGE_SIZE)*PRODUCTS_PAGE_SIZE);
    const items=view.items.slice(productsOffset,productsOffset+PRODUCTS_PAGE_SIZE);
    const count=$('[data-products-count]'), missing=$('[data-products-missing]'),grid=$('[data-products-grid]'),pageEl=$('[data-products-pagination]');
    count.textContent=total+(total===1?' produto encontrado':' produtos encontrados');
    missing.hidden=!view.missing||filters.photo==='without';
    missing.textContent=view.missing+' sem foto · Ver produtos';
    grid.hidden=!items.length;pageEl.hidden=!items.length;
    grid.innerHTML=items.map(productCardHTML).join('');
    renderState('produtos',items.length?null:'empty',items.length?undefined:'Nenhum produto encontrado com esses filtros.');
    if(!items.length)return;
      $$('[data-product-edit]').forEach((btn) => btn.addEventListener('click', (e) => {
        const { blingId } = productDataset(e.target.closest('[data-product-bling-id]'));
        openProductDrawer('edit', productsByBlingId.get(blingId));
      }));
      $$('[data-product-stock]').forEach((btn) => btn.addEventListener('click', (e) => {
        const { blingId } = productDataset(e.target.closest('[data-product-bling-id]'));
        openStockDrawer(productsByBlingId.get(blingId));
      }));
      $$('[data-product-toggle-active]').forEach((btn) => btn.addEventListener('click', (e) => {
        const card = e.target.closest('[data-product-bling-id]');
        const { blingId } = productDataset(card);
        toggleProductActive(productsByBlingId.get(blingId), btn);
      }));
      $$('[data-product-delete]').forEach((btn) => btn.addEventListener('click', (e) => {
        const card = e.target.closest('[data-product-bling-id]');
        const { blingId } = productDataset(card);
        deleteProductFromCatalog(productsByBlingId.get(blingId), btn);
      }));

    const pages=Math.ceil(total/PRODUCTS_PAGE_SIZE),current=Math.floor(productsOffset/PRODUCTS_PAGE_SIZE)+1;
    pageEl.innerHTML='<button type="button" class="btn btn-outline" data-products-prev '+(current===1?'disabled':'')+'>‹ Anterior</button><span>Página '+current+' de '+pages+'</span><button type="button" class="btn btn-outline" data-products-next '+(current===pages?'disabled':'')+'>Próxima ›</button>';
    $('[data-products-prev]').addEventListener('click',()=>{productsOffset=Math.max(0,productsOffset-PRODUCTS_PAGE_SIZE);$('.gestao-main').scrollTop=0;renderProductList();});
    $('[data-products-next]').addEventListener('click',()=>{productsOffset+=PRODUCTS_PAGE_SIZE;$('.gestao-main').scrollTop=0;renderProductList();});
  }
  async function loadProducts(resetOffset){
    const sequence=++productsLoadSequence;
    catalogReady=false;
    if(resetOffset!==false){productsOffset=0;$('.gestao-main').scrollTop=0;}
    renderState('produtos','loading');
    syncProductSearchControls(readProductFilters());
    $('[data-products-search-notice]').hidden=true;$('[data-products-empty-reset]').hidden=true;
    $('[data-products-grid]').hidden=true;$('[data-products-pagination]').hidden=true;
    $('[data-products-count]').textContent='';$('[data-products-missing]').hidden=true;
    try{
      const rows=[], ids=new Set(), batch=100, cap=2000;
      let total=0;
      for(let offset=0;;offset+=batch){
        const data=await window.GestaoApi.listProducts({limit:batch,offset});
        if(sequence!==productsLoadSequence)return;
        if(!Array.isArray(data.items)||!Number.isFinite(Number(data.total)))throw Error('Catálogo inválido');
        total=Number(data.total);
        if(total>cap)throw Error('Catálogo acima do limite de leitura');
        for(const p of data.items){if(p?.blingId==null)throw Error('Produto sem ID');const id=String(p.blingId);if(ids.has(id))throw Error('Catálogo mudou durante a consulta');ids.add(id);rows.push(p);}
        if(rows.length===total)break;
        if(!data.items.length||rows.length>total||data.items.length<batch)throw Error('Catálogo incompleto');
      }
      catalogRows=rows;productsByBlingId=new Map(rows.map(p=>[String(p.blingId),p]));catalogReady=true;
      renderProductList();
    }catch(err){
      if(sequence!==productsLoadSequence)return;
      if(err.status===401)return handleSessionExpired('produtos');
      renderState('produtos','error','Não foi possível carregar o catálogo completo. Tente novamente.');
    }
  }
  const advancedProducts=$('[data-products-advanced]'), productSearch=$('[data-products-search]');
  const refreshProductSearch=()=>catalogReady?renderProductList(true):loadProducts(true);
  let productSearchTimer;
  $('[data-products-filter]').addEventListener('click',()=>{advancedProducts.open=!advancedProducts.open;});
  advancedProducts.addEventListener('toggle',()=>$('[data-products-filter]').setAttribute('aria-expanded',String(advancedProducts.open)));
  productSearch.addEventListener('input',()=>{syncProductSearchControls(readProductFilters());clearTimeout(productSearchTimer);productSearchTimer=setTimeout(()=>{if(currentPage()==='produtos'&&catalogReady)renderProductList(true);},120);});
  productSearch.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();clearTimeout(productSearchTimer);refreshProductSearch();}});
  $('[data-products-clear-search]').addEventListener('click',()=>{clearTimeout(productSearchTimer);productSearch.value='';refreshProductSearch();productSearch.focus();});
  $$('[data-products-stock-chip]').forEach(b=>b.addEventListener('click',()=>{$('[data-products-stock]').value=b.dataset.productsStockChip;refreshProductSearch();}));
  function resetProductFilters(){
    clearTimeout(productSearchTimer);productSearch.value='';$('[data-products-active]').value='';$('[data-products-stock]').value='';$('[data-products-photo]').value='all';$('[data-products-group]').checked=true;$('[data-products-sort]').value='recent';advancedProducts.open=false;refreshProductSearch();
  }
  $('[data-products-reset]').addEventListener('click',resetProductFilters);
  $('[data-products-empty-reset]').addEventListener('click',resetProductFilters);
  for(const selector of ['[data-products-active]','[data-products-stock]','[data-products-photo]','[data-products-group]','[data-products-sort]'])$(selector).addEventListener('change',()=>catalogReady?renderProductList(true):loadProducts(true));
  $('[data-products-missing]').addEventListener('click',()=>{advancedProducts.open=true;$('[data-products-photo]').value='without';renderProductList(true);});


  // ---------------------------------------------------------------
  // Drawer: criar/editar produto (Bling é a fonte de verdade — grava
  // no Bling primeiro, cache só reflete depois de o Bling confirmar)
  // ---------------------------------------------------------------
  const productDrawer = $('[data-product-drawer]');
  const productDrawerOverlay = $('[data-product-drawer-overlay]');
  const productForm = $('[data-product-form]');
  let editingBlingId = null;
  let categoriesCache = null;
  let categoryCreating = false;
  let categoryOperation = null;
  let productOpenSequence = 0;
  let editorStockProduct = null;

  function closeProductDrawer() {
    productOpenSequence++;
    window.AnaProductEditor.cancel();
    productDrawer.hidden = true;
    productDrawerOverlay.hidden = true;
    document.body.classList.remove('product-editor-open');
  }
  $$('[data-product-drawer-close]').forEach((el) => el.addEventListener('click', () => {
    closeProductDrawer();
    if (currentPage() !== 'produtos') window.location.hash = '#/produtos';
    else $('[data-product-new]').focus({ preventScroll: true });
  }));
  productDrawerOverlay?.addEventListener('click', closeProductDrawer);

  async function loadCategoryOptions(selectedName, forceRefresh = false) {
    const select = $('[data-product-category-select]');
    const previousOptions = select.innerHTML, previousValue = select.value;
    select.innerHTML = '<option value="">Carregando categorias…</option>';
    try {
      if (!categoriesCache || forceRefresh) {
        const { items } = await window.GestaoApi.listCategories(forceRefresh);
        categoriesCache = items;
      }
      const options = ['<option value="">Sem categoria</option>']
        .concat(categoriesCache.map((c) => `<option value="${escapeHtml(c.blingId)}">${escapeHtml(c.path || c.name)}</option>`));
      select.innerHTML = options.join('');
      // A listagem de produtos só traz o NOME da categoria (já resolvido),
      // não o id do Bling — casamos pelo nome para pré-selecionar ao
      // editar; sem correspondência, fica em "Sem categoria" (o backend
      // preserva a categoria atual quando o campo vem vazio).
      if (selectedName) {
        const match = categoriesCache.find((c) => c.name === selectedName);
        if (match) select.value = match.blingId;
      }
    } catch (err) {
      console.error('[Gestao] falha ao carregar categorias:', err);
      if (err.status === 401 || forceRefresh) {
        select.innerHTML = previousOptions;
        select.value = previousValue;
        throw err;
      }
      select.innerHTML = '<option value="">Sem categoria</option>';
    }
  }

  $('[data-refresh-categories]')?.addEventListener('click', async (e) => {
    const control = e.currentTarget;
    const selected = $('[data-product-category-select]').value;
    const errorEl = $('[data-product-form-error]');
    control.disabled = true;
    errorEl.hidden = true;
    try {
      await loadCategoryOptions(null, true);
      if (selected && [...$('[data-product-category-select]').options].some(o => o.value === selected)) {
        $('[data-product-category-select]').value = selected;
      }
    } catch (error) {
      errorEl.textContent = friendlyErrorMessage(error, 'Falha ao consultar categorias do Bling.');
      errorEl.hidden = false;
    } finally {
      control.disabled = false;
    }
  });

  function resetCategoryPanel() {
    $('[data-category-create-panel]').hidden = true;
    $('[data-category-name]').value = '';
    $('[data-category-create-status]').textContent = '';
    categoryOperation = null;
  }
  $('[data-new-category]')?.addEventListener('click', () => {
    if (productSubmitInFlight || categoryCreating) return;
    const panel = $('[data-category-create-panel]');
    const previous = $('[data-product-category-select]').value;
    $('[data-category-parent]').innerHTML = '<option value="">Nenhuma (categoria principal)</option>' +
      (categoriesCache || []).map(c => `<option value="${escapeHtml(c.blingId)}">${escapeHtml(c.path || c.name)}</option>`).join('');
    $('[data-category-parent]').value = previous || '';
    panel.hidden = false;
    $('[data-category-name]').focus();
  });
  $('[data-category-cancel]')?.addEventListener('click', () => { if (!categoryCreating) resetCategoryPanel(); });
  $('[data-category-name]')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); $('[data-category-create]').click(); }
  });
  $('[data-category-create]')?.addEventListener('click', async () => {
    if (productSubmitInFlight || categoryCreating) return;
    const name = $('[data-category-name]').value.trim().replace(/\s+/g,' ');
    const parentBlingId = $('[data-category-parent]').value || null;
    const status = $('[data-category-create-status]');
    if (name.length < 2 || name.length > 120) { status.textContent = 'Informe um nome de 2 a 120 caracteres.'; return; }
    const signature = JSON.stringify([name,parentBlingId]);
    if (categoryOperation?.signature !== signature) categoryOperation={signature,key:crypto.randomUUID()};
    const sequence = productOpenSequence;
    categoryCreating = true;
    const controls = $('[data-category-create], [data-category-cancel], [data-new-category], [data-refresh-categories], [data-category-name], [data-category-parent]');
    const previous = controls.map(el=>el.disabled);
    controls.forEach(el=>el.disabled=true);
    status.textContent = 'Cadastrando categoria no Bling…';
    try {
      const result = await window.GestaoApi.createCategory({name,parentBlingId,operationKey:categoryOperation.key});
      categoriesCache = null;
      if (sequence !== productOpenSequence) return;
      const selected = $('[data-product-category-select]').value;
      await loadCategoryOptions(null, result.syncPending === true);
      if (sequence !== productOpenSequence) return;
      const available = (categoriesCache || []).some(c=>c.blingId===result.blingId);
      $('[data-product-category-select]').value = available ? result.blingId : selected;
      if (available) {
        resetCategoryPanel();
        showToast(result.message || 'Categoria cadastrada.');
      } else status.textContent = result.message || 'Sincronização pendente. Atualize a lista.';
    } catch(err) {
      if (sequence !== productOpenSequence) return;
      if (err.status === 401) { closeProductDrawer(); return handleSessionExpired('produtos'); }
      status.textContent = friendlyErrorMessage(err,'Não foi possível confirmar o cadastro. Atualize a lista antes de repetir.');
    } finally {
      categoryCreating = false;
      controls.forEach((el,i)=>el.disabled=previous[i]);
    }
  });

  async function openProductDrawer(mode, product) {
    if (productSubmitInFlight || categoryCreating) return;
    const sequence = ++productOpenSequence;
    resetCategoryPanel();
    productForm.reset();
    window.AnaProductEditor.reset();
    editingBlingId = mode === 'edit' ? product.blingId : null;
    editorStockProduct = product || null;
    $('[data-product-drawer-title]').textContent = mode === 'edit' ? 'Editar Produto' : 'Novo Produto';
    $('[data-product-form-error]').hidden = true;
    $('[data-product-form-variant-note]').hidden = !(mode === 'edit' && product.variants?.length > 0);
    if (mode === 'edit' && product) {
      productForm.nome.value = product.name || '';
      productForm.sku.value = product.sku || '';
      productForm.preco.value = product.price ?? 0; // preço base sempre vem do Bling
      productForm.ativo.checked = product.active !== false;
      // marca/descricaoCurta não vêm da listagem administrativa — ficam em
      // branco; o backend preserva o valor atual no Bling quando o campo
      // não é preenchido (ver buildBlingProductUpdatePayload).
    }
    productDrawer.hidden = false;
    productDrawerOverlay.hidden = true;
    document.body.classList.add('product-editor-open');
    sidebar.classList.remove('is-open');
    sidebarOverlay.classList.remove('is-open');
    const editorScroll = productDrawer.closest('.gestao-main');
    if (editorScroll) { editorScroll.scrollLeft = 0; editorScroll.scrollTop = 0; }
    window.scrollTo({ top: 0, left: 0 });
    try {
      await loadCategoryOptions(mode === 'edit' && product ? product.category : null);
      if (sequence !== productOpenSequence) return;
      if (await window.AnaProductEditor.load(editingBlingId, product)) productForm.nome.focus({ preventScroll: true });
    } catch(err) {
      if (sequence !== productOpenSequence) return;
      if (err.status === 401) { closeProductDrawer(); return handleSessionExpired('produtos'); }
      window.AnaProductEditor.fail();
      $('[data-product-form-error]').textContent = friendlyErrorMessage(err, 'Não foi possível carregar o produto. Reabra o cadastro para tentar novamente.');
      $('[data-product-form-error]').hidden = false;
    }
  }
  $('[data-product-new]')?.addEventListener('click', () => openProductDrawer('create', null));
  $('[data-editor-stock]').addEventListener('click', () => {
    const p = window.AnaProductEditor.savedProduct;
    if (!p || !editingBlingId) return;
    openStockDrawer({
      ...editorStockProduct, blingId: editingBlingId, name: p.nome, sku: p.sku,
      variants: (p.variacoes || []).map((v) => ({ blingId: v.id, name: v.nome, sku: v.sku })),
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      sidebar.classList.remove('is-open');
      sidebarOverlay.classList.remove('is-open');
      $('[data-hamburger]').setAttribute('aria-expanded', 'false');
    }
  });

  $('[data-save-merchandising]')?.addEventListener('click', async (event) => {
    if (!editingBlingId || productSubmitInFlight || categoryCreating) return;
    const button = event.currentTarget;
    const errorEl = $('[data-product-form-error]');
    errorEl.hidden = true;
    button.disabled = true;
    const originalText = button.textContent;
    button.textContent = 'Salvando tags…';
    try {
      const data = window.AnaProductEditor.readMerchandising();
      window.AnaProductEditor.setBusy(true);
      data.videos = await window.AnaProductEditor.uploadSelectedVideos();
      const response = await window.GestaoApi.saveProductMerchandising({
        blingId: editingBlingId,
        merchandising: data,
      });
      showToast(response.message || 'Informações comerciais atualizadas.');
    } catch (err) {
      if (err.status === 401) { closeProductDrawer(); return handleSessionExpired('produtos'); }
      errorEl.textContent = friendlyErrorMessage(err, 'Não foi possível salvar as informações da loja.');
      errorEl.hidden = false;
    } finally {
      window.AnaProductEditor.setBusy(false);
      button.disabled = false;
      button.textContent = originalText;
    }
  });

  $('[data-save-videos]')?.addEventListener('click', () => {
    if (!editingBlingId || productSubmitInFlight) return;
    $('[data-save-merchandising]')?.click();
  });

  let productSubmitInFlight = false;
  productForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (productSubmitInFlight || categoryCreating) return; // bloqueia duplo clique e cadastro de categoria em andamento
    productSubmitInFlight = true;
    const errEl = $('[data-product-form-error]');
    const submitBtn = $('[data-product-form-submit]');
    errEl.hidden = true;
    submitBtn.disabled = true;
    const submitLabel = submitBtn.querySelector('[data-editor-save-label]') || submitBtn;
    const originalLabel = submitLabel.textContent;
    submitLabel.textContent = 'Salvando...';
    try {
      const fd = new FormData(productForm);
      const body = {
        ...window.AnaProductEditor.read(),
        nome: String(fd.get('nome') || '').trim(),
        sku: String(fd.get('sku') || '').trim() || undefined,
        preco: Number(fd.get('preco')),
        categoriaId: String(fd.get('categoriaId') || '').trim() || undefined,
        marca: String(fd.get('marca') || '').trim() || undefined,
        descricaoCurta: String(fd.get('descricaoCurta') || '').trim() || undefined,
        ativo: e.submitter?.hasAttribute('data-save-draft') ? false : editingBlingId ? fd.get('ativo') === 'on' : true,
      };
      window.AnaProductEditor.setBusy(true);
      submitLabel.textContent = 'Enviando fotos...';
      const uploadedImages = await window.AnaProductEditor.uploadSelectedPhotos();
      if (uploadedImages !== undefined) body.images = uploadedImages;
      submitLabel.textContent = 'Enviando vídeos...';
      const uploadedVideos = await window.AnaProductEditor.uploadSelectedVideos();
      if (uploadedVideos !== undefined) body.merchandising.videos = uploadedVideos;
      submitLabel.textContent = 'Salvando no Bling...';
      const operation=await operationIdentity(`product:${editingBlingId||body.sku}`,body);
      body.operationKey=operation.key;
      if (editingBlingId) {
        const result=await window.GestaoApi.updateProduct({ ...body, blingId: editingBlingId });
        showToast(result.message);
      } else {
        const result=await window.GestaoApi.createProduct(body);
        showToast(result.message);
      }
      operation.clear();
      closeProductDrawer();
      if (currentPage() !== 'produtos') window.location.hash = '#/produtos';
      else loadProducts(false);
    } catch (err) {
      if (err.status === 401) { closeProductDrawer(); return handleSessionExpired('produtos'); }
      errEl.textContent = friendlyErrorMessage(err, 'Não foi possível salvar o produto agora. Tente novamente em instantes.');
      errEl.hidden = false;
    } finally {
      window.AnaProductEditor.setBusy(false);
      submitLabel.textContent = originalLabel;
      productSubmitInFlight = false;
    }
  });

  // ---------------------------------------------------------------
  // Drawer: estoque — fluxo principal é "Definir estoque atual"
  // (balanço no Bling); Entrada/Saída ficam em "Opções avançadas"
  // (FASE A / A1). Por baixo, os 3 continuam usando a mesma
  // admin-stock-adjust / operação oficial B/E/S do Bling — só a
  // apresentação muda.
  // ---------------------------------------------------------------
  const stockDrawer = $('[data-stock-drawer]');
  const stockDrawerOverlay = $('[data-stock-drawer-overlay]');
  const stockForm = $('[data-stock-form]');
  let stockAdjustBlingId = null;
  let depositsCache = null;

  const STOCK_MODES = {
    '': { label: 'Estoque atual (quantidade)', hint: 'Informe quantas unidades existem atualmente no estoque.', submit: 'Salvar estoque', operacao: 'balanco' },
    entrada: { label: 'Quantidade a adicionar', hint: 'Essas unidades serão SOMADAS ao estoque atual.', submit: 'Adicionar ao estoque', operacao: 'entrada' },
    saida: { label: 'Quantidade a remover', hint: 'Essas unidades serão RETIRADAS do estoque atual.', submit: 'Remover do estoque', operacao: 'saida' },
  };

  function applyStockMode(mode) {
    const cfg = STOCK_MODES[mode] || STOCK_MODES[''];
    $('[data-stock-quantidade-label]').textContent = cfg.label;
    $('[data-stock-mode-hint]').textContent = cfg.hint;
    $('[data-stock-form-submit]').textContent = cfg.submit;
  }
  $('[data-stock-operacao-avancada]')?.addEventListener('change', (e) => applyStockMode(e.target.value));

  function closeStockDrawer() {
    stockDrawer.hidden = true;
    stockDrawerOverlay.hidden = true;
  }
  $$('[data-stock-drawer-close]').forEach((el) => el.addEventListener('click', closeStockDrawer));
  stockDrawerOverlay?.addEventListener('click', closeStockDrawer);

  async function loadStockHistory(id){
    let box=stockDrawer.querySelector('[data-stock-history]');
    if(!box){box=document.createElement('div');box.dataset.stockHistory='';stockForm.after(box);}
    box.textContent='Carregando saldos e ajustes…';
    try{
      const data=await window.GestaoApi.stockHistory(id);if(id!==stockAdjustBlingId)return;
      const labels={completed:'Concluído',failed:'Rejeitado',review:'Conferir no Bling',processing:'Em processamento'};
      box.innerHTML=`<h3>Saldos sincronizados do Bling</h3>${(data.balances||[]).map(b=>`<p>${escapeHtml(b.deposit_id==='__total__'?'Total':`Depósito ${b.deposit_id}`)} · físico: ${b.physical_stock??'a confirmar'} · virtual: ${b.virtual_stock??'a confirmar'}</p>`).join('')||'<p>Sem saldo sincronizado para este SKU.</p>'}<h3>Últimos ajustes feitos neste painel</h3>${(data.operations||[]).map(o=>`<p>${escapeHtml(fmtDate(o.created_at))} · ${escapeHtml(labels[o.status]||o.status)}${o.result?.operation?` · ${{B:'Balanço',E:'Entrada',S:'Saída'}[o.result.operation]||''}: ${Number(o.result.quantity)}`:''}</p>`).join('')||'<p>Nenhum ajuste registrado neste painel.</p>'}`;
    }catch{box.textContent='Não foi possível carregar o histórico agora.';}
  }

  async function openStockDrawer(product) {
    stockAdjustBlingId = product.blingId;
    const skuSelect=$('[data-stock-sku]');
    const choices=product.variants.length?product.variants:[{blingId:product.blingId,name:product.name,sku:product.sku}];
    skuSelect.innerHTML=choices.map(v=>`<option value="${escapeHtml(v.blingId)}">${escapeHtml(v.name)} · ${escapeHtml(v.sku||'')} · saldo ${v.stock??'a confirmar'}</option>`).join('');
    skuSelect.onchange=()=>{stockAdjustBlingId=skuSelect.value;loadStockHistory(stockAdjustBlingId);};
    stockAdjustBlingId=choices[0].blingId;
    $('[data-stock-drawer-product-name]').textContent = product.name;
    $('[data-stock-form-error]').hidden = true;
    stockForm.reset();
    applyStockMode(''); // sempre reabre no modo padrão (definir estoque atual)
    stockDrawer.hidden = false;
    stockDrawerOverlay.hidden = false;
    loadStockHistory(stockAdjustBlingId);

    const select = $('[data-stock-deposit-select]');
    select.innerHTML = '<option value="">Carregando depósitos…</option>';
    try {
      let deposits = depositsCache;
      let defaultDepositId = null;
      if (!deposits) {
        const res = await window.GestaoApi.listDeposits();
        deposits = res.items;
        defaultDepositId = res.defaultDepositId;
        depositsCache = deposits;
        depositsCache.__defaultId = defaultDepositId; // cache simples junto da lista
      } else {
        defaultDepositId = depositsCache.__defaultId ?? null;
      }
      if (deposits.length === 0) {
        select.innerHTML = '<option value="">Nenhum depósito ativo encontrado no Bling</option>';
        return;
      }
      // Depósito padrão (FASE A / A2): 1 único depósito, ou um com
      // padrao=true, já vem pré-selecionado — a cliente não precisa
      // escolher "Geral" toda vez, mas ainda pode trocar se houver mais de um.
      select.innerHTML = deposits.map((d) => `<option value="${escapeHtml(d.id)}"${d.id === defaultDepositId ? ' selected' : ''}>${escapeHtml(d.descricao)}${d.padrao ? ' (padrão)' : ''}</option>`).join('');
    } catch (err) {
      if (err.status === 401) { closeStockDrawer(); return handleSessionExpired('produtos'); }
      console.error('[Gestao] falha ao carregar depósitos:', err);
      select.innerHTML = '<option value="">Não foi possível carregar os depósitos agora</option>';
    }
  }

  let stockSubmitInFlight = false;
  stockForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (stockSubmitInFlight) return; // bloqueia duplo clique
    stockSubmitInFlight = true;
    const errEl = $('[data-stock-form-error]');
    const submitBtn = $('[data-stock-form-submit]');
    errEl.hidden = true;
    submitBtn.disabled = true;
    const originalLabel = submitBtn.textContent;
    submitBtn.textContent = 'Salvando...';
    try {
      const fd = new FormData(stockForm);
      const modeKey = $('[data-stock-operacao-avancada]').value;
      const operacao = (STOCK_MODES[modeKey] || STOCK_MODES['']).operacao;
      const payload={
        blingProductId: stockAdjustBlingId,
        depositoId: String(fd.get('depositoId') || ''),
        operacao,
        quantidade: Number(fd.get('quantidade')),
        observacoes: String(fd.get('observacoes') || '').trim() || undefined,
      };
      const operation=await operationIdentity(`stock:${payload.blingProductId}:${payload.depositoId}`,payload);
      const result=await window.GestaoApi.adjustStock({...payload,operationKey:operation.key});
      operation.clear();
      showToast(result.message);
      closeStockDrawer();
      loadProducts(false);
    } catch (err) {
      if (err.status === 401) { closeStockDrawer(); return handleSessionExpired('produtos'); }
      errEl.textContent = friendlyErrorMessage(err, 'Não foi possível salvar o estoque agora. Tente novamente em instantes.');
      errEl.hidden = false;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = originalLabel;
      stockSubmitInFlight = false;
    }
  });

  // ---------------------------------------------------------------
  // Ativar / desativar (PATCH /produtos/{id}/situacoes — seguro para
  // qualquer produto, mesmo com variação)
  // ---------------------------------------------------------------
  async function toggleProductActive(product, btn) {
    const next = !product.active;
    const label = next ? 'ativar' : 'desativar';
    if (!window.confirm(`Confirma ${label} "${product.name}" no Bling?`)) return;
    btn.disabled = true;
    const originalLabel = btn.textContent;
    btn.textContent = 'Enviando...';
    try {
      await window.GestaoApi.changeProductSituation({ blingId: product.blingId, ativo: next });
      showToast(`Produto ${next ? 'ativado' : 'desativado'}.`);
      loadProducts(false);
    } catch (err) {
      if (err.status === 401) return handleSessionExpired('produtos');
      showToast(friendlyErrorMessage(err, 'Não foi possível alterar a situação agora. Tente novamente em instantes.'));
      btn.disabled = false;
      btn.textContent = originalLabel;
    }
  }

  // ---------------------------------------------------------------
  // Excluir produto no Bling: duas confirmações + idempotência no backend.
  // Não exclui produtos que já participam de pedidos ou anúncios.
  // ---------------------------------------------------------------
  async function deleteProductFromCatalog(product, btn) {
    if (!product || btn.disabled) return;
    const code = String(product.sku || product.blingId);
    const accepted = window.confirm(
      'Excluir "' + product.name + '" (SKU ' + code + ')?\n\n' +
      'A gestão enviará a exclusão ao Bling e só retirará o produto da ANAROSA após a confirmação. ' +
      'Não exclui anúncios de marketplaces nem registros históricos.\n\n' +
      'Produtos com pedidos ou anúncios vinculados são bloqueados. Deseja continuar?'
    );
    if (!accepted) return;
    const typed = window.prompt('Para confirmar, digite exatamente o SKU/ID do produto: ' + code, '');
    if (typed === null) return;
    if (typed.trim() !== code) {
      showToast('SKU/ID incorreto. Nenhuma exclusão foi realizada.');
      return;
    }
    const originalLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Excluindo…';
    let operation = null;
    try {
      operation = await operationIdentity('delete-product:bling-required-v3:' + product.blingId, {
        blingId: product.blingId, confirmText: code, confirmar: true,
      });
      const result = await window.GestaoApi.deleteProduct({
        blingId: product.blingId, confirmText: code, confirmar: true, operationKey: operation.key,
      });
      if (result?.deletedInBling !== true) throw new Error('Bling não confirmou a exclusão.');
      operation.clear();
      showToast(result.message || 'Produto excluído no Bling e na ANAROSA.');
      if (productsOffset > 0 && $('[data-products-grid]').children.length === 1) {
        productsOffset = Math.max(0, productsOffset - PRODUCTS_PAGE_SIZE);
      }
      await loadProducts(false);
    } catch (err) {
      if (err?.status === 401) return handleSessionExpired('produtos');
      const permissionMissing = err?.payload?.details?.reason === 'bling_delete_permission_missing' ||
        (err?.payload?.details?.blingStatus === 403 && err?.payload?.details?.blingType === 'insufficient_scope');
      if (permissionMissing) {
        // Só apaga a chave porque o Bling rejeitou a chamada sem executar o DELETE.
        // Não liberar tentativas de estado incerto, como falha de rede/timeout.
        operation?.clear();
        const goToIntegration = window.confirm(
          'O Bling recusou a exclusão: falta permissão de exclusão de produtos para o aplicativo ANAROSA.\n\n' +
          'Nenhum produto foi excluído. Após habilitar essa permissão no Bling, reconecte o aplicativo.\n\n' +
          'Deseja abrir a área Integração da Gestão agora?'
        );
        btn.disabled = false;
        btn.textContent = originalLabel;
        if (goToIntegration) window.location.hash = '#/integracao';
        return;
      }
      const blingRejected = err?.payload?.details?.reason === 'bling_delete_rejected';
      if (blingRejected) {
        // A API recusou a exclusão: não ocultar nem remover na ANAROSA.
        // Libera somente uma falha definitiva 400, não erros incertos.
        operation?.clear();
        window.alert(
          friendlyErrorMessage(err, 'O Bling recusou a exclusão.') + '\n\n' +
          'O produto continua no Bling e na ANAROSA. Nenhuma remoção local foi realizada.'
        );
        btn.disabled = false;
        btn.textContent = originalLabel;
        return;
      }
      const text = friendlyErrorMessage(err, 'Não foi possível confirmar a exclusão. Verifique o Bling antes de tentar novamente.');
      window.alert(text);
      btn.disabled = false;
      btn.textContent = originalLabel;
    }
  }

  // ---------------------------------------------------------------
  // CLIENTES
  // ---------------------------------------------------------------
  function customerRowHTML(c) {
    return `
      <tr>
        <td>${escapeHtml(c.name || '—')}</td>
        <td>${escapeHtml(c.phone || '—')}</td>
        <td>${escapeHtml(c.email || '—')}</td>
        <td>${escapeHtml(c.orderCount)}</td>
        <td>${fmtMoney(c.totalSpent)}</td>
        <td>${fmtDate(c.lastOrderAt)}</td>
      </tr>`;
  }

  async function loadCustomers() {
    renderState('clientes', 'loading');
    $('[data-customers-table-wrap]').hidden = true;
    try {
      const search = $('[data-customers-search]').value.trim() || undefined;
      const { items } = await window.GestaoApi.listCustomers({ search, limit: 100 });
      if (items.length === 0) {
        renderState('clientes', 'empty', 'Nenhum cliente encontrado ainda — clientes aparecem aqui a partir dos pedidos.');
        return;
      }
      renderState('clientes', null);
      $('[data-customers-tbody]').innerHTML = items.map(customerRowHTML).join('');
      $('[data-customers-table-wrap]').hidden = false;
    } catch (err) {
      if (err.status === 401) return handleSessionExpired('clientes');
      renderState('clientes', 'error', 'Não foi possível carregar os clientes agora.');
    }
  }
  $('[data-customers-filter]')?.addEventListener('click', loadCustomers);

  // ---------------------------------------------------------------
  // INTEGRAÇÃO
  // ---------------------------------------------------------------
  const blingReconnectButton = $('[data-bling-reconnect]');
  blingReconnectButton?.addEventListener('click', async () => {
    if (blingReconnectButton.disabled) return;
    const note = $('[data-bling-reconnect-note]');
    blingReconnectButton.disabled = true;
    blingReconnectButton.textContent = 'Preparando autorização…';
    try {
      const data = await window.GestaoApi.reconnectBling();
      const url = new URL(data.authorizeUrl);
      if (url.protocol !== 'https:' || url.hostname !== 'www.bling.com.br' || !url.pathname.startsWith('/Api/v3/oauth/authorize')) {
        throw new Error('URL de autorização Bling inesperada. Reconexão cancelada.');
      }
      window.location.assign(url.toString());
    } catch (err) {
      if (err.status === 401) return handleSessionExpired('integração');
      note.textContent = friendlyErrorMessage(err, 'Não foi possível iniciar a autorização. Tente novamente.');
      blingReconnectButton.disabled = false;
      blingReconnectButton.textContent = 'Reconectar Bling';
    }
  });
  async function loadCatalogAudit() {
    const button = $('[data-run-catalog-audit]');
    const message = $('[data-catalog-audit-message]');
    const results = $('[data-catalog-audit-results]');
    button.disabled = true;
    button.textContent = 'Verificando…';
    message.textContent = 'Consultando produtos sincronizados…';
    results.hidden = true;
    try {
      const report = await window.GestaoApi.getCatalogAudit();
      const stats = report.stats;
      const labels = [
        ['Produtos na vitrine', stats.storefrontProducts],
        ['Registros ativos no cache', stats.activeRecords],
        ['Categorias cadastradas', stats.activeCategories],
        ['Variações duplicadas na vitrine', stats.duplicateVariationCards],
        ['Produtos com pendências', stats.productsWithIssues],
        ['Sem categoria', stats.missingCategory],
        ['Sem foto', stats.missingImages],
        ['Fotos temporárias expiradas/próximas do vencimento', stats.expiringImages],
      ];
      $('[data-catalog-audit-stats]').innerHTML = labels.map(([label, value]) =>
        `<li><span>${escapeHtml(label)}</span><strong>${Number(value) || 0}</strong></li>`).join('');
      const issues = report.issues || [];
      $('[data-catalog-audit-issues]').innerHTML = issues.length
        ? issues.map(p =>
            `<div class="gestao-audit-item"><strong>${escapeHtml(p.name)}</strong> <small>${escapeHtml(p.sku || 'Sem SKU')}</small><ul>${p.issues.map(i => `<li>${escapeHtml(i)}</li>`).join('')}</ul></div>`
          ).join('')
        : '<p class="gestao-note">Nenhuma pendência encontrada nos produtos ativos.</p>';
      results.hidden = false;
      message.textContent = `Auditoria concluída em ${fmtDate(report.generatedAt)}.` +
        (report.truncated ? ' Há mais registros além do limite da consulta.' : '');
    } catch (err) {
      if (err.status === 401) return handleSessionExpired('integração');
      message.textContent = friendlyErrorMessage(err, 'Não foi possível consultar as pendências. Tente novamente.');
    } finally {
      button.disabled = false;
      button.textContent = 'Verificar pendências';
    }
  }
  $('[data-run-catalog-audit]')?.addEventListener('click', loadCatalogAudit);

  async function loadIntegration() {
    const params = new URLSearchParams(window.location.search);
    if (params.has('bling')) {
      const outcome = params.get('bling');
      showToast(outcome === 'connected' ? 'Bling autorizado. Atualizando status…' : 'A autorização Bling não foi concluída. Revise o aplicativo e tente novamente.');
      const updatedUrl = new URL(window.location.href);
      updatedUrl.searchParams.delete('bling');
      updatedUrl.searchParams.delete('reason');
      window.history.replaceState(null, '', updatedUrl.toString());
    }
    renderState('integracao', 'loading');
    $('[data-bling-verify]').disabled = true;
    try {
      const status = await window.GestaoApi.getIntegrationStatus();
      renderState('integracao', null);
      $('[data-int="connected"]').innerHTML = status.connected
        ? '<span class="gestao-badge gestao-badge--delivered">Conectado</span>'
        : '<span class="gestao-badge gestao-badge--cancelled">Desconectado</span>';
      $('[data-int="lastSyncAt"]').textContent = fmtDate(status.lastSyncAt);
      $('[data-int="lastWebhookAt"]').textContent = fmtDate(status.lastWebhookAt);
      $('[data-int="failedWebhookEvents"]').textContent = status.failedWebhookEvents;
      $('[data-int="cachedProducts"]').textContent = `${status.activeProducts} ativos / ${status.cachedProducts} no total`;
      $('[data-int="orderSyncEnabled"]').textContent = status.orderSyncEnabled ? 'Ativada' : 'Desativada (padrão de segurança)';
      $('[data-integration-card]').hidden = false;
      const metaLabel = $('[data-meta-ads-integration-status]');
      if (metaLabel) {
        try {
          const meta = await window.GestaoApi.metaAdsStatus();
          metaLabel.textContent = meta.connected
            ? 'Credenciais Meta configuradas no servidor (a conta ainda precisa aceitar as operações da API).'
            : 'Meta Ads ainda sem autorização no servidor. A criação de rascunhos está disponível; publicação externa bloqueada.';
        } catch {
          metaLabel.textContent = 'Não foi possível verificar a autorização da conta Meta agora.';
        }
      }
    } catch (err) {
      if (err.status === 401) return handleSessionExpired('integração');
      $('[data-int="connected"]').textContent = 'Não verificado';
      renderState('integracao', 'error', 'Não foi possível carregar o status do Bling.');
    } finally {
      $('[data-integration-card]').hidden = false;
      $('[data-bling-verify]').disabled = false;
    }
  }
  $('[data-bling-verify]')?.addEventListener('click', loadIntegration);

  $('[data-copy-meta-feed-url]')?.addEventListener('click', async () => {
    const input = $('#anarosa-meta-feed-url');
    const feedback = $('[data-meta-feed-copy-status]');
    if (!input || !feedback) return;
    try {
      await navigator.clipboard.writeText(input.value);
      feedback.textContent = 'URL copiada. No Gerenciador de Comércio da Meta, adicione como feed programado do catálogo.';
    } catch {
      input.focus();
      input.select();
      feedback.textContent = 'Selecione e copie a URL do catálogo exibida no campo.';
    }
  });

  $('[data-copy-mcp-url]')?.addEventListener('click', async () => {
    const input = $('[id="anarosa-mcp-url"]');
    const feedback = $('[data-mcp-copy-status]');
    if (!input) return;
    try {
      await navigator.clipboard.writeText(input.value);
      feedback.textContent = 'URL MCP copiada. Cole-a em ChatGPT → Plugins → Adicionar servidor MCP personalizado.';
    } catch {
      input.focus();
      input.select();
      feedback.textContent = 'Selecione e copie a URL MCP exibida no campo.';
    }
  });

  // ---------------------------------------------------------------
  // CONFIGURAÇÕES
  // ---------------------------------------------------------------
  async function loadSettings() {
    const session = await window.GestaoAuth.getSession();
    const email = session?.user?.email || '—';
    if(appView.hidden||currentPage()!=='configuracoes')return;
    $('[data-settings-email]').textContent = email;
    const at=email.lastIndexOf('@');
    $('[data-settings-email-mask]').textContent=at>0?email.slice(0,1)+'•••'+email.slice(at):email;
    await loadSecurity();
  }

  $('[data-settings-password-details]').addEventListener('toggle',event=>{
    if(!event.currentTarget.open&&!$('[data-password-change-submit]').disabled){
      $('[data-password-change-form]').reset();
      $('[data-password-feedback]').hidden=true;
    }
  });
  $('[data-password-change-form]')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const currentPassword = form.elements.namedItem('currentPassword').value;
    const newPassword = form.elements.namedItem('newPassword').value;
    const confirmation = form.elements.namedItem('confirmPassword').value;
    const feedback = $('[data-password-feedback]');
    const submit = $('[data-password-change-submit]');
    const setFeedback = (message, kind) => {
      feedback.textContent = message;
      feedback.dataset.kind = kind;
      feedback.hidden = false;
    };

    if (!currentPassword) return setFeedback('Informe sua senha atual.', 'error');
    const passwordIssue = window.AnarosaPassword.validate(newPassword);
    if (passwordIssue) return setFeedback(passwordIssue, 'error');
    if (newPassword !== confirmation) return setFeedback('As novas senhas não coincidem.', 'error');
    if (newPassword === currentPassword) return setFeedback('Escolha uma senha diferente da atual.', 'error');
    feedback.hidden = true;
    submit.disabled = true;
    submit.textContent = 'Salvando…';
    try {
      await window.GestaoAuth.changePassword(currentPassword, newPassword);
      form.reset();
      setFeedback('Senha alterada com sucesso. Use a nova senha no próximo acesso.', 'success');
    } catch (err) {
      const message = err?.message === 'A senha atual está incorreta.'
        ? 'A senha atual está incorreta.'
        : err?.message === 'Sua sessão expirou. Entre novamente.'
          ? err.message
          : 'Não foi possível alterar sua senha. Tente novamente.';
      setFeedback(message, 'error');
    } finally {
      submit.disabled = false;
      submit.textContent = 'Salvar nova senha';
    }
  });

  // ---------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------
  async function updateUserBadge() {
    const session = await window.GestaoAuth.getSession();
    $('[data-current-user-email]').textContent = session?.user?.email || '—';
  }

  function startApp() {
    updateUserBadge();
    if (!window.location.hash) window.location.hash = '#/dashboard';
    renderRoute();
  }

  async function boot() {
    if (!window.GestaoAuth.isConfigured()) {
      showLogin('Painel não configurado neste ambiente (js/config.js).');
      $('[data-login-submit]').disabled = true;
      return;
    }

    window.GestaoAuth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') showLogin();
    });

    const session = await window.GestaoAuth.getSession();
    if (!session) {
      showLogin();
      return;
    }
    // sessão existente (reload) — confirma de novo contra store_admins
    try {
      if(!await authorizePanel())return;
      showApp();
      startApp();
    } catch (err) {
      await window.GestaoAuth.signOut();
      showLogin(err && err.status === 401 ? 'Sessão expirada. Faça login novamente.' : 'Não foi possível validar sua sessão.');
    }
  }

  boot();
})();


/* QR exclusivo ANAROSA; o segredo Evolution permanece no servidor. */
(function(){
  'use strict';
  const card=document.querySelector('[data-whatsapp-connection]');
  if(!card)return;
  const get=s=>card.querySelector(s),status=get('[data-wa-status]'),qr=get('[data-wa-qr]'),image=get('[data-wa-image]'),connect=get('[data-wa-connect]'),check=get('[data-wa-check]'),hide=get('[data-wa-hide]');
  let timer=null,expiry=null,busy=false,epoch=0;
  function clear(){epoch++;clearInterval(timer);clearTimeout(expiry);timer=null;expiry=null;qr.hidden=true;hide.hidden=true;image.removeAttribute('src');}
  function setBusy(v){busy=v;connect.disabled=v;check.disabled=v;}
  function active(){return location.hash==='#/integracao'&&!document.querySelector('[data-view="app"]')?.hidden;}
  async function request(method){
    const session=await window.GestaoAuth.getSession();
    if(!session?.access_token)throw Error('Entre novamente na Gestão.');
    const cfg=window.ANAROSA_CONFIG;
    const url=cfg.supabaseUrl.replace(/\/+$/,'')+'/functions/v1/admin-whatsapp-connection';
    const res=await fetch(url,{method,headers:{Authorization:'Bearer '+session.access_token,apikey:cfg.supabaseAnonKey},cache:'no-store',signal:AbortSignal.timeout(30000)});
    const data=await res.json().catch(()=>({}));
    if(!res.ok||!data.ok)throw Error(data.message||'Não foi possível consultar a conexão.');
    return data;
  }
  async function run(method,poll=false){
    if(busy||!active())return;
    const ticket=epoch;setBusy(true);
    if(!poll)status.textContent=method==='POST'?'Gerando QR Code…':'Verificando conexão…';
    try{
      const data=await request(method);
      if(ticket!==epoch||!active())return;
      if(data.state==='open'){clear();status.textContent='Conectado';return;}
      if(method==='POST'){
        if(typeof data.qr==='string'&&/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(data.qr)&&data.qr.length<300000){
          clear();image.src=data.qr;qr.hidden=false;hide.hidden=false;status.textContent='Aguardando leitura';
          timer=setInterval(()=>run('GET',true),5000);
          expiry=setTimeout(()=>{clear();status.textContent='QR expirado. Gere outro.';},45000);
        }else{clear();status.textContent='QR indisponível. Tente novamente.';}
      }else if(!poll){status.textContent=data.state==='connecting'?'Aguardando conexão':'Desconectado';}
    }catch(err){if(ticket===epoch&&active()){clear();status.textContent=err.message||'Falha na conexão.';}}
    finally{setBusy(false);}
  }
  connect.addEventListener('click',()=>{clear();run('POST');});
  check.addEventListener('click',()=>run('GET'));
  hide.addEventListener('click',()=>{clear();status.textContent='QR Code ocultado.';});
  window.addEventListener('hashchange',()=>{clear();if(active())run('GET');});
  window.addEventListener('pagehide',clear);
  window.GestaoAuth.onAuthStateChange((event)=>{if(event==='SIGNED_OUT')clear();});
  const appView=document.querySelector('[data-view="app"]');
  if(appView)new MutationObserver(()=>{if(active())run('GET');else clear();}).observe(appView,{attributes:true,attributeFilter:['hidden']});
  if(active())run('GET');
})();

/* Estado visual das integrações, sem inventar conexões. */
(function(){
  const root=document.querySelector('[data-page="integracao"]');
  if(!root)return;
  const $=s=>root.querySelector(s);
  const fields=['[data-wa-status]','[data-meli-status]','[data-shopee-status]'];
  function style(el){
    const t=el.textContent.trim();
    el.dataset.kind=/^(Conectado|Canal encontrado)$/.test(t)?'connected':/^(Aguardando|Gerando|Consultando|Verificando|Preparando|QR expirado|QR ocultado)/.test(t)?'pending':/^(Não verificado|Desconectado|Não encontrado|Não autorizado|Canal não encontrado)$/.test(t)?'neutral':'error';
  }
  for(const selector of fields){const el=$(selector);if(el){style(el);new MutationObserver(()=>style(el)).observe(el,{childList:true,characterData:true,subtree:true});}}
  const status=$('[data-shopee-status]'), feedback=$('[data-shopee-feedback]'), btn=$('[data-shopee-verify]');
  let checked=false;
  async function shopee(){
    if(btn.disabled)return;
    btn.disabled=true;status.textContent='Consultando…';feedback.textContent='';
    try{const result=await window.GestaoApi.inspectMarketplaceChannels();
      if(!result.available){status.textContent='Não verificado';feedback.textContent='Consulta ao Bling indisponível.';return;}
      const channel=result.shopeeBling?.channel;
      status.textContent=channel?'Canal encontrado':'Canal não encontrado';
      feedback.textContent=channel?channel.name+' via Bling · publicação automatizada não homologada.':'Canal Shopee 02 não confirmado; confira a integração no Bling.';
      checked=true;
    }catch{status.textContent='Não verificado';feedback.textContent='Não foi possível consultar o Bling.';}
    finally{btn.disabled=false;}
  }
  btn.addEventListener('click',shopee);
  function onRoute(){if(location.hash==='#/integracao'&&!document.querySelector('[data-view="app"]')?.hidden&&!checked)shopee();}
  window.addEventListener('hashchange',onRoute);
  const app=document.querySelector('[data-view="app"]');
  if(app)new MutationObserver(onRoute).observe(app,{attributes:true,attributeFilter:['hidden']});
  onRoute();
})();
