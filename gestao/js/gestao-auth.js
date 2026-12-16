/**
 * Gestão Anarosa — autenticação (Supabase Auth real).
 *
 * NUNCA usa senha hardcoded nem o INTEGRATION_ADMIN_SECRET. O login é
 * feito direto contra o Supabase Auth (supabase-js + anon key — a anon
 * key é pública por design, não é segredo). A sessão do usuário
 * (access_token) é o que vai no header Authorization das chamadas às
 * Edge Functions admin-*; o backend confere de novo, contra
 * store_admins, se esse usuário pode mesmo usar o painel — um login
 * válido no Supabase Auth não basta por si só.
 *
 * service_role, BLING_CLIENT_SECRET e tokens do Bling nunca existem
 * neste arquivo nem em nenhum outro sob /gestao/.
 */
(function () {
  'use strict';

  const cfg = window.ANAROSA_CONFIG || {};
  let client = null;

  if (!window.supabase || typeof window.supabase.createClient !== 'function') {
    console.error('[GestaoAuth] biblioteca supabase-js não carregou (CDN indisponível?).');
  } else if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) {
    console.error('[GestaoAuth] supabaseUrl/supabaseAnonKey não configurados em js/config.js.');
  } else {
    client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'anarosa-gestao-auth' },
    });
  }

  function assertClient() {
    if (!client) throw new Error('Supabase Auth não está configurado neste ambiente.');
    return client;
  }

  async function signIn(email, password) {
    const { data, error } = await assertClient().auth.signInWithPassword({ email, password });
    if (error) throw error;
    return data.session;
  }

  /**
   * Envia o link oficial do Supabase Auth. A URL precisa estar autorizada
   * em Authentication > URL Configuration > Redirect URLs.
   */
  async function requestPasswordReset(email) {
    const redirectTo = new URL('redefinir-senha.html', window.location.href);
    redirectTo.search = '';
    redirectTo.hash = '';
    const { error } = await assertClient().auth.resetPasswordForEmail(email, {
      redirectTo: redirectTo.toString(),
    });
    if (error) throw error;
  }

  // Reautenticação isolada: não substitui a sessão principal AAL2.
  async function confirmCurrentPassword(password) {
    const {data,error}=await assertClient().auth.getUser();
    if(error||!data?.user?.id||!data.user.email)throw new Error('Sua sessão expirou. Entre novamente.');
    const isolated=window.supabase.createClient(cfg.supabaseUrl,cfg.supabaseAnonKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,storageKey:'anarosa-reauth-'+crypto.randomUUID()}});
    try {
      const result=await isolated.auth.signInWithPassword({email:data.user.email,password});
      if(result.error||result.data?.user?.id!==data.user.id)throw new Error('A senha atual está incorreta.');
    }finally{try{await isolated.auth.signOut({scope:'local'});}catch{/* no persistent storage */}}
  }
  async function changePassword(currentPassword,newPassword) {
    const issue=window.AnarosaPassword.validate(newPassword);
    if(issue)throw new Error(issue);
    await confirmCurrentPassword(currentPassword);
    const {error}=await assertClient().auth.updateUser({password:newPassword});
    if(error)throw error;
  }
  async function mfaState(){
    // One authoritative Auth lookup, using the same session token. Avoid
    // parallel SDK session locks and legacy MFA helper JWT parsing.
    const auth=assertClient().auth;
    const sessionResult=await auth.getSession();
    if(sessionResult.error)throw sessionResult.error;
    const token=sessionResult.data?.session?.access_token;
    if(typeof token!=='string')throw Error('Sessão indisponível.');
    const result=await auth.getUser(token);
    if(result.error||!result.data?.user?.id)throw result.error||Error('Usuário não confirmado.');
    let claims;
    try{
      const part=token.split('.');
      if(part.length!==3||!part[1])throw Error('JWT');
      const encoded=part[1].replace(/-/g,'+').replace(/_/g,'/');
      const bytes=Uint8Array.from(atob(encoded.padEnd(Math.ceil(encoded.length/4)*4,'=')),c=>c.charCodeAt(0));
      claims=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    }catch{throw Error('Estado da sessão inválido.');}
    if(claims.sub!==result.data.user.id||!['aal1','aal2'].includes(claims.aal))throw Error('Estado da sessão não confirmado.');
    const factors=result.data.user.factors;
    if(factors!=null&&!Array.isArray(factors))throw Error('Estado de autenticação indisponível.');
    const verified=(factors||[]).filter(f=>f.status==='verified');
    // UI routing only: the admin endpoint still checks authorization,
    // active session and required AAL independently on every request.
    return {current:claims.aal,next:verified.length?'aal2':claims.aal,
      factors:verified.filter(f=>f.factor_type==='totp')};
  }
  async function enrollMfa(password){
    await confirmCurrentPassword(password);
    const {data,error}=await assertClient().auth.mfa.enroll({factorType:'totp',friendlyName:'Gestão ANAROSA '+Date.now()});
    if(error)throw error;
    return data;
  }
  async function verifyMfa(factorId,code){
    if(!/^\d{6}$/.test(code)||!factorId)throw Error('Informe os seis dígitos.');
    const mfa=assertClient().auth.mfa;
    const c=await mfa.challenge({factorId});
    if(c.error)throw c.error;
    const v=await mfa.verify({factorId,challengeId:c.data.id,code});
    if(v.error)throw v.error;
    return v.data;
  }
  async function cancelMfa(id){
    const {error}=await assertClient().auth.mfa.unenroll({factorId:id});if(error)throw error;
  }
  async function revokeOtherSessions(){
    const {error}=await assertClient().auth.signOut({scope:'others'});if(error)throw error;
  }

  /** Só pode ser chamado após validar uma sessão de recuperação no link. */
  async function finishPasswordRecovery(newPassword) {
    const issue = window.AnarosaPassword.validate(newPassword);
    if (issue) throw new Error(issue);
    const auth = assertClient().auth;
    const { data } = await auth.getSession();
    if (!data?.session) throw new Error('Link de recuperação inválido ou expirado.');
    const { error } = await auth.updateUser({ password: newPassword });
    if (error) throw error;
    // Uma sessão temporária de recuperação não deve manter o painel aberto.
    await auth.signOut();
  }

  async function signOut() {
    if (!client) return;
    const {error}=await client.auth.signOut({scope:'local'});
    if(error)throw error;
  }

  async function getSession() {
    if (!client) return null;
    const { data } = await client.auth.getSession();
    return data.session ?? null;
  }

  /** dispara em SIGNED_IN, SIGNED_OUT, TOKEN_REFRESHED e falha de refresh. */
  function onAuthStateChange(callback) {
    if (!client) return () => {};
    const { data } = client.auth.onAuthStateChange((event, session) => callback(event, session));
    return () => data.subscription.unsubscribe();
  }

  window.GestaoAuth = {
    isConfigured: () => client !== null,
    mfaState,enrollMfa,verifyMfa,cancelMfa,revokeOtherSessions,
    signIn,
    requestPasswordReset,
    changePassword,
    finishPasswordRecovery,
    signOut,
    getSession,
    onAuthStateChange,
  };
})();
