/** Commercial gallery policy. Plans outputs, never claims to generate image bytes. */
export const DEFAULT_GALLERY_COUNT = 5;
export const MAX_GALLERY_COUNT = 12;
export const GALLERY_INSTRUCTIONS = 'Quando o usuário pedir "melhore as fotos", "crie fotos melhores" ou uma galeria de produto, adote 5 imagens finais separadas por produto/cor, salvo quantidade explícita (1 a 12). Use planejar_galeria_produto e depois crie as imagens com a ferramenta visual de edição do ChatGPT ou provedor de edição com as fotos reais como referência. Não entregue apenas o briefing, nem uma colagem. Mostre as imagens individuais. Preserve cor, modelagem, estampas, logotipo, textura, proporções e detalhes reais. Não invente ângulos ou partes não visíveis; substitua por recortes ou composições distintas comprovadas. Se as referências forem insuficientes, explique e peça fotos adicionais, sem inventar. Não use a API paga de geração sem autorização específica de custo, nem aumente o limite de 3/hora. Criar imagens não autoriza importar, substituir, publicar ou modificar anúncio; siga as confirmações existentes.';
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
    imagens:SHOTS.slice(0,quantidade).map(([tipo,briefing],i)=>({ordem:i+1,tipo,briefing})),
    formato:'Arquivos individuais; priorizar 1:1, 1200x1200 ou maior quando disponível; sem colagens, textos promocionais ou marcas d’água.',
    fluxo:GALLERY_INSTRUCTIONS,gerado:false,publicado:false};
}
