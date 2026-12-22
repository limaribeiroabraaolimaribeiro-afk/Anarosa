# Publicação de ofertas no Clube VIP

O `vip-group-publisher` reutiliza a instância Evolution `anarosa` e a autenticação do worker VIP. A tabela `vip_group_posts` é de uso exclusivamente server-side; não é acessível diretamente ao cliente.

Fluxo: criar campanha com chave única e mensagem revisada, registrar o link VIP atual, colocar em `queued` após aprovação e invocar a função com `action: publish` e o UUID da publicação. Antes de publicar, a função resolve o link de convite pela Evolution API, valida o nome VIP ANAROSA e confirma que a instância participa do mesmo grupo. Um `probe` é somente leitura e valida o vínculo sem enviar mensagens.

A publicação muda atomicamente de `queued` para `sending`; só fica `sent` se a Evolution devolver o ID da mensagem, JID esperado e `fromMe: true`. Estados `uncertain` e `sending` interrompido exigem conferência manual, nunca reenvio automático. O envio de convites individuais não é alterado.

A primeira campanha de texto foi validada em produção em 22/12/2026; o painel administrativo ainda não inclui a interface de postagem. Para uma integração futura do painel, implemente um endpoint autenticado com RBAC de proprietário, revisão explícita e fila dedicada; não exponha a credencial do worker no navegador.
