# Cupons por produto/variante e público VIP

## Fluxo
- Gestão > Campanhas e cupons > Nova campanha: escolha percentual/fixo, período, limite e público; selecione o carrinho inteiro explicitamente ou pesquise produtos reais por nome/SKU e adicione produtos/variantes. Produto inclui todas as variantes; variante é exata. IDs são validados no catálogo ativo no servidor. A compra mínima é medida no subtotal elegível. A simulação exige subtotal elegível separado para cupons com escopo.
- Gestão > Clube VIP: para um cadastro ativo com consentimento confirmado, a administração autorizada pode emitir uma chave aleatória pessoal de 256 bits por sete dias. A chave deve ser entregue privadamente ao próprio WhatsApp cadastrado, nunca no grupo. Não há disparo automático. Emissão substitui a chave anterior; cancelamento de adesão e expiração impedem novos resgates. Cadastro ativo é a condição institucional; não há sincronização de presença no grupo WhatsApp.
- Checkout: cliente informa cupom e, se exclusivo, a chave pessoal e o mesmo WhatsApp cadastrado. Apenas código público ou telefone informado não concede desconto. Chave fica em memória da página, não no armazenamento local, e é enviada no corpo de requisição HTTPS. Ela não é armazenada em texto claro no banco. A consulta e fechamento recalculam subtotal elegível dos itens resolvidos pelo backend, bloqueando preço/estoque inválidos, respeitando teto, mínimo e total mínimo de R$ 2. A transação atômica valida novamente, preserva idempotência e incrementa uso uma vez.
- Não publicar chave, compartilhá-la ou reutilizá-la como credencial geral. Solicitar nova emissão se perdida. A chave é uma credencial de posse: encaminhá-la com o telefone quebra a confidencialidade. Esta entrega não implementa OTP/identidade Meta nem detecção automática de quem saiu do grupo.
- A regra de limite existente conta pedidos reservados (não somente pagos), preservada sem alteração.

## Implantação controlada (campanha permanece desativada)
1. Validar PR e migração em ambiente separado, incluindo serviço autenticado, políticas e catálogo real. Não ativar campanhas.
2. Aplicar migração antes das Edge Functions; RPC legado continua funcionando para cupons gerais, mas falha fechado para qualquer restrição nova.
3. Implantar Edge Functions admin-marketing, admin-vip-club e storefront-checkout, então frontend. Confirmar cache/versões, autorização e visibilidade mobile. Não habilitar cupons restritos durante janela mista.
4. Homologar ponta a ponta com dados descartáveis, sem cobrança, sem envio de WhatsApp real; acompanhar logs de erros sem registrar chaves. Somente depois da aprovação, cadastrar campanha real.
5. Em rollback, pausar cupons restritos e reverter interface/Edge se necessário. Não apagar migração ou registros de pedidos; RPC anterior bloqueia restrições. Nunca remover restrições de campanha ativa para viabilizar o rollback.

## Evidências locais
- `node --test tests/coupon-scoped.test.cjs`: Postgres embutido PGlite + pgcrypto reais, schema fixture de pedidos e migrações reais VIP/marketing/cupom. Cobertura: compatibilidade legado, carrinho misto, variante, teto desconto fixo, chave/telefone, rotação, expiração, revogação, privacidade, transação, idempotência.
- `npm run test:browser -- --grep 'VIP coupon checkout|marketing selects real catalog'`: interface real checkout e Gestão, backend simulado por rotas Playwright isoladas, sem pedidos/disparos reais.
- A entrega não prova integração de produção nem acesso de usuário de produção; não houve ativação/promessa de campanha VIP0101.

### Implantação de backend em 28/12/2026
- Migração aplicada ao projeto ANAROSA com versão registrada 20261228165948; arquivo renomeado sem alteração SQL para reconciliar histórico.
- PostgreSQL 17.6 nativo em base descartável: validações de escopo, credencial, pedido atômico, idempotência, rotação, expiração, revogação e ACL executadas; interface e regras PGlite previamente verificadas.
- Edge Functions: admin-marketing v3, admin-vip-club v4, storefront-checkout v13. Os arquivos compartilhados efetivamente publicados foram preservados e os três bundles passaram deno check; leitura posterior confirmou igualdade de conteúdo.
- RLS ativo, anon sem leitura de credenciais/execução da RPC restrita; endpoint público rejeitou VIP0101 inexistente (422), endpoints administrativos rejeitaram requisição não autenticada (401). Nenhum pedido ou cobrança de teste real, disparo ou ativação de campanha.
- Ainda requer checkout e fluxo administrativo autenticados em execução real antes de liberar VIP0101.
