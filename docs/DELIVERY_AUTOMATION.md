# Cotação automática de entrega ANAROSA — fundação, não ativada

Política solicitada: retirada grátis; rota de ida até 3 km por R$ 6; entre 3 e 10 km somar R$ 1,50 por km adicional (centavos); acima de 10 km, Correios conforme cotação real. Nenhuma promoção de frete foi ativada. Distância em metros inteiros retornada pela rota de carro, jamais raio/linha reta.

## Requisitos antes de disponibilizar a política no checkout

- Origem da loja conferida: Rodovia SC-414, 9634, sala 01, Ribeirão do Padre, Luiz Alves/SC. Confirmar **ponto de saída exato** (Place ID Google Maps) e CEP de postagem atualizado 89131-560 com a proprietária. Não inferir pelo centro do município.
- Autorizar Google Maps Routes API (projeto com faturamento, chave restrita à Routes API, quota/alertas). Ativar somente quando autorizado; usar credencial no servidor. A rota enviada recebe endereço sem nome, telefone, CPF, complemento ou dados de pedido. Transparência na política de privacidade e no checkout antes de cotar. Destinos ambíguos/parciais: solicitar correção, não usar CEP como rota exata.
- Logística do Bling conferida: somente Mercado Envios e Shopee, não Correios para pedidos de site. No Supabase, não há Edge Function de frete/rota. Colunas de peso/dimensões não estão no cache `store_products` ou `store_product_variants`. Não inventar peso, medidas, transportadora nem orçamento.
- Correios direto: contrato e cartão de postagem ativos, serviço 38202 API PREÇOS, token/chave subdelegada autorizados, código dos serviços habilitados no contrato (PAC, SEDEX), revisão da API versionada em ambiente CWS. Credenciais somente backend; nenhum dado de cobrança ou emissão de etiqueta neste escopo. Consulta homologação antes de produção. Alternativa legítima se não houver contrato: Melhor Envio com conta e autorização OAuth do lojista; selecionar apenas transportadora Correios e preços/prazos retornados conforme a conta. Nenhuma conta ou compra de frete criada.
- Cadastrar peso e dimensões reais embaláveis por SKU/variação e definir empacotamento real para quantidades múltiplas, peso extra de caixa/papel. Resolver sempre a partir do catálogo validado pelo servidor, nunca da medida passada pelo navegador. Produtos sem embalagem definida não podem receber cotação postal numérica.

## O que já foi implementado

`_shared/delivery-quote.ts` contém fórmula em centavos, validações, cliente oficial Google Routes v2 com destino exato e cliente Correios Preço v1 (GET); dependências injetáveis para testes sem acesso externo; decisão local x Correios e valores de frete original/abatimento/pagável separados. Nenhum endpoint ativo chama este módulo, nenhum segredo estabelecido, nenhum checkout foi alterado nesta fundação. O teste usa respostas simuladas, não representa medição real.

## Próxima fase, antes de publicar

1. Configurar e verificar origem, credenciais, serviços contratados, pacote de SKU real; validar rota com dois endereços públicos locais conhecidos (sem endereço de cliente) e cotação postal real em homologação, comparar com os valores de referência apresentados pelo fornecedor. Rever versão efetivamente autorizada da API Preço (o manual inclui exemplos v1 e referências v3) e API Prazo.
2. Criar endpoint de **cotação sem pedido**, rate-limited por IP e quota global; resolver SKU/quantidade/pacote server-side, obter rota ou frete real. Retornar somente total, modalidade, serviço, prazo, token de cotação autenticado/expirável que vincula endereço normalizado, itens/quantidades, serviço, valores e versão da política. Não guardar nem exponha endereço no token; use digest de endereço+itens e assinatura HMAC secreta. Não utilizar ID de cliente nem dado de pagamento na consulta aos provedores. Invalidar cotação se mudar CEP/endereço/carrinho. Se faltar cotação, não disponibilizar pagamento por valor parcial de produtos; preservar retirada online e informar pedido de revisão, sem inventar frete gratuito.
3. No `storefront-checkout`, recalcular/resolver a cotação antes de criar pedido (assinar e validar no servidor OS preços e descontos), invalidar cotações expiradas e dados divergentes. Nunca aceitar `cost`/distância enviados pelo cliente. Ajustar também RPC atômica `coupon_create_order` para incluir frete confirmado no total (atualmente exige frete 0), conferir `payment-mapper.ts`, idempotência e reconciliação; nenhum cupom de desconto de produtos deve reduzir frete. Cupom futuro de frete grátis é regra distinta, com valor original explícito, sujeito a aprovação.
4. No checkout móvel, informar preço, origem da tarifa e prazo antes de pagamento, mantendo retirada grátis e pagamento InfinitePay original. Gestão mostra a modalidade, frete original/abatimento/valor final e evidência de cotação sem dados desnecessários. Validar 0/3/5/8/10/>10km, limite 10,001 km, falhas de providers, CEP e cesta inválidos, cupom, alteração de endereço, clique duplo, 360×640 e simulação integral sem compra nem pagamento real. Somente após esses testes publicar frontend/backend juntos via PR.

