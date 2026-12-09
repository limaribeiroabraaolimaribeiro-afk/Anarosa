# Gestão ANAROSA — fase 2: sessões e proteção do servidor

Migração de produção aplicada: 20261209153713_gestao_phase2_session_security.
A RPC valida administrador ativo e a sessão real do JWT após Auth.getUser. Controles de navegador: 30 minutos sem requisições administrativas e 8 horas desde a primeira validação; sessões antigas recebem janela de transição. OAuth mantém sua duração própria, com verificação de revogação. Não altera cargos, MFA, usuários ou senhas. A UI também bloqueia por inatividade de interação.

## Cobertura implantada
23 Edge Functions admin-* com guard compartilhado, servidor anarosa-mcp, e mercadolivre-oauth-callback (guard local). admin-whatsapp-connection chama admin-integration-status para verificar a autorização. Os bundles implantados foram recuperados do ambiente de produção antes da alteração, preservando código comercial e verify_jwt. Funções públicas e webhooks não foram alterados.

## Verificações
Banco: sessão existente aceita, sessão inexistente rejeitada, last_seen 31 minutos rejeitado, first_seen 9 horas rejeitado. Testes em transação revertida. RLS ativa, anon/authenticated sem EXECUTE na RPC, service_role sem leitura direta de auth.sessions. Security Advisor: informação esperada RLS sem policy na tabela privada; nenhuma nova advertência de função pública.

## Pendências e limite de escopo
A configuração nativa de Auth no Supabase hospedado não é acessível pela ferramenta de banco/Edge Functions. Ajustar mínimo de 15 caracteres, proteção contra senha vazada (advisor confirma desativada; depende de plano), rate limits e validade de recuperação via dashboard/Management API autorizado. Não desabilitar cadastro público sem verificar loja. Histórico completo de acessos e dispositivos ainda não foi implementado; session_activity é registro operacional, eliminado com a sessão. Testar login real, recuperação e MCP com uma sessão autorizada. A checagem de inatividade do servidor mede requisições; polling pode manter atividade, enquanto a UI mede interação. Em caso de erro da RPC o guard falha fechado. A autenticação 2FA e RBAC permanecem fases 3 e 4. O PR 47 deve ser atualizado sobre esta base e não deve aplicar uma segunda migração de sessões conflitante.
