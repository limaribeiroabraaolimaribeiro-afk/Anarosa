# Clube VIP — mensagens automáticas no WhatsApp

O worker usa exclusivamente a instância Evolution `anarosa` e seu segredo existente `ANAROSA_EVOLUTION_INSTANCE_KEY`. Não altera webhook, chatbot ou a instância Day Lanches.

- Cadastro pendente: uma mensagem de confirmação com token aleatório de uso único (7 dias). Abrir o link não confirma; é necessário clicar no botão. O token fica no fragmento da URL e seu hash fica no banco.
- Autorização manual ou pelo link: um convite por WhatsApp ao grupo atualmente configurado.
- Cancelamento: impede novos envios.
- A fila tem chave única por cadastro/tipo. Após timeout ou resposta sem ID, marca como envio incerto; não tenta novamente automaticamente. A confirmação de API não significa leitura ou entrega.
- Cron: uma tentativa por minuto. Pausa global em `public.vip_whatsapp_config.enabled`; configuração inicial desativada para validar deploy. Chave de cron criada no banco e guardada no schema privado; nunca copiada ao GitHub.
- O painel exibe o status das mensagens; convites já enviados não são oferecidos pelo botão manual. Verifique mensagens com falha/incertas antes de qualquer reenvio.
- O fluxo anterior de redirecionamento direto da página VIP é preservado.
- Para ativar, validar `last_check_status='ready'` usando o endpoint worker em modo probe, testar a página VIP e só então habilitar a configuração.