Documentação oficial consultada: [Google Routes computeRoutes](https://developers.google.com/maps/documentation/routes/reference/rest/v2/TopLevel/computeRoutes), [Correios manual Preço](https://www.correios.com.br/atendimento/developers/manuais/manual-api-preco-1), [Melhor Envio cotação](https://docs.melhorenvio.com.br/docs/cotacao-de-fretes) e [autenticação](https://docs.melhorenvio.com.br/docs/autenticacao-1).

## Fidelidade aprovada, não ativada

A partir da terceira compra (pelo menos dois pedidos anteriores pagos, válidos, não cancelados nem estornados, do mesmo cliente **verificado**), frete próprio grátis se rota ≤5 km e mercadorias após desconto ≥R$149,90; um uso por mês no fuso America/Sao_Paulo. Retirada nunca usa benefício e Correios não recebe gratuidade automática. O módulo `delivery-loyalty.ts` testa esses limites com fatos confiáveis e retorna abatimento separado; nunca é invocado pelo checkout nesta etapa. O código promocional de produto não confere identidade.

O checkout atual é anônimo: telefone/CPF/e-mail digitados não provam identidade. Antes de liberar o benefício ligar autenticação de cliente/OTP e associar pedidos validados (não basta reconhecer cadastro). Criar registro reservado/consumido de benefício em tabela privada, `UNIQUE(customer_id, month_brt)` e `UNIQUE(order_id)`; `month_brt` calculado da data na transação no banco. Bloquear role pública; adquirir lock de cliente e consultar pedidos pagos e válidos, subtotal após desconto, modalidade e distância da cotação assinada, tentativa idempotente, estado da reserva e cupom de mercadoria na mesma transação que grava o pedido. Um conflito de uso mensal deve devolver cotação sem desconto/requerer revisão pelo cliente, jamais cobrar valor divergente. Reserva é consumida após pagamento confirmado e liberada só após cancelamento/expiração comprovados, sem duplicar cobranças. Testar duas compras concorrentes, replay idempotente, mudança de mês, cancelamento/estorno e adulteração de identidade/cotação antes de qualquer ativação. Não há aplicação automática de frete grátis nesta PR.

### Melhor Envio (provedor postal aprovado; rascunho)
A integração passa a cotar PAC/SEDEX (IDs Melhor Envio 1 e 2) pela API v2
`POST /api/v2/me/shipment/calculate`. Não compra etiquetas, não insere no
carrinho Melhor Envio, não movimenta saldo. Usa peso real em kg, dimensões
reais embaladas em cm, valor declarado autorizado, CEPs sem dados pessoais
adicionais, e `custom_price/custom_delivery_time`. Valores ausentes,
erros e serviços fora da lista não geram frete grátis. Não confundir IDs 1/2
com códigos de cinco dígitos da API Correios direta.

**Cadastro futuro de app** no painel Melhor Envio da ANAROSA:
- Nome: Gestão ANAROSA.
- Callback planejado (ainda não implantado):
  `https://gpmbkptimjipqsayrvce.supabase.co/functions/v1/melhor-envio-oauth-callback`
- Escopos OAuth: `shipping-calculate users-read` (identificação imutável
  da conta via `/api/v2/me`); sem compra/etiquetas.
- Host sandbox: `https://sandbox.melhorenvio.com.br`; produção:
  `https://www.melhorenvio.com.br`. Contas, app, credenciais e stores distintos.
- Segredos do servidor: ME_CLIENT_ID, ME_CLIENT_SECRET, ME_CALLBACK_URL,
  ME_ENVIRONMENT, ME_EXPECTED_ACCOUNT_ID e ME_USER_AGENT (nome e contato técnico).
  Não gravar em frontend, git, logs, chat, nem copiar de outro cliente.
- Ainda faltam: endpoints admin autenticados de início/status, callback
  com state de uso único consumido atomicamente em tabela privada isolada,
  configuração do app/conta, store criptografado e lock distribuído para
  refresh, botão de conexão na Gestão, integração do checkout, cotação assinada
  e testes reais com origem e peso/dimensões confirmados. O adapter usa
  interfaces de store para essas dependências; não é integração ativa.

Referências: https://docs.melhorenvio.com.br/reference/calculo-de-fretes-por-produtos ,
https://docs.melhorenvio.com.br/docs/autenticacao-1 ,
https://docs.melhorenvio.com.br/reference/fluxo-de-autoriza%C3%A7%C3%A3o ,
https://docs.melhorenvio.com.br/docs/permissao-autorizacao ,
https://docs.melhorenvio.com.br/reference/introducao-api-melhor-envio .
