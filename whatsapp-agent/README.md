# ANAROSA — chatbot determinístico para VPS

Node.js 22+, PM2 e Evolution API v2 existente. Não usa IA, dependências npm nem acesso administrativo. Consulta o catálogo público sincronizado pelo Bling (cache, não estoque direto). Fotos por URL HTTPS de hosts autorizados. Pedidos são encaminhados à equipe, sem expor dados privados.

## Implantação

1. Clone a branch do bot em diretório separado na VPS. Entre em whatsapp-agent. Verifique Node >=22, PM2 e porta 3013 livre.
2. Execute `node --test core.test.cjs` e `node --check server.cjs`.
3. `umask 077; cp .env.example .env`. Preencha localmente. Gere WEBHOOK_TOKEN com `openssl rand -hex 32`. Use a chave Evolution autorizada e a chave pública CATALOG_PUBLIC_KEY de js/config.js (nunca service_role). Mantenha BOT_ENABLED=false.
4. Crie a instância exclusiva **anarosa** na Evolution existente e conecte o número da loja via QR. Configure webhook POST http://HOST_PRIVADO_DA_VPS:3013/webhook/evolution/TOKEN (substitua TOKEN pelo segredo); habilite somente MESSAGES_UPSERT, webhookByEvents=false e webhookBase64=false. Se Evolution estiver em Docker, use endereço privado alcançável pelo container e configure HOST; firewall restrito à rede Evolution. Não exponha o webhook à internet nem registre o token em logs.
5. `pm2 start ecosystem.config.cjs`. Confira `curl http://127.0.0.1:3013/health` (ajuste ao HOST). Verifique logs com `pm2 logs anarosa-bot --lines 30`.
6. Valide a conexão e catálogo; habilite BOT_ENABLED=true em .env e execute `pm2 restart anarosa-bot`. Teste com número autorizado: oi, categoria, nome, foto, MAIS, ATENDENTE, VOLTAR AO ROBÔ. Confirme que outras instâncias não respondem. Execute `pm2 save` somente após confirmar os processos existentes.
7. Rollback: BOT_ENABLED=false + restart, ou `pm2 stop anarosa-bot`. Nunca reinicie todos os processos.

## Limitações e operação
- Sessões e deduplicação persistem em data/state.json; proteja o arquivo e backups. Um único processo. Deduplicação antes do envio evita reenvio em falha ambígua; webhook responde antes do processamento e reinício pode perder mensagens pendentes. Equipe deve verificar pendências.
- Atendimento humano pausa o bot por 4 horas no chat, sem notificação externa. Reativação pelo cliente. LID sem número alternativo é ignorado; somente mensagens com texto. Horários opcionais. Fotos de outros hosts exigem IMAGE_HOSTS. Rejeição 4xx de mídia aciona texto com link; falha ambígua não é repetida.
- Painel de gestão, rastreio autenticado de pedidos e teste ponta a ponta na VPS não incluídos. Não foi ativado em produção.
