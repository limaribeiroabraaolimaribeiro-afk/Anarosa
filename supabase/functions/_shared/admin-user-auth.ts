/**
 * Autenticação do painel /gestao/ — Supabase Auth (sessão real de
 * usuário), NÃO o INTEGRATION_ADMIN_SECRET usado pelas ferramentas de
 * desenvolvimento (bling-status, bling-sync-products etc.).
 *
 * O navegador envia `Authorization: Bearer <access_token>` — o token de
 * sessão do Supabase Auth do usuário logado (obtido via
 * supabase.auth.signInWithPassword no cliente). Isso NÃO é um segredo:
 * é o mecanismo padrão e seguro do Supabase Auth, pensado para estar no
 * navegador. O que nunca vai para o navegador é a SERVICE_ROLE_KEY.
 *
 * Fluxo:
 *   1. valida o token contra o Supabase Auth (garante que é uma sessão
 *      real, não forjada) — usa o client service_role só para chamar
 *      `auth.getUser(token)`, que verifica a assinatura/expiração;
 *   2. verifica se esse user_id está em store_admins com active=true —
 *      ter uma conta no Supabase Auth NÃO basta; precisa estar na
 *      allowlist. Sem isso, cadastro público (se algum dia existir)
 *      não daria acesso ao painel por si só;
 *   3. falha fechado: sem header, token inválido/expirado, ou usuário
 *      fora da allowlist → 401/403, sem detalhe interno.
 */
import type { Db } from './supabase.ts';
import { UnauthorizedError } from './errors.ts';
import { endpointAllowed, type AccessRole } from './gestao-security-policy.ts';

/** Preserva compatibilidade com os endpoints administrativos existentes. */
export class AdminAccessError extends UnauthorizedError {
  constructor(readonly reason: 'invalid_session' | 'forbidden' | 'unavailable', message: string) {
    super(message);
  }
}

export interface AdminUser {
  id: string;
  email: string;
  name: string | null;
  role: AccessRole;
  mfaVerified: boolean;
  mfaRequired: boolean;
  sessionLimits: boolean;
  aal: string;
}

function bearerToken(req: Request): string | null {
  const header = req.headers.get('authorization') ?? req.headers.get('Authorization');
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

/**
 * Resolve e autoriza o usuário administrativo da requisição.
 * Lança AdminAccessError (subclasse de UnauthorizedError). O MCP usa
 * a razão para distinguir sessão inválida, falta de acesso e indisponibilidade.
 */
export async function requireAdminUser(req: Request, db: Db): Promise<AdminUser> {
  const token = bearerToken(req);
  if (!token) {
    throw new AdminAccessError('invalid_session', 'Sessão administrativa ausente.');
  }

  const { data: userData, error: userError } = await db.auth.getUser(token);
  if (userError || !userData?.user) {
    throw new AdminAccessError('invalid_session', 'Sessão administrativa inválida ou expirada.');
  }

  const { data: admin, error: adminError } = await db
    .from('store_admins')
    .select('user_id, email, name, active')
    .eq('user_id', userData.user.id)
    .maybeSingle();

  if (adminError) {
    throw new AdminAccessError('unavailable', 'Não foi possível verificar a permissão administrativa.');
  }
  if (!admin || admin.active !== true) {
    throw new AdminAccessError('forbidden', 'Usuário não autorizado a acessar o painel administrativo.');
  }

  // getUser above has authenticated this exact token before reading its claims.
  let claims: { sub?: string; session_id?: string; aal?: string };
  try {
    const p=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
    claims=JSON.parse(atob(p.padEnd(Math.ceil(p.length/4)*4,'=')));
  } catch { throw new AdminAccessError('invalid_session','Sessão inválida.'); }
  if(claims.sub!==userData.user.id||!claims.session_id||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(claims.session_id))
    throw new AdminAccessError('invalid_session','Sessão inválida.');
  const {data:security,error:securityError}=await db.rpc('gestao_security_check',{p_user:admin.user_id,p_session:claims.session_id,p_aal:claims.aal??'aal1'});
  if(securityError||!security)throw new AdminAccessError('unavailable','Não foi possível validar a segurança da sessão.');
  if(security.ok!==true)throw new AdminAccessError(security.reason==='invalid_session'?'invalid_session':'forbidden',security.reason==='mfa_required'?'Confirme a autenticação em dois fatores.':'Acesso não autorizado.');
  const endpoint=new URL(req.url).pathname.split('/').filter(Boolean).pop()||'';
  if(!endpointAllowed(security.role,endpoint,req.method))throw new AdminAccessError('forbidden','Seu cargo não permite esta operação.');
  return { id:admin.user_id,email:admin.email,name:admin.name??null,role:security.role,mfaVerified:security.mfaVerified===true,mfaRequired:security.mfaRequired===true,sessionLimits:security.sessionLimits===true,aal:claims.aal??'aal1' };
}
