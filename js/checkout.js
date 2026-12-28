/**
 * ANAROSA — checkout.html
 *
 * Fluxo: carrinho → dados do cliente → entrega/retirada → pagamento →
 * revisão → confirmação. Preço/estoque exibidos aqui (inclusive na
 * revisão) são só para conveniência do cliente; a fonte de verdade é
 * SEMPRE o backend:
 *   - antes da revisão, revalida cada item via storefront-product
 *     (mesma API pública da vitrine) e avisa se preço/estoque mudaram;
 *   - ao confirmar, envia só slug + variação + quantidade para
 *     storefront-checkout — NUNCA envia preço. O backend recalcula
 *     tudo e rejeita item inativo/sem estoque/variação inexistente.
 *
 * Pagamento:
 *   - "infinitepay" → paga de verdade, online, via Checkout Integrado da
 *     InfinitePay (infinitepay-create-payment cria o link; o cliente é
 *     redirecionado para escolher Pix ou cartão no domínio da InfinitePay).
 *     Nenhum dado de cartão passa pelo nosso site.
 *   - "whatsapp" → atendimento sem cobrança online; vai direto para
 *     a tela de confirmação local.
 * A criação do pedido no Bling continua desativada
 * (BLING_ORDER_SYNC_ENABLED=false) — nenhum endpoint deste fluxo chama
 * o Bling.
 */
