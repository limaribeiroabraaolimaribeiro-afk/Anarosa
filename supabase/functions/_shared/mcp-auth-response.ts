/** OAuth challenge responses for MCP; do not expose upstream errors. */
export function mcpAuthFailure(reason: 'missing_session' | 'invalid_session' | 'forbidden' | 'unavailable', metadataUrl: string): Response {
  const headers = new Headers({'Content-Type':'application/json','Cache-Control':'no-store'});
  let status: number;
  let message: string;
  switch (reason) {
    case 'missing_session':
    case 'invalid_session':
      status = 401;
      headers.set('WWW-Authenticate', 'Bearer resource_metadata="' + metadataUrl + '"' + (reason === 'invalid_session' ? ', error="invalid_token"' : ''));
      message = 'Sessão administrativa ausente ou expirada. Reconecte o MCP com sua conta da Gestão ANAROSA.';
      break;
    case 'forbidden':
      status = 403;
      message = 'Conta autenticada sem permissão administrativa ativa na Gestão ANAROSA. Solicite a liberação ao administrador.';
      break;
    default:
      status = 503;
      message = 'Não foi possível verificar a autorização. Tente novamente mais tarde.';
  }
  return new Response(JSON.stringify({error:reason,message}),{status,headers});
}
