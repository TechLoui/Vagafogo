export type Modelo = 'nfse' | 'nfce' | 'nfe';
export type Ambiente = 'homologacao' | 'producao';
export type FiscalDoc = { modelo: Modelo; ambiente: Ambiente; centavos: number; payload: Record<string, unknown> };
export type Trilha = { servico: string; cnae: string; nbs: string; configuracaoId: string; semRetencao?: boolean; aprovada: boolean };
export type Produto = { ncm: string; cfop: string; csosn: string; origem: string; pis: string; cofins: string; cest: string };
export type Brunch = Produto & { aprovada: boolean };
export type Preferencias = { trilha: Trilha; brunch: Brunch };
export class FiscalError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}
export const configInicial: Preferencias = {
  trilha: { servico: '09.02.02', cnae: '7990200', nbs: '118053200', configuracaoId: '', aprovada: false },
  brunch: { ncm: '21069090', cfop: '5101', csosn: '102', origem: '0', pis: '99', cofins: '99', cest: '', aprovada: false },
};
export const str = (v: unknown, max = 120) => typeof v === 'string' ? v.trim().slice(0, max) : '';
export const digits = (v: unknown) => str(v, 100).replace(/\D/g, '');
export const resource = (modelo: Modelo) => modelo === 'nfse' ? 'notas' : modelo;
export const safeId = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(v);
export const modeloValido = (v: unknown): v is Modelo => v === 'nfse' || v === 'nfce' || v === 'nfe';
export const decimal = (c: number) => (c / 100).toFixed(2);
const amount = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1 && v <= 1000000000 ? v : 0;
const fail = (message: string): never => { throw new FiscalError(message); };

export function documentoValido(doc: string) {
  if (!/^(?:\d{11}|\d{14})$/.test(doc) || /^(\d)\1+$/.test(doc)) return false;
  const values = [...doc].map(Number);
  if (doc.length === 11) return [9, 10].every(n => {
    const value = (values.slice(0, n).reduce((acc, digit, i) => acc + digit * (n + 1 - i), 0) * 10) % 11;
    return values[n] === value % 10;
  });
  return [12, 13].every(n => {
    const r = values.slice(0, n).reduce((acc, digit, i) => acc + digit * ((n - 1 - i) % 8 + 2), 0) % 11;
    return values[n] === (r < 2 ? 0 : 11 - r);
  });
}

export function produtoFiscal(raw: Record<string, unknown>, aceitarSubstituicao = false): Produto {
  const item = { ncm: digits(raw.ncm), cfop: digits(raw.cfop), csosn: digits(raw.csosn), origem: str(raw.origem, 2),
    pis: digits(raw.pis), cofins: digits(raw.cofins), cest: digits(raw.cest) };
  const substituicao = aceitarSubstituicao && item.csosn === '500' && item.cfop === '5405' && /^\d{7}$/.test(item.cest);
  const vendaNormal = item.csosn === '102' && /^5\d{3}$/.test(item.cfop) && item.cfop !== '5405';
  const cst = aceitarSubstituicao ? /^(?:04|07|08|09|49|99)$/ : /^(?:07|08|09|49|99)$/;
  if (!/^\d{8}$/.test(item.ncm) || !(vendaNormal || substituicao) || !/^[0-8]$/.test(item.origem)
    || !cst.test(item.pis) || !cst.test(item.cofins) || (item.cest !== '' && !/^\d{7}$/.test(item.cest))) {
    fail('Revise NCM, CFOP interno, origem, CSOSN, CST de PIS/COFINS e CEST. No balcão, CSOSN 500 exige CFOP 5.405 e CEST.');
  }
  return item;
}

export function lerPreferencias(raw: Record<string, unknown>): Preferencias {
  const t = (raw.trilha || {}) as Record<string, unknown>;
  const b = (raw.brunch || {}) as Record<string, unknown>;
  const trilha: Trilha = {
    servico: str(t.servico, 8), cnae: digits(t.cnae), nbs: digits(t.nbs),
    configuracaoId: str(t.configuracaoId, 64), semRetencao: t.semRetencao === true, aprovada: t.aprovada === true,
  };
  if (!/^\d{2}\.\d{2}\.\d{2}$/.test(trilha.servico) || !/^\d{7}$/.test(trilha.cnae) || !/^\d{9}$/.test(trilha.nbs)
      || (trilha.configuracaoId && !safeId(trilha.configuracaoId))) fail('Informe o serviço nacional, CNAE e NBS válidos para a trilha.');
  const brunch: Brunch = { ...configInicial.brunch, aprovada: b.aprovada === true };
  for (const field of ['ncm','cfop','csosn','origem','pis','cofins','cest'] as const) brunch[field] = str(b[field], 14);
  if (brunch.aprovada) Object.assign(brunch, produtoFiscal(brunch));
  return { trilha, brunch };
}

