/** Redefinição de senha iniciada pelo link de recuperação do Supabase Auth. */
(function () {
  'use strict';

  const form = document.querySelector('[data-reset-password-form]');
  const status = document.querySelector('[data-reset-status]');
  const submit = document.querySelector('[data-reset-submit]');
  let recoveryAuthorized = false;
  let completed = false;
  const mfaForm=document.querySelector('[data-reset-mfa-form]');
  let recoveryEventReceived=false;

  function message(text, kind) {
    status.textContent = text;
    status.dataset.kind = kind;
    status.hidden = false;
  }

  function boot() {
    if (!window.GestaoAuth.isConfigured()) {
      message('Autenticação indisponível neste momento.', 'error');
      return;
    }
    if (!window.ANAROSA_RECOVERY_LINK) {
      message('Este link é inválido ou expirou. Solicite um novo link na tela de login.', 'error');
      return;
    }
    // Uma sessão normal já aberta NÃO autoriza redefinição de senha.
    // Exige confirmação do Supabase de que o link é de recuperação.
    window.GestaoAuth.onAuthStateChange((event, session) => {
      if (event !== 'PASSWORD_RECOVERY' || !session?.access_token) return;
      recoveryEventReceived=true;
      // Execute Auth calls after the callback releases the SDK lock.
      setTimeout(async()=>{
        try{
          const state=await window.GestaoAuth.mfaState();
          if(state.current!=='aal2'&&(state.next==='aal2'||state.factors.length)){
            if(!state.factors.length)throw Error('Autenticador indisponível.');
            const select=mfaForm.querySelector('[data-reset-mfa-factor]');
            select.replaceChildren();
            for(const f of state.factors){const o=document.createElement('option');o.value=f.id;o.textContent=f.friendly_name||'Autenticador';select.append(o);}
            mfaForm.hidden=false;message('Confirme seu autenticador.', 'success');
          }else{recoveryAuthorized=true;form.hidden=false;message('Link validado. Informe sua nova senha.', 'success');}
        }catch{message('Não foi possível validar a proteção da conta. Solicite suporte.', 'error');}
      },0);
    });
    // Aguarda o processamento inicial do link pelo cliente Supabase.
    // Não confia só no hash da URL ou em uma sessão antiga já existente.
    window.GestaoAuth.getSession().then(() => {
      if (!recoveryEventReceived) {
        message('Este link é inválido ou expirou. Solicite um novo link na tela de login.', 'error');
      }
    }).catch(() => {
      message('Não foi possível validar o link. Solicite um novo na tela de login.', 'error');
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!recoveryAuthorized || form.hidden || completed) return;
    const password = form.elements.namedItem('password').value;
    const confirmation = form.elements.namedItem('confirmation').value;
    const passwordIssue = window.AnarosaPassword.validate(password);
    if (passwordIssue) return message(passwordIssue, 'error');
    if (password !== confirmation) return message('As senhas não coincidem.', 'error');
    submit.disabled = true;
    submit.textContent = 'Redefinindo…';
    try {
      // A autenticação é feita com o token temporário recebido no link.
      // Em seguida, a sessão é encerrada para exigir um novo login.
      await window.GestaoAuth.finishPasswordRecovery(password);
      completed = true;
      form.reset();
      form.hidden = true;
      message('Senha redefinida com sucesso! Volte ao login e entre com sua nova senha.', 'success');
    } catch {
      message('Não foi possível redefinir a senha. O link pode ter expirado. Solicite outro e tente novamente.', 'error');
    } finally {
      submit.disabled = false;
      submit.textContent = 'Redefinir senha';
    }
  });

  mfaForm.addEventListener('submit',async e=>{
    e.preventDefault();const b=mfaForm.querySelector('[data-reset-mfa-submit]');
    if(!recoveryEventReceived||mfaForm.hidden||b.disabled)return;
    b.disabled=true;
    try{
      await window.GestaoAuth.verifyMfa(mfaForm.querySelector('[data-reset-mfa-factor]').value,mfaForm.querySelector('[data-reset-mfa-code]').value.trim());
      const state=await window.GestaoAuth.mfaState();if(state.current!=='aal2')throw Error('AAL2 necessário.');
      mfaForm.reset();mfaForm.hidden=true;recoveryAuthorized=true;form.hidden=false;message('Autenticador confirmado. Informe sua nova senha.','success');
    }catch{message('Código inválido ou expirado. Confira e tente novamente.','error');}
    finally{b.disabled=false;}
  });
  boot();
})();
