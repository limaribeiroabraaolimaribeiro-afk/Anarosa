/** Commercial gallery policy. Plans outputs, never claims to generate image bytes. */
export const DEFAULT_GALLERY_COUNT = 5;
export const MAX_GALLERY_COUNT = 12;
export const GALLERY_INSTRUCTIONS = 'Quando o usuário pedir "melhore as fotos", "crie fotos melhores" ou uma galeria de produto, adote 5 imagens finais separadas por produto/cor, salvo quantidade explícita (1 a 12). Use planejar_galeria_produto e depois crie as imagens com a ferramenta visual de edição do ChatGPT ou provedor de edição com as fotos reais como referência. OBRIGATÓRIO: execute uma chamada de geração/edição por foto (n=1 em cada chamada, repetida para cada item do plano), ou uma operação que comprovadamente retorne N arquivos independentes, nunca um único quadro contendo N fotos. Cada chamada deve pedir exatamente uma fotografia, um enquadramento, sem painéis, mosaico, montagem, comparativo, grade ou folha de contato. Não envie o plano inteiro como prompt de uma única imagem. Conte os arquivos realmente retornados, não os ângulos dentro de um arquivo. Se vier uma colagem, rejeite-a e refaça a foto individual. Inspecione cada saída e descarte duplicatas. Mostre todos os arquivos individuais; não declare a galeria concluída enquanto não houver N arquivos distintos e aprováveis. Se a ferramenta visual não estiver disponível, informe a limitação, não simule sucesso. Preserve cor, modelagem, estampas, logotipo, textura, proporções e detalhes reais. Não invente ângulos ou partes não visíveis; substitua por recortes ou composições distintas comprovadas. Se as referências forem insuficientes, explique e peça fotos adicionais, sem inventar. Não use a API paga de geração sem autorização específica de custo, nem aumente o limite de 3/hora. Criar imagens não autoriza importar, substituir, publicar ou modificar anúncio; siga as confirmações existentes.';
const SHOTS = [
  ['capa','Foto principal: vista mais representativa, produto inteiro, fundo branco ou neutro limpo, iluminação de estúdio.'],
  ['vista_complementar','Vista complementar: costas ou outra vista comprovada por referência; se ausente, outra composição fiel da vista conhecida.'],
  ['angulo','Ângulo alternativo somente se houver referência real; caso contrário, reenquadramento distinto e fiel.'],
  ['detalhe','Detalhe ampliado de tecido, material ou textura efetivamente visível na referência.'],
  ['acabamento','Detalhe de acabamento, costura, gola, etiqueta, estampa ou outro elemento comprovado; não inventar.'],
  ['composicao','Composição comercial alternativa usando apenas os elementos visíveis da peça real.'],
  ['detalhe_adicional','Detalhe adicional comprovado, com enquadramento diferente das fotos anteriores.'],
  ['vista_adicional','Vista adicional comprovada, sem reconstruir áreas desconhecidas.'],
  ['escala','Enquadramento que evidencie proporções reais sem inventar medidas.'],
  ['material','Close de outra região visível do material, sem alterar sua aparência.'],
  ['acabamento_adicional','Outro acabamento real visível, sem fabricar características.'],
  ['alternativa_final','Composição alternativa útil, distinta das demais, somente com evidência visual suficiente.'],
] as const;
export function galleryCount(value: unknown = undefined): number {
  if(value===undefined)return DEFAULT_GALLERY_COUNT;
  if(typeof value!=='number'||!Number.isInteger(value)||value<1||value>MAX_GALLERY_COUNT)throw new Error('Quantidade de fotos deve ser um inteiro de 1 a 12.');
  return value;
}
export function planGallery(value?: unknown) {
  const quantidade=galleryCount(value);
  return {quantidade,quantidadePadrao:DEFAULT_GALLERY_COUNT,quantidadeMaxima:MAX_GALLERY_COUNT,
    imagens:SHOTS.slice(0,quantidade).map(([tipo,briefing],i)=>({ordem:i+1,tipo,briefing,promptIndividual:briefing+' Gere exatamente UMA fotografia independente deste produto, em um único enquadramento. Proibido colagem, mosaico, grade, painéis e múltiplas vistas no mesmo arquivo. Use as referências reais.',arquivosEsperados:1})),
    execucao:{modo:'uma_geracao_por_foto',chamadasEsperadas:quantidade,arquivosEsperados:quantidade,imagensPorChamada:1,validacao:'Inspecionar cada imagem e confirmar arquivos distintos, sem colagem, antes de importar ou substituir.'},
    formato:'Arquivos individuais; priorizar 1:1, 1200x1200 ou maior quando disponível; sem colagens, textos promocionais ou marcas d’água.',
    fluxo:GALLERY_INSTRUCTIONS,gerado:false,publicado:false};
}

/** Validate gallery manifest before replacement; visual review remains mandatory. */
export function validateGalleryManifest(count:unknown,files:unknown){
  const expected=galleryCount(count);
  if(!Array.isArray(files)||files.length!==expected)throw new Error('Quantidade de arquivos diferente do plano.');
  const urls=new Set<string>();
  for(const [i,f] of files.entries()){
    if(!f||typeof f!=='object'||f.ordem!==i+1||typeof f.url!=='string'||f.url.length>1500||f.fotoUnica!==true)throw new Error('Cada posição precisa de um arquivo individual revisado.');
    const u=new URL(f.url);
    if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash)throw new Error('URL de imagem inválida.');
    if(urls.has(u.href))throw new Error('Arquivo duplicado.');
    urls.add(u.href);
  }
  return {ok:true,quantidade:expected,arquivos:[...urls],revisaoVisualDeclarada:true,publicado:false,notice:'Valida quantidade, URLs distintas e declaração de revisão; não detecta colagem por análise visual automática.'};
}
