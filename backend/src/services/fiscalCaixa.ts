import { FiscalError, montarDocumento, str, type Preferencias } from './fiscalDocument';

export const CODIGO_ENTRADA_CAIXA = 'ENTRADA-PDV';
export const formasEletronicasCaixa = ['pix', 'cartao_credito', 'cartao_debito'] as const;
type FormaEletronica = (typeof formasEletronicasCaixa)[number];
type Pagamento = { forma: FormaEletronica; autorizacao: string; cnpj: string };
type ItemCatalogo = Record<string, unknown> & { codigo: string };

export function formaCaixaValida(forma: unknown): forma is FormaEletronica {
  return formasEletronicasCaixa.some(item => item === forma);
}

export function prepararDocumentosCaixaTeste(raw: unknown, catalogo: ItemCatalogo[], pagamento: Pagamento, config: Preferencias) {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 30) throw new FiscalError('Inclua de 2 a 30 itens na venda mista.');
  const produtos = new Map(catalogo.map(item => [item.codigo, item]));
  if (!produtos.has(CODIGO_ENTRADA_CAIXA)) {
    produtos.set(CODIGO_ENTRADA_CAIXA, { codigo: CODIGO_ENTRADA_CAIXA, descricao: 'Entrada da Trilha Vagafogo', perfil: 'trilha' });
  }
  const itens = raw.map(input => {
    const item = produtos.get(str(input?.codigo, 60));
    const quantidade = input?.quantidade;
    const centavos = input?.centavos;
    if (!item || !['trilha', 'brunch', 'balcao'].includes(String(item.perfil)) || !Number.isSafeInteger(quantidade) || quantidade < 1 || quantidade > 9999
      || !Number.isSafeInteger(centavos) || centavos <= 0 || centavos * quantidade > 1_000_000_000) {
      throw new FiscalError('Confira o item, a quantidade e o valor unitário.');
    }
    return { ...item, perfil: item.perfil, quantidade: quantidade as number, centavos: centavos as number };
  });
  const servicos = itens.filter(item => item.perfil === 'trilha');
  const mercadorias = itens.filter(item => item.perfil !== 'trilha');
  if (!servicos.length || !mercadorias.length) throw new FiscalError('Adicione pelo menos uma entrada e uma mercadoria.');
  const totalServico = servicos.reduce((total, item) => total + item.quantidade * item.centavos, 0);
  const descricao = servicos.map(item => `${item.quantidade} × ${str(produtos.get(item.codigo)?.descricao)}`).join('\n');
  if (descricao.length > 2000) throw new FiscalError('Resuma a descrição dos itens de serviço.');
  const nfse = montarDocumento({ modelo: 'nfse', ambiente: 'homologacao', tomadorNaoIdentificado: true,
    descricao, centavos: totalServico }, config);
  const nfce = montarDocumento({ modelo: 'nfce', ambiente: 'homologacao', itens: mercadorias, pagamento: pagamento.forma,
    vinculo: { autorizacao: pagamento.autorizacao, cnpj: pagamento.cnpj, integrado: true } }, config);
  return { documentos: [nfse, nfce], centavos: nfse.centavos + nfce.centavos };
}