(function () {
  'use strict';

  const cfg = window.ANAROSA_CONFIG || {};
  const baseUrl = cfg.functionsBaseUrl || (cfg.supabaseUrl ? `${cfg.supabaseUrl.replace(/\/+$/, '')}/functions/v1` : '');
  const placeholderImage = cfg.placeholderImage || '';
  const cart = window.AnarosaCart.createCartService();

  const STEPS = ['cart', 'customer', 'delivery', 'payment', 'review', 'confirmation'];
  const DRAFT_KEY = 'anarosa_checkout_draft_v1';

  function escapeHtml(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  function formatPrice(value) {
    return Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function loadDraft() {
    try {
      return JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}');
    } catch {
      return {};
    }
  }
  function saveDraft() {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* ignore */ }
  }

  const draft = Object.assign(
    { customer: {}, shipping: { method: 'pickup', address: null }, payment: { method: 'infinitepay' } },
    loadDraft(),
  );

  // Rascunhos antigos podiam armazenar "pix" ou "card_on_pickup".
  // Ambas as opções agora devem abrir o checkout da InfinitePay.
  if (!['infinitepay', 'whatsapp'].includes(draft.payment?.method)) {
    draft.payment = { method: 'infinitepay' };
  }

  const panels = {};
  document.querySelectorAll('[data-panel]').forEach((el) => { panels[el.dataset.panel] = el; });
  const stepIndicators = {};
  document.querySelectorAll('[data-step-indicator]').forEach((el) => { stepIndicators[el.dataset.stepIndicator] = el; });
  const bannerEl = document.querySelector('[data-checkout-banner]');
  const toastEl = document.querySelector('[data-toast]');

  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('is-visible');
    setTimeout(() => toastEl.classList.remove('is-visible'), 2600);
  }

  function showBanner(msg) {
    if (!bannerEl) return;
    bannerEl.hidden = !msg;
    bannerEl.textContent = msg || '';
  }

  function showStep(step) {
    Object.entries(panels).forEach(([key, el]) => { if (el) el.hidden = key !== step; });
    const idx = STEPS.indexOf(step);
    Object.entries(stepIndicators).forEach(([key, el]) => {
      const i = STEPS.indexOf(key);
      el.classList.toggle('is-active', key === step);
      if(key===step)el.setAttribute('aria-current','step');else el.removeAttribute('aria-current');
      el.classList.toggle('is-done', i >= 0 && idx >= 0 && i < idx);
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (step === 'review') runReview();
  }

  /* -----------------------------------------------------------
     Etapa 1 — Carrinho
     ----------------------------------------------------------- */
  function renderCartStep() {
    const items = cart.getItems();
    const el = document.querySelector('[data-checkout-cart-items]');
    if (!el) return;
    const count=cart.getCount();
    document.querySelector('[data-checkout-item-count]').textContent='('+count+(count===1?' item)':' itens)');
    document.querySelector('[data-checkout-subtotal-row]').hidden=!items.length;
    document.querySelector('[data-checkout-subtotal]').textContent=formatPrice(cart.getSubtotal());
    document.querySelector('[data-next="cart"]').disabled=!items.length;
    if (!items.length) {
      el.innerHTML = '<p class="cart-empty">Seu carrinho está vazio. <a href="index.html#novidades">Voltar para a loja</a>.</p>';
      return;
    }
    el.innerHTML = items.map((item) => `
      <div class="cart-item" data-cart-item="${escapeHtml(item.key)}">
        <img src="${escapeHtml(item.image || placeholderImage)}" alt="${escapeHtml(item.name)}" loading="lazy" onerror="this.onerror=null;this.src='${escapeHtml(placeholderImage)}';">
        <div class="checkout-cart-copy">
          <p class="cart-item-name">${escapeHtml(item.name)}</p>
          ${[item.size, item.color].filter(Boolean).length ? `<p class="cart-item-attrs">${escapeHtml([item.size, item.color].filter(Boolean).join(' · '))}</p>` : ''}
          <p class="cart-item-price">${formatPrice(item.unitPrice * item.quantity)}</p>
          <div class="cart-qty">
            <button type="button" data-qty-dec="${escapeHtml(item.key)}" aria-label="Diminuir quantidade">−</button>
            <span>${item.quantity}</span>
            <button type="button" data-qty-inc="${escapeHtml(item.key)}" aria-label="Aumentar quantidade">+</button>
          </div>
        </div>
        <button type="button" class="cart-item-remove" data-qty-remove="${escapeHtml(item.key)}" aria-label="Remover ${escapeHtml(item.name)}" title="Remover item">×</button>
      </div>`).join('');
    el.querySelectorAll('[data-qty-inc]').forEach((b) => b.addEventListener('click', () => {
      const it = cart.getItems().find((i) => i.key === b.dataset.qtyInc);
      if (!it) return;
      const result = cart.updateQuantity(it.key, it.quantity + 1);
      if (result.clamped) showToast(`Estoque disponível: ${result.maxQuantity} unidade(s).`);
    }));
    el.querySelectorAll('[data-qty-dec]').forEach((b) => b.addEventListener('click', () => {
      const it = cart.getItems().find((i) => i.key === b.dataset.qtyDec);
      if (it) cart.updateQuantity(it.key, it.quantity - 1);
    }));
    el.querySelectorAll('[data-qty-remove]').forEach((b) => b.addEventListener('click', () => cart.removeItem(b.dataset.qtyRemove)));
  }
  cart.onChange(renderCartStep);
  renderCartStep();

  /* -----------------------------------------------------------
     Etapa 2 — Dados do cliente
     ----------------------------------------------------------- */
  const customerForm = document.querySelector('[data-form-customer]');
  if (customerForm) {
    customerForm.name.value = draft.customer.name || '';
    customerForm.phone.value = draft.customer.phone || '';
    customerForm.email.value = draft.customer.email || '';
    customerForm.document.value = draft.customer.document || '';
  }

  // Optional reminders do not participate in order creation or payment.
  const recoveryForm=customerForm, recoveryConsent=recoveryForm.elements.recoveryConsent;
  const recoveryResult=document.querySelector('[data-recovery-result]'),recoveryStatus=document.querySelector('[data-recovery-status]'),recoverySave=document.querySelector('[data-recovery-save]');
  const recoveryCard=document.querySelector('.checkout-recovery--offer'),recoveryCompact=document.querySelector('[data-recovery-compact]'),recoveryEdit=document.querySelector('[data-recovery-edit]');
  const RECOVERY_KEY='anarosa_cart_recovery_key_v1',RECOVERY_RECEIPT='anarosa_cart_recovery_receipt_v1';
  let recoveryKey=null,recoveryPhone='',recoveryActive=false,recoveryDone=false,recoveryTail=Promise.resolve(),recoveryLast=0;
  try{recoveryKey=sessionStorage.getItem(RECOVERY_KEY);}catch{}
  const normalizeRecoveryPhone=v=>{let s=String(v||'').replace(/\D/g,'');if(s.length===10||s.length===11)s='55'+s;return s;};
  function setRecoveryCompact(compact){recoveryCompact.hidden=!compact;recoveryCard.classList.toggle('is-compact',compact);}
  function recoveryUi(text){setRecoveryCompact(false);recoveryResult.hidden=false;recoveryStatus.textContent=text;}
  function forgetRecovery(){setRecoveryCompact(false);recoverySave.textContent='Confirmar lembrete';recoveryKey=null;recoveryPhone='';recoveryActive=false;try{sessionStorage.removeItem(RECOVERY_KEY);sessionStorage.removeItem(RECOVERY_RECEIPT);}catch{}}
  function recoveryRequest(body,keepalive=false){
    const task=async()=>{if(!baseUrl)throw Error('Serviço indisponível.');const headers={'Content-Type':'application/json',Accept:'application/json'};if(cfg.supabaseAnonKey){headers.apikey=cfg.supabaseAnonKey;headers.Authorization='Bearer '+cfg.supabaseAnonKey;}
      const res=await fetch(baseUrl+'/storefront-cart-recovery',{method:'POST',headers,body:JSON.stringify(body),keepalive,signal:AbortSignal.timeout(12000)});const d=await res.json();if(!res.ok||!d.ok)throw Error(d.message||'Não foi possível registrar o lembrete.');return d;};
    const next=recoveryTail.then(task,task);recoveryTail=next.catch(()=>{});return next;
  }
  async function stopRecovery(action){
    const key=recoveryKey;recoveryActive=false;
    if(!key){recoveryResult.hidden=true;return;}
    try{await recoveryRequest({action,key},true);if(recoveryKey===key)forgetRecovery();recoveryResult.hidden=true;}catch{if(action==='cancel'&&recoveryKey===key){recoveryConsent.checked=true;recoveryUi('Não foi possível cancelar. Desmarque novamente para tentar ou fale com a loja.');}}
  }
  async function saveRecovery(explicit=false){
    if(recoveryDone||!recoveryConsent.checked)return;
    const name=recoveryForm.elements.name.value.trim(),phone=normalizeRecoveryPhone(recoveryForm.elements.phone.value),items=cart.getItems().map(i=>({slug:i.slug,variantBlingId:i.variantBlingId||null,quantity:i.quantity}));
    if(name.length<2||name.length>100||!/^55[1-9][0-9][0-9]{8,9}$/.test(phone)||!items.length){if(explicit)recoveryUi('Informe nome, WhatsApp e mantenha ao menos um item no carrinho.');return;}
    if(!explicit&&Date.now()-recoveryLast<30000)return;
    if(recoveryKey&&recoveryPhone&&recoveryPhone!==phone){await stopRecovery('cancel');if(recoveryKey)return;}
    if(!recoveryKey){if(!globalThis.crypto?.randomUUID){if(explicit)recoveryUi('Não foi possível gerar o lembrete. Continue a compra normalmente.');return;}recoveryKey=crypto.randomUUID();try{sessionStorage.setItem(RECOVERY_KEY,recoveryKey);}catch{}}
    const key=recoveryKey;recoveryPhone=phone;recoveryLast=Date.now();recoverySave.disabled=true;
    if(explicit)recoveryUi('Registrando lembrete…');
    try{await recoveryRequest({action:'save',key,name,phone,items,consent:true,version:'cart-v1'});
      if(recoveryKey!==key||recoveryDone||!recoveryConsent.checked)return;
      recoveryActive=true;
      recoverySave.textContent='Lembrete registrado';
      try{sessionStorage.setItem(RECOVERY_RECEIPT,key);}catch{}
      if(explicit){const hadFocus=document.activeElement===recoverySave;recoveryResult.hidden=true;setRecoveryCompact(true);if(hadFocus)recoveryEdit.focus({preventScroll:true});}
    }catch(e){if(recoveryKey===key&&!recoveryDone)recoveryUi(e.message+' Você pode continuar comprando normalmente.');}
    finally{recoverySave.disabled=false;}
  }
  if(recoveryKey){recoveryConsent.checked=true;let knownReceipt=false;try{knownReceipt=sessionStorage.getItem(RECOVERY_RECEIPT)===recoveryKey;}catch{}if(knownReceipt){recoverySave.textContent='Lembrete registrado';setRecoveryCompact(true);}else recoveryUi('Existe uma solicitação nesta sessão. Desmarque a autorização para cancelar ou confirme novamente.');}
  recoveryEdit.addEventListener('click',()=>{setRecoveryCompact(false);recoveryConsent.focus({preventScroll:true});});
  recoverySave.addEventListener('click',()=>{if(!recoveryConsent.checked){recoveryUi('Marque a autorização opcional para solicitar o lembrete.');return;}void saveRecovery(true);});
  recoveryConsent.addEventListener('change',()=>{if(!recoveryConsent.checked)void stopRecovery('cancel');});
  cart.onChange(()=>{if(recoveryKey&&!cart.getItems().length)void stopRecovery('cancel');else if(recoveryActive&&!recoveryDone)void saveRecovery();});
  setInterval(()=>{if(recoveryActive&&!recoveryDone&&!document.hidden)void saveRecovery();},5*60000);
  function validateCustomer() {
    const errEl = document.querySelector('[data-form-error="customer"]');
    const name = customerForm.name.value.trim();
    const phone = customerForm.phone.value.trim();
    if (!name || !phone) {
      errEl.textContent = 'Nome e WhatsApp/telefone são obrigatórios.';
      errEl.hidden = false;
      return false;
    }
    errEl.hidden = true;
    draft.customer = {
      name,
      phone,
      email: customerForm.email.value.trim() || null,
      document: customerForm.document.value.trim() || null,
    };
    saveDraft();
    if(recoveryActive&&recoveryConsent.checked)void saveRecovery();
    return true;
  }

  /* -----------------------------------------------------------
     Etapa 3 — Entrega / retirada
     ----------------------------------------------------------- */
  const addressForm = document.querySelector('[data-form-address]');
  const shippingRadios = document.querySelectorAll('input[name="shippingMethod"]');
  shippingRadios.forEach((r) => {
    if (draft.shipping.method === r.value) r.checked = true;
    r.addEventListener('change', () => { if (addressForm) addressForm.hidden = r.value !== 'delivery'; });
  });
  if (addressForm) {
    addressForm.hidden = draft.shipping.method !== 'delivery';
    if (draft.shipping.address) {
      Object.entries(draft.shipping.address).forEach(([k, v]) => { if (addressForm[k]) addressForm[k].value = v || ''; });
    }
  }

  function validateDelivery() {
    const errEl = document.querySelector('[data-form-error="delivery"]');
    const method = document.querySelector('input[name="shippingMethod"]:checked').value;
    if (method === 'delivery') {
      const required = ['zip', 'street', 'number', 'district', 'city', 'state'];
      const missing = required.filter((f) => !addressForm[f].value.trim());
      if (missing.length) {
        errEl.textContent = 'Preencha o endereço completo para entrega.';
        errEl.hidden = false;
        return false;
      }
    }
    errEl.hidden = true;
    draft.shipping = {
      method,
      address: method === 'delivery' ? {
        zip: addressForm.zip.value.trim(),
        street: addressForm.street.value.trim(),
        number: addressForm.number.value.trim(),
        complement: addressForm.complement.value.trim(),
        district: addressForm.district.value.trim(),
        city: addressForm.city.value.trim(),
        state: addressForm.state.value.trim().toUpperCase(),
      } : null,
    };
    saveDraft();
    return true;
  }

  /* -----------------------------------------------------------
     Etapa 4 — Pagamento (método online ou atendimento pelo WhatsApp)
     ----------------------------------------------------------- */
  document.querySelectorAll('input[name="paymentMethod"]').forEach((r) => {
    if (draft.payment.method === r.value) r.checked = true;
  });
  function validatePayment() {
    draft.payment = { method: document.querySelector('input[name="paymentMethod"]:checked').value };
    saveDraft();
    return true;
  }

  /* -----------------------------------------------------------
     Navegação entre etapas
     ----------------------------------------------------------- */
  document.querySelectorAll('[data-next]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const step = btn.dataset.next;
      if (step === 'cart' && cart.getItems().length === 0) { showToast('Seu carrinho está vazio.'); return; }
      if (step === 'customer' && !validateCustomer()) return;
      if (step === 'delivery' && !validateDelivery()) return;
      if (step === 'payment' && !validatePayment()) return;
      showStep(STEPS[STEPS.indexOf(step) + 1]);
    });
  });
  document.querySelectorAll('[data-back]').forEach((btn) => {
    btn.addEventListener('click', () => {
      showStep(STEPS[Math.max(STEPS.indexOf(btn.dataset.back) - 1, 0)]);
    });
  });

  /* -----------------------------------------------------------
     Etapa 5 — Revisão (revalida contra o catálogo público real)
     ----------------------------------------------------------- */
  async function fetchLatest(slug) {
    const url = new URL(`${baseUrl}/storefront-product`);
    url.searchParams.set('slug', slug);
    const res = await fetch(url.toString(), { headers: { Accept: 'application/json' } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`storefront-product HTTP ${res.status}`);
    const json = await res.json().catch(() => null);
    return json && json.product ? json.product : null;
  }

  const PAYMENT_LABELS = { infinitepay: 'Online pela InfinitePay (Pix ou cartão)', whatsapp: 'Combinar pelo WhatsApp' };

  let coupon=null,reviewSubtotal=0,couponSequence=0,reviewReady=false;
  const couponInput=document.querySelector('[data-coupon-input]'),couponApply=document.querySelector('[data-coupon-apply]'),couponRemove=document.querySelector('[data-coupon-remove]'),couponStatus=document.querySelector('[data-coupon-status]');
  const couponPanel=document.querySelector('[data-coupon-panel]'),vipPanel=document.querySelector('[data-coupon-vip]'),couponPeriod=document.querySelector('[data-coupon-period]'),vipPaste=document.querySelector('[data-vip-paste]');
  const vipKeyInput=document.querySelector('[data-vip-coupon-key]');
  const codeValue=()=>couponInput.value.trim().toUpperCase();
  const vipCode=()=>/^VIP/i.test(codeValue());
  function setCouponStatus(message='',kind='info'){couponStatus.textContent=message;couponStatus.dataset.kind=kind;}
  function refreshCouponHint(){couponPeriod.hidden=codeValue()!=='VIP0101';if(vipCode())vipPanel.open=true;}
  function clearCoupon(message='',kind='info'){
    const wasApplied=!!coupon;couponSequence++;coupon=null;if(wasApplied)couponPanel.open=true;
    couponPanel.hidden=false;couponInput.disabled=false;vipKeyInput.disabled=false;vipPaste.disabled=false;couponApply.disabled=!reviewReady;couponRemove.hidden=true;couponRemove.disabled=false;
    document.querySelector('[data-coupon-savings]').hidden=true;
    document.querySelector('[data-review-total]').textContent=formatPrice(reviewSubtotal);
    setCouponStatus(message,kind);
    if(reviewReady&&!confirmInFlight)document.querySelector('[data-confirm-order]').disabled=false;
  }
  vipKeyInput.addEventListener('input',()=>clearCoupon());
  couponInput.addEventListener('input',()=>{clearCoupon();refreshCouponHint();});
  vipKeyInput.addEventListener('paste',event=>{
    const raw=event.clipboardData?.getData('text')||'',key=raw.replace(/\s/g,'').toLowerCase();
    if(!/^[0-9a-f]{64}$/.test(key))return;
    event.preventDefault();vipKeyInput.value=key;clearCoupon();
  });
  vipPaste.addEventListener('click',async()=>{
    if(confirmInFlight||vipKeyInput.disabled)return;
    const seq=couponSequence;
    try {
      const key=(await navigator.clipboard.readText()).replace(/\s/g,'').toLowerCase();
      if(confirmInFlight||vipKeyInput.disabled||seq!==couponSequence)return;
      if(!/^[0-9a-f]{64}$/.test(key)){setCouponStatus('Copie a chave completa do WhatsApp e cole aqui.','error');vipKeyInput.focus();return;}
      vipKeyInput.value=key;clearCoupon();vipKeyInput.focus();
    }catch{vipKeyInput.focus();setCouponStatus('Toque e segure no campo para colar a chave.');}
  });
  [couponInput,vipKeyInput].forEach(input=>input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();couponApply.click();}}));
  couponRemove.addEventListener('click',()=>{couponInput.value='';vipKeyInput.value='';vipPanel.open=false;clearCoupon();refreshCouponHint();couponPanel.open=true;couponInput.focus();});
  couponApply.addEventListener('click',async()=>{
    if(!reviewReady||confirmInFlight)return;
    const code=codeValue();if(!/^[A-Z0-9_-]{3,24}$/.test(code)){clearCoupon('Informe um código válido.','error');couponInput.focus();return;}
    if(code==='VIP0101'&&!/^[a-f0-9]{64}$/i.test(vipKeyInput.value.trim())){vipPanel.open=true;setCouponStatus('Cole a chave pessoal recebida no WhatsApp.','error');vipKeyInput.focus();return;}
    clearCoupon();const seq=++couponSequence;couponApply.disabled=true;document.querySelector('[data-confirm-order]').disabled=true;setCouponStatus('Verificando cupom…');
    try{
      const items=cart.getItems().map(i=>({slug:i.slug,variantBlingId:i.variantBlingId||null,quantity:i.quantity}));
      const r=await fetch(baseUrl+'/storefront-checkout',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({quoteCoupon:true,couponCode:code,items,phone:draft.customer.phone,vipToken:vipKeyInput.value.trim().toLowerCase()}),signal:AbortSignal.timeout(15000)});
      const d=await r.json();if(seq!==couponSequence)return;if(!r.ok||!d.ok)throw Error(d.message||'Cupom indisponível.');
      if(!Number.isSafeInteger(d.subtotalCents)||!Number.isSafeInteger(d.discountCents)||d.discountCents<=0||d.totalCents!==d.subtotalCents-d.discountCents)throw Error('Resposta inválida.');
      if(d.subtotalCents!==Math.round(reviewSubtotal*100)){clearCoupon('O preço mudou. Revise o pedido e aplique novamente.');await runReview();return;}
      coupon={code,vipToken:vipKeyInput.value.trim().toLowerCase(),subtotal:d.subtotalCents,discount:d.discountCents,key:'coupon-'+crypto.randomUUID()};couponInput.value=code;couponInput.disabled=true;vipKeyInput.disabled=true;couponRemove.hidden=false;vipPaste.disabled=true;
      document.querySelector('[data-coupon-savings]').hidden=false;document.querySelector('[data-coupon-value]').textContent='− '+formatPrice(d.discountCents/100);document.querySelector('[data-review-total]').textContent=formatPrice(d.totalCents/100);document.querySelector('[data-coupon-applied-code]').textContent=code;setCouponStatus();couponPanel.open=false;couponPanel.hidden=true;
    }catch(e){if(seq===couponSequence){let message=e.message||'Não foi possível consultar o cupom.';if(/chave pessoal|chave VIP|cupom VIP/i.test(message))vipPanel.open=true;if(code==='VIP0101'&&/cupom indisponível, vencido ou sem utilizações restantes/i.test(message))message='Confira a data da oferta: VIP0101 vale somente em 01/01/2027, enquanto houver resgates disponíveis.';clearCoupon(message,'error');}}finally{if(seq===couponSequence){couponApply.disabled=!!coupon||!reviewReady;document.querySelector('[data-confirm-order]').disabled=!reviewReady;}}
  });
  async function runReview() {
    reviewReady=false;clearCoupon();couponApply.disabled=true;
    const items = cart.getItems();
    const loadingEl = document.querySelector('[data-review-loading]');
    const warningsEl = document.querySelector('[data-review-warnings]');
    const itemsEl = document.querySelector('[data-review-items]');
    const totalEl = document.querySelector('[data-review-total]');
    const confirmBtn = document.querySelector('[data-confirm-order]');
    const errEl = document.querySelector('[data-form-error="review"]');

    errEl.hidden = true;
    confirmBtn.disabled = true;
    if (loadingEl) loadingEl.hidden = false;
    if (warningsEl) { warningsEl.hidden = true; warningsEl.innerHTML = ''; }

    if (!baseUrl) {
      if (loadingEl) loadingEl.hidden = true;
      errEl.textContent = 'Catálogo não configurado. Não é possível confirmar o pedido neste ambiente.';
      errEl.hidden = false;
      return;
    }
    if (!items.length) {
      if (loadingEl) loadingEl.hidden = true;
      showStep('cart');
      return;
    }

    const uniqueSlugs = [...new Set(items.map((i) => i.slug))];
    const latestBySlug = {};
    try {
      const results = await Promise.all(uniqueSlugs.map((slug) => fetchLatest(slug)));
      uniqueSlugs.forEach((slug, i) => { latestBySlug[slug] = results[i]; });
    } catch (err) {
      if (loadingEl) loadingEl.hidden = true;
      errEl.textContent = 'Não foi possível confirmar o catálogo agora. Tente novamente em instantes.';
      errEl.hidden = false;
      console.error('[Anarosa checkout] falha ao revalidar catálogo:', err);
      return;
    }

    const warnings = [];
    const reviewItems = items.map((item) => {
      const latest = latestBySlug[item.slug];
      let currentUnitPrice = item.unitPrice;
      let currentStock = null;
      let unavailable = false;

      if (!latest) {
        unavailable = true;
        warnings.push(`"${item.name}" não está mais disponível.`);
      } else {
        const variant = item.variantBlingId ? (latest.variants || []).find((v) => v.blingId === item.variantBlingId) : null;
        if (item.variantBlingId && !variant) {
          unavailable = true;
          warnings.push(`A variação escolhida de "${item.name}" não está mais disponível.`);
        } else {
          const source = variant || latest;
          currentUnitPrice = source.promotionalPrice != null ? source.promotionalPrice : source.price;
          currentStock = source.stock;
          if (source.available === false) {
            unavailable = true;
            warnings.push(`"${item.name}" está esgotado.`);
          } else if (currentStock != null && currentStock < item.quantity) {
            warnings.push(`Estoque de "${item.name}" mudou (disponível: ${currentStock}).`);
          }
          if (currentUnitPrice != null && Math.abs(currentUnitPrice - item.unitPrice) > 0.001) {
            warnings.push(`O preço de "${item.name}" foi atualizado para ${formatPrice(currentUnitPrice)}.`);
          }
        }
      }
      return { ...item, currentUnitPrice: currentUnitPrice != null ? currentUnitPrice : item.unitPrice, currentStock, unavailable };
    });

    if (loadingEl) loadingEl.hidden = true;

    if (itemsEl) {
      itemsEl.innerHTML = reviewItems.map((it) => `
        <div class="checkout-review-item">
          <span>${escapeHtml(it.name)} × ${it.quantity}${it.unavailable ? ' <strong>(indisponível)</strong>' : ''}
            ${[it.size, it.color].filter(Boolean).length ? `<small>${escapeHtml([it.size, it.color].filter(Boolean).join(' · '))}</small>` : ''}
          </span>
          <span>${formatPrice(it.currentUnitPrice * it.quantity)}</span>
        </div>`).join('');
    }

    const total = reviewItems.filter((i) => !i.unavailable).reduce((sum, i) => sum + i.currentUnitPrice * i.quantity, 0);
    reviewSubtotal=total;
    if (totalEl) totalEl.textContent = formatPrice(total);

    const custEl = document.querySelector('[data-review-customer]');
    if (custEl) custEl.textContent = `${draft.customer.name} — ${draft.customer.phone}${draft.customer.email ? ' — ' + draft.customer.email : ''}`;

    const delEl = document.querySelector('[data-review-delivery]');
    if (delEl) {
      delEl.textContent = draft.shipping.method === 'pickup'
        ? 'Retirar na loja — Anarosa Textil, Luiz Alves - SC'
        : `Entrega: ${draft.shipping.address.street}, ${draft.shipping.address.number} — ${draft.shipping.address.city}/${draft.shipping.address.state} (frete a combinar)`;
    }

    const payEl = document.querySelector('[data-review-payment]');
    if (payEl) payEl.textContent = PAYMENT_LABELS[draft.payment.method] || draft.payment.method;

    if (warnings.length && warningsEl) {
      warningsEl.hidden = false;
      warningsEl.innerHTML = `<strong>Atenção:</strong><ul>${warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul>`;
    }

    confirmBtn.disabled = reviewItems.some((i) => i.unavailable) || reviewItems.length === 0;
    reviewReady=!confirmBtn.disabled;couponApply.disabled=!reviewReady;
  }

  /* -----------------------------------------------------------
     Confirmar pedido — backend é a fonte final de verdade
     ----------------------------------------------------------- */
  let confirmInFlight = false;
  document.querySelector('[data-confirm-order]')?.addEventListener('click', async () => {
    if (confirmInFlight) return; // bloqueia duplo clique
    confirmInFlight = true;
    const confirmBtn = document.querySelector('[data-confirm-order]');
    const errEl = document.querySelector('[data-form-error="review"]');
    errEl.hidden = true;
    confirmBtn.disabled = true;
    const originalLabel = confirmBtn.textContent;
    confirmBtn.textContent = 'Enviando pedido...';
    couponApply.disabled=true;couponRemove.disabled=true;couponInput.disabled=true;vipKeyInput.disabled=true;vipPaste.disabled=true;

    const items = cart.getItems().map((i) => ({ slug: i.slug, variantBlingId: i.variantBlingId || null, quantity: i.quantity }));
    const payload = {
      customer: draft.customer,
      shipping: { method: draft.shipping.method, address: draft.shipping.address || null },
      payment: draft.payment,
      items,
      ...(coupon?{couponCode:coupon.code,vipToken:coupon.vipToken,idempotencyKey:coupon.key,expectedSubtotalCents:coupon.subtotal,expectedDiscountCents:coupon.discount}:{}),
    };

    try {
      const res = await fetch(`${baseUrl}/storefront-checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        errEl.textContent = json.message || 'Não foi possível confirmar o pedido. Revise os itens e tente novamente.';
        errEl.hidden = false;
        confirmBtn.textContent = originalLabel;
        confirmBtn.disabled = false;
        confirmInFlight = false;
        const failure=errEl.textContent;
        couponRemove.disabled=false;
        await runReview(); // estoque/preço podem ter mudado
        errEl.textContent=failure;errEl.hidden=false;
        return;
      }

      recoveryDone=true;
      void stopRecovery('close');
      // A InfinitePay oferece Pix ou cartão no checkout externo.
      // Somente "whatsapp" não inicia uma cobrança online.
      if (draft.payment.method !== 'infinitepay') {
        cart.clear();
        try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
        const orderIdEl = document.querySelector('[data-confirmation-order-id]');
        if (orderIdEl) orderIdEl.textContent = json.orderId || '—';
        showStep('confirmation');
        return;
      }

      confirmBtn.textContent = 'Preparando pagamento...';
      const payRes = await fetch(`${baseUrl}/infinitepay-create-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ orderId: json.orderId }),
      });
      const payJson = await payRes.json().catch(() => ({}));
      if (payRes.ok && payJson.paymentUrl) {
        try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
        window.location.href = payJson.paymentUrl;
        return;
      }
      if (payRes.ok && payJson.alreadyPaid) {
        cart.clear();
        try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
        window.location.href = `pedido-confirmado.html?token=${encodeURIComponent(payJson.publicToken)}`;
        return;
      }
      // Falha ao criar o link de pagamento — o pedido já existe (idempotente:
      // clicar em "tentar novamente" reaproveita o mesmo pedido/link, nunca
      // cria um pedido duplicado, pois storefront-checkout já é idempotente
      // e infinitepay-create-payment reaproveita payment_url se já existir).
      errEl.textContent = payJson.message || 'Não foi possível iniciar o pagamento agora. Tente novamente em alguns instantes.';
      errEl.hidden = false;
      confirmBtn.textContent = 'Tentar pagamento novamente';
      confirmBtn.disabled = false;
      confirmInFlight = false;
      // Preserve the applied coupon/key for payment-link retry. Never create a second order.
      couponRemove.disabled=!!coupon;couponInput.disabled=!!coupon;vipKeyInput.disabled=!!coupon;vipPaste.disabled=!!coupon;couponApply.disabled=!!coupon||!reviewReady;
    } catch (err) {
      errEl.textContent = 'Falha de conexão. Verifique sua internet e tente novamente.';
      errEl.hidden = false;
      confirmBtn.textContent = originalLabel;
      confirmBtn.disabled = false;
      confirmInFlight = false;
      couponRemove.disabled=!!coupon;couponInput.disabled=!!coupon;vipKeyInput.disabled=!!coupon;vipPaste.disabled=!!coupon;couponApply.disabled=!!coupon||!reviewReady;
      console.error('[Anarosa checkout] falha ao confirmar pedido:', err);
    }
  });

  /* -----------------------------------------------------------
     WhatsApp (confirmação)
     ----------------------------------------------------------- */
  const WHATSAPP_NUMBER = '554730911041';
  document.querySelectorAll('[data-whatsapp-link]').forEach((el) => {
    const text = encodeURIComponent('Olá! Acabei de fazer um pedido no site da Anarosa e gostaria de confirmar os detalhes.');
    el.setAttribute('href', `https://wa.me/${WHATSAPP_NUMBER}?text=${text}`);
  });

  if (!baseUrl) showBanner('Catálogo não configurado (js/config.js). O checkout não pode ser concluído neste ambiente.');

  showStep('cart');
})();