export function validarEndereco(raw: Record<string, unknown>) {
  const endereco = { logradouro: str(raw.logradouro, 60), numero: str(raw.numero, 60), bairro: str(raw.bairro, 60),
    cep: digits(raw.cep), uf: str(raw.uf, 2).toUpperCase(), municipio: str(raw.municipio, 60), codigo_municipio: digits(raw.codigo_municipio) };
  if (!endereco.logradouro || !endereco.numero || !endereco.bairro || !endereco.municipio || !/^[A-Z]{2}$/.test(endereco.uf)
    || !/^\d{8}$/.test(endereco.cep) || !/^[1-9]\d{6}$/.test(endereco.codigo_municipio)) fail('Preencha o endereço fiscal, incluindo município e código IBGE.');
  return endereco;
}

const meios = ['dinheiro','pix','pix_estatico','cartao_credito','cartao_debito','boleto'];
export function montarDocumento(raw: Record<string, unknown>, config: Preferencias, presenca: 1 | 2 = 1, aguardarPix = false): FiscalDoc {
  if (!modeloValido(raw.modelo)) throw new FiscalError('Escolha o modelo de nota.');
  const modelo = raw.modelo;
  if (raw.ambiente !== 'homologacao' && raw.ambiente !== 'producao') throw new FiscalError('Escolha o ambiente da nota.');
  const ambiente = raw.ambiente;
  const nome = str(raw.nome, modelo === 'nfse' ? 200 : 60);
  const doc = digits(raw.documento);
  if ((str(raw.documento) && !doc) || (doc && !documentoValido(doc))) fail('Confira os dígitos do CPF ou CNPJ.');
  if (modelo === 'nfse') {
    const centavos = amount(raw.centavos), discriminacao = str(raw.descricao, 2000);
    const competencia = str(raw.competencia, 7);
    const semTomador = raw.tomadorNaoIdentificado === true;
    if (Array.isArray(raw.itens) && raw.itens.length) fail('Emita brunch e produtos de balcão em uma nota de mercadorias separada.');
    if (!centavos || discriminacao.length < 3) fail('Informe a descrição e o total do serviço.');
    if (semTomador ? (doc || nome) : (!doc || !nome)) {
      fail(semTomador ? 'Retire os dados do cliente para emitir sem identificação.' : 'Informe o CPF/CNPJ e o nome ou selecione a opção sem identificação.');
    }
    if (competencia && !/^\d{4}-(0[1-9]|1[0-2])$/.test(competencia)) fail('Informe a competência no formato ano e mês.');
    if (ambiente === 'producao' && !config.trilha.aprovada) fail('Aprove a configuração fiscal de trilha com a contabilidade antes de emitir em produção.');
    return { modelo, ambiente, centavos, payload: {
      ambiente, valor: decimal(centavos), discriminacao,
      ...(semTomador ? { tomador_tipo: 'nao_identificado' } : { tomador_doc: doc, tomador_razao: nome }),
      ...(competencia ? { competencia_fiscal: competencia } : {}),
      ...(config.trilha.configuracaoId ? { configuracao_id: config.trilha.configuracaoId } : {}),
      configuracao: { codigo_servico: config.trilha.servico, codigo_cnae: config.trilha.cnae, codigo_nbs: config.trilha.nbs,
        ...(config.trilha.semRetencao ? { iss_retido: false } : {}) },
    } };
  }
  if (!Array.isArray(raw.itens) || raw.itens.length < 1 || raw.itens.length > 30) throw new FiscalError('Inclua de 1 a 30 itens.');
  let centavos = 0;
  const itens = raw.itens.map(input => {
    const item = (input || {}) as Record<string, unknown>;
    const descricao = str(item.descricao), codigo = str(item.codigo, 60), unidade = str(item.unidade, 6) || 'UN';
    const quantidade = Number(item.quantidade), preco = amount(item.centavos);
    if (!descricao || !Number.isSafeInteger(quantidade) || quantidade < 1 || quantidade > 9999 || !preco) fail('Confira a descrição, a quantidade e o preço dos itens.');
    if (item.perfil !== undefined && item.perfil !== 'brunch' && item.perfil !== 'balcao') fail('Use a NFS-e para emitir a trilha separadamente.');
    const brunch = item.perfil === 'brunch';
    if (ambiente === 'producao' && brunch && !config.brunch.aprovada) fail('Aprove a configuração fiscal do brunch com a contabilidade.');
    if (ambiente === 'producao' && !brunch && raw.classificacaoConferida !== true) fail('Confirme a classificação fiscal dos produtos desta venda.');
    const trib = produtoFiscal(brunch ? config.brunch : item, !brunch);
    centavos += quantidade * preco;
    if (centavos > 1000000000) fail('Total acima do limite do painel.');
    return { ...(codigo ? { codigo } : {}), descricao, ncm: trib.ncm, cfop: trib.cfop,
      ...(trib.cest ? { cest: trib.cest } : {}), unidade, quantidade,
      valor_unitario: decimal(preco), valor_total: decimal(quantidade * preco),
      icms: { orig: Number(trib.origem), CSOSN: trib.csosn }, pis: { CST: trib.pis }, cofins: { CST: trib.cofins } };
  });
  const exigeEndereco = modelo === 'nfe' || centavos >= 1000000;
  if (modelo === 'nfce' && doc.length === 14) fail('Para uma venda com CNPJ, use NF-e (modelo 55).');
  if (exigeEndereco && (!doc || !nome)) fail('Esta nota exige CPF/CNPJ, nome e endereço completo do comprador.');
  const endereco = exigeEndereco ? validarEndereco((raw.endereco || {}) as Record<string, unknown>) : undefined;
  if (endereco && endereco.uf !== 'GO') fail('Operações interestaduais precisam de configuração específica no emissor fiscal.');
  const ieTipo = raw.ieTipo === '1' ? 1 : raw.ieTipo === '2' ? 2 : 9;
  const ie = digits(raw.ie);
  if (modelo === 'nfe' && ieTipo === 1 && (!ie || doc.length !== 14)) fail('Informe a inscrição estadual do comprador contribuinte.');
  const pagamento = str(raw.pagamento, 30);
  if (!meios.includes(pagamento)) fail('Escolha como a venda foi paga.');
  const eletronico = ['pix','pix_estatico','cartao_credito','cartao_debito'].includes(pagamento);
  const prova = (raw.vinculo || {}) as Record<string, unknown>;
  const credenciadora = digits(prova.cnpj);
  const autorizacao = str(prova.autorizacao, 32);
  if ((credenciadora && (credenciadora.length !== 14 || !documentoValido(credenciadora)))
    || (autorizacao && (!/^[A-Za-z0-9_-]{1,32}$/.test(autorizacao) || /^\d{13,19}$/.test(autorizacao)))) {
    fail('Confira o CNPJ da instituição e o código de autorização da transação. Não digite número de cartão.');
  }
  if (ambiente === 'producao' && eletronico && !(aguardarPix && pagamento === 'pix') && (!credenciadora || !autorizacao)) {
    fail('Informe o CNPJ da instituição e o código de autorização do pagamento eletrônico.');
  }
  return { modelo, ambiente, centavos, payload: {
    ambiente, natureza_operacao: 'Venda de mercadoria', tipo: 'saida', finalidade: 'normal', consumidor_final: true,
    presenca,
    ...(doc ? { destinatario: {
      [doc.length === 14 ? 'cnpj' : 'cpf']: doc, ...(nome ? { nome } : {}), ind_ie: modelo === 'nfce' ? 9 : ieTipo,
      ...(ieTipo === 1 && modelo === 'nfe' ? { ie } : {}), ...(endereco ? { endereco } : {}),
    } } : {}), itens,
    pagamentos: [{ forma: pagamento, valor: decimal(centavos), ...(eletronico && credenciadora && autorizacao
      ? { cartao: { integracao: prova.integrado === true ? 1 : 2, cnpj_credenciadora: credenciadora, autorizacao } } : {}) }],
  } };
}
